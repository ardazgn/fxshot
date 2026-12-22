// Client-side request routing: one capture at a time, correlation ids, timeouts, HUD hiding lifecycle and the
// server (`fxshot:req`) entry point. Pure logic: every FiveM/NUI side effect goes through `ControllerDeps`, so
// tests drive it with fakes. No FiveM globals and no DOM types in this file.
import type { ErrorCode } from '../shared/errors';
import { toErrorCode } from '../shared/errors';
import { parseIceServers, isIcePolicy } from '../shared/ice';
import { isWatermarkSpec, normalizeImageOptions, normalizeReplayOptions, normalizeVideoOptions } from '../shared/options';
import type { Limits, ReplayOptions, VideoOptions } from '../shared/options';
import type { LiveParamsPatch } from '../shared/liveparams';
import { parseSignal } from '../shared/signaling';
import type { Signal, SignalRole } from '../shared/signaling';
import { LATENT_FRAGMENT_BYTES } from '../shared/relaylimit';
import { UploadQueue } from '../shared/uploadqueue';
import type {
  AnyOptions,
  CaptureKind,
  CaptureMeta,
  Capabilities,
  ClientSettings,
  Deliver,
  LiveFrame,
  LiveParams,
  NuiLiveMessage,
  NuiRtcMessage,
  ReplaySettings,
  NuiCaptureMessage,
  NuiChunkBody,
  NuiGrabbedBody,
  NuiMessage,
  NuiResultBody,
  NuiSendBody,
  NuiSPieceBody,
  UploadMode,
} from '../shared/protocol';

export const IMAGE_TIMEOUT_MS = 15_000;
export const VIDEO_EXTRA_TIMEOUT_MS = 60_000;
/** replay: after + this must stay below the server's TTL (timeout + after + 40 s) */
export const REPLAY_EXTRA_TIMEOUT_MS = 55_000;
export const HUD_LEAD_FRAMES = 3;
export const HUD_FAILSAFE_MS = 1_000;
/** a clip stopped before its first frame still records this long */
export const EARLY_STOP_MS = 500;
/** 9.4 latent rate of live frames when the server names none. */
export const LIVE_DEFAULT_BPS = 262_144;

/** Limits used for client-originated clips (the server's config is not visible to the client). */
export const CLIENT_LIMITS: Limits = {
  maxClipSeconds: 30,
  maxFps: 60,
  maxVideoHeight: 1080,
  maxVideoBytes: 52_428_800,
  defaultDuration: 10,
  defaultFps: 30,
  defaultHeight: 1080,
  defaultMaxBytes: 18_874_368,
};

export interface ControllerDeps {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  sendNui(msg: NuiMessage): void;
  /** Start calling HideHudAndRadarThisFrame/ThefeedHideThisFrame every frame (idempotent). */
  startHudHide(): void;
  stopHudHide(): void;
  /** Call `cb` after `n` game frames have passed. */
  waitFrames(n: number, cb: () => void): void;
  screen(): { width: number; height: number };
  /** `${GetCurrentServerEndpoint()}` (host:port). */
  serverEndpoint(): string;
  forwardChunk(latentBps: number, chunk: NuiChunkBody): void;
  /** DESIGN 4.6/9.2: `TriggerLatentServerEvent('fxshot:spiece', latentBps, token, seq, offset, data)` */
  forwardSPiece(latentBps: number, token: string, seq: number, offset: number, data: string): void;
  /** 9.4: `TriggerLatentServerEvent('fxshot:lframe', bps, frame)` */
  forwardLiveFrame(frame: LiveFrame, bps: number): void;
  /** 9.10 `emitNet('fxshot:rtc', sid, peer, msg)`: signaling for the paired peer (the server validates it again) */
  forwardRtc(sid: string, peer: string, msg: Signal, role: SignalRole): void;
  /** Optional info log (the NUI's user agent, once). */
  log?(msg: string): void;
  /** DESIGN 4.6: `TriggerServerEvent('fxshot:send', token, pieces, size, mime, meta)` */
  forwardSEnd(token: string, pieces: number, size: number, mime: string, meta: NuiSendBody['meta']): void;
  failServer(token: string, code: ErrorCode): void;
  genId(): string;
  warn(msg: string): void;
}

