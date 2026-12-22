import type { ErrorCode } from './errors';
import type { IceServer, IceTransportPolicy } from './ice';
import type { LiveParamsPatch } from './liveparams';
import type { ImageOptions, ReplayOptions, VideoOptions } from './options';
import type { Signal } from './signaling';

/** 'replay' = the last N seconds from the player's replay buffer (DESIGN 9.3), delivered like a streamed clip. */
export type CaptureKind = 'image' | 'video' | 'replay';
export type AnyOptions = ImageOptions | VideoOptions | ReplayOptions;
export type UploadMode = 'http' | 'latent' | 'auto';

/** 4.1 Server -> client net event `fxshot:req` */
export interface ServerRequest {
  id: string;
  kind: CaptureKind;
  opts: AnyOptions;
  upload: {
    mode: UploadMode;
    /** `/${resource}/up/${token}` */
    path: string;
    token: string;
    chunkBytes: number;
    latentBps: number;
    /** latent fragments per second the player may send (relaylimit.ts); absent = unlimited */
    fragmentsPerSecond?: number;
    maxBytes: number;
    /** true for video and replay: the clip streams to the server while recording (DESIGN 4.6) */
    stream: boolean;
  };
}

/** 4.1 Client -> server `fxshot:fail` args */
export interface ClientFail {
  token: string;
  errorCode: ErrorCode;
}

export type DeliverCallback = { mode: 'callback' };
export type DeliverUrl = { mode: 'url'; url: string; field: string; headers: Record<string, string> };
export type DeliverServer = {
  mode: 'server';
  /** `http://${GetCurrentServerEndpoint()}${path}` */
  endpoint: string;
  token: string;
  chunkBytes: number;
  uploadMode: UploadMode;
  /** video: stream pieces over latent events while recording (DESIGN 4.6) */
  stream?: boolean;
  latentBps?: number;
};
export type Deliver = DeliverCallback | DeliverUrl | DeliverServer;

/** 4.2 Client -> NUI (SendNuiMessage) */
export interface NuiCaptureMessage {
  type: 'capture';
  id: string;
  kind: CaptureKind;
  opts: AnyOptions;
  screen: { width: number; height: number };
  deliver: Deliver;
}
export interface NuiStopMessage {
  type: 'stop';
  id: string;
}
/** 9.1 settings the server pushes to every client (`fxshot:cfg`), forwarded to the NUI as is. */
export interface ClientSettings {
  replay: ReplaySettings | null;
  watermark: WatermarkSpec | null;
  locale: string;
}
export interface NuiConfigMessage {
  type: 'config';
  settings: ClientSettings;
}
/** 9.4 / 9.10 live view, player side. */
export interface NuiLiveMessage {
  type: 'live';
  action: 'start' | 'stop' | 'key' | 'params' | 'bitrate' | 'encoder' | 'rtcWatch' | 'budget';
  sid: string;
  /** `budget` (client -> NUI only): fragments per second the relay may use now; an upload takes the other half */
  fragmentsPerSecond?: number;
  /** start only */
  params?: LiveParams;
  /** start only: false when no relay watcher exists yet (the WebCodecs encoder stays off); absent = true */
  relay?: boolean;
  /** `params`: new size / frame rate of the live canvas, and the bitrate ceiling that goes with it */
  patch?: LiveParamsPatch & { bitrate?: number };
  /** `bitrate`: new relay encoder bitrate */
  bitrate?: number;
  /** `encoder`: relay watchers exist (true) or the last one left (false) */
  on?: boolean;
  /** `rtcWatch`: the admin (server id) the player should open a peer connection to */
  watcher?: string;
  iceServers?: IceServer[];
  policy?: IceTransportPolicy;
}
/** 9.10.1 signaling message for the player's NUI (the admin's NUI gets it as a panel `rtc` event). */
export interface NuiRtcMessage {
  type: 'rtc';
  sid: string;
  /** server id of the other side (the watcher) */
  peer: string;
  msg: Signal;
}
/** 9.6 panel side (admin's NUI): any message for the panel UI. */
export interface NuiPanelMessage {
  type: 'panel';
  ev: string;
  data: unknown;
}
export type NuiMessage = NuiCaptureMessage | NuiStopMessage | NuiConfigMessage | NuiLiveMessage | NuiRtcMessage | NuiPanelMessage;

