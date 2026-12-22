// HTTP upload endpoint (DESIGN 4.4) and the latent-event fallback (4.5).
//
// FXServer `SetHttpHandler` request API, confirmed from the source of @citizenfx/http-wrapper 0.2.2
// (npm pack, which adapts exactly this object to node's IncomingMessage/ServerResponse):
//   req.path     string relative to the resource (no `/<resource>` prefix) INCLUDING the query string
//   req.method   string, req.headers  object (key case as sent; we compare case-insensitively)
//   req.address  "ip:port"
//   req.setDataHandler(cb, 'binary')  cb is called once with the whole body: an ArrayBuffer (or a typed
//                                     array view); the wrapper also tolerates a string, so we do too.
//                                     Without 'binary' the body arrives as a utf-8 string.
//   res.writeHead(status, headersObject)  header values must be strings
//   res.write(ArrayBuffer), res.send(body?)  `send` finishes the response (optionally with a string body)
// The body is only read when setDataHandler is called, so rejected requests simply never call it.
import type { ErrorCode } from '../shared/errors';
import { THUMB_MAX_B64 } from '../shared/protocol';
import type { ChunkOutcome, ChunkParams, RequestManager, UploadMeta } from './requests';
import type { Logger } from './targets';

export interface HttpRequestLike {
  path: string;
  method: string;
  headers?: Record<string, string | string[] | undefined>;
  setDataHandler(cb: (data: ArrayBuffer | ArrayBufferView | string) => void, encoding?: 'binary' | 'utf8'): void;
}
export interface HttpResponseLike {
  writeHead(status: number, headers?: Record<string, string>): void;
  send(body?: string): void;
}

export interface HttpHandlerDeps {
  resourceName: string;
  manager: Pick<RequestManager, 'peek' | 'precheck' | 'accept' | 'abort'>;
  log?: Logger;
}

const TOKEN_RE = /^[0-9a-f]{32}$/;
/** Longest base64 text of one stream piece (262144 raw bytes). */
const STREAM_B64_MAX = Math.ceil((262144 * 4) / 3) + 16;

