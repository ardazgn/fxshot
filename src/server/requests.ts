// Request lifecycle (DESIGN section 5, 9.2, 9.3). No FiveM globals: everything is injected.
import { streamBitrateCap } from '../shared/bitrate';
import { LIMITED_CHUNK_BYTES, limitedUploadRate, relayBudget, slowUploadMs } from '../shared/relaylimit';
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import type { CatalogEntry, CatalogSource } from '../shared/catalog';
import { ChunkAssembler } from '../shared/chunks';
import type { Config } from '../shared/config';
import { limitsFromConfig } from '../shared/config';
import { toErrorCode } from '../shared/errors';
import type { ErrorCode } from '../shared/errors';
import { mimeMatches, sniffMime } from '../shared/magic';
import { normalizeImageOptions, normalizeReplayOptions, normalizeVideoOptions } from '../shared/options';
import type { ImageOptions, ReplayOptions, VideoOptions } from '../shared/options';
import type { CaptureKind, ServerRequest } from '../shared/protocol';
import { RangeTracker } from '../shared/ranges';
import type { RangeResult } from '../shared/ranges';
import { RateLimiter } from '../shared/ratelimit';
import { TokenStore } from '../shared/tokens';
import { resolveWatermark } from '../shared/watermark';
import { PartFile, hashFile, patchDurationOnDisk, readHead } from './capturefile';
import type { Recorder } from './record';
import { decodeThumb } from './record';
import type { Capture, Logger, TargetResult } from './targets';

export interface CaptureResult {
  id: string;
  player: number;
  kind: CaptureKind;
  mime: string;
  bytes: number;
  width?: number;
  height?: number;
  durationMs?: number;
  blank: boolean;
  placeholder: boolean;
  hash?: string;
  /** hex sha256 of the stored file (9.2) */
  sha256?: string;
  /** HMAC signature when signing is on (9.2) */
  sig?: string;
  /** `disk` target path. */
  path?: string;
  /** Result URL of the first target that produced one. */
  url?: string;
  urls: string[];
  /** Data URI, only when the `callback` target was requested (images up to 32 MiB; above that `path` is given). */
  data?: string;
  targets: Record<string, { ok: boolean; error?: ErrorCode; path?: string; url?: string }>;
}

export type RequestCallback = (err: ErrorCode | null, result?: CaptureResult) => void;

export interface CaptureInfo {
  id?: string;
  player: number;
  kind: CaptureKind;
  mime: string;
  bytes: number;
  width?: number;
  height?: number;
  durationMs?: number;
  blank: boolean;
  placeholder: boolean;
  hash?: string;
  sha256?: string;
  source?: CatalogSource;
  path?: string;
  urls?: string[];
}

export interface RequestParams {
  player: string | number;
  kind: CaptureKind;
  /** Raw options from the caller (normalised here). */
  options?: unknown;
  /** Names: 'callback' | 'disk' | configured target; default `['disk']`. */
  targets?: unknown;
  reason?: string;
  discordContent?: string;
  /** Exact file for the `disk` target (compat `fileName`, already resolved and checked). */
  diskPath?: string;
  /** Catalog provenance (9.2); default 'export' ('replay' for replay requests from commands/exports). */
  source?: CatalogSource;
  by?: CatalogEntry['by'];
  /** report: the catalog entry is flagged */
  flagged?: boolean;
}

export interface UploadMeta {
  width?: number;
  height?: number;
  durationMs?: number;
  blank?: boolean;
  placeholder?: boolean;
  hash?: string;
  /** 9.2 base64 JPEG */
  thumb?: string;
  /** 9.3 'vp8' | 'vp9' */
  codec?: string;
}

export interface ChunkParams {
  i: number;
  n: number;
  size: number;
  mime: string;
  meta?: UploadMeta;
}