/** 9.3 replay buffer settings (from config.replay). */
export interface ReplaySettings {
  seconds: number;
  fps: number;
  height: number;
  /** bits per second; 0 = derive from size (0.12 bits/pixel/frame) */
  bitrate: number;
  keyframeSeconds: number;
  maxAfterSeconds: number;
  hud: boolean;
}
/** 9.5 watermark. `text` may still contain `{time}` and `{date}`, which the NUI fills in per frame (local time). */
export interface WatermarkSpec {
  text: string;
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  opacity: number;
  /** text height as a fraction of the output height, e.g. 0.022 */
  size: number;
}
/** 9.4 live view encoder parameters. */
export interface LiveParams {
  fps: number;
  height: number;
  bitrate: number;
  keyframeSeconds: number;
  /** latent send rate for frames over 12000 base64 chars (the server's live.bytesPerSecond); default 262144 */
  bytesPerSecond?: number;
  /** hard limit on latent fragments per second (relaylimit.ts); absent = unlimited */
  fragmentsPerSecond?: number;
}
/** 9.4 one encoded live frame. NUI -> client -> server -> watching admins -> admin NUI. */
export interface LiveFrame {
  sid: string;
  seq: number;
  key: boolean;
  /** microseconds since the live session started */
  ts: number;
  codec: string;
  width: number;
  height: number;
  /** base64 */
  data: string;
}

/** 4.3 NUI -> client callbacks */
export interface Capabilities {
  webgl2: boolean;
  bindPath: 'new' | 'legacy' | null;
  imageMimes: string[];
  videoMimes: string[];
  cef: string;
  /** VideoEncoder/VideoFrame exist (9.3 replay, 9.4 live) */
  webcodecs: boolean;
  /** codec families `VideoEncoder.isConfigSupported` accepted: 'vp8' and/or 'vp9' */
  liveCodecs: string[];
}
export interface NuiReadyBody {
  caps: Capabilities;
}
export interface NuiGrabbedBody {
  id: string;
}
export interface NuiChunkBody {
  id: string;
  token: string;
  index: number;
  total: number;
  size: number;
  mime: string;
  /** base64 */
  data: string;
  /** capture info for the server's fxshot:captured / Discord embed */
  meta?: LatentMeta;
}
export interface LatentMeta {
  width: number;
  height: number;
  durationMs?: number;
  blank: boolean;
  placeholder: boolean;
  hash: string;
  /** 9.2 base64 JPEG thumbnail, at most 320 px wide and THUMB_MAX_B64 characters */
  thumb?: string;
}
export const THUMB_MAX_B64 = 65536;
export interface CaptureMeta {
  width: number;
  height: number;
  mime: string;
  bytes: number;
  durationMs?: number;
  blank: boolean;
  placeholder: boolean;
  hash: string;
  truncated?: boolean;
  thumb?: string;
}
export interface NuiResultBody {
  id: string;
  ok: boolean;
  error?: ErrorCode;
  /** data URI, callback mode */
  data?: string;
  /** response text, url/server mode */
  response?: string;
  meta?: CaptureMeta;
}
/** 4.6 streamed clips: one piece (<= 262144 raw bytes), seq counts from 0 in recording order. */
export interface NuiSPieceBody {
  id: string;
  token: string;
  seq: number;
  /** 9.2 byte offset of this piece in the file (the server writes pieces straight to disk) */
  offset: number;
  /** base64 */
  data: string;
}
export interface StreamMeta {
  width: number;
  height: number;
  durationMs: number;
  blank: boolean;
  placeholder: boolean;
  hash: string;
  truncated?: boolean;
  /** 9.2 base64 JPEG thumbnail of the first frame */
  thumb?: string;
  /** 'vp8' | 'vp9' */
  codec?: string;
}
/** 4.6 end marker, sent once after the recorder stopped. */
export interface NuiSendBody {
  id: string;
  token: string;
  pieces: number;
  size: number;
  mime: string;
  meta: StreamMeta;
}
export type NuiCallbackName =
  | 'fxshot_ready'
  | 'fxshot_grabbed'
  | 'fxshot_chunk'
  | 'fxshot_spiece'
  | 'fxshot_send'
  | 'fxshot_result'
  | 'fxshot_live'
  | 'fxshot_rtc'
  | 'fxshot_panel';

/** 4.4 HTTP chunk upload */
export interface ChunkQuery {
  i: number;
  n: number;
  size: number;
  mime: string;
}
export type ChunkResponse =
  | { ok: true; done: false }
  | { ok: true; done: true; result: unknown }
  | { ok: false; error: ErrorCode | string };

/** 4.5 Latent fallback: args of `fxshot:chunk` after the event name. */
export type LatentChunkArgs = [token: string, index: number, total: number, size: number, mime: string, data: string, meta?: LatentMeta];

/** 4.6 `fxshot:spiece` args after the event name. */
export type StreamPieceArgs = [token: string, seq: number, offset: number, data: string];
/** 4.6 `fxshot:send` args after the event name. */
export type StreamEndArgs = [token: string, pieces: number, size: number, mime: string, meta: StreamMeta];