export interface ClientResult {
  ok: boolean;
  error?: ErrorCode;
  data?: string;
  response?: string;
  meta?: CaptureMeta;
}

export interface StartRequest {
  kind: CaptureKind;
  opts: AnyOptions;
  deliver: Deliver;
  latentBps?: number;
  /** set on servers that limit latent fragments: uploads go through the queue */
  fragmentsPerSecond?: number;
  /** start/stop recording: may be ended early with `stop()`. */
  recording?: boolean;
  /** the server's request id (`fxshot:req` `id`): `fxshot:stop` names the request it wants ended */
  serverId?: string;
  onDone: (r: ClientResult) => void;
}

export type StartOutcome = { ok: true; id: string } | { ok: false; error: ErrorCode };

interface Active {
  id: string;
  req: StartRequest;
  hudOn: boolean;
  timer: unknown;
  failsafe: unknown;
  sent: boolean;
  leadDone: boolean;
  /** the NUI draws the first frame */
  grabbed?: boolean;
  /** a stop came before that: it is sent again once the recording runs */
  stopEarly?: boolean;
  msg: NuiCaptureMessage;
}

/** The HUD is only hidden for image and video captures; a replay records what the player already saw. */
export function wantsHudHidden(kind: CaptureKind, opts: AnyOptions): boolean {
  return kind !== 'replay' && (opts as { hud?: boolean }).hud === false;
}

export function timeoutFor(kind: CaptureKind, opts: AnyOptions): number {
  if (kind === 'replay') {
    const r = opts as ReplayOptions;
    return Math.round((r.before + r.after) * 1000) + REPLAY_EXTRA_TIMEOUT_MS;
  }
  if (kind === 'video') {
    const d = (opts as VideoOptions).duration;
    return Math.round((Number.isFinite(d) ? d : 10) * 1000) + VIDEO_EXTRA_TIMEOUT_MS;
  }
  return IMAGE_TIMEOUT_MS;
}