export type ChunkOutcome =
  | { ok: true; done: false }
  | { ok: true; done: true; result: { id: string; bytes: number; mime: string } }
  | { ok: false; error: ErrorCode; status: number };

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface RequestManagerDeps {
  config: Config;
  resourceName: string;
  now: () => number;
  random: (n: number) => Uint8Array;
  timers: Timers;
  /** latent fragments per second a player may send (relaylimit.ts); null = unlimited */
  fragmentLimit?: number | null;
  /** `emitNet('fxshot:req', player, payload)` */
  sendRequest: (player: string, payload: ServerRequest) => void;
  /** Returns the player's name or undefined if the player is not connected. */
  playerName: (player: string) => string | undefined;
  /** Folder for `<id>.part` files of streamed clips (`<saveDir>/.tmp`). */
  tmpDir: string;
  /** Sv name for the watermark `{server}` placeholder. */
  serverName?: () => string;
  playerLicense?: (player: string) => string | undefined;
  deliver: (cap: Capture, targets: string[]) => Promise<TargetResult[]>;
  /** Thumbnail, signature and catalog entry after delivery (9.2). */
  record?: Recorder;
  /** Local server event `fxshot:captured`. */
  emitCaptured: (info: CaptureInfo) => void;
  log: Logger;
}

interface Pending {
  id: string;
  token: string;
  player: string;
  kind: CaptureKind;
  targets: string[];
  reason?: string;
  discordContent?: string;
  diskPath?: string;
  source: CatalogSource;
  by?: CatalogEntry['by'];
  flagged: boolean;
  hud: boolean;
  maxBytes: number;
  chunkBytes: number;
  cb: RequestCallback;
  timer: unknown;
  assembler?: ChunkAssembler;
  /** DESIGN 9.2: video/replay streamed over latent events straight to a part file. */
  stream: boolean;
  tracker?: RangeTracker;
  part?: PartFile;
  nextIndex: number;
  /** Which path delivered the chunks so far (HTTP may fall back to latent once). */
  via?: 'http' | 'latent';
  size?: number;
  n?: number;
  mime?: string;
  meta?: UploadMeta;
  playerName?: string;
  license?: string;
}

