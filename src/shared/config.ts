import { isIcePolicy, parseIceServers } from './ice';
import type { IceServer, IceTransportPolicy } from './ice';
import { isLiveTransport } from './livetransport';
import type { LiveTransport } from './livetransport';
import type { Limits } from './options';
import { parseImageQuality, parseVideoQuality } from './options';
import { parseSizeValue } from './size';

export type UploadModeCfg = 'http' | 'latent' | 'auto';

export interface DiscordTarget {
  type: 'discord';
  webhook: string;
  maxBytes: number;
  /** 9.7 name of an s3 target: files above maxBytes go there and the embed carries the link. */
  overflow?: string;
}
export interface HttpTarget {
  type: 'http';
  url: string;
  field: string;
  headers: Record<string, string>;
  maxBytes: number;
}
/** 9.7 S3 compatible storage (AWS S3, Cloudflare R2, MinIO), path-style single PUT signed with SigV4. */
export interface S3Target {
  type: 's3';
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** '' or ends with '/' */
  prefix: string;
  /** '' or without trailing '/' */
  publicBaseUrl: string;
  presignSeconds: number;
  maxBytes: number;
}
export type TargetConfig = DiscordTarget | HttpTarget | S3Target;

export type WatermarkPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface Config {
  saveDir: string;
  compatFileNameRoot: string;
  maxImageBytes: number;
  maxVideoBytes: number;
  maxClipSeconds: number;
  maxFps: number;
  maxVideoHeight: number;
  /** quality: 0..1 on the video scale (config accepts low/medium/high/max too). */
  defaultClip: { duration: number; fps: number; height: number; maxBytes: number | 'auto'; quality: number };
  /** Image format for fxshot's own API and /fxshot when the caller does not set one (compat exports keep jpg 0.92). */
  defaultImage: { encoding: 'png' | 'jpg' | 'webp'; quality: number };
  requestTimeoutSeconds: number;
  rateLimit: { imagesPerMinute: number; clipsPerMinute: number; maxPendingGlobal: number };
  upload: { mode: UploadModeCfg; chunkBytes: number; latentBytesPerSecond: number };
  targets: Record<string, TargetConfig>;
  commands: { enabled: boolean; screenshot: string; clip: string; replay: string; verify: string; defaultTarget: string };
  compat: { aliasScreenshotBasicExports: boolean };
  /** 9.1 (v0.2) */
  locale: 'en' | 'tr';
  retention: { days: number; maxTotalBytes: number; keepFlagged: boolean; /** the panel warns above this; 0 = never */ warnTotalBytes: number };
  signing: { enabled: boolean };
  thumbnails: boolean;
  watermark: { enabled: boolean; text: string; position: WatermarkPosition; opacity: number; size: number };
  replay: {
    enabled: boolean;
    seconds: number;
    fps: number;
    height: number;
    bitrate: number;
    keyframeSeconds: number;
    maxAfterSeconds: number;
    hud: boolean;
  };
  live: {
    enabled: boolean;
    fps: number;
    height: number;
    bitrate: number;
    keyframeSeconds: number;
    maxSessions: number;
    maxMinutes: number;
    bytesPerSecond: number;
    notifyPlayer: boolean;
    /** 9.10 `relay` | `webrtc` | `auto` */
    transport: LiveTransport;
    iceServers: IceServer[];
    iceTransportPolicy: IceTransportPolicy;
    rtcTimeoutSeconds: number;
    maxHeight: number;
    maxFps: number;
    minBitrate: number;
    /** ceiling for the per-quality bitrate (`bitrate` is the rate at 480p, up to 30 fps) */
    maxBitrate: number;
    maxWatchPerAdmin: number;
  };
  panel: { enabled: boolean; command: string; pageSize: number; mediaBytesPerSecond: number; targets: string[]; accent: string };
  report: { enabled: boolean; command: string; targets: string[]; replaySeconds: number; screenshot: boolean; cooldownSeconds: number; /** star the captures, so nothing deletes them automatically */ flag: boolean };
}

