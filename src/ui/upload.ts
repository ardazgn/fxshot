// Chunked delivery to the server (DESIGN 4.4 / 4.5), with injected I/O so the state machine is testable.
import type { ErrorCode } from '../shared/errors';
import { toErrorCode } from '../shared/errors';
import type { LatentMeta, UploadMode } from '../shared/protocol';

export const LATENT_MAX_CHUNK = 262_144;
/** longest url-encoded thumbnail (chars) sent as the `th` query parameter of an HTTP chunk */
export const HTTP_THUMB_MAX = 6000;

export interface ChunkRange {
  index: number;
  start: number;
  end: number;
}

export function planChunks(totalBytes: number, chunkBytes: number): ChunkRange[] {
  if (!(totalBytes > 0) || !(chunkBytes > 0)) return [];
  const step = Math.floor(chunkBytes);
  const out: ChunkRange[] = [];
  for (let start = 0, i = 0; start < totalBytes; start += step, i++) {
    out.push({ index: i, start, end: Math.min(totalBytes, start + step) });
  }
  return out;
}

export function latentChunkBytes(chunkBytes: number): number {
  return Math.max(1, Math.min(Math.floor(chunkBytes) || LATENT_MAX_CHUNK, LATENT_MAX_CHUNK));
}

export function buildChunkUrl(
  endpoint: string,
  index: number,
  total: number,
  size: number,
  mime: string,
  meta?: LatentMeta,
): string {
  const sep = endpoint.includes('?') ? '&' : '?';
  let q = `${endpoint}${sep}i=${index}&n=${total}&size=${size}&mime=${encodeURIComponent(mime)}`;
  if (meta) {
    q += `&w=${Math.round(meta.width)}&h=${Math.round(meta.height)}`;
    if (meta.durationMs !== undefined) q += `&d=${Math.round(meta.durationMs)}`;
    if (meta.blank) q += '&blank=1';
    if (meta.placeholder) q += '&ph=1';
    if (meta.hash) q += `&hash=${encodeURIComponent(meta.hash)}`;
    // 9.2: the thumbnail rides on the query only when it is small (Node's request line limit is 16 KiB)
    if (meta.thumb) {
      const t = encodeURIComponent(meta.thumb);
      if (t.length <= HTTP_THUMB_MAX) q += `&th=${t}`;
    }
  }
  return q;
}

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step) as unknown as number[]);
  }
  return btoa(bin);
}

export type ParsedReply =
  | { kind: 'more' }
  | { kind: 'done'; result: unknown }
  | { kind: 'error'; error: ErrorCode }
  | { kind: 'invalid' };

/** Parses the server's JSON answer to one chunk POST. */
export function parseChunkReply(text: string): ParsedReply {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { kind: 'invalid' };
  }
  if (typeof j !== 'object' || j === null) return { kind: 'invalid' };
  const r = j as Record<string, unknown>;
  if (r.ok === true) return r.done === true ? { kind: 'done', result: r.result } : { kind: 'more' };
  if (r.ok === false) return { kind: 'error', error: toErrorCode(r.error, 'upload_failed') };
  return { kind: 'invalid' };
}

export interface LatentChunk {
  index: number;
  total: number;
  size: number;
  mime: string;
  data: string;
  meta?: LatentMeta;
}

export interface UploadDeps {
  /** Reads bytes [start, end) of the payload. */
  read(start: number, end: number): Promise<Uint8Array>;
  /** POSTs the raw chunk; resolves with the response body text for ANY HTTP status, rejects on network error. */
  post(url: string, body: Uint8Array): Promise<string>;
  /** Hands one base64 chunk to the client script (`fxshot_chunk`). */
  latent(chunk: LatentChunk): Promise<void>;
}

export interface UploadParams {
  endpoint: string;
  size: number;
  mime: string;
  chunkBytes: number;
  uploadMode: UploadMode;
  meta?: LatentMeta;
}

export type UploadOutcome =
  | { ok: true; via: 'http' | 'latent'; response: string }
  | { ok: false; error: ErrorCode };

async function sendLatent(deps: UploadDeps, p: UploadParams): Promise<UploadOutcome> {
  const ranges = planChunks(p.size, latentChunkBytes(p.chunkBytes));
  const { thumb: _thumb, ...plain } = p.meta ?? {};
  for (const r of ranges) {
    const bytes = await deps.read(r.start, r.end);
    // the thumbnail goes with the last chunk only
    const meta = p.meta?.thumb && r.index < ranges.length - 1 ? plain : p.meta;
    await deps.latent({ index: r.index, total: ranges.length, size: p.size, mime: p.mime, data: toBase64(bytes), meta: meta as LatentMeta | undefined });
  }
  return { ok: true, via: 'latent', response: '' };
}

/**
 * Whether the browser will block a fetch from `pageUrl` to `endpoint` as mixed content. NUI pages are
 * `https://cfx-nui-<res>/`, FXServer only speaks plain http, and Chromium only exempts loopback hosts.
 */
export function isMixedContentBlocked(pageUrl: string, endpoint: string): boolean {
  let page: URL;
  let target: URL;
  try {
    page = new URL(pageUrl);
    target = new URL(endpoint);
  } catch {
    return false;
  }
  if (page.protocol !== 'https:' || target.protocol !== 'http:') return false;
  const h = target.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const loopback = h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127\./.test(h);
  return !loopback;
}

/** Upload mode to actually use: `auto` goes straight to latent when HTTP would be blocked as mixed content. */
export function effectiveUploadMode(mode: UploadMode, pageUrl: string, endpoint: string): UploadMode {
  return mode === 'auto' && isMixedContentBlocked(pageUrl, endpoint) ? 'latent' : mode;
}

/** HTTP first (unless latent-only); `auto` falls back to latent only if the very first chunk hits a network error. */
export async function runServerUpload(deps: UploadDeps, p: UploadParams): Promise<UploadOutcome> {
  if (!(p.size > 0)) return { ok: false, error: 'capture_failed' };
  try {
    if (p.uploadMode === 'latent') return await sendLatent(deps, p);
    const ranges = planChunks(p.size, p.chunkBytes);
    for (let k = 0; k < ranges.length; k++) {
      const r = ranges[k]!;
      const body = await deps.read(r.start, r.end);
      let text: string;
      try {
        // the thumbnail goes on the last chunk only, so earlier requests stay small
        const meta = p.meta && p.meta.thumb && k < ranges.length - 1 ? { ...p.meta, thumb: undefined } : p.meta;
        text = await deps.post(buildChunkUrl(p.endpoint, r.index, ranges.length, p.size, p.mime, meta), body);
      } catch {
        if (k === 0 && p.uploadMode === 'auto') return await sendLatent(deps, p);
        return { ok: false, error: 'upload_failed' };
      }
      const reply = parseChunkReply(text);
      if (reply.kind === 'error') return { ok: false, error: reply.error };
      if (reply.kind === 'invalid') return { ok: false, error: 'upload_failed' };
      const last = k === ranges.length - 1;
      if (reply.kind === 'done') return { ok: true, via: 'http', response: JSON.stringify(reply.result ?? {}) };
      if (last) return { ok: false, error: 'upload_failed' }; // server never said done
    }
    return { ok: false, error: 'upload_failed' };
  } catch {
    return { ok: false, error: 'upload_failed' };
  }
}