const TOKEN_RE = /^[0-9a-f]{32}$/;
const PATH_RE = /^\/[^/?#\s]{1,64}\/up\/[0-9a-f]{32}$/;
const UPLOAD_MODES: readonly string[] = ['http', 'latent', 'auto'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function clampNum(v: unknown, lo: number, hi: number, dflt: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : dflt;
}

export interface ParsedServerRequest {
  /** the server's request id, when it sent a usable one */
  id?: string;
  kind: CaptureKind;
  opts: AnyOptions;
  token: string;
  path: string;
  chunkBytes: number;
  latentBps: number;
  fragmentsPerSecond?: number;
  uploadMode: UploadMode;
  stream: boolean;
}

/** Validates a `fxshot:req` payload. Returns the token separately so failures can still be reported. */
export function parseServerRequest(raw: unknown): { ok: true; req: ParsedServerRequest } | { ok: false; token?: string } {
  if (!isRecord(raw)) return { ok: false };
  const up = raw.upload;
  if (!isRecord(up)) return { ok: false };
  const token = typeof up.token === 'string' && TOKEN_RE.test(up.token) ? up.token : undefined;
  if (!token) return { ok: false };
  if (raw.kind !== 'image' && raw.kind !== 'video' && raw.kind !== 'replay') return { ok: false, token };
  if (typeof up.path !== 'string' || !PATH_RE.test(up.path)) return { ok: false, token };
  if (typeof up.mode !== 'string' || !UPLOAD_MODES.includes(up.mode)) return { ok: false, token };
  const maxBytes = clampNum(up.maxBytes, 1, 1_073_741_824, 52_428_800);
  const kind: CaptureKind = raw.kind;
  const opts: AnyOptions =
    kind === 'image'
      ? normalizeImageOptions(raw.opts)
      : kind === 'replay'
        ? normalizeReplayOptions(raw.opts, 120, 30)
        : normalizeVideoOptions(raw.opts, {
          maxClipSeconds: 600,
          maxFps: 60,
          maxVideoHeight: 2160,
          maxVideoBytes: maxBytes,
          defaultDuration: 10,
          defaultFps: 30,
          defaultHeight: 1080,
          defaultMaxBytes: maxBytes,
        });
  return {
    ok: true,
    req: {
      ...(typeof raw.id === 'string' && SID_RE.test(raw.id) ? { id: raw.id } : {}),
      kind,
      opts,
      token,
      path: up.path,
      chunkBytes: clampNum(up.chunkBytes, 4096, 1_048_576, 819_200),
      latentBps: clampNum(up.latentBps, 8192, 8_388_608, 1_048_576),
      ...(up.fragmentsPerSecond !== undefined ? { fragmentsPerSecond: clampNum(up.fragmentsPerSecond, 10, 100_000, 120) } : {}),
      uploadMode: up.mode as UploadMode,
      stream: up.stream === true,
    },
  };
}

const LIVE_ACTIONS: readonly string[] = ['start', 'stop', 'key', 'params', 'bitrate', 'encoder', 'rtcWatch'];
const SID_RE = /^[0-9A-Za-z_-]{1,64}$/;

/** Validates ClientSettings from `fxshot:cfg`; null when malformed. Numbers are clamped like the server's clamps. */
export function parseClientSettings(raw: unknown): ClientSettings | null {
  if (!isRecord(raw)) return null;
  let replay: ReplaySettings | null = null;
  if (raw.replay !== null && raw.replay !== undefined) {
    const r = raw.replay;
    if (!isRecord(r)) return null;
    replay = {
      seconds: clampNum(r.seconds, 5, 120, 30),
      fps: clampNum(r.fps, 5, 30, 20),
      height: clampNum(r.height, 240, 1080, 540),
      bitrate: clampNum(r.bitrate, 0, 20_000_000, 0),
      keyframeSeconds: clampNum(r.keyframeSeconds, 1, 10, 1),
      maxAfterSeconds: clampNum(r.maxAfterSeconds, 0, 30, 10),
      hud: r.hud !== false,
    };
  }
  let watermark: ClientSettings['watermark'] = null;
  if (raw.watermark !== null && raw.watermark !== undefined) {
    if (!isWatermarkSpec(raw.watermark)) return null;
    watermark = raw.watermark;
  }
  return { replay, watermark, locale: typeof raw.locale === 'string' ? raw.locale.slice(0, 8) : 'en' };
}

const PEER_RE = /^\d{1,5}$/;

/** Validates a `fxshot:live` payload; null when malformed. */
export function parseLiveMessage(raw: unknown): { msg: NuiLiveMessage; bps: number | null } | null {
  if (!isRecord(raw)) return null;
  const action = raw.action;
  if (typeof action !== 'string' || !LIVE_ACTIONS.includes(action)) return null;
  if (typeof raw.sid !== 'string' || !SID_RE.test(raw.sid)) return null;
  const msg: NuiLiveMessage = { type: 'live', action: action as NuiLiveMessage['action'], sid: raw.sid };
  let bps: number | null = null;
  if (action === 'start') {
    const p = raw.params;
    if (!isRecord(p)) return null;
    bps = clampNum(p.bytesPerSecond, 8192, 8_388_608, LIVE_DEFAULT_BPS);
    const params: LiveParams = {
      fps: clampNum(p.fps, 1, 60, 15),
      height: clampNum(p.height, 144, 1080, 480),
      bitrate: clampNum(p.bitrate, 100_000, 8_000_000, 900_000),
      keyframeSeconds: clampNum(p.keyframeSeconds, 1, 10, 2),
      bytesPerSecond: bps,
    };
    if (p.fragmentsPerSecond !== undefined) params.fragmentsPerSecond = clampNum(p.fragmentsPerSecond, 10, 100_000, 120);
    msg.params = params;
    if (raw.relay === false) msg.relay = false;
  } else if (action === 'params') {
    const p = raw.params;
    if (!isRecord(p)) return null;
    const patch: NonNullable<NuiLiveMessage['patch']> = {};
    if (p.height !== undefined) {
      if (typeof p.height !== 'number' || !Number.isFinite(p.height)) return null;
      patch.height = clampNum(p.height, 144, 1080, 480);
    }
    if (p.fps !== undefined) {
      if (typeof p.fps !== 'number' || !Number.isFinite(p.fps)) return null;
      patch.fps = clampNum(p.fps, 1, 60, 15);
    }
    if (patch.height === undefined && patch.fps === undefined) return null;
    if (p.bitrate !== undefined) patch.bitrate = clampNum(p.bitrate, 50_000, 8_000_000, 900_000);
    if (p.bytesPerSecond !== undefined) bps = clampNum(p.bytesPerSecond, 8192, 8_388_608, LIVE_DEFAULT_BPS);
    msg.patch = patch;
  } else if (action === 'bitrate') {
    if (typeof raw.bitrate !== 'number' || !Number.isFinite(raw.bitrate)) return null;
    msg.bitrate = clampNum(raw.bitrate, 20_000, 8_000_000, 900_000);
  } else if (action === 'encoder') {
    if (typeof raw.on !== 'boolean') return null;
    msg.on = raw.on;
  } else if (action === 'rtcWatch') {
    const w = typeof raw.watcher === 'number' ? String(raw.watcher) : raw.watcher;
    if (typeof w !== 'string' || !PEER_RE.test(w)) return null;
    msg.watcher = w;
    msg.iceServers = parseIceServers(raw.iceServers ?? [], () => undefined) ?? [];
    msg.policy = isIcePolicy(raw.policy) ? raw.policy : 'all';
  }
  return { msg, bps };
}

export class CaptureController {
  private current: Active | null = null;
  private ready = false;
  private uaLogged = false;
  private settings: ClientSettings | null = null;
  /** `fragments`: the relay's budget on a limited server, `told`: what the NUI was told last */
  private live: { sid: string; bps: number; relay: boolean; fragments: number | null; told: number | null } | null = null;
  /** fragments per second for uploads while one runs on a limited server, else null */
  private uploadRate: number | null = null;
  private readonly queue: UploadQueue;
  caps: Capabilities | null = null;

  constructor(private readonly deps: ControllerDeps) {
    this.queue = new UploadQueue(
      (fn, ms) => deps.setTimeout(fn, ms),
      () => (this.uploadRate ?? 1) * (this.sharing() ? 0.5 : 1),
      () => this.uploadDone(),
    );
  }

  isBusy(): boolean {
    return this.current !== null;
  }

  /** Begins a capture. Never calls `req.onDone` synchronously on `busy`: the caller decides how to report it. */
  start(req: StartRequest): StartOutcome {
    if (this.current) return { ok: false, error: 'busy' };
    const id = this.deps.genId();
    const msg: NuiCaptureMessage = {
      type: 'capture',
      id,
      kind: req.kind,
      opts: req.opts,
      screen: this.deps.screen(),
      deliver: req.deliver,
    };
    const cur: Active = { id, req, hudOn: false, timer: null, failsafe: null, sent: false, leadDone: false, msg };
    this.current = cur;
    if (req.fragmentsPerSecond) {
      this.uploadRate = Math.min(req.fragmentsPerSecond, (req.latentBps ?? Infinity) / LATENT_FRAGMENT_BYTES);
      this.shareLive();
    }
    cur.timer = this.deps.setTimeout(() => this.finish(cur, { ok: false, error: 'timeout' }, true), timeoutFor(req.kind, req.opts));

    if (wantsHudHidden(req.kind, req.opts)) {
      cur.hudOn = true;
      this.deps.startHudHide();
      this.deps.waitFrames(HUD_LEAD_FRAMES, () => {
        cur.leadDone = true;
        this.send(cur);
      });
    } else {
      cur.leadDone = true;
      this.send(cur);
    }
    return { ok: true, id };
  }

  /**
   * 9.10.4 `fxshot:stop` `{ id }` from the server: ends the running server clip early (the NUI finishes the recording
   * and the clip is delivered as usual). Only the request the server named.
   */
  handleStop(raw: unknown): boolean {
    if (!isRecord(raw) || typeof raw.id !== 'string') return false;
    const cur = this.current;
    if (!cur || cur.req.serverId !== raw.id || cur.req.kind !== 'video') return false;
    if (cur.grabbed) this.deps.sendNui({ type: 'stop', id: cur.id });
    else cur.stopEarly = true; // the NUI has no recorder to stop yet
    return true;
  }

  /** Ask the NUI to end a start/stop recording early. */
  stop(): boolean {
    const cur = this.current;
    if (!cur || !cur.req.recording || !cur.sent) return false;
    this.deps.sendNui({ type: 'stop', id: cur.id });
    return true;
  }

  isRecording(): boolean {
    return !!this.current && !!this.current.req.recording;
  }

  /** Entry point of the `fxshot:req` net event. */
  handleServerRequest(raw: unknown): void {
    const parsed = parseServerRequest(raw);
    if (!parsed.ok) {
      this.deps.warn('ignoring malformed fxshot:req');
      if (parsed.token) this.deps.failServer(parsed.token, 'bad_request');
      return;
    }
    const r = parsed.req;
    // the NUI derives the clip's bitrate from this; on a limited server that must be the real (raw) rate
    const streamRate = r.fragmentsPerSecond ? Math.floor(r.latentBps * (3 / 4)) : r.latentBps;
    const out = this.start({
      kind: r.kind,
      opts: r.opts,
      latentBps: r.latentBps,
      ...(r.fragmentsPerSecond ? { fragmentsPerSecond: r.fragmentsPerSecond } : {}),
      ...(r.id ? { serverId: r.id } : {}),
      deliver: {
        mode: 'server',
        endpoint: `http://${this.deps.serverEndpoint()}${r.path}`,
        token: r.token,
        chunkBytes: r.chunkBytes,
        uploadMode: r.uploadMode,
        ...(r.stream && (r.kind === 'video' || r.kind === 'replay') ? { stream: true, latentBps: streamRate } : {}),
      },
      // failure reporting to the server happens in finish() for server deliveries
      onDone: () => {},
    });
    if (!out.ok) this.deps.failServer(r.token, out.error);
  }

  // ---- NUI callbacks ------------------------------------------------------------------------------------

  onReady(caps: Capabilities | undefined): void {
    this.ready = true;
    if (caps && typeof caps === 'object') {
      this.caps = caps;
      if (!this.uaLogged && typeof caps.cef === 'string') {
        this.uaLogged = true;
        this.deps.log?.(`NUI user agent: ${caps.cef.slice(0, 300)}`);
      }
    }
    // the NUI may have loaded after the settings arrived (or reloaded): it ignores identical settings
    if (this.settings) this.deps.sendNui({ type: 'config', settings: this.settings });
    const cur = this.current;
    if (cur) this.send(cur); // idempotent; waits for the HUD lead frames if they are still running
  }

  onGrabbed(body: NuiGrabbedBody): void {
    const cur = this.current;
    if (!cur || !body || body.id !== cur.id) return;
    if (cur.req.kind === 'image') this.releaseHud(cur);
    cur.grabbed = true;
    if (cur.stopEarly) {
      this.deps.setTimeout(() => {
        if (this.current === cur) this.deps.sendNui({ type: 'stop', id: cur.id });
      }, EARLY_STOP_MS);
    }
  }

  onChunk(body: NuiChunkBody): void {
    const cur = this.current;
    if (!cur || !body || body.id !== cur.id) return;
    const d = cur.req.deliver;
    if (d.mode !== 'server' || body.token !== d.token) return;
    if (typeof body.data !== 'string') return;
    this.upload(cur.req, body.data.length + (body.meta?.thumb?.length ?? 0), (bps) => this.deps.forwardChunk(bps, body));
  }

  /** DESIGN 4.6: one recorded piece of a streamed clip. */
  onSPiece(body: NuiSPieceBody): void {
    const cur = this.current;
    if (!cur || !body || body.id !== cur.id) return;
    const d = cur.req.deliver;
    if (d.mode !== 'server' || body.token !== d.token) return;
    if (typeof body.data !== 'string' || typeof body.seq !== 'number' || !Number.isInteger(body.seq)) return;
    if (typeof body.offset !== 'number' || !Number.isInteger(body.offset) || body.offset < 0) return;
    this.upload(cur.req, body.data.length, (bps) => this.deps.forwardSPiece(bps, d.token, body.seq, body.offset, body.data));
  }

  private upload(req: StartRequest, chars: number, send: (bps: number) => void): void {
    if (this.uploadRate === null) send(req.latentBps ?? 1_048_576);
    else this.queue.push(chars, send);
  }

  /** Whether the live relay and an upload have to share the fragment budget. */
  private sharing(): boolean {
    return this.uploadRate !== null && !!this.live?.relay && !!this.live.fragments;
  }

  /** Tells the NUI's live sender which part of the budget it has now. */
  private shareLive(): void {
    const l = this.live;
    if (!l?.fragments) return;
    const now = this.sharing() ? Math.floor(l.fragments / 2) : l.fragments;
    if (now === l.told) return;
    l.told = now;
    this.deps.sendNui({ type: 'live', action: 'budget', sid: l.sid, fragmentsPerSecond: now });
  }

  /** The upload is over when the capture finished and every piece had its time. */
  private uploadDone(): void {
    if (this.queue.busy || this.current?.req.fragmentsPerSecond) return;
    this.uploadRate = null;
    this.shareLive();
  }

  /** 9.3 `fxshot:cfg`: remember the settings and hand them to the NUI (now if it is ready, else at onReady). */
  handleConfig(raw: unknown): void {
    const s = parseClientSettings(raw);
    if (!s) {
      this.deps.warn('ignoring malformed fxshot:cfg');
      return;
    }
    this.settings = s;
    if (this.ready) this.deps.sendNui({ type: 'config', settings: s });
  }

  /** 9.4 `fxshot:live` from the server: forwarded to the NUI's live encoder. */
  handleLive(raw: unknown): void {
    const p = parseLiveMessage(raw);
    if (!p) {
      this.deps.warn('ignoring malformed fxshot:live');
      return;
    }
    if (p.msg.action === 'start') {
      const fragments = p.msg.params?.fragmentsPerSecond ?? null;
      this.live = { sid: p.msg.sid, bps: p.bps ?? LIVE_DEFAULT_BPS, relay: p.msg.relay !== false, fragments, told: fragments };
    }
    else if (p.msg.action === 'stop' && this.live?.sid === p.msg.sid) this.live = null;
    else if (this.live?.sid !== p.msg.sid) return; // unknown session
    else if (p.bps !== null) this.live.bps = p.bps;
    if (p.msg.action === 'encoder' && this.live) this.live.relay = p.msg.on === true;
    this.deps.sendNui(p.msg);
    this.shareLive();
  }

  /** 9.10.1 `fxshot:rtc` for the player role: signaling from a watching admin, handed to the NUI's RTC sender. */
  handleRtc(sid: unknown, peer: unknown, raw: unknown): void {
    if (typeof sid !== 'string' || this.live?.sid !== sid) return;
    const p = typeof peer === 'number' ? String(peer) : peer;
    if (typeof p !== 'string' || !PEER_RE.test(p)) return;
    const msg = parseSignal(raw, 'watcher');
    if (!msg) return;
    const out: NuiRtcMessage = { type: 'rtc', sid, peer: p, msg };
    this.deps.sendNui(out);
  }

  /**
   * NUI -> server signaling (`fxshot_rtc` callback, from the player's sender and from the admin panel alike). The
   * shape is checked here; the server checks the pairing and the budget.
   */
  onRtcOut(body: unknown): void {
    if (!isRecord(body) || typeof body.sid !== 'string' || !SID_RE.test(body.sid)) return;
    const peer = typeof body.peer === 'number' ? String(body.peer) : body.peer;
    if (typeof peer !== 'string' || !PEER_RE.test(peer)) return;
    if (body.role !== 'player' && body.role !== 'watcher') return;
    const msg = parseSignal(body.msg, body.role);
    if (!msg) return;
    this.deps.forwardRtc(body.sid, peer, msg, body.role);
  }

  /** 9.4 NUI -> client: one encoded live frame; forwarded to the server for the active session only. */
  onLive(f: LiveFrame): void {
    const l = this.live;
    if (!l || !f || typeof f !== 'object' || f.sid !== l.sid) return;
    if (typeof f.data !== 'string' || f.data.length === 0 || typeof f.key !== 'boolean') return;
    if (!Number.isInteger(f.seq) || f.seq < 0 || typeof f.ts !== 'number' || !Number.isFinite(f.ts)) return;
    if (typeof f.codec !== 'string' || !Number.isInteger(f.width) || !Number.isInteger(f.height)) return;
    const frame: LiveFrame = { sid: f.sid, seq: f.seq, key: f.key, ts: f.ts, codec: f.codec, width: f.width, height: f.height, data: f.data };
    // Always latent: a client is dropped above 128 KiB/s of normal events and loses events above 50 per second.
    this.deps.forwardLiveFrame(frame, l.bps);
  }

  /** DESIGN 4.6: end marker of a streamed clip. */
  onSEnd(body: NuiSendBody): void {
    const cur = this.current;
    if (!cur || !body || body.id !== cur.id) return;
    const d = cur.req.deliver;
    if (d.mode !== 'server' || body.token !== d.token) return;
    if (typeof body.pieces !== 'number' || !Number.isInteger(body.pieces) || typeof body.size !== 'number' || !Number.isInteger(body.size)) return;
    if (typeof body.mime !== 'string' || typeof body.meta !== 'object' || body.meta === null) return;
    this.deps.forwardSEnd(d.token, body.pieces, body.size, body.mime, body.meta);
  }

  onResult(body: NuiResultBody): void {
    const cur = this.current;
    if (!cur || !body || body.id !== cur.id) return;
    if (body.ok) {
      this.finish(cur, { ok: true, data: body.data, response: body.response, meta: body.meta }, false);
    } else {
      this.finish(cur, { ok: false, error: toErrorCode(body.error), meta: body.meta }, false);
    }
  }

  // ---- internals ----------------------------------------------------------------------------------------

  private send(cur: Active): void {
    if (this.current !== cur || cur.sent || !cur.leadDone) return;
    if (!this.ready) return; // onReady() flushes
    cur.sent = true;
    this.deps.sendNui(cur.msg);
    if (cur.hudOn && cur.req.kind === 'image') {
      cur.failsafe = this.deps.setTimeout(() => this.releaseHud(cur), HUD_FAILSAFE_MS);
    }
  }

  private releaseHud(cur: Active): void {
    if (cur.failsafe !== null) {
      this.deps.clearTimeout(cur.failsafe);
      cur.failsafe = null;
    }
    if (cur.hudOn) {
      cur.hudOn = false;
      this.deps.stopHudHide();
    }
  }

  private finish(cur: Active, result: ClientResult, tellNui: boolean): void {
    if (this.current !== cur) return;
    this.current = null;
    if (cur.timer !== null) this.deps.clearTimeout(cur.timer);
    this.releaseHud(cur);
    if (tellNui && cur.sent) this.deps.sendNui({ type: 'stop', id: cur.id });
    const d = cur.req.deliver;
    if (!result.ok && d.mode === 'server') {
      this.queue.clear();
      this.deps.failServer(d.token, result.error ?? 'capture_failed');
    }
    if (this.uploadRate !== null) this.uploadDone();
    try {
      cur.req.onDone(result);
    } catch (e) {
      this.deps.warn('callback error: ' + String(e));
    }
  }
}