/** Calls a (possibly Lua) callback without letting its exceptions escape. */
export function safeCall(log: Logger | undefined, fn: unknown, ...args: unknown[]): void {
  if (typeof fn !== 'function') return;
  try {
    (fn as (...a: unknown[]) => void)(...args);
  } catch (e) {
    log?.error(`callback threw: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function hex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += (b & 0xff).toString(16).padStart(2, '0');
  return s;
}

/** Extra time a video request gets on top of the timeout and the clip duration. */
export const VIDEO_UPLOAD_GRACE_MS = 40_000;

/**
 * DESIGN 4.6 size budget for a clip without an explicit maxBytes and `defaultClip.maxBytes: "auto"`: the smallest
 * maxBytes among the named targets that have one, else maxVideoBytes.
 */
export function autoClipBudget(config: Config, targets: string[]): number {
  let best = Infinity;
  for (const t of targets) {
    const tc = Object.prototype.hasOwnProperty.call(config.targets, t) ? config.targets[t] : undefined;
    if (tc && typeof tc.maxBytes === 'number' && tc.maxBytes < best) best = tc.maxBytes;
  }
  return Math.min(Number.isFinite(best) ? best : config.maxVideoBytes, config.maxVideoBytes);
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);


/** Above this size a `callback` result gives `path` instead of a data URI (new API only). */
export const LARGE_RESULT_BYTES = 32 * 1024 * 1024;

const sha256Of = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const MAX_PLAYER_NAME = 64;

/** What `finish` works on (DESIGN 9.2 CaptureFile). */
interface CaptureFile {
  bytes?: Uint8Array;
  path?: string;
  temp?: boolean;
  size: number;
  sha256: string;
}

export class RequestManager {
  private readonly store: TokenStore<Pending>;
  private readonly byPlayer = new Map<string, string>();
  /** Strong index so a timeout can always fail its request, even if the store already expired the token. */
  private readonly live = new Map<string, Pending>();
  private readonly limiter: RateLimiter;

  constructor(private readonly deps: RequestManagerDeps) {
    this.store = new TokenStore<Pending>({ now: deps.now, random: deps.random });
    this.limiter = new RateLimiter(deps.now);
  }

  get pendingCount(): number {
    return this.store.size;
  }

  pruneLimiter(): void {
    this.limiter.prune();
  }

  /** Resolves a user supplied target spec; undefined result means invalid. */
  resolveTargets(spec: unknown, fallback: string[] = ['disk']): string[] | undefined {
    const raw = spec === undefined || spec === null ? fallback : Array.isArray(spec) ? spec : [spec];
    const out: string[] = [];
    for (const t of raw) {
      if (typeof t !== 'string') return undefined;
      const name = t.trim();
      if (name !== 'callback' && name !== 'disk' && !Object.prototype.hasOwnProperty.call(this.deps.config.targets, name)) return undefined;
      if (!out.includes(name)) out.push(name);
    }
    return out.length > 0 ? out : undefined;
  }

  request(p: RequestParams, cb: RequestCallback): void {
    const { config } = this.deps;
    const player = String(p.player);
    const fail = (code: ErrorCode) => safeCall(this.deps.log, cb, code);

    // 9.3: no replay buffer configured: fail without contacting the client.
    if (p.kind === 'replay' && !config.replay.enabled) return fail('replay_off');
    const name = this.deps.playerName(player);
    if (name === undefined || name === null || name === '') return fail('player_dropped');
    const targets = this.resolveTargets(p.targets);
    if (!targets) {
      this.deps.log.warn(`request for player ${player} rejected: unknown target`);
      return fail('bad_request');
    }
    if (this.byPlayer.has(player)) return fail('busy');
    if (this.store.size >= config.rateLimit.maxPendingGlobal) return fail('busy');
    const limit = p.kind === 'image' ? config.rateLimit.imagesPerMinute : config.rateLimit.clipsPerMinute;
    if (!this.limiter.hit(`${player}:${p.kind}`, limit)) return fail('rate_limited');

    const given = (typeof p.options === 'object' && p.options !== null ? p.options : {}) as Record<string, unknown>;
    // 9.1: `watermark: false | true | "template"` becomes a resolved spec; callers cannot smuggle other shapes in.
    const raw: Record<string, unknown> = {
      ...given,
      watermark: resolveWatermark(config, given.watermark, { server: this.deps.serverName?.() ?? '', playerId: player, playerName: name.slice(0, MAX_PLAYER_NAME) }),
    };
    let opts: ImageOptions | VideoOptions | ReplayOptions;
    let ttlMs = config.requestTimeoutSeconds * 1000;
    if (typeof raw.timeout === 'number' && Number.isFinite(raw.timeout)) ttlMs = Math.min(300, Math.max(5, raw.timeout)) * 1000;
    let maxBytes: number;
    let hud = true;
    if (p.kind === 'video') {
      const v = normalizeVideoOptions(raw, limitsFromConfig(config));
      if (v.maxBytes === undefined) v.maxBytes = autoClipBudget(config, targets);
      opts = v;
      hud = v.hud;
      // Recording time plus upload time (a default-size clip over the latent fallback needs ~20 s).
      ttlMs += v.duration * 1000 + VIDEO_UPLOAD_GRACE_MS;
      maxBytes = config.maxVideoBytes;
    } else if (p.kind === 'replay') {
      const r = normalizeReplayOptions(raw, config.replay.seconds, config.replay.maxAfterSeconds);
      const mb = typeof raw.maxBytes === 'number' && Number.isFinite(raw.maxBytes) && raw.maxBytes > 0 ? Math.floor(raw.maxBytes) : autoClipBudget(config, targets);
      r.maxBytes = Math.max(1, Math.min(mb, config.maxVideoBytes));
      opts = r;
      hud = config.replay.hud;
      ttlMs += r.after * 1000 + VIDEO_UPLOAD_GRACE_MS;
      maxBytes = config.maxVideoBytes;
    } else {
      const img = normalizeImageOptions(raw);
      delete img.headers; // request headers only matter for client-side uploads
      opts = img;
      hud = img.hud;
      maxBytes = config.maxImageBytes;
    }

    const fragments = this.deps.fragmentLimit ?? null;
    const up = config.upload;
    const latentBps = fragments === null ? up.latentBytesPerSecond : Math.min(up.latentBytesPerSecond, relayBudget(fragments).bytesPerSecond);
    const chunkBytes = fragments === null ? up.chunkBytes : Math.min(up.chunkBytes, LIMITED_CHUNK_BYTES);
    if (fragments !== null) {
      // The clip's bitrate is capped so that it fits; a photo or replay has the size it has.
      const bytes = p.kind === 'video' ? (streamBitrateCap(limitedUploadRate(fragments, latentBps), (opts as VideoOptions).duration) / 8) * (opts as VideoOptions).duration : maxBytes;
      ttlMs += slowUploadMs(fragments, latentBps, Math.min(bytes, maxBytes));
    }

    const id = hex(this.deps.random(8));
    let source: CatalogSource = p.source ?? 'export';
    if (p.kind === 'replay' && (source === 'command' || source === 'export')) source = 'replay';
    const pending: Pending = {
      id,
      token: '',
      player,
      kind: p.kind,
      targets,
      reason: typeof p.reason === 'string' ? p.reason : undefined,
      discordContent: p.discordContent,
      diskPath: p.diskPath,
      source,
      by: p.by,
      flagged: p.flagged === true,
      hud,
      maxBytes,
      chunkBytes,
      cb,
      timer: undefined,
      stream: p.kind !== 'image',
      nextIndex: 0,
      playerName: name,
      license: this.deps.playerLicense?.(player),
    };
    const token = this.store.create(pending, ttlMs);
    pending.token = token;
    this.byPlayer.set(player, token);
    this.live.set(token, pending);
    pending.timer = this.deps.timers.set(() => this.abort(token, 'timeout'), ttlMs);

    const payload: ServerRequest = {
      id,
      kind: p.kind,
      opts,
      upload: {
        mode: config.upload.mode,
        path: `/${this.deps.resourceName}/up/${token}`,
        token,
        chunkBytes,
        latentBps,
        ...(fragments === null ? {} : { fragmentsPerSecond: relayBudget(fragments).fragmentsPerSecond }),
        maxBytes,
        stream: p.kind !== 'image',
      },
    };
    try {
      this.deps.sendRequest(player, payload);
    } catch (e) {
      this.deps.log.error(`could not send request to player ${player}: ${e instanceof Error ? e.message : String(e)}`);
      this.abort(token, 'upload_failed');
    }
  }

  /**
   * The request that is pending for a player (the id the client knows from `fxshot:req`), e.g. to stop a clip
   * early with `fxshot:stop`.
   */
  currentRequest(player: string): { id: string; kind: CaptureKind; source: CatalogSource; by?: CatalogEntry['by'] } | undefined {
    const token = this.byPlayer.get(String(player));
    const p = token ? this.live.get(token) : undefined;
    return p ? { id: p.id, kind: p.kind, source: p.source, ...(p.by ? { by: p.by } : {}) } : undefined;
  }

  /** The player a pending request belongs to. */
  playerOfRequest(id: string): string | undefined {
    for (const p of this.live.values()) if (p.id === id) return p.player;
    return undefined;
  }

  /** Token exists and is alive. */
  peek(token: string): { chunkBytes: number; maxBytes: number } | undefined {
    const p = this.store.get(token);
    return p ? { chunkBytes: p.chunkBytes, maxBytes: p.maxBytes } : undefined;
  }

  /** Fails a pending request (no-op for unknown tokens). */
  abort(token: string, code: ErrorCode): boolean {
    const p = this.live.get(token);
    if (!p) return false;
    this.store.delete(token);
    this.release(p);
    void p.part?.discard();
    safeCall(this.deps.log, p.cb, code);
    return true;
  }

  /** `fxshot:fail` from a client. */
  clientFail(source: string, token: unknown, errorCode: unknown): void {
    if (typeof token !== 'string') return;
    const p = this.store.get(token);
    if (!p || p.player !== String(source)) return;
    this.abort(token, toErrorCode(errorCode));
  }

  playerDropped(player: string): void {
    const token = this.byPlayer.get(String(player));
    if (token) this.abort(token, 'player_dropped');
  }

  /** Ownership check for the latent path. */
  owns(token: string, source: string): boolean {
    const p = this.store.get(token);
    return !!p && p.player === String(source);
  }

  private release(p: Pending): void {
    this.live.delete(p.token);
    this.deps.timers.clear(p.timer);
    if (this.byPlayer.get(p.player) === p.token) this.byPlayer.delete(p.player);
  }

  /** Validates chunk parameters without consuming anything. */
  precheck(token: string, c: ChunkParams): { ok: true } | { ok: false; error: ErrorCode; status: number } {
    const p = this.store.get(token);
    if (!p) return { ok: false, error: 'bad_request', status: 403 };
    return this.validate(p, c, true);
  }

  /**
   * `ordered`: HTTP chunks are sent one at a time and must arrive in order. Latent events are not ordered:
   * FXServer's EventReassemblyComponent sends all pending latent events round-robin, so a smaller last chunk
   * can complete before the first one. The assembler still rejects duplicates and out-of-range indexes.
   */
  private validate(p: Pending, c: ChunkParams, ordered: boolean): { ok: true } | { ok: false; error: ErrorCode; status: number } {
    const bad = (error: ErrorCode, status = 400) => ({ ok: false as const, error, status });
    if (![c.i, c.n, c.size].every((x) => Number.isInteger(x) && x >= 0)) return bad('bad_request');
    if (typeof c.mime !== 'string' || c.mime.length === 0 || c.mime.length > 100) return bad('bad_request');
    if (c.size > p.maxBytes) return bad('too_large', 413);
    if (c.n < 1 || c.size < 1 || c.n > c.size || c.n > 4096) return bad('bad_request');
    // Every chunk but the last must be able to carry data; enforce a sane chunk count for the size.
    if (c.n < Math.ceil(c.size / p.chunkBytes)) return bad('bad_request');
    if (ordered && c.i !== p.nextIndex) return bad('bad_request'); // out of order, duplicate or skipped
    if (!ordered && c.i >= c.n) return bad('bad_request');
    if (p.assembler && (c.n !== p.n || c.size !== p.size || c.mime !== p.mime)) return bad('bad_request');
    return { ok: true };
  }

  /**
   * Adds one chunk. Any error aborts the request (callback gets the error code).
   * `source` is only given by the latent path, where the owning player is known.
   */
  accept(token: string, c: ChunkParams, bytes: Uint8Array, source?: string): ChunkOutcome {
    const p = this.store.get(token);
    if (!p) return { ok: false, error: 'bad_request', status: 403 };
    if (source !== undefined && p.player !== String(source)) return { ok: false, error: 'bad_request', status: 403 };
    const fail = (error: ErrorCode, status = 400): ChunkOutcome => {
      this.abort(token, error);
      return { ok: false, error, status };
    };
    const via = source !== undefined ? 'latent' : 'http';
    // The NUI falls back to latent events when its first HTTP chunk fails with a network error. That chunk
    // may still have reached us (e.g. the response was unreadable because of CORS), so the first latent chunk
    // (any index: latent events are unordered) resets the HTTP state once. The owner was verified by the latent path.
    if (via === 'latent' && p.via === 'http') {
      p.assembler = undefined;
      p.nextIndex = 0;
      p.n = p.size = p.mime = undefined;
    }
    if (p.via === 'latent' && via === 'http') return fail('bad_request');
    p.via = via;
    const v = this.validate(p, c, via === 'http');
    if (!v.ok) return fail(v.error, v.status);
    if (bytes.length > p.chunkBytes) return fail('too_large', 413);
    if (!p.assembler) {
      p.assembler = new ChunkAssembler({ total: c.n, size: c.size, maxBytes: p.maxBytes, maxChunkBytes: p.chunkBytes });
      p.n = c.n;
      p.size = c.size;
      p.mime = c.mime;
    }
    if (c.meta) p.meta = { ...p.meta, ...c.meta };
    const r = p.assembler.add(c.i, bytes);
    if (r !== 'ok' && r !== 'done') {
      return r === 'chunk_too_large' || r === 'too_large' ? fail('too_large', 413) : fail('bad_request');
    }
    p.nextIndex++;
    if (r === 'ok') return { ok: true, done: false };

    // Complete: verify content, then hand over to the target fan-out.
    const data = p.assembler.result();
    const sniffed = sniffMime(data);
    const family = p.kind === 'image' ? 'image/' : 'video/';
    if (sniffed === null || !sniffed.startsWith(family) || !mimeMatches(p.mime!, sniffed)) return fail('bad_request');
    this.store.take(token);
    this.release(p);
    void this.finish(p, { bytes: data, size: data.length, sha256: sha256Of(data) }, sniffed);
    return { ok: true, done: true, result: { id: p.id, bytes: data.length, mime: sniffed } };
  }

  /**
   * DESIGN 9.2: one streamed piece (`fxshot:spiece`), written at its offset into the part file. Pieces may arrive
   * in any order and after `endStream`. Only the owning player counts; anything else is ignored. Any error aborts.
   */
  acceptPiece(token: string, source: string, seq: number, offset: number, bytes: Uint8Array): boolean {
    const p = this.store.get(token);
    if (!p || p.player !== String(source)) return false;
    if (!p.stream) {
      this.abort(token, 'bad_request');
      return false;
    }
    const tracker = (p.tracker ??= new RangeTracker({ maxBytes: p.maxBytes }));
    const r = tracker.add(seq, offset, bytes.length);
    if (r !== 'ok' && r !== 'done') return this.afterStream(p, r);
    const part = (p.part ??= new PartFile(nodePath.join(this.deps.tmpDir, `${p.id}.part`)));
    part.write(offset, bytes);
    return this.afterStream(p, r);
  }

  /** DESIGN 9.2: end marker (`fxshot:send`). May arrive before the last pieces. */
  endStream(token: string, source: string, pieces: number, size: number, mime: unknown, meta: unknown): boolean {
    const p = this.store.get(token);
    if (!p || p.player !== String(source)) return false;
    if (!p.stream || typeof mime !== 'string' || mime.length === 0 || mime.length > 100) {
      this.abort(token, 'bad_request');
      return false;
    }
    p.mime = mime;
    if (typeof meta === 'object' && meta !== null && !Array.isArray(meta)) {
      const r = meta as Record<string, unknown>;
      const m: UploadMeta = {};
      const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e9 ? Math.floor(v) : undefined);
      if (n(r.width) !== undefined) m.width = n(r.width);
      if (n(r.height) !== undefined) m.height = n(r.height);
      if (n(r.durationMs) !== undefined) m.durationMs = n(r.durationMs);
      if (typeof r.blank === 'boolean') m.blank = r.blank;
      if (typeof r.placeholder === 'boolean') m.placeholder = r.placeholder;
      if (typeof r.hash === 'string' && /^[0-9a-f]{1,64}$/i.test(r.hash)) m.hash = r.hash;
      if (typeof r.thumb === 'string') m.thumb = r.thumb;
      if (typeof r.codec === 'string' && /^[a-z0-9.]{2,32}$/i.test(r.codec)) m.codec = r.codec.toLowerCase();
      p.meta = { ...p.meta, ...m };
    }
    const tracker = (p.tracker ??= new RangeTracker({ maxBytes: p.maxBytes }));
    return this.afterStream(p, tracker.end(pieces, size));
  }

  private afterStream(p: Pending, r: RangeResult): boolean {
    if (r === 'ok') return true;
    if (r !== 'done') {
      this.abort(p.token, r === 'too_large' ? 'too_large' : 'bad_request');
      return false;
    }
    // The claimed type must at least be a video; the bytes on disk are sniffed once they are all written.
    if (!/^video\//i.test(p.mime ?? '')) {
      this.abort(p.token, 'bad_request');
      return false;
    }
    this.store.take(p.token);
    this.release(p);
    void this.completeStream(p);
    return true;
  }

  /** After the last range arrived: wait for the writes, sniff, patch the WebM duration, hash, deliver. */
  private async completeStream(p: Pending): Promise<void> {
    const part = p.part!;
    const failNow = async (code: ErrorCode, detail?: unknown) => {
      if (detail !== undefined) this.deps.log.error(`stream ${p.id} failed: ${detail instanceof Error ? detail.message : String(detail)}`);
      await part.discard();
      safeCall(this.deps.log, p.cb, code);
    };
    try {
      await part.settle();
      await part.close();
      const sniffed = sniffMime(await readHead(part.path, 16));
      if (sniffed === null || !sniffed.startsWith('video/') || !mimeMatches(p.mime ?? '', sniffed)) return await failNow('bad_request');
      if (sniffed === 'video/webm') await patchDurationOnDisk(part.path, p.meta?.durationMs);
      const h = await hashFile(part.path);
      await this.finish(p, { path: part.path, temp: true, size: h.size, sha256: h.sha256 }, sniffed);
    } catch (e) {
      await failNow('upload_failed', e);
    }
  }

  private async finish(p: Pending, file: CaptureFile, mime: string): Promise<void> {
    const m = p.meta ?? {};
    const compat = p.source === 'compat';
    let targets = p.targets;
    // Above 32 MiB a callback result gives the file path, not the data (new API only).
    const largeCallback = !compat && targets.includes('callback') && file.size > LARGE_RESULT_BYTES;
    if (largeCallback) {
      targets = targets.filter((t) => t !== 'callback');
      if (!targets.includes('disk')) targets = [...targets, 'disk'];
    }
    const cap: Capture = {
      id: p.id,
      player: p.player,
      playerName: p.playerName,
      kind: p.kind,
      bytes: file.bytes,
      path: file.path,
      temp: file.temp,
      size: file.size,
      sha256: file.sha256,
      thumb: this.deps.config.thumbnails && !compat ? decodeThumb(m.thumb) : undefined,
      mime,
      width: num(m.width),
      height: num(m.height),
      durationMs: num(m.durationMs),
      blank: m.blank === true,
      placeholder: m.placeholder === true,
      hash: typeof m.hash === 'string' ? m.hash.slice(0, 64) : undefined,
      reason: p.reason,
      discordContent: p.discordContent,
      diskPath: p.diskPath,
    };
    let results: TargetResult[];
    try {
      results = await this.deps.deliver(cap, targets);
    } catch (e) {
      this.deps.log.error(`delivery failed: ${e instanceof Error ? e.message : String(e)}`);
      results = targets.map((t) => ({ ok: false, target: t, error: 'target_failed' as const }));
    }
    const disk = results.find((r) => r.ok && r.path);
    if (largeCallback) results.push({ ok: !!disk, target: 'callback', path: disk?.path, ...(disk ? {} : { error: 'target_failed' as const }) });

    let sig: string | undefined;
    if (this.deps.record) {
      try {
        const entry = await this.deps.record({
          cap,
          results,
          source: p.source,
          by: p.by,
          flagged: p.flagged,
          codec: m.codec,
          hud: p.hud,
          license: p.license,
        });
        sig = entry.sig;
      } catch (e) {
        this.deps.log.error(`catalog entry failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // A temp file that no disk target moved is not kept.
    if (cap.temp && cap.path) await fsp.unlink(cap.path).catch(() => undefined);

    const urls = results.filter((r) => r.ok && r.url).map((r) => r.url!) as string[];
    const result: CaptureResult = {
      id: p.id,
      player: Number(p.player),
      kind: p.kind,
      mime,
      bytes: file.size,
      width: cap.width,
      height: cap.height,
      durationMs: cap.durationMs,
      blank: cap.blank,
      placeholder: cap.placeholder,
      hash: cap.hash,
      sha256: file.sha256,
      sig,
      path: disk?.path,
      url: urls[0],
      urls,
      data: results.find((r) => r.ok && r.data)?.data,
      targets: {},
    };
    for (const r of results) result.targets[r.target] = { ok: r.ok, error: r.error, path: r.path, url: r.url };
    try {
      this.deps.emitCaptured({
        id: p.id,
        player: result.player,
        kind: result.kind,
        mime,
        bytes: file.size,
        width: cap.width,
        height: cap.height,
        durationMs: cap.durationMs,
        blank: cap.blank,
        placeholder: cap.placeholder,
        hash: cap.hash,
        sha256: file.sha256,
        source: p.source,
        path: result.path,
        urls: urls.length ? urls : undefined,
      });
    } catch (e) {
      this.deps.log.error(`fxshot:captured listener failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    const anyOk = results.some((r) => r.ok);
    const firstErr = results.find((r) => !r.ok)?.error ?? 'target_failed';
    safeCall(this.deps.log, p.cb, anyOk ? null : firstErr, result);
  }
}
