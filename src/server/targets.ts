// Target fan-out: callback / disk / named discord + http targets.
// Pure of FiveM globals: filesystem and HTTP are injected so tests can fake them.
import * as nodePath from 'node:path';
import { fsAccessHint } from './paths';
import { constants as fsConstants } from 'node:fs';
import type { Config, DiscordTarget, HttpTarget, S3Target } from '../shared/config';
import { buildDiscordPayload } from '../shared/discord';
import { parseDiscordMessage } from './discordlink';
import type { ErrorCode } from '../shared/errors';
import { buildMultipart } from '../shared/multipart';
import { autoFileName } from '../shared/names';
import { mimeToExt } from '../shared/options';
import type { CaptureKind } from '../shared/protocol';
import { amzDateOf, presignQuery, signRequest, uriEncode } from '../shared/sigv4';

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

export interface Capture {
  id: string;
  player: string;
  playerName?: string;
  kind: CaptureKind;
  /** In-memory bytes (images, compat). Absent for streamed clips, which live in `path`. */
  bytes?: Uint8Array;
  /** File on disk. For streamed clips this is the `.tmp/<id>.part` file until the disk target moves it. */
  path?: string;
  /** `path` is a temp file that the disk target may move; whoever finishes the capture deletes it otherwise. */
  temp?: boolean;
  size: number;
  /** hex sha256 of the final file */
  sha256: string;
  /** JPEG thumbnail (9.2) */
  thumb?: Uint8Array;
  mime: string;
  width?: number;
  height?: number;
  durationMs?: number;
  blank: boolean;
  placeholder: boolean;
  hash?: string;
  reason?: string;
  /** Overrides the Discord message content. */
  discordContent?: string;
  /** Compat `fileName`: exact absolute path for the `disk` target (overwrite allowed). */
  diskPath?: string;
}

export interface TargetResult {
  ok: boolean;
  target: string;
  error?: ErrorCode;
  /** disk */
  path?: string;
  /** discord attachment URL, or a URL found in an http target's JSON response */
  url?: string;
  /** discord: id of the message that carries the file */
  msg?: string;
  /** callback target: data URI (images only) */
  data?: string;
  /** http target: response text (truncated) */
  response?: string;
}

export interface PutRequest {
  url: string;
  headers: Record<string, string>;
  /** stream the body from this file, or send `body` */
  bodyPath?: string;
  body?: Uint8Array;
  size: number;
  timeoutMs: number;
}
export type PutSender = (req: PutRequest) => Promise<HttpSendResponse>;

export interface HttpSendRequest {
  url: string;
  method: 'POST' | 'GET';
  headers: Record<string, string>;
  body: Uint8Array;
  timeoutMs: number;
}
export interface HttpSendResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}
export type HttpSender = (req: HttpSendRequest) => Promise<HttpSendResponse>;

export interface FsLike {
  mkdir(dir: string, opts: { recursive: true }): Promise<unknown>;
  /** `flag: 'wx'` must fail with EEXIST when the file exists. */
  writeFile(path: string, data: Uint8Array, opts: { flag: 'w' | 'wx' }): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  rename(from: string, to: string): Promise<void>;
  copyFile(from: string, to: string, mode?: number): Promise<void>;
  unlink(path: string): Promise<void>;
  /** rejects with ENOENT when the path does not exist */
  access(path: string): Promise<void>;
}

export interface TargetDeps {
  config: Config;
  /** Absolute directory for the `disk` target. */
  saveRoot: string;
  fs: FsLike;
  send: HttpSender;
  /** streamed PUT for the s3 target */
  put: PutSender;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  log: Logger;
  timeoutMs?: number;
  /** Short random hex used to make file names unique. */
  randomId: () => string;
}

const TARGET_TIMEOUT_MS = 30_000;
const MAX_RETRY_WAIT_MS = 10_000;