function header(h: HttpRequestLike['headers'], name: string): string | undefined {
  if (!h) return undefined;
  for (const k of Object.keys(h)) {
    if (k.toLowerCase() === name) {
      const v = h[k];
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

export function toBytes(data: ArrayBuffer | ArrayBufferView | string): Uint8Array {
  if (typeof data === 'string') return Buffer.from(data, 'latin1');
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
}

function intParam(v: string | null): number {
  return v !== null && /^\d{1,12}$/.test(v) ? Number(v) : NaN;
}

/** Optional advisory capture facts the NUI may add to its chunk requests (query: w,h,d,blank,ph,hash). */
export function parseMeta(get: (k: string) => string | null | undefined): UploadMeta | undefined {
  const m: UploadMeta = {};
  const n = (k: string) => {
    const v = get(k);
    return v != null && /^\d{1,9}$/.test(v) ? Number(v) : undefined;
  };
  const w = n('w');
  const h = n('h');
  const d = n('d');
  if (w !== undefined) m.width = w;
  if (h !== undefined) m.height = h;
  if (d !== undefined) m.durationMs = d;
  const blank = get('blank');
  const ph = get('ph');
  if (blank != null) m.blank = blank === '1' || blank === 'true';
  if (ph != null) m.placeholder = ph === '1' || ph === 'true';
  const hash = get('hash');
  if (hash != null && /^[0-9a-f]{1,64}$/i.test(hash)) m.hash = hash;
  // 9.2: base64 JPEG thumbnail. In a query string `+` may have turned into a space.
  const thumb = get('thumb');
  if (thumb != null && thumb.length > 0 && thumb.length <= THUMB_MAX_B64) {
    const t = thumb.replace(/ /g, '+');
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(t)) m.thumb = t;
  }
  const codec = get('codec');
  if (codec != null && /^[a-z0-9.]{2,32}$/i.test(codec)) m.codec = codec.toLowerCase();
  return Object.keys(m).length ? m : undefined;
}

export function createHttpHandler(deps: HttpHandlerDeps): (req: HttpRequestLike, res: HttpResponseLike) => void {
  const nuiOrigins = new Set([`https://cfx-nui-${deps.resourceName}`, `nui://${deps.resourceName}`]);

  return (req, res) => {
    let sent = false;
    const origin = header(req.headers, 'origin');
    const corsOk = origin !== undefined && nuiOrigins.has(origin);

    const respond = (status: number, body?: unknown, extra?: Record<string, string>) => {
      if (sent) return;
      sent = true;
      const headers: Record<string, string> = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra };
      let text = '';
      if (body !== undefined) {
        text = JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
      }
      if (corsOk) {
        headers['Access-Control-Allow-Origin'] = origin!;
        headers['Vary'] = 'Origin';
      }
      try {
        res.writeHead(status, headers);
        res.send(text);
      } catch (e) {
        deps.log?.error(`could not write HTTP response: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    const fail = (status: number, error: ErrorCode | string, token?: string, abortAs?: ErrorCode) => {
      if (token && abortAs) deps.manager.abort(token, abortAs);
      respond(status, { ok: false, error });
    };

    // 1. Routing: only /up/<token> (POST, OPTIONS). Everything else 404 without reading the body.
    const qIdx = req.path.indexOf('?');
    const pathname = qIdx === -1 ? req.path : req.path.slice(0, qIdx);
    const search = qIdx === -1 ? '' : req.path.slice(qIdx + 1);
    const m = /^\/up\/([^/]+)\/?$/.exec(pathname);
    const method = String(req.method).toUpperCase();
    if (!m || (method !== 'POST' && method !== 'OPTIONS')) return respond(404, { ok: false, error: 'not_found' });

    if (method === 'OPTIONS') {
      return respond(204, undefined, {
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '600',
      });
    }

    const token = m[1]!;
    if (!TOKEN_RE.test(token)) return respond(404, { ok: false, error: 'not_found' });

    // 2. Unknown / expired token: 403 before the body is touched.
    const pend = deps.manager.peek(token);
    if (!pend) return respond(403, { ok: false, error: 'forbidden' });

    // Query parameters.
    const q = new URLSearchParams(search);
    const mime = q.get('mime') ?? '';
    const params: ChunkParams = { i: intParam(q.get('i')), n: intParam(q.get('n')), size: intParam(q.get('size')), mime, meta: parseMeta((k) => q.get(k)) };
    const pre = deps.manager.precheck(token, params);
    if (!pre.ok) return fail(pre.status, pre.error, token, pre.error);

    // 3. Declared body size.
    const cl = header(req.headers, 'content-length');
    if (cl !== undefined) {
      const len = /^\d{1,15}$/.test(cl.trim()) ? Number(cl) : NaN;
      if (!Number.isFinite(len)) return fail(400, 'bad_request', token, 'bad_request');
      if (len > pend.chunkBytes + 1024) return fail(413, 'too_large', token, 'too_large');
    }

    // 4. Read the body, re-check, assemble.
    try {
      req.setDataHandler((data) => {
        if (sent) return;
        try {
          const bytes = toBytes(data);
          if (bytes.length > pend.chunkBytes) return fail(413, 'too_large', token, 'too_large');
          const out: ChunkOutcome = deps.manager.accept(token, params, bytes);
          if (!out.ok) return respond(out.status, { ok: false, error: out.error });
          respond(200, out);
        } catch (e) {
          deps.log?.error(`upload handler failed: ${e instanceof Error ? e.message : String(e)}`);
          fail(500, 'upload_failed', token, 'upload_failed');
        }
      }, 'binary');
    } catch (e) {
      deps.log?.error(`could not read request body: ${e instanceof Error ? e.message : String(e)}`);
      fail(500, 'upload_failed', token, 'upload_failed');
    }
  };
}

/**
 * DESIGN 9.2 `fxshot:spiece(token, seq, offset, base64)`. Pieces from non-owners are ignored without aborting.
 */
export function handleStreamPiece(
  manager: Pick<RequestManager, 'owns' | 'acceptPiece' | 'abort'>,
  source: string | number,
  args: unknown[],
  log?: Logger,
): boolean {
  const [token, seq, offset, data] = args;
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return false;
  if (!manager.owns(token, String(source))) {
    log?.warn(`ignored stream piece from player ${String(source)} (not the owner of the token)`);
    return false;
  }
  if (
    typeof seq !== 'number' ||
    !Number.isInteger(seq) ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof data !== 'string' ||
    data.length === 0 ||
    data.length > STREAM_B64_MAX
  ) {
    manager.abort(token, 'bad_request');
    return false;
  }
  const bytes = new Uint8Array(Buffer.from(data, 'base64'));
  return manager.acceptPiece(token, String(source), seq, offset, bytes);
}

/** DESIGN 4.6 `fxshot:send(token, pieces, size, mime, meta)`. */
export function handleStreamEnd(
  manager: Pick<RequestManager, 'owns' | 'endStream' | 'abort'>,
  source: string | number,
  args: unknown[],
  log?: Logger,
): boolean {
  const [token, pieces, size, mime, meta] = args;
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return false;
  if (!manager.owns(token, String(source))) {
    log?.warn(`ignored stream end from player ${String(source)} (not the owner of the token)`);
    return false;
  }
  if (typeof pieces !== 'number' || !Number.isInteger(pieces) || typeof size !== 'number' || !Number.isInteger(size) || typeof mime !== 'string') {
    manager.abort(token, 'bad_request');
    return false;
  }
  return manager.endStream(token, String(source), pieces, size, mime, meta);
}

/**
 * Latent fallback: `fxshot:chunk(token, index, total, size, mime, base64, meta?)`.
 * Returns true if the chunk was accepted. Chunks from non-owners are ignored without aborting.
 */
export function handleLatentChunk(
  manager: Pick<RequestManager, 'peek' | 'owns' | 'accept' | 'abort'>,
  source: string | number,
  args: unknown[],
  log?: Logger,
): boolean {
  const [token, index, total, size, mime, data, rawMeta] = args;
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return false;
  if (!manager.owns(token, String(source))) {
    log?.warn(`ignored latent chunk from player ${String(source)} (not the owner of the token)`);
    return false;
  }
  const pend = manager.peek(token)!;
  if (typeof data !== 'string' || typeof mime !== 'string' || data.length > Math.ceil((pend.chunkBytes * 4) / 3) + 16) {
    manager.abort(token, 'bad_request');
    return false;
  }
  let meta: UploadMeta | undefined;
  if (rawMeta && typeof rawMeta === 'object') {
    const r = rawMeta as Record<string, unknown>;
    meta = parseMeta((k) => {
      const v = r[k === 'w' ? 'width' : k === 'h' ? 'height' : k === 'd' ? 'durationMs' : k === 'ph' ? 'placeholder' : k];
      return typeof v === 'boolean' ? (v ? '1' : '0') : typeof v === 'number' || typeof v === 'string' ? String(v) : null;
    });
  }
  const bytes = new Uint8Array(Buffer.from(data, 'base64'));
  const out = manager.accept(token, { i: Number(index), n: Number(total), size: Number(size), mime, meta }, bytes, String(source));
  return out.ok;
}