export const DEFAULT_CONFIG: Config = {
  saveDir: 'captures',
  compatFileNameRoot: 'captures',
  maxImageBytes: 15728640,
  maxVideoBytes: 52428800,
  maxClipSeconds: 30,
  maxFps: 60,
  maxVideoHeight: 1080,
  defaultClip: { duration: 10, fps: 30, height: 1080, maxBytes: 'auto', quality: 0.75 },
  defaultImage: { encoding: 'png', quality: 0.92 },
  requestTimeoutSeconds: 20,
  rateLimit: { imagesPerMinute: 6, clipsPerMinute: 2, maxPendingGlobal: 32 },
  upload: { mode: 'auto', chunkBytes: 819200, latentBytesPerSecond: 1048576 },
  targets: {
    reports: { type: 'discord', webhook: 'convar:fxshot_webhook_reports', maxBytes: 20971520 },
    archive: { type: 'http', url: 'convar:fxshot_http_archive', field: 'file', headers: {}, maxBytes: 52428800 },
  },
  commands: { enabled: true, screenshot: 'fxshot', clip: 'fxclip', replay: 'fxreplay', verify: 'fxverify', defaultTarget: 'disk' },
  compat: { aliasScreenshotBasicExports: true },
  locale: 'en',
  retention: { days: 30, maxTotalBytes: 20 * 1024 ** 3, keepFlagged: true, warnTotalBytes: 10 * 1024 ** 3 },
  signing: { enabled: true },
  thumbnails: true,
  watermark: { enabled: false, text: '{server} | {date} {time} | #{id} {name}', position: 'bottom-right', opacity: 0.7, size: 0.022 },
  replay: { enabled: false, seconds: 30, fps: 20, height: 540, bitrate: 0, keyframeSeconds: 1, maxAfterSeconds: 10, hud: true },
  live: {
    enabled: true,
    fps: 15,
    height: 480,
    bitrate: 900000,
    keyframeSeconds: 2,
    maxSessions: 4,
    maxMinutes: 15,
    bytesPerSecond: 262144,
    notifyPlayer: false,
    transport: 'relay',
    iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
    iceTransportPolicy: 'all',
    rtcTimeoutSeconds: 6,
    maxHeight: 1080,
    maxFps: 60,
    minBitrate: 150000,
    maxBitrate: 6000000,
    maxWatchPerAdmin: 4,
  },
  panel: { enabled: true, command: 'fxpanel', pageSize: 24, mediaBytesPerSecond: 4194304, targets: ['disk'], accent: '#228be6' },
  report: { enabled: false, command: 'report', targets: ['reports'], replaySeconds: 30, screenshot: true, cooldownSeconds: 120, flag: true },
};