/** Builds a function that scrubs every configured secret (webhook URLs, http target URLs and header values). */
export function makeRedactor(config: Config): (text: string) => string {
  const secrets = new Set<string>();
  const add = (s: string | undefined) => {
    if (s && s.length >= 6) secrets.add(s);
  };
  for (const t of Object.values(config.targets)) {
    if (t.type === 's3') {
      add(t.secretAccessKey);
      continue;
    }
    const url = t.type === 'discord' ? t.webhook : t.url;
    add(url);
    try {
      const u = new URL(url);
      add(u.pathname.length > 1 ? u.pathname : undefined);
      add(u.search.length > 1 ? u.search : undefined);
      add(u.username || undefined);
      add(u.password || undefined);
    } catch {
      /* not a URL */
    }
    if (t.type === 'http') for (const v of Object.values(t.headers)) add(v);
  }
  const list = [...secrets].sort((a, b) => b.length - a.length);
  return (text: string) => {
    let out = String(text);
    for (const s of list) out = out.split(s).join('[redacted]');
    return out.replace(/https?:\/\/(?:[\w-]+\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/gi, '[redacted]').replace(/X-Amz-Signature=[0-9a-f]+/gi, 'X-Amz-Signature=[redacted]');
  };
}

function toDataUri(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')}`;
}

function errMessage(e: unknown): string {
  if (e && typeof e === 'object') {
    const o = e as { code?: unknown; message?: unknown };
    if (typeof o.code === 'string' && typeof o.message === 'string') return `${o.code}: ${o.message}`;
    if (typeof o.message === 'string') return o.message;
  }
  return String(e);
}

function headerValue(h: HttpSendResponse['headers'], name: string): string | undefined {
  for (const k of Object.keys(h)) {
    if (k.toLowerCase() === name) {
      const v = h[k];
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

async function bytesOf(cap: Capture, deps: TargetDeps): Promise<Uint8Array> {
  if (cap.bytes) return cap.bytes;
  if (!cap.path) throw new Error('capture has neither bytes nor a file');
  return deps.fs.readFile(cap.path);
}

/** Moves (first disk target of a temp file) or copies the capture to `dest`; `exclusive` refuses to overwrite. */
async function placeFile(cap: Capture, dest: string, exclusive: boolean, deps: TargetDeps): Promise<void> {
  if (cap.bytes) {
    await deps.fs.writeFile(dest, cap.bytes, { flag: exclusive ? 'wx' : 'w' });
    return;
  }
  const src = cap.path!;
  if (exclusive) {
    let exists = true;
    try {
      await deps.fs.access(dest);
    } catch {
      exists = false;
    }
    if (exists) throw Object.assign(new Error('EEXIST: file already exists'), { code: 'EEXIST' });
  }
  if (cap.temp) {
    try {
      await deps.fs.rename(src, dest);
    } catch (e) {
      if ((e as { code?: string } | null)?.code !== 'EXDEV') throw e;
      await deps.fs.copyFile(src, dest, exclusive ? fsConstants.COPYFILE_EXCL : 0);
      await deps.fs.unlink(src).catch(() => undefined);
    }
    cap.path = dest;
    cap.temp = false;
  } else {
    await deps.fs.copyFile(src, dest, exclusive ? fsConstants.COPYFILE_EXCL : 0);
  }
}

async function writeDisk(cap: Capture, deps: TargetDeps): Promise<TargetResult> {
  if (cap.diskPath) {
    await deps.fs.mkdir(nodePath.dirname(cap.diskPath), { recursive: true });
    await placeFile(cap, cap.diskPath, false, deps);
    return { ok: true, target: 'disk', path: cap.diskPath };
  }
  const ext = mimeToExt(cap.mime);
  await deps.fs.mkdir(deps.saveRoot, { recursive: true });
  let lastErr: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = attempt === 0 ? cap.id.slice(0, 6) : deps.randomId();
    const file = nodePath.join(deps.saveRoot, autoFileName(deps.now(), cap.player, cap.kind, ext, id));
    try {
      await placeFile(cap, file, true, deps); // never overwrite
      return { ok: true, target: 'disk', path: file };
    } catch (e) {
      lastErr = e;
      if ((e as { code?: string } | null)?.code !== 'EEXIST') throw e;
    }
  }
  throw lastErr;
}

async function sendWithRetry(deps: TargetDeps, req: HttpSendRequest, allowRetry429: boolean): Promise<HttpSendResponse> {
  let res = await deps.send(req);
  if (res.status === 429 && allowRetry429) {
    let waitMs = 1000;
    try {
      const j = JSON.parse(res.body) as { retry_after?: unknown };
      if (typeof j.retry_after === 'number' && Number.isFinite(j.retry_after)) waitMs = j.retry_after * 1000;
    } catch {
      const h = Number(headerValue(res.headers, 'retry-after'));
      if (Number.isFinite(h) && h > 0) waitMs = h * 1000;
    }
    await deps.sleep(Math.min(MAX_RETRY_WAIT_MS, Math.max(0, Math.ceil(waitMs))));
    res = await deps.send(req);
  }
  return res;
}

function kindTag(kind: CaptureKind): string {
  return kind === 'video' ? 'clip' : kind === 'replay' ? 'replay' : 'shot';
}

async function sendDiscord(name: string, t: DiscordTarget, cap: Capture, deps: TargetDeps, link?: string): Promise<TargetResult> {
  const ext = mimeToExt(cap.mime);
  const fileName = `fxshot_${kindTag(cap.kind)}_${cap.id.slice(0, 6)}.${ext}`;
  // With an overflow link the file itself is not attached; the thumbnail carries the embed image.
  const attachThumb = !!cap.thumb && (cap.kind !== 'image' || !!link);
  const payload = buildDiscordPayload({
    playerName: cap.playerName,
    playerId: cap.player,
    kind: cap.kind,
    bytes: cap.size,
    width: cap.width,
    height: cap.height,
    durationMs: cap.durationMs,
    reason: cap.reason,
    mime: cap.mime,
    timestamp: deps.now(),
    fileName,
    thumbFileName: attachThumb ? 'thumb.jpg' : undefined,
    link,
    sha256: cap.sha256,
  });
  if (cap.discordContent) payload.content = Array.from(cap.discordContent).slice(0, 2000).join('').replace(/@(everyone|here)/gi, '@​$1');
  const parts: Parameters<typeof buildMultipart>[0] = [{ name: 'payload_json', value: JSON.stringify(payload) }];
  let n = 0;
  if (!link) parts.push({ name: `files[${n++}]`, filename: fileName, contentType: cap.mime, data: await bytesOf(cap, deps) });
  if (attachThumb) parts.push({ name: `files[${n++}]`, filename: 'thumb.jpg', contentType: 'image/jpeg', data: cap.thumb! });
  const mp = buildMultipart(parts);
  const url = t.webhook + (t.webhook.includes('?') ? '&' : '?') + 'wait=true';
  const res = await sendWithRetry(
    deps,
    { url, method: 'POST', headers: { 'Content-Type': mp.contentType }, body: mp.body, timeoutMs: deps.timeoutMs ?? TARGET_TIMEOUT_MS },
    true,
  );
  if (res.status < 200 || res.status >= 300) {
    deps.log.warn(`target "${name}" (discord) answered HTTP ${res.status}`);
    return { ok: false, target: name, error: 'target_failed' };
  }
  if (link) return { ok: true, target: name, url: link };
  return { ok: true, target: name, ...parseDiscordMessage(res.body, cap.kind) };
}

async function sendHttp(name: string, t: HttpTarget, cap: Capture, deps: TargetDeps): Promise<TargetResult> {
  const ext = mimeToExt(cap.mime);
  const fileName = `fxshot_${kindTag(cap.kind)}_${cap.id.slice(0, 6)}.${ext}`;
  const mp = buildMultipart([{ name: t.field, filename: fileName, contentType: cap.mime, data: await bytesOf(cap, deps) }]);
  const headers: Record<string, string> = { ...t.headers };
  for (const k of Object.keys(headers)) if (k.toLowerCase() === 'content-type' || k.toLowerCase() === 'content-length') delete headers[k];
  headers['Content-Type'] = mp.contentType;
  const res = await deps.send({ url: t.url, method: 'POST', headers, body: mp.body, timeoutMs: deps.timeoutMs ?? TARGET_TIMEOUT_MS });
  if (res.status < 200 || res.status >= 300) {
    deps.log.warn(`target "${name}" (http) answered HTTP ${res.status}`);
    return { ok: false, target: name, error: 'target_failed' };
  }
  const out: TargetResult = { ok: true, target: name, response: res.body.slice(0, 2000) };
  try {
    const j = JSON.parse(res.body) as { url?: unknown; data?: { url?: unknown } };
    if (typeof j.url === 'string') out.url = j.url;
    else if (j.data && typeof j.data.url === 'string') out.url = j.data.url;
  } catch {
    /* not JSON */
  }
  return out;
}

/** S3 key for a capture: `<prefix>fxshot_<tag>_<id>.<ext>` */
export function s3KeyOf(t: S3Target, cap: Pick<Capture, 'kind' | 'id' | 'mime'>): string {
  return `${t.prefix}fxshot_${kindTag(cap.kind)}_${cap.id}.${mimeToExt(cap.mime)}`;
}

/** 9.7 single streamed PUT (SigV4, path-style) and the public or presigned link. */
async function sendS3(name: string, t: S3Target, cap: Capture, deps: TargetDeps): Promise<TargetResult> {
  const key = s3KeyOf(t, cap);
  const endpoint = new URL(t.endpoint);
  const path = `/${t.bucket}/${key}`;
  const amzDate = amzDateOf(deps.now());
  const creds = { accessKeyId: t.accessKeyId, secretAccessKey: t.secretAccessKey, region: t.region };
  const signedHeaders = { 'content-type': cap.mime, 'x-amz-content-sha256': cap.sha256, 'x-amz-date': amzDate };
  const signed = signRequest({ method: 'PUT', host: endpoint.host, path, headers: signedHeaders, payloadHash: cap.sha256, amzDate }, creds);
  const url = `${endpoint.protocol}//${endpoint.host}${uriEncode(path, false)}`;
  // Slow uplinks: allow at least 1 s per 512 KiB, at most one hour.
  const timeoutMs = deps.timeoutMs ?? Math.min(3_600_000, Math.max(TARGET_TIMEOUT_MS, Math.ceil(cap.size / 524288) * 1000));
  const res = await deps.put({
    url,
    headers: { 'Content-Type': cap.mime, 'x-amz-content-sha256': cap.sha256, 'x-amz-date': amzDate, Authorization: signed.authorization },
    ...(cap.path ? { bodyPath: cap.path } : { body: cap.bytes }),
    size: cap.size,
    timeoutMs,
  });
  if (res.status < 200 || res.status >= 300) {
    deps.log.warn(`target "${name}" (s3) answered HTTP ${res.status}`);
    return { ok: false, target: name, error: 'target_failed' };
  }
  if (t.publicBaseUrl) return { ok: true, target: name, url: `${t.publicBaseUrl}/${uriEncode(key, false)}` };
  const q = presignQuery({ method: 'GET', host: endpoint.host, path, expiresSeconds: t.presignSeconds, amzDate }, creds);
  return { ok: true, target: name, url: `${url}?${q.query}` };
}

/**
 * Runs every target for one capture; a failure of one target never affects the others. The `disk` target goes
 * first because it may move the temp file; the others then read from its final place.
 */
export async function deliverTargets(cap: Capture, targets: string[], deps: TargetDeps): Promise<TargetResult[]> {
  const redact = makeRedactor(deps.config);
  const memo = new Map<string, Promise<TargetResult>>();

  const run = async (name: string): Promise<TargetResult> => {
    try {
      if (name === 'callback') {
        if (cap.kind !== 'image') return { ok: false, target: name, error: 'unsupported' };
        return { ok: true, target: name, data: toDataUri(cap.mime, await bytesOf(cap, deps)) };
      }
      if (name === 'disk') return await writeDisk(cap, deps);
      const t = Object.prototype.hasOwnProperty.call(deps.config.targets, name) ? deps.config.targets[name] : undefined;
      if (!t) return { ok: false, target: name, error: 'bad_request' };
      if (cap.size > t.maxBytes) {
        if (t.type === 'discord' && t.overflow) {
          const dest = Object.prototype.hasOwnProperty.call(deps.config.targets, t.overflow) ? deps.config.targets[t.overflow] : undefined;
          if (dest && dest.type === 's3' && cap.size <= dest.maxBytes) {
            const up = await once(t.overflow);
            if (!up.ok || !up.url) return { ok: false, target: name, error: 'target_failed' };
            return await sendDiscord(name, t, cap, deps, up.url);
          }
        }
        deps.log.warn(`target "${name}": capture of ${cap.size} bytes exceeds maxBytes ${t.maxBytes}`);
        return { ok: false, target: name, error: 'too_large' };
      }
      if (t.type === 'discord') return await sendDiscord(name, t, cap, deps);
      if (t.type === 's3') return await sendS3(name, t, cap, deps);
      return await sendHttp(name, t, cap, deps);
    } catch (e) {
      const msg = errMessage(e);
      const hint = fsAccessHint(msg);
      deps.log.error(redact(`target "${name}" failed: ${msg}${hint ? ' ' + hint : ''}`));
      return { ok: false, target: name, error: 'target_failed' };
    }
  };
  /** One run per target name, so a Discord overflow reuses an s3 upload that was requested as well. */
  const once = (name: string): Promise<TargetResult> => {
    let p = memo.get(name);
    if (!p) {
      p = run(name);
      memo.set(name, p);
    }
    return p;
  };

  const byName = new Map<string, TargetResult>();
  if (targets.includes('disk')) byName.set('disk', await once('disk'));
  await Promise.all(targets.filter((n) => n !== 'disk').map(async (n) => byName.set(n, await once(n))));
  return targets.map((n) => byName.get(n)!);
}