export const WATERMARK_POSITIONS: readonly WatermarkPosition[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Recursively replaces `convar:<name>` strings. */
function resolveConvars(v: unknown, getConvar: (name: string) => string): unknown {
  if (typeof v === 'string') {
    return v.startsWith('convar:') ? getConvar(v.slice(7).trim()) ?? '' : v;
  }
  if (Array.isArray(v)) return v.map((x) => resolveConvars(x, getConvar));
  if (isRec(v)) {
    const out: Rec = {};
    for (const k of Object.keys(v)) out[k] = resolveConvars(v[k], getConvar);
    return out;
  }
  return v;
}

export function mergeConfig(raw: unknown, getConvar: (name: string, def?: string) => string): { config: Config; warnings: string[] } {
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);
  const gc = (name: string) => getConvar(name, '');
  let src: Rec = {};
  if (raw === undefined || raw === null) {
    // use defaults silently
  } else if (isRec(raw)) {
    src = resolveConvars(raw, gc) as Rec;
  } else {
    warn('config is not an object; using defaults');
  }

  const section = (key: string): Rec => {
    const v = src[key];
    if (v === undefined) return {};
    if (!isRec(v)) {
      warn(`${key}: expected an object, using defaults`);
      return {};
    }
    return v;
  };

  const num = (o: Rec, path: string, key: string, def: number, min: number, max: number): number => {
    const v = o[key];
    if (v === undefined) return Math.min(max, Math.max(min, def));
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      warn(`${path}: expected a number, using ${def}`);
      return Math.min(max, Math.max(min, def));
    }
    const n = Math.floor(v);
    const c = Math.min(max, Math.max(min, n));
    if (c !== v) warn(`${path}: ${v} adjusted to ${c}`);
    return c;
  };
  const str = (o: Rec, path: string, key: string, def: string, pattern?: RegExp): string => {
    const v = o[key];
    if (v === undefined) return def;
    if (typeof v !== 'string' || v.trim() === '' || (pattern && !pattern.test(v))) {
      warn(`${path}: invalid value, using "${def}"`);
      return def;
    }
    return v;
  };
  const bool = (o: Rec, path: string, key: string, def: boolean): boolean => {
    const v = o[key];
    if (v === undefined) return def;
    if (typeof v !== 'boolean') {
      warn(`${path}: expected true/false, using ${def}`);
      return def;
    }
    return v;
  };

  /** Like num() but keeps fractions. */
  const flt = (o: Rec, path: string, key: string, def: number, min: number, max: number): number => {
    const v = o[key];
    if (v === undefined) return def;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      warn(`${path}: expected a number, using ${def}`);
      return def;
    }
    const c = Math.min(max, Math.max(min, v));
    if (c !== v) warn(`${path}: ${v} adjusted to ${c}`);
    return c;
  };
  /** Byte size: a number, a plain digit string or a size string such as "20gb". */
  const sizeVal = (o: Rec, path: string, key: string, def: number, min: number, max: number): number => {
    const v = o[key];
    if (v === undefined) return def;
    const n = parseSizeValue(v);
    if (n === null) {
      warn(`${path}: expected a size such as 20gb, using ${def}`);
      return def;
    }
    const c = n === 0 && min === 0 ? 0 : Math.min(max, Math.max(min, n));
    if (c !== n) warn(`${path}: ${n} adjusted to ${c}`);
    return c;
  };
  const strList = (o: Rec, path: string, key: string, def: string[]): string[] => {
    const v = o[key];
    if (v === undefined) return [...def];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || x.trim() === '')) {
      warn(`${path}: expected a list of names, using ${JSON.stringify(def)}`);
      return [...def];
    }
    return [...new Set((v as string[]).map((x) => x.trim()))];
  };

  const D = DEFAULT_CONFIG;
  const cfg: Config = {
    saveDir: str(src, 'saveDir', 'saveDir', D.saveDir),
    compatFileNameRoot: str(src, 'compatFileNameRoot', 'compatFileNameRoot', D.compatFileNameRoot),
    maxImageBytes: num(src, 'maxImageBytes', 'maxImageBytes', D.maxImageBytes, 65536, 104857600),
    maxVideoBytes: num(src, 'maxVideoBytes', 'maxVideoBytes', D.maxVideoBytes, 65536, 1073741824),
    maxClipSeconds: num(src, 'maxClipSeconds', 'maxClipSeconds', D.maxClipSeconds, 1, 600),
    maxFps: num(src, 'maxFps', 'maxFps', D.maxFps, 5, 60),
    maxVideoHeight: num(src, 'maxVideoHeight', 'maxVideoHeight', D.maxVideoHeight, 144, 2160),
    requestTimeoutSeconds: num(src, 'requestTimeoutSeconds', 'requestTimeoutSeconds', D.requestTimeoutSeconds, 5, 300),
    defaultClip: { ...D.defaultClip },
    defaultImage: { ...D.defaultImage },
    rateLimit: { ...D.rateLimit },
    upload: { ...D.upload },
    targets: {},
    commands: { ...D.commands },
    compat: { ...D.compat },
    locale: D.locale,
    retention: { ...D.retention },
    signing: { ...D.signing },
    thumbnails: D.thumbnails,
    watermark: { ...D.watermark },
    replay: { ...D.replay },
    live: { ...D.live, iceServers: D.live.iceServers.map((x) => ({ ...x })) },
    panel: { ...D.panel, targets: [...D.panel.targets] },
    report: { ...D.report, targets: [...D.report.targets] },
  };

  const dc = section('defaultClip');
  cfg.defaultClip = {
    duration: num(dc, 'defaultClip.duration', 'duration', D.defaultClip.duration, 1, cfg.maxClipSeconds),
    fps: num(dc, 'defaultClip.fps', 'fps', D.defaultClip.fps, 1, cfg.maxFps),
    height: num(dc, 'defaultClip.height', 'height', D.defaultClip.height, 72, cfg.maxVideoHeight),
    maxBytes:
      dc.maxBytes === undefined || (typeof dc.maxBytes === 'string' && dc.maxBytes.trim().toLowerCase() === 'auto')
        ? 'auto'
        : num(dc, 'defaultClip.maxBytes', 'maxBytes', 18874368, 65536, cfg.maxVideoBytes),
    quality: D.defaultClip.quality,
  };
  if (dc.quality !== undefined) {
    const q = parseVideoQuality(dc.quality);
    if (q === undefined) warn(`defaultClip.quality: expected low, medium, high, max or 0..1, using high`);
    else cfg.defaultClip.quality = q;
  }

  const di = section('defaultImage');
  const enc = di.encoding === undefined ? D.defaultImage.encoding : String(di.encoding).trim().toLowerCase();
  if (enc !== 'png' && enc !== 'jpg' && enc !== 'webp') warn(`defaultImage.encoding: expected png, jpg or webp, using ${D.defaultImage.encoding}`);
  cfg.defaultImage = {
    encoding: enc === 'png' || enc === 'jpg' || enc === 'webp' ? enc : D.defaultImage.encoding,
    quality: (() => {
      if (di.quality === undefined) return D.defaultImage.quality;
      const q = parseImageQuality(di.quality);
      if (q === undefined) {
        warn(`defaultImage.quality: expected low, medium, high, max or 0..1, using ${D.defaultImage.quality}`);
        return D.defaultImage.quality;
      }
      return q;
    })(),
  };

  const rl = section('rateLimit');
  cfg.rateLimit = {
    imagesPerMinute: num(rl, 'rateLimit.imagesPerMinute', 'imagesPerMinute', D.rateLimit.imagesPerMinute, 1, 600),
    clipsPerMinute: num(rl, 'rateLimit.clipsPerMinute', 'clipsPerMinute', D.rateLimit.clipsPerMinute, 1, 600),
    maxPendingGlobal: num(rl, 'rateLimit.maxPendingGlobal', 'maxPendingGlobal', D.rateLimit.maxPendingGlobal, 1, 1024),
  };

  const up = section('upload');
  let mode = D.upload.mode;
  if (up.mode !== undefined) {
    if (up.mode === 'http' || up.mode === 'latent' || up.mode === 'auto') mode = up.mode;
    else warn(`upload.mode: invalid value, using "${mode}"`);
  }
  cfg.upload = {
    mode,
    chunkBytes: num(up, 'upload.chunkBytes', 'chunkBytes', D.upload.chunkBytes, 16384, 4194304),
    latentBytesPerSecond: num(up, 'upload.latentBytesPerSecond', 'latentBytesPerSecond', D.upload.latentBytesPerSecond, 16384, 33554432),
  };

  const cm = section('commands');
  const nameRe = /^[A-Za-z0-9_:-]{1,32}$/;
  cfg.commands = {
    enabled: bool(cm, 'commands.enabled', 'enabled', D.commands.enabled),
    screenshot: str(cm, 'commands.screenshot', 'screenshot', D.commands.screenshot, nameRe),
    clip: str(cm, 'commands.clip', 'clip', D.commands.clip, nameRe),
    replay: str(cm, 'commands.replay', 'replay', D.commands.replay, nameRe),
    verify: str(cm, 'commands.verify', 'verify', D.commands.verify, nameRe),
    defaultTarget: str(cm, 'commands.defaultTarget', 'defaultTarget', D.commands.defaultTarget),
  };

  const cp = section('compat');
  cfg.compat = { aliasScreenshotBasicExports: bool(cp, 'compat.aliasScreenshotBasicExports', 'aliasScreenshotBasicExports', true) };


  // --- v0.2 (DESIGN 9.1) ---
  if (src.locale !== undefined) {
    const l = typeof src.locale === 'string' ? src.locale.trim().toLowerCase() : '';
    if (l === 'en' || l === 'tr') cfg.locale = l;
    else warn(`locale: expected "en" or "tr", using "${D.locale}"`);
  }
  const rt = section('retention');
  cfg.retention = {
    days: num(rt, 'retention.days', 'days', D.retention.days, 0, 3650),
    maxTotalBytes: sizeVal(rt, 'retention.maxTotalBytes', 'maxTotalBytes', D.retention.maxTotalBytes, 0, 1024 ** 5),
    keepFlagged: bool(rt, 'retention.keepFlagged', 'keepFlagged', D.retention.keepFlagged),
    warnTotalBytes: sizeVal(rt, 'retention.warnTotalBytes', 'warnTotalBytes', D.retention.warnTotalBytes, 0, 1024 ** 5),
  };
  cfg.signing = { enabled: bool(section('signing'), 'signing.enabled', 'enabled', D.signing.enabled) };
  cfg.thumbnails = bool(src, 'thumbnails', 'thumbnails', D.thumbnails);

  const wm = section('watermark');
  let wmPos: WatermarkPosition = D.watermark.position;
  if (wm.position !== undefined) {
    if (typeof wm.position === 'string' && (WATERMARK_POSITIONS as readonly string[]).includes(wm.position)) wmPos = wm.position as WatermarkPosition;
    else warn(`watermark.position: expected top-left, top-right, bottom-left or bottom-right, using "${wmPos}"`);
  }
  let wmText = str(wm, 'watermark.text', 'text', D.watermark.text);
  if (Array.from(wmText).length > 200) {
    warn('watermark.text: longer than 200 characters, shortened');
    wmText = Array.from(wmText).slice(0, 200).join('');
  }
  cfg.watermark = {
    enabled: bool(wm, 'watermark.enabled', 'enabled', D.watermark.enabled),
    text: wmText,
    position: wmPos,
    opacity: flt(wm, 'watermark.opacity', 'opacity', D.watermark.opacity, 0, 1),
    size: flt(wm, 'watermark.size', 'size', D.watermark.size, 0.005, 0.2),
  };

  const rp = section('replay');
  cfg.replay = {
    enabled: bool(rp, 'replay.enabled', 'enabled', D.replay.enabled),
    seconds: num(rp, 'replay.seconds', 'seconds', D.replay.seconds, 5, 120),
    fps: num(rp, 'replay.fps', 'fps', D.replay.fps, 5, 30),
    height: num(rp, 'replay.height', 'height', D.replay.height, 240, 1080),
    bitrate: num(rp, 'replay.bitrate', 'bitrate', D.replay.bitrate, 0, 50_000_000),
    keyframeSeconds: num(rp, 'replay.keyframeSeconds', 'keyframeSeconds', D.replay.keyframeSeconds, 1, 10),
    maxAfterSeconds: num(rp, 'replay.maxAfterSeconds', 'maxAfterSeconds', D.replay.maxAfterSeconds, 0, 30),
    hud: bool(rp, 'replay.hud', 'hud', D.replay.hud),
  };
  if (cfg.replay.bitrate > 0 && cfg.replay.bitrate < 100_000) {
    warn('replay.bitrate: below 100000, adjusted to 100000');
    cfg.replay.bitrate = 100_000;
  }

  const lv = section('live');
  const liveMaxHeight = num(lv, 'live.maxHeight', 'maxHeight', D.live.maxHeight, 144, 1080);
  const liveMaxFps = num(lv, 'live.maxFps', 'maxFps', D.live.maxFps, 1, 60);
  const liveBitrate = num(lv, 'live.bitrate', 'bitrate', D.live.bitrate, 100_000, 4_000_000);
  cfg.live = {
    enabled: bool(lv, 'live.enabled', 'enabled', D.live.enabled),
    fps: num(lv, 'live.fps', 'fps', D.live.fps, 1, liveMaxFps),
    height: num(lv, 'live.height', 'height', D.live.height, 144, liveMaxHeight),
    bitrate: liveBitrate,
    keyframeSeconds: num(lv, 'live.keyframeSeconds', 'keyframeSeconds', D.live.keyframeSeconds, 1, 10),
    maxSessions: num(lv, 'live.maxSessions', 'maxSessions', D.live.maxSessions, 0, 32),
    maxMinutes: num(lv, 'live.maxMinutes', 'maxMinutes', D.live.maxMinutes, 1, 120),
    bytesPerSecond: num(lv, 'live.bytesPerSecond', 'bytesPerSecond', D.live.bytesPerSecond, 32768, 4194304),
    notifyPlayer: bool(lv, 'live.notifyPlayer', 'notifyPlayer', D.live.notifyPlayer),
    transport: D.live.transport,
    iceServers: D.live.iceServers.map((x) => ({ ...x })),
    iceTransportPolicy: D.live.iceTransportPolicy,
    rtcTimeoutSeconds: num(lv, 'live.rtcTimeoutSeconds', 'rtcTimeoutSeconds', D.live.rtcTimeoutSeconds, 2, 30),
    maxHeight: liveMaxHeight,
    maxFps: liveMaxFps,
    minBitrate: num(lv, 'live.minBitrate', 'minBitrate', D.live.minBitrate, 50_000, liveBitrate),
    maxBitrate: num(lv, 'live.maxBitrate', 'maxBitrate', Math.max(D.live.maxBitrate, liveBitrate), liveBitrate, 8_000_000),
    maxWatchPerAdmin: num(lv, 'live.maxWatchPerAdmin', 'maxWatchPerAdmin', D.live.maxWatchPerAdmin, 1, 9),
  };
  if (lv.transport !== undefined) {
    if (isLiveTransport(lv.transport)) cfg.live.transport = lv.transport;
    else warn(`live.transport: expected relay, webrtc or auto, using ${D.live.transport}`);
  }
  if (lv.iceTransportPolicy !== undefined) {
    if (isIcePolicy(lv.iceTransportPolicy)) cfg.live.iceTransportPolicy = lv.iceTransportPolicy;
    else warn(`live.iceTransportPolicy: expected all or relay, using ${D.live.iceTransportPolicy}`);
  }
  if (lv.iceServers !== undefined) {
    const list = parseIceServers(lv.iceServers, warn);
    if (list) cfg.live.iceServers = list;
    else warn('live.iceServers: expected a list, using the default');
  }
  if (cfg.live.iceTransportPolicy === 'relay' && !cfg.live.iceServers.some((s) => [s.urls].flat().some((u) => /^turns?:/i.test(u)))) {
    warn('live.iceTransportPolicy is relay but no turn server is configured: WebRTC cannot connect');
  }

  const pn = section('panel');
  cfg.panel = {
    enabled: bool(pn, 'panel.enabled', 'enabled', D.panel.enabled),
    command: str(pn, 'panel.command', 'command', D.panel.command, nameRe),
    pageSize: num(pn, 'panel.pageSize', 'pageSize', D.panel.pageSize, 1, 100),
    mediaBytesPerSecond: num(pn, 'panel.mediaBytesPerSecond', 'mediaBytesPerSecond', D.panel.mediaBytesPerSecond, 32768, 33554432),
    targets: strList(pn, 'panel.targets', 'targets', D.panel.targets),
    accent: str(pn, 'panel.accent', 'accent', D.panel.accent, /^#[0-9a-fA-F]{6}$/).toLowerCase(),
  };

  const rpt = section('report');
  cfg.report = {
    enabled: bool(rpt, 'report.enabled', 'enabled', D.report.enabled),
    command: str(rpt, 'report.command', 'command', D.report.command, nameRe),
    targets: strList(rpt, 'report.targets', 'targets', D.report.targets),
    replaySeconds: num(rpt, 'report.replaySeconds', 'replaySeconds', D.report.replaySeconds, 1, 120),
    screenshot: bool(rpt, 'report.screenshot', 'screenshot', D.report.screenshot),
    cooldownSeconds: num(rpt, 'report.cooldownSeconds', 'cooldownSeconds', D.report.cooldownSeconds, 0, 86400),
    flag: bool(rpt, 'report.flag', 'flag', D.report.flag),
  };

  const overflows = new Map<string, string>();
  // Targets: a user-supplied `targets` object replaces the example defaults entirely.
  const rawTargets = src.targets === undefined ? resolveConvars(D.targets, gc) : src.targets;
  if (!isRec(rawTargets)) {
    warn('targets: expected an object, no targets configured');
  } else {
    for (const name of Object.keys(rawTargets)) {
      const t = rawTargets[name];
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(name) || name === 'callback' || name === 'disk') {
        warn(`target "${name}": invalid or reserved name, ignored`);
        continue;
      }
      if (!isRec(t)) {
        warn(`target "${name}": expected an object, ignored`);
        continue;
      }
      if (t.type === 'discord') {
        const webhook = typeof t.webhook === 'string' ? t.webhook.trim() : '';
        if (webhook === '') {
          warn(`target "${name}": webhook is empty (convar not set?), target disabled`);
          continue;
        }
        if (!/^https:\/\//i.test(webhook)) {
          warn(`target "${name}": webhook must be an https URL, target disabled`);
          continue;
        }
        cfg.targets[name] = {
          type: 'discord',
          webhook,
          maxBytes: num(t, `targets.${name}.maxBytes`, 'maxBytes', 20971520, 65536, 104857600),
        };
        if (t.overflow !== undefined && t.overflow !== null && t.overflow !== '') {
          if (typeof t.overflow === 'string') overflows.set(name, t.overflow.trim());
          else warn(`target "${name}": overflow must be the name of an s3 target, ignored`);
        }
      } else if (t.type === 's3') {
        const endpoint = typeof t.endpoint === 'string' ? t.endpoint.trim().replace(/\/+$/, '') : '';
        const bucket = typeof t.bucket === 'string' ? t.bucket.trim() : '';
        const accessKeyId = typeof t.accessKeyId === 'string' ? t.accessKeyId.trim() : '';
        const secretAccessKey = typeof t.secretAccessKey === 'string' ? t.secretAccessKey.trim() : '';
        if (endpoint === '' || accessKeyId === '' || secretAccessKey === '' || bucket === '') {
          warn(`target "${name}": endpoint, bucket, accessKeyId or secretAccessKey is empty (convar not set?), target disabled`);
          continue;
        }
        if (!/^https?:\/\/[^/\s]+$/i.test(endpoint)) {
          warn(`target "${name}": endpoint must be http(s)://host[:port] without a path, target disabled`);
          continue;
        }
        if (!/^[A-Za-z0-9._-]{1,255}$/.test(bucket)) {
          warn(`target "${name}": bucket name is not valid, target disabled`);
          continue;
        }
        let prefix = typeof t.prefix === 'string' ? t.prefix.trim().replace(/^\/+/, '') : '';
        if (prefix !== '' && !prefix.endsWith('/')) prefix += '/';
        if (/[\0\\]|\.\.\//.test(prefix)) {
          warn(`target "${name}": prefix contains forbidden characters, using none`);
          prefix = '';
        }
        let publicBaseUrl = typeof t.publicBaseUrl === 'string' ? t.publicBaseUrl.trim().replace(/\/+$/, '') : '';
        if (publicBaseUrl !== '' && !/^https?:\/\//i.test(publicBaseUrl)) {
          warn(`target "${name}": publicBaseUrl must be http(s), ignored (presigned links are used)`);
          publicBaseUrl = '';
        }
        cfg.targets[name] = {
          type: 's3',
          endpoint,
          region: str(t, `targets.${name}.region`, 'region', 'auto', /^[A-Za-z0-9-]{1,32}$/),
          bucket,
          accessKeyId,
          secretAccessKey,
          prefix,
          publicBaseUrl,
          presignSeconds: num(t, `targets.${name}.presignSeconds`, 'presignSeconds', 604800, 1, 604800),
          maxBytes: num(t, `targets.${name}.maxBytes`, 'maxBytes', 1073741824, 65536, 5368709120),
        };
      } else if (t.type === 'http') {
        const url = typeof t.url === 'string' ? t.url.trim() : '';
        if (url === '') {
          warn(`target "${name}": url is empty (convar not set?), target disabled`);
          continue;
        }
        if (!/^https?:\/\//i.test(url)) {
          warn(`target "${name}": url must be http(s), target disabled`);
          continue;
        }
        const headers: Record<string, string> = {};
        if (isRec(t.headers)) {
          for (const k of Object.keys(t.headers)) {
            const hv = t.headers[k];
            if (typeof hv === 'string') headers[k] = hv;
            else warn(`target "${name}": header "${k}" is not a string, dropped`);
          }
        }
        cfg.targets[name] = {
          type: 'http',
          url,
          field: str(t, `targets.${name}.field`, 'field', 'file', /^[A-Za-z0-9_.-]{1,64}$/),
          headers,
          maxBytes: num(t, `targets.${name}.maxBytes`, 'maxBytes', cfg.maxVideoBytes, 65536, 1073741824),
        };
      } else {
        warn(`target "${name}": unknown type, ignored`);
      }
    }
  }

  for (const [name, to] of overflows) {
    const dest = Object.prototype.hasOwnProperty.call(cfg.targets, to) ? cfg.targets[to] : undefined;
    const me = cfg.targets[name];
    if (dest && dest.type === 's3' && me && me.type === 'discord') me.overflow = to;
    else warn(`target "${name}": overflow "${to}" is not a configured s3 target, ignored`);
  }
  if (cfg.report.enabled) {
    const ok = cfg.report.targets.filter((t) => t === 'disk' || Object.prototype.hasOwnProperty.call(cfg.targets, t));
    if (ok.length !== cfg.report.targets.length) warn('report.targets: unknown target names dropped');
    cfg.report.targets = ok;
    if (ok.length === 0) warn('report.targets: no usable target, reports will only be stored on disk');
  }

  return { config: cfg, warnings };
}

export function limitsFromConfig(c: Config): Limits {
  return {
    maxClipSeconds: c.maxClipSeconds,
    maxFps: c.maxFps,
    maxVideoHeight: c.maxVideoHeight,
    maxVideoBytes: c.maxVideoBytes,
    defaultDuration: c.defaultClip.duration,
    defaultFps: c.defaultClip.fps,
    defaultHeight: c.defaultClip.height,
    ...(typeof c.defaultClip.maxBytes === 'number' ? { defaultMaxBytes: c.defaultClip.maxBytes } : {}),
    defaultQuality: c.defaultClip.quality,
  };
}
