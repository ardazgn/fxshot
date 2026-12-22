"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/server/main.ts
var main_exports = {};
__export(main_exports, {
  catalog: () => catalog
});
module.exports = __toCommonJS(main_exports);
var import_node_crypto5 = require("node:crypto");
var import_node_fs9 = require("node:fs");
var nodePath9 = __toESM(require("node:path"), 1);

// src/shared/compat.ts
function exactResourceState(name, resourceNames, getState) {
  return resourceNames.includes(name) ? getState(name) : "missing";
}
function listResourceNames(count, byIndex) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const n = byIndex(i);
    if (n) out.push(n);
  }
  return out;
}

// src/shared/ice.ts
var MAX_ICE_SERVERS = 8;
var MAX_ICE_URLS = 8;
var ICE_POLICIES = ["all", "relay"];
function isIcePolicy(v) {
  return typeof v === "string" && ICE_POLICIES.includes(v);
}
var URL_RE = /^(stun|stuns|turn|turns):[^\s\u0000-\u001f\u007f]{1,250}$/i;
var TURN_RE = /^turns?:/i;
function isRec(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function parseIceServers(raw2, warn, path = "live.iceServers") {
  if (!Array.isArray(raw2)) return null;
  const out = [];
  raw2.forEach((item, i) => {
    const at = `${path}[${i}]`;
    if (out.length >= MAX_ICE_SERVERS) {
      if (i === MAX_ICE_SERVERS) warn(`${path}: only the first ${MAX_ICE_SERVERS} servers are used`);
      return;
    }
    if (!isRec(item)) return warn(`${at}: expected an object, entry dropped`);
    const list = typeof item.urls === "string" ? [item.urls] : Array.isArray(item.urls) ? item.urls : null;
    if (!list || list.length === 0 || list.length > MAX_ICE_URLS) return warn(`${at}.urls: expected a url or a list of 1..${MAX_ICE_URLS} urls, entry dropped`);
    const urls = [];
    for (const u of list) {
      if (typeof u !== "string" || !URL_RE.test(u.trim())) return warn(`${at}.urls: every url must start with stun:, stuns:, turn: or turns:, entry dropped`);
      urls.push(u.trim());
    }
    const needsAuth = urls.some((u) => TURN_RE.test(u));
    let username;
    let credential;
    if (item.username !== void 0 && item.username !== "") {
      if (typeof item.username !== "string" || item.username.length > 256) return warn(`${at}.username: invalid, entry dropped`);
      username = item.username;
    }
    if (item.credential !== void 0 && item.credential !== "") {
      if (typeof item.credential !== "string" || item.credential.length > 512) return warn(`${at}.credential: invalid, entry dropped`);
      credential = item.credential;
    }
    if (needsAuth && (!username || !credential)) return warn(`${at}: a turn server needs a username and a credential (is the convar set?), entry dropped`);
    const entry = { urls: typeof item.urls === "string" ? urls[0] : urls };
    if (username) entry.username = username;
    if (credential) entry.credential = credential;
    out.push(entry);
  });
  return out;
}

// src/shared/livetransport.ts
var LIVE_TRANSPORTS = ["relay", "webrtc", "auto"];
function isLiveTransport(v) {
  return typeof v === "string" && LIVE_TRANSPORTS.includes(v);
}
function negotiateTransport(config2, requested) {
  const req = isLiveTransport(requested) ? requested : void 0;
  if (config2 === "relay") return "relay";
  if (config2 === "webrtc") return req === "relay" ? "relay" : "webrtc";
  return req ?? "auto";
}

// src/shared/options.ts
var DEFAULT_QUALITY = 0.92;
var IMAGE_QUALITY_PRESETS = { low: 0.6, medium: 0.8, high: 0.92, max: 1 };
var VIDEO_QUALITY_PRESETS = { low: 0.25, medium: 0.5, high: 0.75, max: 1 };
var DEFAULT_VIDEO_QUALITY = VIDEO_QUALITY_PRESETS.high;
function presetOf(v) {
  if (typeof v !== "string") return void 0;
  const k = v.trim().toLowerCase();
  return k === "low" || k === "medium" || k === "high" || k === "max" ? k : void 0;
}
function parseImageQuality(v) {
  const p = presetOf(v);
  if (p) return IMAGE_QUALITY_PRESETS[p];
  return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : void 0;
}
function parseVideoQuality(v) {
  const p = presetOf(v);
  if (p) return VIDEO_QUALITY_PRESETS[p];
  return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : void 0;
}
var FPS_STEPS = [15, 24, 30, 60];
var MIN_BITRATE = 25e4;
var MAX_BITRATE = 2e7;
var MAX_DIM = 16384;
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function finite(v) {
  return typeof v === "number" && Number.isFinite(v);
}
function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
function posInt(v, max = MAX_DIM) {
  if (!finite(v) || v < 1) return void 0;
  return Math.min(max, Math.floor(v));
}
function normalizeEncoding(v) {
  if (typeof v !== "string") return "jpg";
  switch (v.trim().toLowerCase()) {
    case "png":
      return "png";
    case "webp":
      return "webp";
    default:
      return "jpg";
  }
}
function mimeToExt(mime) {
  const base = String(mime).split(";")[0].trim().toLowerCase();
  switch (base) {
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "video/webm":
      return "webm";
    case "video/mp4":
      return "mp4";
    default:
      return "bin";
  }
}
function normalizeCrop(v) {
  if (!isRecord(v)) return void 0;
  const { x, y, w, h } = v;
  if (!finite(x) || !finite(y) || !finite(w) || !finite(h)) return void 0;
  if (x < 0 || y < 0 || w <= 0 || h <= 0) return void 0;
  return { x, y, w, h };
}
function normalizeHeaders(v) {
  if (!isRecord(v)) return void 0;
  const out = {};
  for (const k of Object.keys(v)) {
    const val = v[k];
    if (typeof val === "string") out[k] = val;
  }
  return out;
}
function normalizeImageOptions(input, _limits) {
  const o = isRecord(input) ? input : {};
  const out = {
    encoding: normalizeEncoding(o.encoding),
    quality: parseImageQuality(o.quality) ?? DEFAULT_QUALITY,
    hud: typeof o.hud === "boolean" ? o.hud : true
  };
  const width = posInt(o.width);
  const height = posInt(o.height);
  const maxWidth = posInt(o.maxWidth);
  const maxHeight = posInt(o.maxHeight);
  if (width !== void 0) out.width = width;
  if (height !== void 0) out.height = height;
  if (maxWidth !== void 0) out.maxWidth = maxWidth;
  if (maxHeight !== void 0) out.maxHeight = maxHeight;
  if (finite(o.scale)) out.scale = clamp(o.scale, 0.05, 1);
  const crop = normalizeCrop(o.crop);
  if (crop) out.crop = crop;
  const headers = normalizeHeaders(o.headers);
  if (headers) out.headers = headers;
  const key = normalizeChromaKey(o.chromaKey);
  if (key) {
    out.chromaKey = key;
    if (out.encoding === "jpg") out.encoding = "png";
  }
  if (o.trim === true) out.trim = true;
  if (isWatermarkSpec(o.watermark)) out.watermark = o.watermark;
  return out;
}
var HEX_COLOR_RE = /^#?([0-9a-f]{6})$/i;
function normalizeChromaKey(v) {
  const r = isRecord(v) ? v : { color: v };
  if (typeof r.color !== "string") return void 0;
  const m = HEX_COLOR_RE.exec(r.color.trim());
  if (!m) return void 0;
  return {
    color: "#" + m[1].toLowerCase(),
    tolerance: finite(r.tolerance) ? clamp(r.tolerance, 0, 1) : 0.25,
    softness: finite(r.softness) ? clamp(r.softness, 0, 1) : 0.1
  };
}
var WM_POSITIONS = ["top-left", "top-right", "bottom-left", "bottom-right"];
function isWatermarkSpec(v) {
  return isRecord(v) && typeof v.text === "string" && v.text.length > 0 && v.text.length <= 200 && typeof v.position === "string" && WM_POSITIONS.includes(v.position) && finite(v.opacity) && v.opacity >= 0 && v.opacity <= 1 && finite(v.size) && v.size > 0 && v.size <= 0.2;
}
function normalizeReplayOptions(input, maxBefore, maxAfter) {
  const o = isRecord(input) ? input : {};
  const out = {
    before: Math.round(clamp(finite(o.before) ? o.before : maxBefore, 1, Math.max(1, maxBefore))),
    after: Math.round(clamp(finite(o.after) ? o.after : 0, 0, Math.max(0, maxAfter)))
  };
  if (isWatermarkSpec(o.watermark)) out.watermark = o.watermark;
  return out;
}
function snapFps(fps, maxFps) {
  const allowed = FPS_STEPS.filter((s) => s <= maxFps);
  const pool = allowed.length ? allowed : [FPS_STEPS[0]];
  let best = pool[0];
  for (const s of pool) if (Math.abs(s - fps) < Math.abs(best - fps)) best = s;
  return best;
}
function normalizeVideoOptions(input, limits) {
  const o = isRecord(input) ? input : {};
  const duration = clamp(finite(o.duration) ? o.duration : limits.defaultDuration, 1, Math.max(1, limits.maxClipSeconds));
  const fps = snapFps(finite(o.fps) ? o.fps : limits.defaultFps, limits.maxFps);
  const h = posInt(o.height) ?? limits.defaultHeight;
  const out = {
    duration,
    fps,
    height: Math.max(1, Math.min(h, limits.maxVideoHeight)),
    quality: parseVideoQuality(o.quality) ?? limits.defaultQuality ?? DEFAULT_VIDEO_QUALITY,
    hud: typeof o.hud === "boolean" ? o.hud : true
  };
  if (isWatermarkSpec(o.watermark)) out.watermark = o.watermark;
  const width = posInt(o.width);
  if (width !== void 0) out.width = width;
  if (finite(o.bitrate) && o.bitrate > 0) out.bitrate = clamp(Math.floor(o.bitrate), MIN_BITRATE, MAX_BITRATE);
  const mb = finite(o.maxBytes) && o.maxBytes > 0 ? Math.floor(o.maxBytes) : limits.defaultMaxBytes;
  if (mb !== void 0) out.maxBytes = Math.max(1, Math.min(mb, limits.maxVideoBytes));
  return out;
}
function applyImageDefaults(given, def) {
  if (given.encoding !== void 0 && given.encoding !== null) return { quality: def.quality, ...given };
  const q = parseImageQuality(given.quality);
  if (q !== void 0) return { ...given, encoding: q >= 1 ? "png" : "jpg" };
  return { ...given, encoding: def.encoding, quality: def.quality };
}

// src/shared/size.ts
var UNITS = {
  k: 1024,
  kb: 1024,
  kib: 1024,
  m: 1024 ** 2,
  mb: 1024 ** 2,
  mib: 1024 ** 2,
  g: 1024 ** 3,
  gb: 1024 ** 3,
  gib: 1024 ** 3,
  t: 1024 ** 4,
  tb: 1024 ** 4,
  tib: 1024 ** 4
};
function parseSize(s) {
  const m = /^(\d+(?:\.\d+)?)\s*(kib|kb|k|mib|mb|m|gib|gb|g|tib|tb|t)$/i.exec(String(s).trim());
  if (!m) return null;
  const bytes = Math.floor(Number(m[1]) * UNITS[m[2].toLowerCase()]);
  return bytes > 0 ? bytes : null;
}
function parseSizeValue(v) {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
  if (typeof v !== "string") return null;
  const t2 = v.trim();
  if (/^\d+$/.test(t2)) return Number(t2);
  return parseSize(t2);
}

// src/shared/config.ts
var DEFAULT_CONFIG = {
  saveDir: "captures",
  compatFileNameRoot: "captures",
  maxImageBytes: 15728640,
  maxVideoBytes: 52428800,
  maxClipSeconds: 30,
  maxFps: 60,
  maxVideoHeight: 1080,
  defaultClip: { duration: 10, fps: 30, height: 1080, maxBytes: "auto", quality: 0.75 },
  defaultImage: { encoding: "png", quality: 0.92 },
  requestTimeoutSeconds: 20,
  rateLimit: { imagesPerMinute: 6, clipsPerMinute: 2, maxPendingGlobal: 32 },
  upload: { mode: "auto", chunkBytes: 819200, latentBytesPerSecond: 1048576 },
  targets: {
    reports: { type: "discord", webhook: "convar:fxshot_webhook_reports", maxBytes: 20971520 },
    archive: { type: "http", url: "convar:fxshot_http_archive", field: "file", headers: {}, maxBytes: 52428800 }
  },
  commands: { enabled: true, screenshot: "fxshot", clip: "fxclip", replay: "fxreplay", verify: "fxverify", defaultTarget: "disk" },
  compat: { aliasScreenshotBasicExports: true },
  locale: "en",
  retention: { days: 30, maxTotalBytes: 20 * 1024 ** 3, keepFlagged: true, warnTotalBytes: 10 * 1024 ** 3 },
  signing: { enabled: true },
  thumbnails: true,
  watermark: { enabled: false, text: "{server} | {date} {time} | #{id} {name}", position: "bottom-right", opacity: 0.7, size: 0.022 },
  replay: { enabled: false, seconds: 30, fps: 20, height: 540, bitrate: 0, keyframeSeconds: 1, maxAfterSeconds: 10, hud: true },
  live: {
    enabled: true,
    fps: 15,
    height: 480,
    bitrate: 9e5,
    keyframeSeconds: 2,
    maxSessions: 4,
    maxMinutes: 15,
    bytesPerSecond: 262144,
    notifyPlayer: false,
    transport: "relay",
    iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }],
    iceTransportPolicy: "all",
    rtcTimeoutSeconds: 6,
    maxHeight: 1080,
    maxFps: 60,
    minBitrate: 15e4,
    maxBitrate: 6e6,
    maxWatchPerAdmin: 4
  },
  panel: { enabled: true, command: "fxpanel", pageSize: 24, mediaBytesPerSecond: 4194304, targets: ["disk"], accent: "#228be6" },
  report: { enabled: false, command: "report", targets: ["reports"], replaySeconds: 30, screenshot: true, cooldownSeconds: 120, flag: true }
};
var WATERMARK_POSITIONS = ["top-left", "top-right", "bottom-left", "bottom-right"];
var isRec2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function resolveConvars(v, getConvar) {
  if (typeof v === "string") {
    return v.startsWith("convar:") ? getConvar(v.slice(7).trim()) ?? "" : v;
  }
  if (Array.isArray(v)) return v.map((x) => resolveConvars(x, getConvar));
  if (isRec2(v)) {
    const out = {};
    for (const k of Object.keys(v)) out[k] = resolveConvars(v[k], getConvar);
    return out;
  }
  return v;
}
function mergeConfig(raw2, getConvar) {
  const warnings2 = [];
  const warn = (m) => warnings2.push(m);
  const gc = (name) => getConvar(name, "");
  let src = {};
  if (raw2 === void 0 || raw2 === null) {
  } else if (isRec2(raw2)) {
    src = resolveConvars(raw2, gc);
  } else {
    warn("config is not an object; using defaults");
  }
  const section = (key) => {
    const v = src[key];
    if (v === void 0) return {};
    if (!isRec2(v)) {
      warn(`${key}: expected an object, using defaults`);
      return {};
    }
    return v;
  };
  const num2 = (o, path, key, def, min, max) => {
    const v = o[key];
    if (v === void 0) return Math.min(max, Math.max(min, def));
    if (typeof v !== "number" || !Number.isFinite(v)) {
      warn(`${path}: expected a number, using ${def}`);
      return Math.min(max, Math.max(min, def));
    }
    const n = Math.floor(v);
    const c = Math.min(max, Math.max(min, n));
    if (c !== v) warn(`${path}: ${v} adjusted to ${c}`);
    return c;
  };
  const str2 = (o, path, key, def, pattern) => {
    const v = o[key];
    if (v === void 0) return def;
    if (typeof v !== "string" || v.trim() === "" || pattern && !pattern.test(v)) {
      warn(`${path}: invalid value, using "${def}"`);
      return def;
    }
    return v;
  };
  const bool = (o, path, key, def) => {
    const v = o[key];
    if (v === void 0) return def;
    if (typeof v !== "boolean") {
      warn(`${path}: expected true/false, using ${def}`);
      return def;
    }
    return v;
  };
  const flt = (o, path, key, def, min, max) => {
    const v = o[key];
    if (v === void 0) return def;
    if (typeof v !== "number" || !Number.isFinite(v)) {
      warn(`${path}: expected a number, using ${def}`);
      return def;
    }
    const c = Math.min(max, Math.max(min, v));
    if (c !== v) warn(`${path}: ${v} adjusted to ${c}`);
    return c;
  };
  const sizeVal = (o, path, key, def, min, max) => {
    const v = o[key];
    if (v === void 0) return def;
    const n = parseSizeValue(v);
    if (n === null) {
      warn(`${path}: expected a size such as 20gb, using ${def}`);
      return def;
    }
    const c = n === 0 && min === 0 ? 0 : Math.min(max, Math.max(min, n));
    if (c !== n) warn(`${path}: ${n} adjusted to ${c}`);
    return c;
  };
  const strList = (o, path, key, def) => {
    const v = o[key];
    if (v === void 0) return [...def];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || x.trim() === "")) {
      warn(`${path}: expected a list of names, using ${JSON.stringify(def)}`);
      return [...def];
    }
    return [...new Set(v.map((x) => x.trim()))];
  };
  const D = DEFAULT_CONFIG;
  const cfg = {
    saveDir: str2(src, "saveDir", "saveDir", D.saveDir),
    compatFileNameRoot: str2(src, "compatFileNameRoot", "compatFileNameRoot", D.compatFileNameRoot),
    maxImageBytes: num2(src, "maxImageBytes", "maxImageBytes", D.maxImageBytes, 65536, 104857600),
    maxVideoBytes: num2(src, "maxVideoBytes", "maxVideoBytes", D.maxVideoBytes, 65536, 1073741824),
    maxClipSeconds: num2(src, "maxClipSeconds", "maxClipSeconds", D.maxClipSeconds, 1, 600),
    maxFps: num2(src, "maxFps", "maxFps", D.maxFps, 5, 60),
    maxVideoHeight: num2(src, "maxVideoHeight", "maxVideoHeight", D.maxVideoHeight, 144, 2160),
    requestTimeoutSeconds: num2(src, "requestTimeoutSeconds", "requestTimeoutSeconds", D.requestTimeoutSeconds, 5, 300),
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
    report: { ...D.report, targets: [...D.report.targets] }
  };
  const dc = section("defaultClip");
  cfg.defaultClip = {
    duration: num2(dc, "defaultClip.duration", "duration", D.defaultClip.duration, 1, cfg.maxClipSeconds),
    fps: num2(dc, "defaultClip.fps", "fps", D.defaultClip.fps, 1, cfg.maxFps),
    height: num2(dc, "defaultClip.height", "height", D.defaultClip.height, 72, cfg.maxVideoHeight),
    maxBytes: dc.maxBytes === void 0 || typeof dc.maxBytes === "string" && dc.maxBytes.trim().toLowerCase() === "auto" ? "auto" : num2(dc, "defaultClip.maxBytes", "maxBytes", 18874368, 65536, cfg.maxVideoBytes),
    quality: D.defaultClip.quality
  };
  if (dc.quality !== void 0) {
    const q = parseVideoQuality(dc.quality);
    if (q === void 0) warn(`defaultClip.quality: expected low, medium, high, max or 0..1, using high`);
    else cfg.defaultClip.quality = q;
  }
  const di = section("defaultImage");
  const enc2 = di.encoding === void 0 ? D.defaultImage.encoding : String(di.encoding).trim().toLowerCase();
  if (enc2 !== "png" && enc2 !== "jpg" && enc2 !== "webp") warn(`defaultImage.encoding: expected png, jpg or webp, using ${D.defaultImage.encoding}`);
  cfg.defaultImage = {
    encoding: enc2 === "png" || enc2 === "jpg" || enc2 === "webp" ? enc2 : D.defaultImage.encoding,
    quality: (() => {
      if (di.quality === void 0) return D.defaultImage.quality;
      const q = parseImageQuality(di.quality);
      if (q === void 0) {
        warn(`defaultImage.quality: expected low, medium, high, max or 0..1, using ${D.defaultImage.quality}`);
        return D.defaultImage.quality;
      }
      return q;
    })()
  };
  const rl = section("rateLimit");
  cfg.rateLimit = {
    imagesPerMinute: num2(rl, "rateLimit.imagesPerMinute", "imagesPerMinute", D.rateLimit.imagesPerMinute, 1, 600),
    clipsPerMinute: num2(rl, "rateLimit.clipsPerMinute", "clipsPerMinute", D.rateLimit.clipsPerMinute, 1, 600),
    maxPendingGlobal: num2(rl, "rateLimit.maxPendingGlobal", "maxPendingGlobal", D.rateLimit.maxPendingGlobal, 1, 1024)
  };
  const up = section("upload");
  let mode = D.upload.mode;
  if (up.mode !== void 0) {
    if (up.mode === "http" || up.mode === "latent" || up.mode === "auto") mode = up.mode;
    else warn(`upload.mode: invalid value, using "${mode}"`);
  }
  cfg.upload = {
    mode,
    chunkBytes: num2(up, "upload.chunkBytes", "chunkBytes", D.upload.chunkBytes, 16384, 4194304),
    latentBytesPerSecond: num2(up, "upload.latentBytesPerSecond", "latentBytesPerSecond", D.upload.latentBytesPerSecond, 16384, 33554432)
  };
  const cm = section("commands");
  const nameRe = /^[A-Za-z0-9_:-]{1,32}$/;
  cfg.commands = {
    enabled: bool(cm, "commands.enabled", "enabled", D.commands.enabled),
    screenshot: str2(cm, "commands.screenshot", "screenshot", D.commands.screenshot, nameRe),
    clip: str2(cm, "commands.clip", "clip", D.commands.clip, nameRe),
    replay: str2(cm, "commands.replay", "replay", D.commands.replay, nameRe),
    verify: str2(cm, "commands.verify", "verify", D.commands.verify, nameRe),
    defaultTarget: str2(cm, "commands.defaultTarget", "defaultTarget", D.commands.defaultTarget)
  };
  const cp = section("compat");
  cfg.compat = { aliasScreenshotBasicExports: bool(cp, "compat.aliasScreenshotBasicExports", "aliasScreenshotBasicExports", true) };
  if (src.locale !== void 0) {
    const l = typeof src.locale === "string" ? src.locale.trim().toLowerCase() : "";
    if (l === "en" || l === "tr") cfg.locale = l;
    else warn(`locale: expected "en" or "tr", using "${D.locale}"`);
  }
  const rt = section("retention");
  cfg.retention = {
    days: num2(rt, "retention.days", "days", D.retention.days, 0, 3650),
    maxTotalBytes: sizeVal(rt, "retention.maxTotalBytes", "maxTotalBytes", D.retention.maxTotalBytes, 0, 1024 ** 5),
    keepFlagged: bool(rt, "retention.keepFlagged", "keepFlagged", D.retention.keepFlagged),
    warnTotalBytes: sizeVal(rt, "retention.warnTotalBytes", "warnTotalBytes", D.retention.warnTotalBytes, 0, 1024 ** 5)
  };
  cfg.signing = { enabled: bool(section("signing"), "signing.enabled", "enabled", D.signing.enabled) };
  cfg.thumbnails = bool(src, "thumbnails", "thumbnails", D.thumbnails);
  const wm = section("watermark");
  let wmPos = D.watermark.position;
  if (wm.position !== void 0) {
    if (typeof wm.position === "string" && WATERMARK_POSITIONS.includes(wm.position)) wmPos = wm.position;
    else warn(`watermark.position: expected top-left, top-right, bottom-left or bottom-right, using "${wmPos}"`);
  }
  let wmText = str2(wm, "watermark.text", "text", D.watermark.text);
  if (Array.from(wmText).length > 200) {
    warn("watermark.text: longer than 200 characters, shortened");
    wmText = Array.from(wmText).slice(0, 200).join("");
  }
  cfg.watermark = {
    enabled: bool(wm, "watermark.enabled", "enabled", D.watermark.enabled),
    text: wmText,
    position: wmPos,
    opacity: flt(wm, "watermark.opacity", "opacity", D.watermark.opacity, 0, 1),
    size: flt(wm, "watermark.size", "size", D.watermark.size, 5e-3, 0.2)
  };
  const rp = section("replay");
  cfg.replay = {
    enabled: bool(rp, "replay.enabled", "enabled", D.replay.enabled),
    seconds: num2(rp, "replay.seconds", "seconds", D.replay.seconds, 5, 120),
    fps: num2(rp, "replay.fps", "fps", D.replay.fps, 5, 30),
    height: num2(rp, "replay.height", "height", D.replay.height, 240, 1080),
    bitrate: num2(rp, "replay.bitrate", "bitrate", D.replay.bitrate, 0, 5e7),
    keyframeSeconds: num2(rp, "replay.keyframeSeconds", "keyframeSeconds", D.replay.keyframeSeconds, 1, 10),
    maxAfterSeconds: num2(rp, "replay.maxAfterSeconds", "maxAfterSeconds", D.replay.maxAfterSeconds, 0, 30),
    hud: bool(rp, "replay.hud", "hud", D.replay.hud)
  };
  if (cfg.replay.bitrate > 0 && cfg.replay.bitrate < 1e5) {
    warn("replay.bitrate: below 100000, adjusted to 100000");
    cfg.replay.bitrate = 1e5;
  }
  const lv = section("live");
  const liveMaxHeight = num2(lv, "live.maxHeight", "maxHeight", D.live.maxHeight, 144, 1080);
  const liveMaxFps = num2(lv, "live.maxFps", "maxFps", D.live.maxFps, 1, 60);
  const liveBitrate = num2(lv, "live.bitrate", "bitrate", D.live.bitrate, 1e5, 4e6);
  cfg.live = {
    enabled: bool(lv, "live.enabled", "enabled", D.live.enabled),
    fps: num2(lv, "live.fps", "fps", D.live.fps, 1, liveMaxFps),
    height: num2(lv, "live.height", "height", D.live.height, 144, liveMaxHeight),
    bitrate: liveBitrate,
    keyframeSeconds: num2(lv, "live.keyframeSeconds", "keyframeSeconds", D.live.keyframeSeconds, 1, 10),
    maxSessions: num2(lv, "live.maxSessions", "maxSessions", D.live.maxSessions, 0, 32),
    maxMinutes: num2(lv, "live.maxMinutes", "maxMinutes", D.live.maxMinutes, 1, 120),
    bytesPerSecond: num2(lv, "live.bytesPerSecond", "bytesPerSecond", D.live.bytesPerSecond, 32768, 4194304),
    notifyPlayer: bool(lv, "live.notifyPlayer", "notifyPlayer", D.live.notifyPlayer),
    transport: D.live.transport,
    iceServers: D.live.iceServers.map((x) => ({ ...x })),
    iceTransportPolicy: D.live.iceTransportPolicy,
    rtcTimeoutSeconds: num2(lv, "live.rtcTimeoutSeconds", "rtcTimeoutSeconds", D.live.rtcTimeoutSeconds, 2, 30),
    maxHeight: liveMaxHeight,
    maxFps: liveMaxFps,
    minBitrate: num2(lv, "live.minBitrate", "minBitrate", D.live.minBitrate, 5e4, liveBitrate),
    maxBitrate: num2(lv, "live.maxBitrate", "maxBitrate", Math.max(D.live.maxBitrate, liveBitrate), liveBitrate, 8e6),
    maxWatchPerAdmin: num2(lv, "live.maxWatchPerAdmin", "maxWatchPerAdmin", D.live.maxWatchPerAdmin, 1, 9)
  };
  if (lv.transport !== void 0) {
    if (isLiveTransport(lv.transport)) cfg.live.transport = lv.transport;
    else warn(`live.transport: expected relay, webrtc or auto, using ${D.live.transport}`);
  }
  if (lv.iceTransportPolicy !== void 0) {
    if (isIcePolicy(lv.iceTransportPolicy)) cfg.live.iceTransportPolicy = lv.iceTransportPolicy;
    else warn(`live.iceTransportPolicy: expected all or relay, using ${D.live.iceTransportPolicy}`);
  }
  if (lv.iceServers !== void 0) {
    const list = parseIceServers(lv.iceServers, warn);
    if (list) cfg.live.iceServers = list;
    else warn("live.iceServers: expected a list, using the default");
  }
  if (cfg.live.iceTransportPolicy === "relay" && !cfg.live.iceServers.some((s) => [s.urls].flat().some((u) => /^turns?:/i.test(u)))) {
    warn("live.iceTransportPolicy is relay but no turn server is configured: WebRTC cannot connect");
  }
  const pn = section("panel");
  cfg.panel = {
    enabled: bool(pn, "panel.enabled", "enabled", D.panel.enabled),
    command: str2(pn, "panel.command", "command", D.panel.command, nameRe),
    pageSize: num2(pn, "panel.pageSize", "pageSize", D.panel.pageSize, 1, 100),
    mediaBytesPerSecond: num2(pn, "panel.mediaBytesPerSecond", "mediaBytesPerSecond", D.panel.mediaBytesPerSecond, 32768, 33554432),
    targets: strList(pn, "panel.targets", "targets", D.panel.targets),
    accent: str2(pn, "panel.accent", "accent", D.panel.accent, /^#[0-9a-fA-F]{6}$/).toLowerCase()
  };
  const rpt = section("report");
  cfg.report = {
    enabled: bool(rpt, "report.enabled", "enabled", D.report.enabled),
    command: str2(rpt, "report.command", "command", D.report.command, nameRe),
    targets: strList(rpt, "report.targets", "targets", D.report.targets),
    replaySeconds: num2(rpt, "report.replaySeconds", "replaySeconds", D.report.replaySeconds, 1, 120),
    screenshot: bool(rpt, "report.screenshot", "screenshot", D.report.screenshot),
    cooldownSeconds: num2(rpt, "report.cooldownSeconds", "cooldownSeconds", D.report.cooldownSeconds, 0, 86400),
    flag: bool(rpt, "report.flag", "flag", D.report.flag)
  };
  const overflows = /* @__PURE__ */ new Map();
  const rawTargets = src.targets === void 0 ? resolveConvars(D.targets, gc) : src.targets;
  if (!isRec2(rawTargets)) {
    warn("targets: expected an object, no targets configured");
  } else {
    for (const name of Object.keys(rawTargets)) {
      const t2 = rawTargets[name];
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(name) || name === "callback" || name === "disk") {
        warn(`target "${name}": invalid or reserved name, ignored`);
        continue;
      }
      if (!isRec2(t2)) {
        warn(`target "${name}": expected an object, ignored`);
        continue;
      }
      if (t2.type === "discord") {
        const webhook = typeof t2.webhook === "string" ? t2.webhook.trim() : "";
        if (webhook === "") {
          warn(`target "${name}": webhook is empty (convar not set?), target disabled`);
          continue;
        }
        if (!/^https:\/\//i.test(webhook)) {
          warn(`target "${name}": webhook must be an https URL, target disabled`);
          continue;
        }
        cfg.targets[name] = {
          type: "discord",
          webhook,
          maxBytes: num2(t2, `targets.${name}.maxBytes`, "maxBytes", 20971520, 65536, 104857600)
        };
        if (t2.overflow !== void 0 && t2.overflow !== null && t2.overflow !== "") {
          if (typeof t2.overflow === "string") overflows.set(name, t2.overflow.trim());
          else warn(`target "${name}": overflow must be the name of an s3 target, ignored`);
        }
      } else if (t2.type === "s3") {
        const endpoint = typeof t2.endpoint === "string" ? t2.endpoint.trim().replace(/\/+$/, "") : "";
        const bucket = typeof t2.bucket === "string" ? t2.bucket.trim() : "";
        const accessKeyId = typeof t2.accessKeyId === "string" ? t2.accessKeyId.trim() : "";
        const secretAccessKey = typeof t2.secretAccessKey === "string" ? t2.secretAccessKey.trim() : "";
        if (endpoint === "" || accessKeyId === "" || secretAccessKey === "" || bucket === "") {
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
        let prefix = typeof t2.prefix === "string" ? t2.prefix.trim().replace(/^\/+/, "") : "";
        if (prefix !== "" && !prefix.endsWith("/")) prefix += "/";
        if (/[\0\\]|\.\.\//.test(prefix)) {
          warn(`target "${name}": prefix contains forbidden characters, using none`);
          prefix = "";
        }
        let publicBaseUrl = typeof t2.publicBaseUrl === "string" ? t2.publicBaseUrl.trim().replace(/\/+$/, "") : "";
        if (publicBaseUrl !== "" && !/^https?:\/\//i.test(publicBaseUrl)) {
          warn(`target "${name}": publicBaseUrl must be http(s), ignored (presigned links are used)`);
          publicBaseUrl = "";
        }
        cfg.targets[name] = {
          type: "s3",
          endpoint,
          region: str2(t2, `targets.${name}.region`, "region", "auto", /^[A-Za-z0-9-]{1,32}$/),
          bucket,
          accessKeyId,
          secretAccessKey,
          prefix,
          publicBaseUrl,
          presignSeconds: num2(t2, `targets.${name}.presignSeconds`, "presignSeconds", 604800, 1, 604800),
          maxBytes: num2(t2, `targets.${name}.maxBytes`, "maxBytes", 1073741824, 65536, 5368709120)
        };
      } else if (t2.type === "http") {
        const url = typeof t2.url === "string" ? t2.url.trim() : "";
        if (url === "") {
          warn(`target "${name}": url is empty (convar not set?), target disabled`);
          continue;
        }
        if (!/^https?:\/\//i.test(url)) {
          warn(`target "${name}": url must be http(s), target disabled`);
          continue;
        }
        const headers = {};
        if (isRec2(t2.headers)) {
          for (const k of Object.keys(t2.headers)) {
            const hv = t2.headers[k];
            if (typeof hv === "string") headers[k] = hv;
            else warn(`target "${name}": header "${k}" is not a string, dropped`);
          }
        }
        cfg.targets[name] = {
          type: "http",
          url,
          field: str2(t2, `targets.${name}.field`, "field", "file", /^[A-Za-z0-9_.-]{1,64}$/),
          headers,
          maxBytes: num2(t2, `targets.${name}.maxBytes`, "maxBytes", cfg.maxVideoBytes, 65536, 1073741824)
        };
      } else {
        warn(`target "${name}": unknown type, ignored`);
      }
    }
  }
  for (const [name, to] of overflows) {
    const dest = Object.prototype.hasOwnProperty.call(cfg.targets, to) ? cfg.targets[to] : void 0;
    const me = cfg.targets[name];
    if (dest && dest.type === "s3" && me && me.type === "discord") me.overflow = to;
    else warn(`target "${name}": overflow "${to}" is not a configured s3 target, ignored`);
  }
  if (cfg.report.enabled) {
    const ok2 = cfg.report.targets.filter((t2) => t2 === "disk" || Object.prototype.hasOwnProperty.call(cfg.targets, t2));
    if (ok2.length !== cfg.report.targets.length) warn("report.targets: unknown target names dropped");
    cfg.report.targets = ok2;
    if (ok2.length === 0) warn("report.targets: no usable target, reports will only be stored on disk");
  }
  return { config: cfg, warnings: warnings2 };
}
function limitsFromConfig(c) {
  return {
    maxClipSeconds: c.maxClipSeconds,
    maxFps: c.maxFps,
    maxVideoHeight: c.maxVideoHeight,
    maxVideoBytes: c.maxVideoBytes,
    defaultDuration: c.defaultClip.duration,
    defaultFps: c.defaultClip.fps,
    defaultHeight: c.defaultClip.height,
    ...typeof c.defaultClip.maxBytes === "number" ? { defaultMaxBytes: c.defaultClip.maxBytes } : {},
    defaultQuality: c.defaultClip.quality
  };
}

// src/shared/messages.ts
var EN = {
  "report.sent": "Your report was sent to the staff. Thank you.",
  "report.failed": "Your report could not be saved ({err}). Please try again later.",
  "report.cooldown": "Please wait {s} more seconds before sending another report.",
  "report.empty": "Usage: /{cmd} <what happened>",
  "report.disabled": "Reports are turned off on this server.",
  "verify.ok": "OK: {id} is unchanged since the server stored it (sha256 {sha}).",
  "verify.fail": "NOT VERIFIED: {id}: {reason}",
  "verify.notfound": 'No capture found for "{q}".',
  "verify.usage": "usage: /{cmd} <capture id or file name>",
  "replay.off": "the replay buffer is not enabled (config.json: replay.enabled)",
  "live.notice": "An admin is watching your game view.",
  "panel.denied": "You do not have permission to open the panel (ACE fxshot.panel)."
};
var TR = {
  "report.sent": "Raporun yetkililere iletildi. Te\u015Fekk\xFCrler.",
  "report.failed": "Raporun kaydedilemedi ({err}). L\xFCtfen biraz sonra tekrar dene.",
  "report.cooldown": "Yeni bir rapor g\xF6ndermeden \xF6nce {s} saniye daha bekle.",
  "report.empty": "Kullan\u0131m: /{cmd} <olan\u0131 yaz>",
  "report.disabled": "Bu sunucuda rapor sistemi kapal\u0131.",
  "verify.ok": "TAMAM: {id} sunucu kaydetti\u011Finden beri de\u011Fi\u015Fmedi (sha256 {sha}).",
  "verify.fail": "DO\u011ERULANAMADI: {id}: {reason}",
  "verify.notfound": '"{q}" i\xE7in kay\u0131t bulunamad\u0131.',
  "verify.usage": "kullan\u0131m: /{cmd} <kay\u0131t id veya dosya ad\u0131>",
  "replay.off": "tekrar tamponu kapal\u0131 (config.json: replay.enabled)",
  "live.notice": "Bir admin oyun g\xF6r\xFCnt\xFCn\xFC izliyor.",
  "panel.denied": "Paneli a\xE7ma iznin yok (ACE fxshot.panel)."
};
function t(locale, key, vars = {}) {
  const table2 = locale === "tr" ? TR : EN;
  return table2[key].replace(/\{(\w+)\}/g, (m, k) => k in vars ? String(vars[k]) : m);
}

// src/shared/relaylimit.ts
var LAST_UNLIMITED_BUILD = 27092;
var LATENT_FLOOD_DEFAULT = 150;
var LATENT_BURST_DEFAULT = 175;
var LATENT_SUGGESTED = 1e3;
var LATENT_FRAGMENT_BYTES = 2047;
var SHARE = 0.75;
var BUDGET_SHARE = 0.8;
function latentFragmentLimit(version, rateConvar, burstConvar = "") {
  const m = /v\d+\.\d+\.\d+\.(\d+)/.exec(version);
  if (m && Number(m[1]) <= LAST_UNLIMITED_BUILD) return null;
  const num2 = (v, dflt) => v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : dflt;
  return Math.min(num2(rateConvar, LATENT_FLOOD_DEFAULT), num2(burstConvar, LATENT_BURST_DEFAULT));
}
function relayBitrateCap(limit, fps) {
  return limit === null ? Infinity : bitrateFrom(limit * SHARE, fps);
}
function bitrateFrom(perSecond, fps) {
  const fragments = Math.max(10, perSecond - fps * 0.5);
  return Math.floor(fragments * LATENT_FRAGMENT_BYTES * (3 / 4) * 8);
}
function relayBudget(limit) {
  const fragmentsPerSecond = Math.max(10, Math.floor(limit * BUDGET_SHARE));
  return { fragmentsPerSecond, bytesPerSecond: fragmentsPerSecond * LATENT_FRAGMENT_BYTES };
}
var LIMITED_CHUNK_BYTES = 65536;
var MAX_EXTRA_MS = 6e5;
function limitedUploadRate(limit, latentBps) {
  return Math.min(relayBudget(limit).bytesPerSecond, latentBps) * (3 / 4);
}
function slowUploadMs(limit, latentBps, bytes) {
  return Math.min(MAX_EXTRA_MS, Math.ceil(bytes / limitedUploadRate(limit, latentBps) * 2e3));
}

// src/shared/signing.ts
var import_node_crypto = require("node:crypto");
function signCapture(secret, sha256, id, time) {
  return (0, import_node_crypto.createHmac)("sha256", secret).update(`${sha256}|${id}|${time}`).digest("hex");
}
function verifySignature(secret, sig, sha256, id, time) {
  const want = Buffer.from(signCapture(secret, sha256, id, time), "hex");
  let got;
  try {
    got = Buffer.from(String(sig), "hex");
  } catch {
    return false;
  }
  return got.length === want.length && (0, import_node_crypto.timingSafeEqual)(got, want);
}
function resolveSignSecret(src) {
  const fromConvar = src.getConvar("fxshot_sign_secret").trim();
  if (fromConvar !== "") return fromConvar;
  const stored = src.kvpGet("fxshot:sign_secret");
  if (typeof stored === "string" && stored.trim() !== "") return stored.trim();
  const fresh = src.randomHex();
  src.kvpSet("fxshot:sign_secret", fresh);
  return fresh;
}

// src/shared/watermark.ts
var MAX_TEXT = 200;
function stripColorCodes(s) {
  return String(s).replace(/\^[0-9a-zA-Z*_=~]/g, "");
}
function cleanValue(s, max) {
  const t2 = Array.from(stripColorCodes(s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/[{}]/g, "")).slice(0, max).join("").trim();
  return t2;
}
function fillTemplate(template, ctx) {
  const values = {
    server: cleanValue(ctx.server, 64),
    id: ctx.playerId === void 0 ? "" : cleanValue(String(ctx.playerId), 8),
    name: ctx.playerName === void 0 ? "" : cleanValue(ctx.playerName, 32)
  };
  const filled = template.replace(/\{(server|id|name)\}/g, (_m, k) => values[k] ?? "");
  const tidy = filled.replace(/#(?=\s|$)/g, "").replace(/\s+/g, " ").replace(/([|•·\-–—])(\s*[|•·\-–—])+/g, "$1").replace(/^[\s|•·\-–—]+|[\s|•·\-–—]+$/g, "").trim();
  return Array.from(tidy).slice(0, MAX_TEXT).join("");
}
function specFrom(config2, text, ctx) {
  const filled = fillTemplate(text, ctx);
  if (filled === "") return void 0;
  const spec = { text: filled, position: config2.watermark.position, opacity: config2.watermark.opacity, size: config2.watermark.size };
  return isWatermarkSpec(spec) ? spec : void 0;
}
function resolveWatermark(config2, requested, ctx) {
  if (requested === false) return void 0;
  if (typeof requested === "string" && requested.trim() !== "") return specFrom(config2, requested, ctx);
  if (requested === true) return specFrom(config2, config2.watermark.text, ctx);
  if (isWatermarkSpec(requested)) return { ...requested, text: fillTemplate(requested.text, ctx) || requested.text };
  if (config2.watermark.enabled) return specFrom(config2, config2.watermark.text, ctx);
  return void 0;
}
function replaySettings(config2) {
  const r = config2.replay;
  if (!r.enabled) return null;
  return { seconds: r.seconds, fps: r.fps, height: r.height, bitrate: r.bitrate, keyframeSeconds: r.keyframeSeconds, maxAfterSeconds: r.maxAfterSeconds, hud: r.hud };
}
function buildClientSettings(config2, ctx) {
  return {
    replay: replaySettings(config2),
    watermark: config2.watermark.enabled ? specFrom(config2, config2.watermark.text, ctx) ?? null : null,
    locale: config2.locale
  };
}

// src/shared/safepath.ts
var nodePath = __toESM(require("node:path"), 1);
var RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
function resolveInside(root, name, allowedExts, pathImpl = nodePath) {
  if (typeof name !== "string" || name.length === 0 || name.length > 255) return { ok: false, reason: "invalid" };
  if (name.includes("\0")) return { ok: false, reason: "nul" };
  if (/^[\\/]/.test(name) || /^[a-zA-Z]:/.test(name) || pathImpl.isAbsolute(name)) return { ok: false, reason: "absolute" };
  if (/[\x00-\x1f<>:"|?*]/.test(name)) return { ok: false, reason: "illegal_chars" };
  const segments = name.split(/[\\/]+/).filter((s) => s !== "" && s !== ".");
  if (segments.length === 0) return { ok: false, reason: "invalid" };
  for (const seg of segments) {
    if (seg === "..") return { ok: false, reason: "traversal" };
    if (/[. ]$/.test(seg)) return { ok: false, reason: "illegal_chars" };
    if (RESERVED.test(seg.split(".")[0].trim())) return { ok: false, reason: "reserved" };
  }
  const last = segments[segments.length - 1];
  const dot = last.lastIndexOf(".");
  const ext = dot > 0 ? last.slice(dot + 1).toLowerCase() : "";
  if (!ext || !allowedExts.some((e) => e.replace(/^\./, "").toLowerCase() === ext)) return { ok: false, reason: "extension" };
  const base = pathImpl.resolve(root);
  const full = pathImpl.resolve(base, ...segments);
  const rel = pathImpl.relative(base, full);
  if (rel === "" || rel === ".." || rel.startsWith(".." + pathImpl.sep) || pathImpl.isAbsolute(rel)) return { ok: false, reason: "escape" };
  return { ok: true, path: full };
}

// src/shared/bitrate.ts
function streamBitrateCap(latentBps, durationSec) {
  if (!(latentBps > 0) || !(durationSec > 0)) return 0;
  return Math.floor(8 * latentBps * (durationSec + 30) / durationSec * 0.9);
}

// src/server/requests.ts
var import_node_crypto3 = require("node:crypto");
var import_node_fs3 = require("node:fs");
var nodePath4 = __toESM(require("node:path"), 1);

// src/shared/chunks.ts
var ChunkAssembler = class _ChunkAssembler {
  constructor(p) {
    this.count = 0;
    this.bytes = 0;
    const err = _ChunkAssembler.validate(p);
    if (err) throw new RangeError(err);
    this.total = p.total;
    this.size = p.size;
    this.maxBytes = p.maxBytes;
    this.maxChunkBytes = p.maxChunkBytes;
    this.parts = new Array(p.total);
  }
  /** Returns an error message for invalid parameters, otherwise null. */
  static validate(p) {
    if (!Number.isInteger(p.total) || p.total < 1) return "total must be a positive integer";
    if (!Number.isInteger(p.size) || p.size < 1) return "size must be a positive integer";
    if (!Number.isFinite(p.maxBytes) || p.size > p.maxBytes) return "size exceeds maxBytes";
    if (!Number.isFinite(p.maxChunkBytes) || p.maxChunkBytes < 1) return "maxChunkBytes must be positive";
    if (p.total > p.size) return "total exceeds size";
    return null;
  }
  get received() {
    return this.bytes;
  }
  get isComplete() {
    return this.count === this.total;
  }
  add(index, data) {
    if (!Number.isInteger(index) || index < 0 || index >= this.total) return "index_out_of_range";
    if (this.parts[index] !== void 0) return "duplicate";
    if (data.length === 0) return "empty_chunk";
    if (data.length > this.maxChunkBytes) return "chunk_too_large";
    if (this.bytes + data.length > this.maxBytes) return "too_large";
    if (this.bytes + data.length > this.size) return "size_exceeded";
    this.parts[index] = data;
    this.count++;
    this.bytes += data.length;
    if (this.count === this.total) {
      if (this.bytes !== this.size) {
        return "size_mismatch";
      }
      return "done";
    }
    return "ok";
  }
  /** Concatenation in index order. Throws if not complete. */
  result() {
    if (!this.isComplete) throw new Error("incomplete");
    const out = new Uint8Array(this.bytes);
    let off = 0;
    for (const p of this.parts) {
      out.set(p, off);
      off += p.length;
    }
    return out;
  }
};

// src/shared/errors.ts
var ERROR_CODES = [
  "timeout",
  "too_large",
  "rate_limited",
  "busy",
  "capture_failed",
  "capture_unavailable",
  "upload_failed",
  "bad_request",
  "player_dropped",
  "unsupported",
  "target_failed",
  /** 9.3 the player's replay buffer is not running */
  "replay_off",
  /** 9.6 the admin lacks the ACE for this panel op */
  "forbidden"
];
function isErrorCode(value) {
  return typeof value === "string" && ERROR_CODES.includes(value);
}
function toErrorCode(value, fallback = "capture_failed") {
  return isErrorCode(value) ? value : fallback;
}

// src/shared/magic.ts
function startsWith(b, sig, offset = 0) {
  if (b.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (b[offset + i] !== sig[i]) return false;
  return true;
}
function sniffMime(bytes) {
  if (startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10])) return "image/png";
  if (startsWith(bytes, [255, 216, 255])) return "image/jpeg";
  if (startsWith(bytes, [82, 73, 70, 70]) && startsWith(bytes, [87, 69, 66, 80], 8)) return "image/webp";
  if (startsWith(bytes, [26, 69, 223, 163])) return "video/webm";
  if (startsWith(bytes, [102, 116, 121, 112], 4)) return "video/mp4";
  return null;
}
function baseType(mime) {
  const b = mime.split(";")[0].trim().toLowerCase();
  return b === "image/jpg" ? "image/jpeg" : b;
}
function mimeMatches(claimed, sniffed) {
  if (typeof claimed !== "string" || sniffed === null) return false;
  return baseType(claimed) === baseType(sniffed);
}

// src/shared/ranges.ts
var RANGE_MAX_PIECES = 1e5;
var RANGE_MAX_PIECE_BYTES = 262144;
var RangeTracker = class {
  constructor(p) {
    this.bySeq = /* @__PURE__ */ new Map();
    /** Sorted, non-overlapping [start, end) ranges. */
    this.ranges = [];
    this.bytes = 0;
    this.endPieces = -1;
    this.endSize = -1;
    if (!Number.isFinite(p.maxBytes) || p.maxBytes < 1) throw new RangeError("maxBytes must be positive");
    this.maxBytes = p.maxBytes;
    this.maxPieceBytes = p.maxPieceBytes ?? RANGE_MAX_PIECE_BYTES;
    this.maxPieces = p.maxPieces ?? RANGE_MAX_PIECES;
  }
  get received() {
    return this.bytes;
  }
  get count() {
    return this.bySeq.size;
  }
  get ended() {
    return this.endPieces >= 0;
  }
  get size() {
    return this.endSize;
  }
  get isComplete() {
    return this.endPieces >= 0 && this.bySeq.size === this.endPieces;
  }
  /** Index of the first range that ends after `pos`. */
  lowerBound(pos) {
    let lo = 0;
    let hi = this.ranges.length;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (this.ranges[mid][1] <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  add(seq, offset, length) {
    if (!Number.isInteger(seq) || seq < 0 || seq >= this.maxPieces) return "bad_seq";
    if (this.endPieces >= 0 && seq >= this.endPieces) return "bad_seq";
    if (!Number.isSafeInteger(offset) || offset < 0) return "bad_offset";
    if (this.bySeq.has(seq)) return "duplicate";
    if (!Number.isInteger(length) || length <= 0) return "empty_piece";
    if (length > this.maxPieceBytes) return "piece_too_large";
    const end = offset + length;
    if (end > this.maxBytes) return "too_large";
    if (this.endSize >= 0 && end > this.endSize) return "size_mismatch";
    const i = this.lowerBound(offset);
    if (i < this.ranges.length && this.ranges[i][0] < end) return "overlap";
    this.ranges.splice(i, 0, [offset, end]);
    this.bySeq.set(seq, [offset, length]);
    this.bytes += length;
    return this.check();
  }
  /** The sender's end marker: `pieces` pieces totalling `size` bytes. */
  end(pieces, size) {
    if (this.endPieces >= 0) return "bad_end";
    if (!Number.isInteger(pieces) || pieces < 1 || pieces > this.maxPieces) return "bad_end";
    if (!Number.isInteger(size) || size < 1 || size < pieces) return "bad_end";
    if (size > this.maxBytes) return "too_large";
    for (const seq of this.bySeq.keys()) if (seq >= pieces) return "bad_end";
    if (this.bytes > size) return "size_mismatch";
    const last = this.ranges[this.ranges.length - 1];
    if (last && last[1] > size) return "size_mismatch";
    this.endPieces = pieces;
    this.endSize = size;
    return this.check();
  }
  check() {
    if (!this.isComplete) return "ok";
    return this.bytes === this.endSize ? "done" : "size_mismatch";
  }
};

// src/shared/ratelimit.ts
var RateLimiter = class {
  constructor(now, windowMs = 6e4) {
    this.now = now;
    this.windowMs = windowMs;
    this.hits = /* @__PURE__ */ new Map();
  }
  /** Records a hit and returns true if it is allowed; rejected hits are not recorded. */
  hit(key, limitPerMinute) {
    const now = this.now();
    const list = (this.hits.get(key) ?? []).filter((t2) => now - t2 < this.windowMs);
    if (list.length >= limitPerMinute) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    return true;
  }
  reset(key) {
    this.hits.delete(key);
  }
  /** Drops keys with no hits inside the window. */
  prune() {
    const now = this.now();
    for (const [k, list] of this.hits) {
      if (!list.some((t2) => now - t2 < this.windowMs)) this.hits.delete(k);
    }
  }
};

// src/shared/tokens.ts
var TokenStore = class {
  constructor(deps) {
    this.deps = deps;
    this.map = /* @__PURE__ */ new Map();
  }
  create(data, ttlMs) {
    let token;
    do {
      const bytes = this.deps.random(16);
      token = "";
      for (let i = 0; i < 16; i++) token += (bytes[i] & 255).toString(16).padStart(2, "0");
    } while (this.map.has(token));
    this.map.set(token, { data, expires: this.deps.now() + ttlMs });
    return token;
  }
  get(token) {
    const e = this.map.get(token);
    if (!e) return void 0;
    if (e.expires <= this.deps.now()) {
      this.map.delete(token);
      return void 0;
    }
    return e.data;
  }
  /** One-time retrieval: returns the data and removes it. */
  take(token) {
    const data = this.get(token);
    if (data !== void 0) this.map.delete(token);
    return data;
  }
  delete(token) {
    return this.map.delete(token);
  }
  get size() {
    return this.map.size;
  }
  /** Live (non-expired) entries. */
  entries() {
    const now = this.deps.now();
    const out = [];
    for (const [k, e] of this.map) if (e.expires > now) out.push([k, e.data]);
    return out;
  }
  /** Removes and returns expired entries. */
  sweep() {
    const now = this.deps.now();
    const expired = [];
    for (const [token, e] of this.map) {
      if (e.expires <= now) {
        expired.push({ token, data: e.data });
        this.map.delete(token);
      }
    }
    return expired;
  }
};

// src/server/capturefile.ts
var import_node_crypto2 = require("node:crypto");
var import_node_fs = require("node:fs");
var nodePath2 = __toESM(require("node:path"), 1);

// src/shared/webm.ts
var ID_EBML = 440786851;
var ID_SEGMENT = 408125543;
var ID_SEEKHEAD = 290298740;
var ID_INFO = 357149030;
var ID_CLUSTER = 524531317;
var ID_TIMECODE_SCALE = 2807729;
var ID_DURATION = 17545;
var ID_VOID = 236;
function readHeader(b, pos) {
  if (pos >= b.length) return null;
  const first = b[pos];
  let idLen = 1;
  while (idLen <= 4 && !(first & 128 >> idLen - 1)) idLen++;
  if (idLen > 4) return null;
  if (pos + idLen >= b.length) return null;
  let id = 0;
  for (let i = 0; i < idLen; i++) id = id * 256 + b[pos + i];
  const sp = pos + idLen;
  const s0 = b[sp];
  let sizeLen = 1;
  while (sizeLen <= 8 && !(s0 & 128 >> sizeLen - 1)) sizeLen++;
  if (sizeLen > 8 || sp + sizeLen > b.length) return null;
  let size = s0 & 255 >> sizeLen;
  let allOnes = size === 255 >> sizeLen;
  for (let i = 1; i < sizeLen; i++) {
    const v = b[sp + i];
    if (v !== 255) allOnes = false;
    size = size * 256 + v;
  }
  return { id, idLen, size: allOnes ? null : size, sizeLen };
}
function encodeSize(value, len) {
  if (!Number.isSafeInteger(value) || value < 0) return null;
  if (value > Math.pow(2, 7 * len) - 2) return null;
  const out = new Uint8Array(len);
  let v = value;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] = out[0] | 128 >> len - 1;
  return out;
}
function readUint(b, pos, len) {
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + b[pos + i];
  return v;
}
function voidElement(len) {
  if (len < 2) return null;
  const out = new Uint8Array(len);
  out[0] = ID_VOID;
  if (len - 2 <= 126) {
    out[1] = 128 | len - 2;
    return out;
  }
  if (len - 3 > 16382) return null;
  const n = len - 3;
  out[1] = 64 | n >> 8;
  out[2] = n & 255;
  return out;
}
function patchWebmDuration(head, durationMs) {
  if (!(durationMs > 0) || !Number.isFinite(durationMs)) return null;
  const eb = readHeader(head, 0);
  if (!eb || eb.id !== ID_EBML || eb.size === null) return null;
  const segPos = eb.idLen + eb.sizeLen + eb.size;
  const seg = readHeader(head, segPos);
  if (!seg || seg.id !== ID_SEGMENT) return null;
  const segData = segPos + seg.idLen + seg.sizeLen;
  let info = null;
  const seeks = [];
  let pos = segData;
  let replaced = segData;
  while (pos < head.length) {
    const h = readHeader(head, pos);
    if (!h || h.id === ID_CLUSTER) break;
    if (h.size === null) return null;
    const dataStart = pos + h.idLen + h.sizeLen;
    const end = dataStart + h.size;
    if (end > head.length) break;
    if (h.id === ID_INFO && !info) info = { start: pos, dataStart, end, hdr: h };
    if (h.id === ID_SEEKHEAD) seeks.push({ start: pos, end });
    pos = end;
    replaced = end;
  }
  if (!info) return null;
  let timecodeScale = 1e6;
  let dur = null;
  let p = info.dataStart;
  while (p < info.end) {
    const h = readHeader(head, p);
    if (!h || h.size === null) return null;
    const ds = p + h.idLen + h.sizeLen;
    if (ds + h.size > info.end) return null;
    if (h.id === ID_TIMECODE_SCALE && h.size >= 1 && h.size <= 6) timecodeScale = readUint(head, ds, h.size) || timecodeScale;
    if (h.id === ID_DURATION) dur = { dataStart: ds, size: h.size };
    p = ds + h.size;
  }
  const value = durationMs * 1e6 / timecodeScale;
  const edits = [];
  let added = 0;
  if (dur) {
    if (dur.size !== 4 && dur.size !== 8) return null;
    const bytes = new Uint8Array(dur.size);
    const dv = new DataView(bytes.buffer);
    if (dur.size === 8) dv.setFloat64(0, value);
    else dv.setFloat32(0, value);
    edits.push({ start: dur.dataStart, end: dur.dataStart + dur.size, bytes });
  } else {
    const bytes = new Uint8Array(11);
    bytes[0] = 68;
    bytes[1] = 137;
    bytes[2] = 136;
    new DataView(bytes.buffer).setFloat64(3, value);
    edits.push({ start: info.end, end: info.end, bytes });
    added = bytes.length;
    const newSize = encodeSize(info.hdr.size + added, info.hdr.sizeLen);
    if (!newSize) return null;
    edits.push({ start: info.start + info.hdr.idLen, end: info.dataStart, bytes: newSize });
    if (seg.size !== null) {
      const ns = encodeSize(seg.size + added, seg.sizeLen);
      if (!ns) return null;
      edits.push({ start: segPos + seg.idLen, end: segData, bytes: ns });
    }
    for (const s of seeks) {
      const v = voidElement(s.end - s.start);
      if (!v) return null;
      edits.push({ start: s.start, end: s.end, bytes: v });
    }
  }
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  const total = replaced + added;
  const out = new Uint8Array(new ArrayBuffer(total));
  let r = 0;
  let w = 0;
  for (const e of edits) {
    if (e.start < r || e.end > replaced) return null;
    out.set(head.subarray(r, e.start), w);
    w += e.start - r;
    out.set(e.bytes, w);
    w += e.bytes.length;
    r = e.end;
  }
  out.set(head.subarray(r, replaced), w);
  w += replaced - r;
  if (w !== total) return null;
  return { bytes: out, replaced };
}

// src/server/capturefile.ts
var WEBM_HEAD_BYTES = 16384;
var PartFile = class {
  constructor(path) {
    this.path = path;
    this.chain = Promise.resolve();
    this.done = false;
  }
  /** Queues a write of `bytes` at `offset`. Never throws; errors are reported by `settle()`. */
  write(offset, bytes) {
    this.chain = this.chain.then(async () => {
      if (this.error !== void 0 || this.done) return;
      try {
        if (!this.fh) {
          await import_node_fs.promises.mkdir(nodePath2.dirname(this.path), { recursive: true });
          this.fh = await import_node_fs.promises.open(this.path, "w");
        }
        let written = 0;
        while (written < bytes.length) {
          const r = await this.fh.write(bytes, written, bytes.length - written, offset + written);
          if (r.bytesWritten <= 0) throw new Error("short write");
          written += r.bytesWritten;
        }
      } catch (e) {
        this.error = e;
      }
    });
  }
  /** Resolves once every queued write ran; rejects with the first write error. */
  async settle() {
    await this.chain;
    if (this.error !== void 0) throw this.error;
  }
  /** Waits for the queue, then closes the handle (the file stays). */
  async close() {
    await this.chain;
    this.done = true;
    const fh = this.fh;
    this.fh = void 0;
    if (fh) await fh.close();
  }
  /** Abort: closes and deletes the file. Never throws. */
  async discard() {
    var _a;
    try {
      await this.chain;
    } catch {
    }
    this.done = true;
    try {
      await ((_a = this.fh) == null ? void 0 : _a.close());
    } catch {
    }
    this.fh = void 0;
    await import_node_fs.promises.unlink(this.path).catch(() => void 0);
  }
};
async function readHead(path, n = WEBM_HEAD_BYTES) {
  const fh = await import_node_fs.promises.open(path, "r");
  try {
    const buf = new Uint8Array(n);
    const r = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, r.bytesRead);
  } finally {
    await fh.close();
  }
}
function hashFile(path) {
  return new Promise((resolve5, reject) => {
    const h = (0, import_node_crypto2.createHash)("sha256");
    let size = 0;
    const s = (0, import_node_fs.createReadStream)(path);
    s.on("data", (c) => {
      const b = typeof c === "string" ? Buffer.from(c) : c;
      size += b.length;
      h.update(b);
    });
    s.on("error", reject);
    s.on("end", () => resolve5({ sha256: h.digest("hex"), size }));
  });
}
async function patchDurationOnDisk(path, durationMs) {
  if (durationMs === void 0 || !(durationMs > 0)) return false;
  let patch = null;
  try {
    patch = patchWebmDuration(await readHead(path), durationMs);
  } catch {
    return false;
  }
  if (!patch) return false;
  const out = path + ".fin";
  try {
    await new Promise((resolve5, reject) => {
      const w = (0, import_node_fs.createWriteStream)(out);
      w.on("error", reject);
      w.on("finish", () => resolve5());
      w.write(patch.bytes);
      const r = (0, import_node_fs.createReadStream)(path, { start: patch.replaced });
      r.on("error", (e) => {
        w.destroy();
        reject(e);
      });
      r.pipe(w);
    });
    await import_node_fs.promises.rename(out, path);
    return true;
  } catch {
    await import_node_fs.promises.unlink(out).catch(() => void 0);
    return false;
  }
}
async function cleanTmp(tmpDir) {
  let n = 0;
  let names;
  try {
    names = await import_node_fs.promises.readdir(tmpDir);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!/\.(part|fin)$/.test(name)) continue;
    try {
      await import_node_fs.promises.unlink(nodePath2.join(tmpDir, name));
      n++;
    } catch {
    }
  }
  return n;
}

// src/server/record.ts
var import_node_fs2 = require("node:fs");
var nodePath3 = __toESM(require("node:path"), 1);

// src/shared/protocol.ts
var THUMB_MAX_B64 = 65536;

// src/server/record.ts
function decodeThumb(b64) {
  if (typeof b64 !== "string" || b64.length === 0 || b64.length > THUMB_MAX_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return void 0;
  const bytes = new Uint8Array(Buffer.from(b64, "base64"));
  return sniffMime(bytes) === "image/jpeg" ? bytes : void 0;
}
function relativeInside(root, abs) {
  const r = nodePath3.relative(nodePath3.resolve(root), nodePath3.resolve(abs));
  if (r === "" || r.startsWith("..") || nodePath3.isAbsolute(r)) return void 0;
  return r.split(nodePath3.sep).join("/");
}
function createRecorder(deps) {
  return async (input) => {
    var _a;
    const { cap, results } = input;
    const time = deps.now().toISOString();
    const diskPath = (_a = results.find((r) => r.ok && r.target === "disk" && r.path)) == null ? void 0 : _a.path;
    const file = diskPath ? relativeInside(deps.saveRoot, diskPath) : void 0;
    let thumb;
    if (deps.config.thumbnails && cap.thumb && input.source !== "compat") {
      try {
        const abs = file ? `${nodePath3.resolve(deps.saveRoot, file)}.thumb.jpg` : nodePath3.join(deps.saveRoot, ".thumbs", `${cap.id}.jpg`);
        await import_node_fs2.promises.mkdir(nodePath3.dirname(abs), { recursive: true });
        await import_node_fs2.promises.writeFile(abs, cap.thumb);
        thumb = relativeInside(deps.saveRoot, abs);
      } catch (e) {
        deps.log.warn(`thumbnail not written: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const secret = deps.config.signing.enabled ? deps.secret() : void 0;
    const targets = {};
    for (const r of results) {
      if (r.target === "callback") continue;
      targets[r.target] = { ok: r.ok, ...r.url ? { url: r.url } : {}, ...r.msg ? { msg: r.msg } : {}, ...r.error ? { error: r.error } : {} };
    }
    const entry = {
      id: cap.id,
      time,
      kind: cap.kind,
      mime: cap.mime,
      bytes: cap.size,
      ...cap.width !== void 0 ? { width: cap.width } : {},
      ...cap.height !== void 0 ? { height: cap.height } : {},
      ...cap.durationMs !== void 0 ? { durationMs: cap.durationMs } : {},
      ...file ? { file } : {},
      ...thumb ? { thumb } : {},
      player: { id: Number(cap.player), name: cap.playerName ?? "", ...input.license ? { license: input.license } : {} },
      source: input.source,
      ...input.by ? { by: input.by } : {},
      ...cap.reason ? { reason: cap.reason } : {},
      targets,
      sha256: cap.sha256,
      ...secret ? { sig: signCapture(secret, cap.sha256, cap.id, time) } : {},
      ...input.flagged ? { flagged: true } : {},
      blank: cap.blank,
      ...input.codec ? { codec: input.codec } : {},
      ...input.hud !== void 0 ? { hud: input.hud } : {}
    };
    await deps.catalog.append(entry);
    return entry;
  };
}

// src/server/requests.ts
function safeCall(log2, fn, ...args) {
  if (typeof fn !== "function") return;
  try {
    fn(...args);
  } catch (e) {
    log2 == null ? void 0 : log2.error(`callback threw: ${e instanceof Error ? e.message : String(e)}`);
  }
}
function hex(bytes) {
  let s = "";
  for (const b of bytes) s += (b & 255).toString(16).padStart(2, "0");
  return s;
}
var VIDEO_UPLOAD_GRACE_MS = 4e4;
function autoClipBudget(config2, targets) {
  let best = Infinity;
  for (const t2 of targets) {
    const tc = Object.prototype.hasOwnProperty.call(config2.targets, t2) ? config2.targets[t2] : void 0;
    if (tc && typeof tc.maxBytes === "number" && tc.maxBytes < best) best = tc.maxBytes;
  }
  return Math.min(Number.isFinite(best) ? best : config2.maxVideoBytes, config2.maxVideoBytes);
}
var num = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : void 0;
var LARGE_RESULT_BYTES = 32 * 1024 * 1024;
var sha256Of = (b) => (0, import_node_crypto3.createHash)("sha256").update(b).digest("hex");
var MAX_PLAYER_NAME = 64;
var RequestManager = class {
  constructor(deps) {
    this.deps = deps;
    this.byPlayer = /* @__PURE__ */ new Map();
    /** Strong index so a timeout can always fail its request, even if the store already expired the token. */
    this.live = /* @__PURE__ */ new Map();
    this.store = new TokenStore({ now: deps.now, random: deps.random });
    this.limiter = new RateLimiter(deps.now);
  }
  get pendingCount() {
    return this.store.size;
  }
  pruneLimiter() {
    this.limiter.prune();
  }
  /** Resolves a user supplied target spec; undefined result means invalid. */
  resolveTargets(spec, fallback = ["disk"]) {
    const raw2 = spec === void 0 || spec === null ? fallback : Array.isArray(spec) ? spec : [spec];
    const out = [];
    for (const t2 of raw2) {
      if (typeof t2 !== "string") return void 0;
      const name = t2.trim();
      if (name !== "callback" && name !== "disk" && !Object.prototype.hasOwnProperty.call(this.deps.config.targets, name)) return void 0;
      if (!out.includes(name)) out.push(name);
    }
    return out.length > 0 ? out : void 0;
  }
  request(p, cb) {
    var _a, _b, _c, _d;
    const { config: config2 } = this.deps;
    const player = String(p.player);
    const fail2 = (code) => safeCall(this.deps.log, cb, code);
    if (p.kind === "replay" && !config2.replay.enabled) return fail2("replay_off");
    const name = this.deps.playerName(player);
    if (name === void 0 || name === null || name === "") return fail2("player_dropped");
    const targets = this.resolveTargets(p.targets);
    if (!targets) {
      this.deps.log.warn(`request for player ${player} rejected: unknown target`);
      return fail2("bad_request");
    }
    if (this.byPlayer.has(player)) return fail2("busy");
    if (this.store.size >= config2.rateLimit.maxPendingGlobal) return fail2("busy");
    const limit = p.kind === "image" ? config2.rateLimit.imagesPerMinute : config2.rateLimit.clipsPerMinute;
    if (!this.limiter.hit(`${player}:${p.kind}`, limit)) return fail2("rate_limited");
    const given = typeof p.options === "object" && p.options !== null ? p.options : {};
    const raw2 = {
      ...given,
      watermark: resolveWatermark(config2, given.watermark, { server: ((_b = (_a = this.deps).serverName) == null ? void 0 : _b.call(_a)) ?? "", playerId: player, playerName: name.slice(0, MAX_PLAYER_NAME) })
    };
    let opts;
    let ttlMs = config2.requestTimeoutSeconds * 1e3;
    if (typeof raw2.timeout === "number" && Number.isFinite(raw2.timeout)) ttlMs = Math.min(300, Math.max(5, raw2.timeout)) * 1e3;
    let maxBytes;
    let hud = true;
    if (p.kind === "video") {
      const v = normalizeVideoOptions(raw2, limitsFromConfig(config2));
      if (v.maxBytes === void 0) v.maxBytes = autoClipBudget(config2, targets);
      opts = v;
      hud = v.hud;
      ttlMs += v.duration * 1e3 + VIDEO_UPLOAD_GRACE_MS;
      maxBytes = config2.maxVideoBytes;
    } else if (p.kind === "replay") {
      const r = normalizeReplayOptions(raw2, config2.replay.seconds, config2.replay.maxAfterSeconds);
      const mb = typeof raw2.maxBytes === "number" && Number.isFinite(raw2.maxBytes) && raw2.maxBytes > 0 ? Math.floor(raw2.maxBytes) : autoClipBudget(config2, targets);
      r.maxBytes = Math.max(1, Math.min(mb, config2.maxVideoBytes));
      opts = r;
      hud = config2.replay.hud;
      ttlMs += r.after * 1e3 + VIDEO_UPLOAD_GRACE_MS;
      maxBytes = config2.maxVideoBytes;
    } else {
      const img = normalizeImageOptions(raw2);
      delete img.headers;
      opts = img;
      hud = img.hud;
      maxBytes = config2.maxImageBytes;
    }
    const fragments = this.deps.fragmentLimit ?? null;
    const up = config2.upload;
    const latentBps = fragments === null ? up.latentBytesPerSecond : Math.min(up.latentBytesPerSecond, relayBudget(fragments).bytesPerSecond);
    const chunkBytes = fragments === null ? up.chunkBytes : Math.min(up.chunkBytes, LIMITED_CHUNK_BYTES);
    if (fragments !== null) {
      const bytes = p.kind === "video" ? streamBitrateCap(limitedUploadRate(fragments, latentBps), opts.duration) / 8 * opts.duration : maxBytes;
      ttlMs += slowUploadMs(fragments, latentBps, Math.min(bytes, maxBytes));
    }
    const id = hex(this.deps.random(8));
    let source2 = p.source ?? "export";
    if (p.kind === "replay" && (source2 === "command" || source2 === "export")) source2 = "replay";
    const pending = {
      id,
      token: "",
      player,
      kind: p.kind,
      targets,
      reason: typeof p.reason === "string" ? p.reason : void 0,
      discordContent: p.discordContent,
      diskPath: p.diskPath,
      source: source2,
      by: p.by,
      flagged: p.flagged === true,
      hud,
      maxBytes,
      chunkBytes,
      cb,
      timer: void 0,
      stream: p.kind !== "image",
      nextIndex: 0,
      playerName: name,
      license: (_d = (_c = this.deps).playerLicense) == null ? void 0 : _d.call(_c, player)
    };
    const token = this.store.create(pending, ttlMs);
    pending.token = token;
    this.byPlayer.set(player, token);
    this.live.set(token, pending);
    pending.timer = this.deps.timers.set(() => this.abort(token, "timeout"), ttlMs);
    const payload = {
      id,
      kind: p.kind,
      opts,
      upload: {
        mode: config2.upload.mode,
        path: `/${this.deps.resourceName}/up/${token}`,
        token,
        chunkBytes,
        latentBps,
        ...fragments === null ? {} : { fragmentsPerSecond: relayBudget(fragments).fragmentsPerSecond },
        maxBytes,
        stream: p.kind !== "image"
      }
    };
    try {
      this.deps.sendRequest(player, payload);
    } catch (e) {
      this.deps.log.error(`could not send request to player ${player}: ${e instanceof Error ? e.message : String(e)}`);
      this.abort(token, "upload_failed");
    }
  }
  /**
   * The request that is pending for a player (the id the client knows from `fxshot:req`), e.g. to stop a clip
   * early with `fxshot:stop`.
   */
  currentRequest(player) {
    const token = this.byPlayer.get(String(player));
    const p = token ? this.live.get(token) : void 0;
    return p ? { id: p.id, kind: p.kind, source: p.source, ...p.by ? { by: p.by } : {} } : void 0;
  }
  /** The player a pending request belongs to. */
  playerOfRequest(id) {
    for (const p of this.live.values()) if (p.id === id) return p.player;
    return void 0;
  }
  /** Token exists and is alive. */
  peek(token) {
    const p = this.store.get(token);
    return p ? { chunkBytes: p.chunkBytes, maxBytes: p.maxBytes } : void 0;
  }
  /** Fails a pending request (no-op for unknown tokens). */
  abort(token, code) {
    var _a;
    const p = this.live.get(token);
    if (!p) return false;
    this.store.delete(token);
    this.release(p);
    void ((_a = p.part) == null ? void 0 : _a.discard());
    safeCall(this.deps.log, p.cb, code);
    return true;
  }
  /** `fxshot:fail` from a client. */
  clientFail(source2, token, errorCode) {
    if (typeof token !== "string") return;
    const p = this.store.get(token);
    if (!p || p.player !== String(source2)) return;
    this.abort(token, toErrorCode(errorCode));
  }
  playerDropped(player) {
    const token = this.byPlayer.get(String(player));
    if (token) this.abort(token, "player_dropped");
  }
  /** Ownership check for the latent path. */
  owns(token, source2) {
    const p = this.store.get(token);
    return !!p && p.player === String(source2);
  }
  release(p) {
    this.live.delete(p.token);
    this.deps.timers.clear(p.timer);
    if (this.byPlayer.get(p.player) === p.token) this.byPlayer.delete(p.player);
  }
  /** Validates chunk parameters without consuming anything. */
  precheck(token, c) {
    const p = this.store.get(token);
    if (!p) return { ok: false, error: "bad_request", status: 403 };
    return this.validate(p, c, true);
  }
  /**
   * `ordered`: HTTP chunks are sent one at a time and must arrive in order. Latent events are not ordered:
   * FXServer's EventReassemblyComponent sends all pending latent events round-robin, so a smaller last chunk
   * can complete before the first one. The assembler still rejects duplicates and out-of-range indexes.
   */
  validate(p, c, ordered) {
    const bad = (error, status = 400) => ({ ok: false, error, status });
    if (![c.i, c.n, c.size].every((x) => Number.isInteger(x) && x >= 0)) return bad("bad_request");
    if (typeof c.mime !== "string" || c.mime.length === 0 || c.mime.length > 100) return bad("bad_request");
    if (c.size > p.maxBytes) return bad("too_large", 413);
    if (c.n < 1 || c.size < 1 || c.n > c.size || c.n > 4096) return bad("bad_request");
    if (c.n < Math.ceil(c.size / p.chunkBytes)) return bad("bad_request");
    if (ordered && c.i !== p.nextIndex) return bad("bad_request");
    if (!ordered && c.i >= c.n) return bad("bad_request");
    if (p.assembler && (c.n !== p.n || c.size !== p.size || c.mime !== p.mime)) return bad("bad_request");
    return { ok: true };
  }
  /**
   * Adds one chunk. Any error aborts the request (callback gets the error code).
   * `source` is only given by the latent path, where the owning player is known.
   */
  accept(token, c, bytes, source2) {
    const p = this.store.get(token);
    if (!p) return { ok: false, error: "bad_request", status: 403 };
    if (source2 !== void 0 && p.player !== String(source2)) return { ok: false, error: "bad_request", status: 403 };
    const fail2 = (error, status = 400) => {
      this.abort(token, error);
      return { ok: false, error, status };
    };
    const via = source2 !== void 0 ? "latent" : "http";
    if (via === "latent" && p.via === "http") {
      p.assembler = void 0;
      p.nextIndex = 0;
      p.n = p.size = p.mime = void 0;
    }
    if (p.via === "latent" && via === "http") return fail2("bad_request");
    p.via = via;
    const v = this.validate(p, c, via === "http");
    if (!v.ok) return fail2(v.error, v.status);
    if (bytes.length > p.chunkBytes) return fail2("too_large", 413);
    if (!p.assembler) {
      p.assembler = new ChunkAssembler({ total: c.n, size: c.size, maxBytes: p.maxBytes, maxChunkBytes: p.chunkBytes });
      p.n = c.n;
      p.size = c.size;
      p.mime = c.mime;
    }
    if (c.meta) p.meta = { ...p.meta, ...c.meta };
    const r = p.assembler.add(c.i, bytes);
    if (r !== "ok" && r !== "done") {
      return r === "chunk_too_large" || r === "too_large" ? fail2("too_large", 413) : fail2("bad_request");
    }
    p.nextIndex++;
    if (r === "ok") return { ok: true, done: false };
    const data = p.assembler.result();
    const sniffed = sniffMime(data);
    const family = p.kind === "image" ? "image/" : "video/";
    if (sniffed === null || !sniffed.startsWith(family) || !mimeMatches(p.mime, sniffed)) return fail2("bad_request");
    this.store.take(token);
    this.release(p);
    void this.finish(p, { bytes: data, size: data.length, sha256: sha256Of(data) }, sniffed);
    return { ok: true, done: true, result: { id: p.id, bytes: data.length, mime: sniffed } };
  }
  /**
   * DESIGN 9.2: one streamed piece (`fxshot:spiece`), written at its offset into the part file. Pieces may arrive
   * in any order and after `endStream`. Only the owning player counts; anything else is ignored. Any error aborts.
   */
  acceptPiece(token, source2, seq, offset, bytes) {
    const p = this.store.get(token);
    if (!p || p.player !== String(source2)) return false;
    if (!p.stream) {
      this.abort(token, "bad_request");
      return false;
    }
    const tracker = p.tracker ??= new RangeTracker({ maxBytes: p.maxBytes });
    const r = tracker.add(seq, offset, bytes.length);
    if (r !== "ok" && r !== "done") return this.afterStream(p, r);
    const part = p.part ??= new PartFile(nodePath4.join(this.deps.tmpDir, `${p.id}.part`));
    part.write(offset, bytes);
    return this.afterStream(p, r);
  }
  /** DESIGN 9.2: end marker (`fxshot:send`). May arrive before the last pieces. */
  endStream(token, source2, pieces, size, mime, meta) {
    const p = this.store.get(token);
    if (!p || p.player !== String(source2)) return false;
    if (!p.stream || typeof mime !== "string" || mime.length === 0 || mime.length > 100) {
      this.abort(token, "bad_request");
      return false;
    }
    p.mime = mime;
    if (typeof meta === "object" && meta !== null && !Array.isArray(meta)) {
      const r = meta;
      const m = {};
      const n = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e9 ? Math.floor(v) : void 0;
      if (n(r.width) !== void 0) m.width = n(r.width);
      if (n(r.height) !== void 0) m.height = n(r.height);
      if (n(r.durationMs) !== void 0) m.durationMs = n(r.durationMs);
      if (typeof r.blank === "boolean") m.blank = r.blank;
      if (typeof r.placeholder === "boolean") m.placeholder = r.placeholder;
      if (typeof r.hash === "string" && /^[0-9a-f]{1,64}$/i.test(r.hash)) m.hash = r.hash;
      if (typeof r.thumb === "string") m.thumb = r.thumb;
      if (typeof r.codec === "string" && /^[a-z0-9.]{2,32}$/i.test(r.codec)) m.codec = r.codec.toLowerCase();
      p.meta = { ...p.meta, ...m };
    }
    const tracker = p.tracker ??= new RangeTracker({ maxBytes: p.maxBytes });
    return this.afterStream(p, tracker.end(pieces, size));
  }
  afterStream(p, r) {
    if (r === "ok") return true;
    if (r !== "done") {
      this.abort(p.token, r === "too_large" ? "too_large" : "bad_request");
      return false;
    }
    if (!/^video\//i.test(p.mime ?? "")) {
      this.abort(p.token, "bad_request");
      return false;
    }
    this.store.take(p.token);
    this.release(p);
    void this.completeStream(p);
    return true;
  }
  /** After the last range arrived: wait for the writes, sniff, patch the WebM duration, hash, deliver. */
  async completeStream(p) {
    var _a;
    const part = p.part;
    const failNow = async (code, detail) => {
      if (detail !== void 0) this.deps.log.error(`stream ${p.id} failed: ${detail instanceof Error ? detail.message : String(detail)}`);
      await part.discard();
      safeCall(this.deps.log, p.cb, code);
    };
    try {
      await part.settle();
      await part.close();
      const sniffed = sniffMime(await readHead(part.path, 16));
      if (sniffed === null || !sniffed.startsWith("video/") || !mimeMatches(p.mime ?? "", sniffed)) return await failNow("bad_request");
      if (sniffed === "video/webm") await patchDurationOnDisk(part.path, (_a = p.meta) == null ? void 0 : _a.durationMs);
      const h = await hashFile(part.path);
      await this.finish(p, { path: part.path, temp: true, size: h.size, sha256: h.sha256 }, sniffed);
    } catch (e) {
      await failNow("upload_failed", e);
    }
  }
  async finish(p, file, mime) {
    var _a, _b;
    const m = p.meta ?? {};
    const compat = p.source === "compat";
    let targets = p.targets;
    const largeCallback = !compat && targets.includes("callback") && file.size > LARGE_RESULT_BYTES;
    if (largeCallback) {
      targets = targets.filter((t2) => t2 !== "callback");
      if (!targets.includes("disk")) targets = [...targets, "disk"];
    }
    const cap = {
      id: p.id,
      player: p.player,
      playerName: p.playerName,
      kind: p.kind,
      bytes: file.bytes,
      path: file.path,
      temp: file.temp,
      size: file.size,
      sha256: file.sha256,
      thumb: this.deps.config.thumbnails && !compat ? decodeThumb(m.thumb) : void 0,
      mime,
      width: num(m.width),
      height: num(m.height),
      durationMs: num(m.durationMs),
      blank: m.blank === true,
      placeholder: m.placeholder === true,
      hash: typeof m.hash === "string" ? m.hash.slice(0, 64) : void 0,
      reason: p.reason,
      discordContent: p.discordContent,
      diskPath: p.diskPath
    };
    let results;
    try {
      results = await this.deps.deliver(cap, targets);
    } catch (e) {
      this.deps.log.error(`delivery failed: ${e instanceof Error ? e.message : String(e)}`);
      results = targets.map((t2) => ({ ok: false, target: t2, error: "target_failed" }));
    }
    const disk = results.find((r) => r.ok && r.path);
    if (largeCallback) results.push({ ok: !!disk, target: "callback", path: disk == null ? void 0 : disk.path, ...disk ? {} : { error: "target_failed" } });
    let sig;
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
          license: p.license
        });
        sig = entry.sig;
      } catch (e) {
        this.deps.log.error(`catalog entry failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (cap.temp && cap.path) await import_node_fs3.promises.unlink(cap.path).catch(() => void 0);
    const urls = results.filter((r) => r.ok && r.url).map((r) => r.url);
    const result = {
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
      path: disk == null ? void 0 : disk.path,
      url: urls[0],
      urls,
      data: (_a = results.find((r) => r.ok && r.data)) == null ? void 0 : _a.data,
      targets: {}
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
        urls: urls.length ? urls : void 0
      });
    } catch (e) {
      this.deps.log.error(`fxshot:captured listener failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    const anyOk = results.some((r) => r.ok);
    const firstErr = ((_b = results.find((r) => !r.ok)) == null ? void 0 : _b.error) ?? "target_failed";
    safeCall(this.deps.log, p.cb, anyOk ? null : firstErr, result);
  }
};

// src/server/api.ts
var COMPAT_EXTS = ["png", "jpg", "jpeg", "webp"];
function asObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
}
function createApi(deps) {
  const { manager: manager2, config: config2, log: log2 } = deps;
  function pickTargets(options) {
    const base = options.target === void 0 || options.target === null ? ["disk"] : Array.isArray(options.target) ? [...options.target] : [options.target];
    const d = asObject(options.discord);
    if (typeof d.webhook === "string" && !base.includes(d.webhook)) base.push(d.webhook);
    return base;
  }
  function run(kind, source2, by, player, options, cb) {
    const given = asObject(options);
    const o = kind === "image" ? applyImageDefaults(given, config2.defaultImage) : given;
    manager2.request(
      {
        player: String(player),
        kind,
        options: o,
        source: source2,
        by,
        targets: pickTargets(o),
        reason: typeof o.reason === "string" ? o.reason : void 0,
        discordContent: typeof asObject(o.discord).content === "string" ? asObject(o.discord).content : void 0
      },
      (err, result) => safeCall(log2, cb, err, result)
    );
  }
  function newApi(kind) {
    return (player, options, cb) => {
      var _a;
      if (typeof options === "function" && cb === void 0) {
        cb = options;
        options = {};
      }
      const resource = (_a = deps.invokingResource) == null ? void 0 : _a.call(deps);
      run(kind, "export", resource ? { resource } : void 0, player, options, cb);
    };
  }
  function runCommand(kind, by, player, options, cb) {
    run(kind, "command", by, player, options, cb);
  }
  function requestClientScreenshot(player, options, cb) {
    var _a;
    if (typeof options === "function" && cb === void 0) {
      cb = options;
      options = {};
    }
    const o = asObject(options);
    let diskPath;
    if (o.fileName !== void 0 && o.fileName !== null && o.fileName !== "") {
      const r = resolveInside(deps.compatRoot, o.fileName, COMPAT_EXTS);
      if (!r.ok) {
        log2.warn(`requestClientScreenshot: fileName rejected (${r.reason}); it must stay inside "${config2.compatFileNameRoot}"`);
        safeCall(log2, cb, "bad_request");
        return;
      }
      diskPath = r.path;
    }
    manager2.request(
      { player: String(player), kind: "image", options: o, targets: [diskPath ? "disk" : "callback"], diskPath, source: "compat", by: { resource: (_a = deps.invokingResource) == null ? void 0 : _a.call(deps) } },
      (err, result) => {
        if (err !== null || !result) return safeCall(log2, cb, err ?? "capture_failed");
        safeCall(log2, cb, false, diskPath ? result.path : result.data);
      }
    );
  }
  return { requestClientScreenshot, requestScreenshot: newApi("image"), requestClip: newApi("video"), requestReplay: newApi("replay"), runCommand };
}
function describeResult(label, err, r) {
  if (!r) return `${label}: failed (${err ?? "capture_failed"})`;
  const parts = [];
  for (const [name, t2] of Object.entries(r.targets)) {
    parts.push(t2.ok ? `${name} ok${t2.path ? ` ${t2.path}` : t2.url ? ` ${t2.url}` : ""}` : `${name} failed (${t2.error ?? "target_failed"})`);
  }
  const size = r.bytes >= 1048576 ? `${(r.bytes / 1048576).toFixed(2)} MB` : `${Math.max(1, Math.round(r.bytes / 1024))} KB`;
  const dims = r.width && r.height ? ` ${r.width}x${r.height}` : "";
  const warn = r.placeholder ? " [placeholder frame]" : r.blank ? " [blank frame]" : "";
  return `${label}: ${r.kind} ${size}${dims}${warn} -> ${parts.join(", ")}${err ? ` (error: ${err})` : ""}`;
}

// src/shared/catalog.ts
var CATALOG_SOURCES = ["command", "export", "compat", "panel", "replay", "report"];
function isOp(l) {
  return typeof l.op === "string";
}
function isLine(v) {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const o = v;
  if (typeof o.id !== "string" || o.id === "" || typeof o.time !== "string") return false;
  if (typeof o.op === "string") return o.op === "flag" || o.op === "unflag" || o.op === "delete";
  return typeof o.kind === "string" && typeof o.sha256 === "string" && typeof o.player === "object" && o.player !== null;
}
function parseCatalog(text) {
  const lines = [];
  let skipped = 0;
  for (const raw2 of text.split("\n")) {
    const t2 = raw2.trim();
    if (t2 === "") continue;
    try {
      const v = JSON.parse(t2);
      if (isLine(v)) lines.push(v);
      else skipped++;
    } catch {
      skipped++;
    }
  }
  return { lines, skipped };
}
function fold(lines) {
  const entries = /* @__PURE__ */ new Map();
  let opLines = 0;
  for (const l of lines) {
    if (isOp(l)) {
      opLines++;
      const e = entries.get(l.id);
      if (!e) continue;
      if (l.op === "delete") entries.delete(l.id);
      else if (l.op === "flag") e.flagged = true;
      else delete e.flagged;
    } else {
      entries.set(l.id, { ...l });
    }
  }
  return { entries, totalLines: lines.length, opLines };
}
function needsCompaction(f) {
  if (f.totalLines === 0) return false;
  const waste = f.totalLines - f.entries.size;
  return waste > 0 && waste / f.totalLines > 0.3;
}
function compact(entries) {
  const list = [...entries].sort(compareAsc);
  return list.map((e) => JSON.stringify(e)).join("\n") + (list.length ? "\n" : "");
}
function compareAsc(a, b) {
  return a.time < b.time ? -1 : a.time > b.time ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
function cursorOf(e) {
  return `${e.time}|${e.id}`;
}
function matchPlayer(e, p) {
  const s = String(p).trim().toLowerCase();
  if (s === "") return true;
  if (/^\d+$/.test(s) && String(e.player.id) === s) return true;
  if (e.player.license && e.player.license.toLowerCase() === s) return true;
  return e.player.name.toLowerCase().includes(s);
}
function queryCatalog(entries, q) {
  var _a, _b;
  const limit = Math.max(1, Math.min(500, Math.floor(q.limit) || 1));
  const text = (_a = q.text) == null ? void 0 : _a.trim().toLowerCase();
  const matches = [];
  for (const e of entries) {
    if (q.kind && e.kind !== q.kind) continue;
    if (q.source && e.source !== q.source) continue;
    if (q.flagged !== void 0 && e.flagged === true !== q.flagged) continue;
    if (q.player !== void 0 && !matchPlayer(e, q.player)) continue;
    if (text) {
      const hay = [e.player.name, e.reason, e.id, e.file, (_b = e.by) == null ? void 0 : _b.name].filter((x) => typeof x === "string").join("\n").toLowerCase();
      if (!hay.includes(text)) continue;
    }
    if (q.before && cursorOf(e) >= q.before) continue;
    matches.push(e);
  }
  matches.sort((a, b) => -compareAsc(a, b));
  const items = matches.slice(0, limit);
  const page = { items };
  if (matches.length > limit) page.next = cursorOf(items[items.length - 1]);
  return page;
}

// src/shared/liveparams.ts
var MIN_LIVE_HEIGHT = 144;
function clampLiveParams(raw2, caps) {
  const out = {};
  if (raw2.height !== void 0 && raw2.height !== null) {
    if (typeof raw2.height !== "number" || !Number.isFinite(raw2.height)) return null;
    out.height = Math.min(caps.maxHeight, Math.max(MIN_LIVE_HEIGHT, Math.round(raw2.height)));
  }
  if (raw2.fps !== void 0 && raw2.fps !== null) {
    if (typeof raw2.fps !== "number" || !Number.isFinite(raw2.fps)) return null;
    out.fps = Math.min(caps.maxFps, Math.max(1, Math.round(raw2.fps)));
  }
  return out.height === void 0 && out.fps === void 0 ? null : out;
}
var RATE_CURVE = [
  [144, 0.2],
  [240, 0.4],
  [360, 0.65],
  [480, 1],
  [720, 2.5 / 0.9],
  [1080, 4 / 0.9]
];
function bitrateFor(height, fps, o) {
  const fpsFactor = 1 + Math.min(1, Math.max(0, (fps - 30) / 30)) * 0.5;
  let f = RATE_CURVE[0][1];
  for (let i = 1; i < RATE_CURVE.length; i++) {
    const [h0, f0] = RATE_CURVE[i - 1];
    const [h1, f1] = RATE_CURVE[i];
    if (height >= h1) f = f1;
    else if (height > h0) {
      f = f0 + (f1 - f0) * (height - h0) / (h1 - h0);
      break;
    } else break;
  }
  return Math.min(o.max, Math.max(o.min, Math.round(o.base * f * fpsFactor)));
}
function latentRateFor(ceiling, base, configured) {
  return Math.round(configured * Math.max(1, ceiling / base));
}

// src/shared/panelops.ts
var PANEL_OPS = ["players", "list", "capture", "media", "mediaCancel", "flag", "unflag", "delete", "verify", "liveStart", "liveStop", "sendTo", "liveParams", "liveRate", "liveRecord", "captureStop", "storage", "cleanup", "warnLimit", "settings", "settingsSave"];
var PERM_ACE = {
  panel: "fxshot.panel",
  capture: "fxshot.capture",
  live: "fxshot.live",
  manage: "fxshot.manage",
  settings: "fxshot.settings"
};
var OP_PERM = {
  players: "panel",
  list: "panel",
  media: "panel",
  mediaCancel: "panel",
  verify: "panel",
  capture: "capture",
  liveStart: "live",
  liveStop: "live",
  liveParams: "live",
  liveRate: "live",
  // recording and stopping a recording create or end a capture: they need the capture permission as well
  liveRecord: "capture",
  captureStop: "capture",
  flag: "manage",
  unflag: "manage",
  delete: "manage",
  sendTo: "manage",
  storage: "manage",
  cleanup: "manage",
  warnLimit: "manage",
  settings: "settings",
  settingsSave: "settings"
};
function isPanelOp(v) {
  return typeof v === "string" && PANEL_OPS.includes(v);
}
var RID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
function isRid(v) {
  return typeof v === "string" && RID_RE.test(v);
}
function rec(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v : null;
}
var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
function parseIdArgs(args) {
  const o = rec(args);
  return o && typeof o.id === "string" && ID_RE.test(o.id) ? o.id : null;
}
function parsePlayerArgs(args) {
  const o = rec(args);
  if (!o) return null;
  const p = o.player;
  if (typeof p === "number" && Number.isInteger(p) && p > 0 && p < 1e5) return String(p);
  if (typeof p === "string" && /^\d{1,5}$/.test(p) && Number(p) > 0) return String(Number(p));
  return null;
}
function parseLiveStartArgs(args) {
  const player = parsePlayerArgs(args);
  if (!player) return null;
  const t2 = args.transport;
  if (t2 === void 0 || t2 === null || t2 === "") return { player };
  return isLiveTransport(t2) ? { player, transport: t2 } : null;
}
function parseLiveParamsArgs(args, caps) {
  const o = rec(args);
  const player = parsePlayerArgs(o);
  if (!o || !player) return null;
  const patch = clampLiveParams(o, caps);
  return patch ? { player, patch } : null;
}
function parseLiveRateArgs(args) {
  const o = rec(args);
  const player = parsePlayerArgs(o);
  if (!o || !player || typeof o.bitrate !== "number" || !Number.isFinite(o.bitrate) || o.bitrate < 1e3 || o.bitrate > 1e8) return null;
  return { player, bitrate: Math.round(o.bitrate) };
}
function parseSendToArgs(args) {
  const o = rec(args);
  if (!o) return null;
  const id = parseIdArgs(o);
  if (!id || typeof o.target !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(o.target)) return null;
  return { id, target: o.target };
}
var KINDS = ["image", "video", "replay"];
function parseListArgs(args, pageSize) {
  const o = args === void 0 || args === null ? {} : rec(args);
  if (!o) return null;
  const q = { limit: pageSize };
  if (o.player !== void 0 && o.player !== null && o.player !== "") {
    if (typeof o.player !== "string" && typeof o.player !== "number") return null;
    q.player = String(o.player).slice(0, 64);
  }
  if (o.kind !== void 0 && o.kind !== null && o.kind !== "") {
    if (!KINDS.includes(o.kind)) return null;
    q.kind = o.kind;
  }
  if (o.source !== void 0 && o.source !== null && o.source !== "") {
    if (!CATALOG_SOURCES.includes(o.source)) return null;
    q.source = o.source;
  }
  if (o.flagged !== void 0 && o.flagged !== null) {
    if (typeof o.flagged !== "boolean") return null;
    q.flagged = o.flagged;
  }
  if (o.text !== void 0 && o.text !== null && o.text !== "") {
    if (typeof o.text !== "string") return null;
    q.text = o.text.slice(0, 100);
  }
  if (o.before !== void 0 && o.before !== null && o.before !== "") {
    if (typeof o.before !== "string" || o.before.length > 80) return null;
    q.before = o.before;
  }
  return q;
}
var QUALITIES = ["low", "medium", "high", "max"];
function intIn(v, lo, hi) {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : null;
}
function parseCaptureArgs(args, limits) {
  const o = rec(args);
  if (!o) return null;
  const player = parsePlayerArgs(o);
  if (!player || !KINDS.includes(o.kind)) return null;
  const kind = o.kind;
  const given = o.options === void 0 || o.options === null ? {} : rec(o.options);
  if (!given) return null;
  const options = {};
  if (given.quality !== void 0) {
    if (typeof given.quality !== "string" || !QUALITIES.includes(given.quality)) return null;
    if (kind !== "replay") options.quality = given.quality;
  }
  if (kind === "video") {
    const d = intIn(given.duration, 1, limits.maxClipSeconds);
    if (given.duration !== void 0 && d === null) return null;
    if (d !== null) options.duration = d;
  } else if (kind === "replay") {
    const b = intIn(given.before, 1, limits.replaySeconds);
    const a = intIn(given.after, 0, limits.replayMaxAfter);
    if (given.before !== void 0 && b === null || given.after !== void 0 && a === null) return null;
    if (b !== null) options.before = b;
    if (a !== null) options.after = a;
  }
  const out = { player, kind, options };
  if (o.targets !== void 0 && o.targets !== null) {
    if (!Array.isArray(o.targets) || o.targets.length === 0 || o.targets.length > 8 || o.targets.some((t2) => typeof t2 !== "string" || t2.length > 64)) return null;
    out.targets = o.targets;
  }
  if (o.reason !== void 0 && o.reason !== null) {
    if (typeof o.reason !== "string") return null;
    const r = Array.from(o.reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim()).slice(0, 200).join("");
    if (r) out.reason = r;
  }
  return out;
}
var PANEL_TABS = ["players", "gallery", "live"];
function parsePanelStart(args) {
  const o = rec(args);
  if (!o) return null;
  const tab = o.tab === void 0 || o.tab === null ? "players" : o.tab;
  if (!PANEL_TABS.includes(tab)) return null;
  if (o.player === void 0 || o.player === null) return { tab };
  const player = parsePlayerArgs(o);
  return player ? { tab, player: Number(player) } : null;
}

// src/server/control.ts
var CAPTURES_DEFAULT = 50;
var CAPTURES_MAX = 200;
var playerId = (v) => parsePlayerArgs({ player: v });
var table = (v) => v === void 0 || v === null || Array.isArray(v) && v.length === 0 ? {} : typeof v === "object" && !Array.isArray(v) ? v : null;
function createControl(deps) {
  const { config: config2, log: log2 } = deps;
  function startClip(player, options, cb) {
    var _a;
    if (typeof options === "function" && cb === void 0) {
      cb = options;
      options = {};
    }
    const id = playerId(player);
    if (!id) {
      safeCall(log2, cb, "bad_request");
      return null;
    }
    const before = (_a = deps.currentRequest(id)) == null ? void 0 : _a.id;
    const o = table(options) ?? {};
    deps.requestClip(id, { ...o, duration: o.duration ?? config2.maxClipSeconds }, cb);
    const now = deps.currentRequest(id);
    return now && now.id !== before ? now.id : null;
  }
  function stopClip(clipOrPlayer) {
    const player = playerId(clipOrPlayer) ?? (typeof clipOrPlayer === "string" ? deps.playerOfRequest(clipOrPlayer) : void 0);
    const cur = player ? deps.currentRequest(player) : void 0;
    if (!player || !cur || cur.kind !== "video") return false;
    deps.stopRequest(player, cur.id);
    return true;
  }
  function openFor(what, admin, start) {
    const a = playerId(admin);
    const err = !a ? "bad_request" : !deps.playerOnline(a) ? "player_dropped" : deps.openPanel(a, start);
    if (err) log2.warn(`${what}: panel not opened for player ${a ?? "?"} (${err})`);
    return !err;
  }
  function openPanel(admin, options) {
    const o = table(options);
    const start = o && parsePanelStart(o);
    if (!start) {
      log2.warn("openPanel: tab must be players, gallery or live, and player a server id");
      return false;
    }
    return openFor("openPanel", admin, start);
  }
  function watchPlayer(admin, player) {
    const p = playerId(player);
    if (!p || !deps.playerOnline(p)) {
      log2.warn("watchPlayer: the player to watch is not online");
      return false;
    }
    return openFor("watchPlayer", admin, { tab: "live", player: Number(p) });
  }
  function stopWatching(admin, player) {
    const a = playerId(admin);
    if (!a) return false;
    if (player === void 0 || player === null) return deps.live.kick(a) > 0;
    const p = playerId(player);
    return p !== null && deps.live.kick(a, p) > 0;
  }
  function isBeingWatched(player) {
    const p = playerId(player);
    return p !== null && deps.live.isLive(p);
  }
  async function present(e) {
    const { file, thumb: _thumb, ...rest } = e;
    const path = file ? await deps.catalog.filePath(e.id) : null;
    return { ...rest, flagged: e.flagged === true, ...path ? { path } : {} };
  }
  function answer(what, cb, run) {
    run().then(
      (r) => safeCall(log2, cb, ...r),
      (e) => {
        log2.error(`${what} failed: ${e instanceof Error ? e.message : String(e)}`);
        safeCall(log2, cb, "capture_failed");
      }
    );
  }
  function getCaptures(filter, cb) {
    if (typeof filter === "function" && cb === void 0) {
      cb = filter;
      filter = {};
    }
    answer("getCaptures", cb, async () => {
      const f = table(filter);
      const limit = (f == null ? void 0 : f.limit) === void 0 || f.limit === null ? CAPTURES_DEFAULT : f.limit;
      if (!f || typeof limit !== "number" || !Number.isFinite(limit)) return ["bad_request"];
      const q = parseListArgs(f, Math.min(CAPTURES_MAX, Math.max(1, Math.floor(limit))));
      if (!q) return ["bad_request"];
      const page = await deps.catalog.list(q);
      return [null, { items: await Promise.all(page.items.map(present)), ...page.next ? { next: page.next } : {} }];
    });
  }
  function flagCapture(idOrFile, flagged, cb) {
    if (typeof flagged === "function" && cb === void 0) {
      cb = flagged;
      flagged = true;
    }
    answer("flagCapture", cb, async () => {
      const on2 = flagged ?? true;
      if (typeof idOrFile !== "string" || idOrFile.trim() === "" || typeof on2 !== "boolean") return ["bad_request"];
      const e = await deps.catalog.find(idOrFile);
      if (!e || !(on2 ? await deps.catalog.flag(e.id) : await deps.catalog.unflag(e.id))) return ["not_found"];
      return [null, await present({ ...e, flagged: on2 })];
    });
  }
  return { startClip, stopClip, openPanel, watchPlayer, stopWatching, isBeingWatched, getCaptures, flagCapture };
}

// src/server/catalogstore.ts
var import_node_fs4 = require("node:fs");
var nodePath5 = __toESM(require("node:path"), 1);
var CatalogStore = class {
  constructor(o) {
    this.o = o;
    this.entriesById = /* @__PURE__ */ new Map();
    this.queue = Promise.resolve();
    this.lines = 0;
  }
  now() {
    var _a, _b;
    return (((_b = (_a = this.o).now) == null ? void 0 : _b.call(_a)) ?? /* @__PURE__ */ new Date()).toISOString();
  }
  /** Reads and folds the file, compacting it when more than 30 % of the lines are updates. Idempotent. */
  load() {
    this.loaded ??= this.doLoad();
    return this.loaded;
  }
  async doLoad() {
    var _a, _b;
    let text = "";
    try {
      text = await import_node_fs4.promises.readFile(this.o.file, "utf8");
    } catch (e) {
      if ((e == null ? void 0 : e.code) !== "ENOENT") (_a = this.o.log) == null ? void 0 : _a.warn(`catalog could not be read: ${e instanceof Error ? e.message : String(e)}`);
    }
    const { lines, skipped } = parseCatalog(text);
    if (skipped > 0) (_b = this.o.log) == null ? void 0 : _b.warn(`catalog: ${skipped} damaged line(s) skipped`);
    const f = fold(lines);
    for (const [id, e] of f.entries) this.entriesById.set(id, e);
    this.lines = f.totalLines;
    if (needsCompaction(f) || skipped > 0) await this.compactNow();
  }
  /** Rewrites the file with one line per live entry. */
  compactNow() {
    const run = async () => {
      const tmp = this.o.file + ".tmp";
      await import_node_fs4.promises.mkdir(nodePath5.dirname(this.o.file), { recursive: true });
      await import_node_fs4.promises.writeFile(tmp, compact(this.entriesById.values()), "utf8");
      await import_node_fs4.promises.rename(tmp, this.o.file);
      this.lines = this.entriesById.size;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch((e) => {
      var _a;
      return (_a = this.o.log) == null ? void 0 : _a.warn(`catalog compaction failed: ${e instanceof Error ? e.message : String(e)}`);
    });
    return p;
  }
  /** Compacts when more than 30 % of the lines are updates (used after retention). */
  async compactIfNeeded() {
    await this.load();
    if (this.lines === 0 || (this.lines - this.entriesById.size) / this.lines <= 0.3) return false;
    await this.compactNow();
    return true;
  }
  write(line) {
    const text = JSON.stringify(line) + "\n";
    const run = async () => {
      await import_node_fs4.promises.mkdir(nodePath5.dirname(this.o.file), { recursive: true });
      await import_node_fs4.promises.appendFile(this.o.file, text, "utf8");
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch((e) => {
      var _a;
      return (_a = this.o.log) == null ? void 0 : _a.warn(`catalog write failed: ${e instanceof Error ? e.message : String(e)}`);
    });
    return p;
  }
  async append(entry) {
    await this.load();
    this.entriesById.set(entry.id, { ...entry });
    this.lines++;
    await this.write(entry);
  }
  async get(id) {
    await this.load();
    const e = this.entriesById.get(id);
    return e ? { ...e } : void 0;
  }
  /** Looks an entry up by id, then by file name or relative path. */
  async find(idOrFile) {
    await this.load();
    const key = String(idOrFile).trim().replace(/\\/g, "/");
    const byId = this.entriesById.get(key);
    if (byId) return { ...byId };
    const base = key.split("/").pop();
    for (const e of this.entriesById.values()) {
      if (e.file && (e.file === key || e.file.split("/").pop() === base)) return { ...e };
    }
    return void 0;
  }
  async list(q) {
    await this.load();
    return queryCatalog(this.entriesById.values(), q);
  }
  /** Snapshot of all live entries (retention). */
  async all() {
    await this.load();
    return [...this.entriesById.values()].map((e) => ({ ...e }));
  }
  async flag(id) {
    return this.setFlag(id, "flag");
  }
  async unflag(id) {
    return this.setFlag(id, "unflag");
  }
  async setFlag(id, op) {
    await this.load();
    const e = this.entriesById.get(id);
    if (!e) return false;
    if (op === "flag") e.flagged = true;
    else delete e.flagged;
    this.lines++;
    await this.write({ id, op, time: this.now() });
    return true;
  }
  /** Resolves an entry's relative path inside the root; null when it would escape. */
  abs(rel) {
    const root = nodePath5.resolve(this.o.root);
    const p = nodePath5.resolve(root, rel);
    return p === root || !p.startsWith(root + nodePath5.sep) ? null : p;
  }
  /** Absolute path of the entry's file, or null. */
  async filePath(id) {
    const e = await this.get(id);
    return (e == null ? void 0 : e.file) ? this.abs(e.file) : null;
  }
  /** Absolute path of the entry's thumbnail, or null. */
  async thumbPath(id) {
    const e = await this.get(id);
    return (e == null ? void 0 : e.thumb) ? this.abs(e.thumb) : null;
  }
  /** Deletes the entry; with `removeFiles` also its file and thumbnail. */
  async delete(id, removeFiles = true) {
    await this.load();
    const e = this.entriesById.get(id);
    if (!e) return false;
    if (removeFiles) {
      for (const rel of [e.file, e.thumb]) {
        const p = rel ? this.abs(rel) : null;
        if (p) await import_node_fs4.promises.unlink(p).catch((err) => {
          var _a;
          return (err == null ? void 0 : err.code) === "ENOENT" ? void 0 : (_a = this.o.log) == null ? void 0 : _a.warn(`could not delete ${rel}: ${(err == null ? void 0 : err.code) ?? "error"}`);
        });
      }
    }
    this.entriesById.delete(id);
    this.lines++;
    await this.write({ id, op: "delete", time: this.now() });
    return true;
  }
};

// src/server/commands.ts
var PRESETS = /* @__PURE__ */ new Set(["low", "medium", "high", "max"]);
function parseCommandArgs(kind, args, defaultTarget) {
  const [player, ...rest] = args;
  if (!player || !/^\d+$/.test(player)) return { ok: false, error: "player id missing" };
  const out = { player, target: defaultTarget };
  if (kind === "replay") return parseReplay(out, rest);
  let targetSet = false;
  for (const raw2 of rest) {
    const a = raw2.trim();
    if (a === "") continue;
    const lower = a.toLowerCase();
    if (PRESETS.has(lower)) {
      if (out.quality !== void 0) return { ok: false, error: `quality given twice (${a})` };
      out.quality = lower;
      continue;
    }
    if (kind === "video" && /^\d+(\.\d+)?$/.test(a)) {
      if (out.duration !== void 0) return { ok: false, error: `seconds given twice (${a})` };
      out.duration = Number(a);
      continue;
    }
    const size = parseSize(a);
    if (size !== null) {
      if (kind !== "video") return { ok: false, error: "a size limit only applies to clips" };
      if (out.maxBytes !== void 0) return { ok: false, error: `size given twice (${a})` };
      out.maxBytes = size;
      continue;
    }
    if (targetSet) return { ok: false, error: `unexpected argument "${a}"` };
    out.target = a;
    targetSet = true;
  }
  return { ok: true, args: out };
}
function parseReplay(out, rest) {
  const targets = [];
  for (const raw2 of rest) {
    const a = raw2.trim();
    if (a === "") continue;
    if (/^\d+(\.\d+)?$/.test(a)) {
      if (out.before === void 0) out.before = Number(a);
      else if (out.after === void 0) out.after = Number(a);
      else return { ok: false, error: `unexpected number "${a}"` };
      continue;
    }
    if (PRESETS.has(a.toLowerCase()) || parseSize(a) !== null) return { ok: false, error: `"${a}" does not apply to a replay` };
    if (!targets.includes(a)) targets.push(a);
  }
  if (targets.length > 0) {
    out.targets = targets;
    out.target = targets[0];
  }
  return { ok: true, args: out };
}

// src/shared/abr.ts
var VOTE_FRESH_MS = 1e4;
function aggregateBitrate(votes, now, o) {
  const fresh = o.freshMs ?? VOTE_FRESH_MS;
  let best = Infinity;
  for (const v of votes) if (now - v.at <= fresh && Number.isFinite(v.bitrate) && v.bitrate < best) best = v.bitrate;
  if (!Number.isFinite(best)) return o.max;
  return Math.min(o.max, Math.max(o.min, Math.round(best)));
}

// src/shared/signaling.ts
var SIGNAL_TYPES = ["offer", "answer", "ice", "bye", "fallback"];
var SIGNAL_MAX_BYTES = 16 * 1024;
var SIGNAL_MAX_MESSAGES = 200;
var SDP_MAX = 15 * 1024;
var CANDIDATE_MAX = 2e3;
function isRec3(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function parseCandidate(raw2) {
  if (!isRec3(raw2) || typeof raw2.candidate !== "string" || raw2.candidate.length > CANDIDATE_MAX) return null;
  const out = { candidate: raw2.candidate };
  if (raw2.sdpMid !== void 0 && raw2.sdpMid !== null) {
    if (typeof raw2.sdpMid !== "string" || raw2.sdpMid.length > 64) return null;
    out.sdpMid = raw2.sdpMid;
  }
  if (raw2.sdpMLineIndex !== void 0 && raw2.sdpMLineIndex !== null) {
    const n = raw2.sdpMLineIndex;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 255) return null;
    out.sdpMLineIndex = n;
  }
  if (raw2.usernameFragment !== void 0 && raw2.usernameFragment !== null) {
    if (typeof raw2.usernameFragment !== "string" || raw2.usernameFragment.length > 128) return null;
    out.usernameFragment = raw2.usernameFragment;
  }
  return out;
}
var ALLOWED = {
  offer: ["player"],
  answer: ["watcher"],
  ice: ["player", "watcher"],
  bye: ["player", "watcher"],
  fallback: ["watcher"]
};
function parseSignal(raw2, from) {
  if (!isRec3(raw2) || typeof raw2.t !== "string" || !SIGNAL_TYPES.includes(raw2.t)) return null;
  const t2 = raw2.t;
  if (!ALLOWED[t2].includes(from)) return null;
  let size;
  try {
    size = JSON.stringify(raw2).length;
  } catch {
    return null;
  }
  if (size > SIGNAL_MAX_BYTES) return null;
  const out = { t: t2 };
  if (t2 === "offer" || t2 === "answer") {
    if (typeof raw2.sdp !== "string" || raw2.sdp.length === 0 || raw2.sdp.length > SDP_MAX) return null;
    out.sdp = raw2.sdp;
  } else if (t2 === "ice") {
    if (raw2.candidate !== void 0 && raw2.candidate !== null) {
      const c = parseCandidate(raw2.candidate);
      if (!c) return null;
      out.candidate = c;
    }
  }
  return out;
}
var SignalBudget = class {
  constructor(max = SIGNAL_MAX_MESSAGES) {
    this.max = max;
    this.used = /* @__PURE__ */ new Map();
  }
  /** Counts one message; false once the budget of `key` is spent. */
  take(key) {
    const n = (this.used.get(key) ?? 0) + 1;
    this.used.set(key, n);
    return n <= this.max;
  }
  drop(key) {
    this.used.delete(key);
  }
  get size() {
    return this.used.size;
  }
};

// src/server/livehub.ts
var LIVE_MAX_FRAME = 512 * 1024;
var LIVE_SMALL_FRAME = 12e3;
var LiveHub = class {
  constructor(d) {
    this.d = d;
    this.byPlayer = /* @__PURE__ */ new Map();
    this.budget = new SignalBudget();
    this.stats = { relayed: 0, dropped: 0 };
  }
  get sessionCount() {
    return this.byPlayer.size;
  }
  watchersOf(player) {
    var _a;
    return [...((_a = this.byPlayer.get(player)) == null ? void 0 : _a.watchers.keys()) ?? []];
  }
  /** Watchers that currently receive relayed frames. */
  relayWatchersOf(player) {
    const s = this.byPlayer.get(player);
    return s ? [...s.watchers].filter(([, w]) => w.path === "relay").map(([id]) => id) : [];
  }
  isLive(player) {
    return this.byPlayer.has(player);
  }
  isWatching(watcher, player) {
    var _a;
    return ((_a = this.byPlayer.get(player)) == null ? void 0 : _a.watchers.has(watcher)) === true;
  }
  /** Number of players `watcher` watches right now. */
  watchCount(watcher) {
    let n = 0;
    for (const s of this.byPlayer.values()) if (s.watchers.has(watcher)) n++;
    return n;
  }
  ceilingFor(height, fps) {
    const c = this.d.live;
    return bitrateFor(height, fps, { base: c.bitrate, min: c.minBitrate, max: c.maxBitrate });
  }
  /** The relay's ceiling: the session's, held below what the server lets one player upload. */
  relayCeiling(s) {
    return Math.max(this.d.live.minBitrate, Math.min(s.ceiling, relayBitrateCap(this.d.fragmentLimit ?? null, s.fps)));
  }
  /** How the player sends relay frames: the latent rate and, on servers that limit it, the fragment budget. */
  playerRates(ceiling) {
    const rate = latentRateFor(ceiling, this.d.live.bitrate, this.d.live.bytesPerSecond);
    const limit = this.d.fragmentLimit ?? null;
    if (limit === null) return { bytesPerSecond: rate };
    const b = relayBudget(limit);
    return { bytesPerSecond: Math.min(rate, b.bytesPerSecond), fragmentsPerSecond: b.fragmentsPerSecond };
  }
  answer(s, w) {
    const cfg = this.d.live;
    const out = {
      ok: true,
      sid: s.sid,
      transport: w.path === "relay" && w.mode !== "relay" ? "relay" : w.mode,
      params: { fps: s.fps, height: s.height, bitrate: this.relayCeiling(s), minBitrate: cfg.minBitrate }
    };
    if (out.transport !== "relay") {
      out.iceServers = cfg.iceServers.map((x) => ({ ...x }));
      out.iceTransportPolicy = cfg.iceTransportPolicy;
    }
    return out;
  }
  start(watcher, player, requested) {
    var _a, _b, _c, _d;
    const cfg = this.d.live;
    if (!cfg.enabled || cfg.maxSessions <= 0) return { ok: false, error: "live_off" };
    if (!this.d.playerOnline(player)) return { ok: false, error: "player_dropped" };
    const existing = this.byPlayer.get(player);
    const known = existing == null ? void 0 : existing.watchers.get(watcher);
    if (existing && known) {
      if (known.path === "rtc" && known.mode !== "webrtc" && requested === "relay") {
        this.moveToRelay(existing, watcher, false);
        return this.answer(existing, known);
      }
      if (known.path === "relay") this.d.toPlayer(player, { action: "key", sid: existing.sid });
      return this.answer(existing, known);
    }
    if (this.watchCount(watcher) >= cfg.maxWatchPerAdmin) return { ok: false, error: "watch_limit" };
    if (!existing && this.byPlayer.size >= cfg.maxSessions) return { ok: false, error: "busy" };
    const mode = negotiateTransport(cfg.transport, requested);
    const w = { path: mode === "relay" ? "relay" : "rtc", mode, since: this.d.now() };
    let s = existing;
    if (!s) {
      const sid = this.d.randomHex();
      const ceiling = this.ceilingFor(cfg.height, cfg.fps);
      s = { sid, player, watchers: /* @__PURE__ */ new Map(), votes: /* @__PURE__ */ new Map(), height: cfg.height, fps: cfg.fps, ceiling, bitrate: ceiling, told: ceiling, encoderOn: w.path === "relay", timer: void 0 };
      const made = s;
      s.timer = this.d.timers.set(() => this.end(made, "timeout"), cfg.maxMinutes * 6e4);
      this.byPlayer.set(player, s);
      s.watchers.set(watcher, w);
      this.d.toPlayer(player, {
        action: "start",
        sid,
        relay: s.encoderOn,
        params: { fps: cfg.fps, height: cfg.height, bitrate: ceiling, keyframeSeconds: cfg.keyframeSeconds, ...this.playerRates(ceiling) }
      });
      this.recompute(s);
      if (cfg.notifyPlayer) (_b = (_a = this.d).notify) == null ? void 0 : _b.call(_a, player);
      this.d.log.info(`live: player ${player} is being watched (${this.byPlayer.size}/${cfg.maxSessions} sessions)`);
    } else {
      s.watchers.set(watcher, w);
      if (w.path === "relay") {
        this.syncEncoder(s);
        this.d.toPlayer(player, { action: "key", sid: s.sid });
      }
    }
    if (w.path === "rtc") this.offerRtc(s, watcher);
    (_d = (_c = this.d).watchStarted) == null ? void 0 : _d.call(_c, { player: Number(player), watcher: Number(watcher) });
    return this.answer(s, w);
  }
  offerRtc(s, watcher) {
    const cfg = this.d.live;
    this.d.toPlayer(s.player, {
      action: "rtcWatch",
      sid: s.sid,
      watcher,
      iceServers: cfg.iceServers.map((x) => ({ ...x })),
      policy: cfg.iceTransportPolicy
    });
  }
  /** The WebCodecs encoder runs only while a relay watcher exists. */
  syncEncoder(s) {
    const want = [...s.watchers.values()].some((w) => w.path === "relay");
    if (want === s.encoderOn) return;
    s.encoderOn = want;
    if (want) this.tellBitrate(s);
    this.d.toPlayer(s.player, { action: "encoder", sid: s.sid, on: want });
  }
  /** Removes a watcher from its session (no end handling). Tells the player to close that peer connection. */
  removeWatcher(s, watcher, reason) {
    const w = s.watchers.get(watcher);
    if (!w) return;
    s.watchers.delete(watcher);
    s.votes.delete(watcher);
    this.budget.drop(`${s.sid}:${watcher}`);
    if (w.path === "rtc") this.d.toRtc(s.player, s.sid, watcher, "player", { t: "bye" });
    else {
      this.syncEncoder(s);
      this.recompute(s);
    }
    this.tellStopped(s, watcher, w, reason);
  }
  tellStopped(s, watcher, w, reason) {
    var _a, _b;
    (_b = (_a = this.d).watchStopped) == null ? void 0 : _b.call(_a, { player: Number(s.player), watcher: Number(watcher), reason, seconds: Math.round((this.d.now() - w.since) / 1e3) });
  }
  /** The admin stops watching; the session ends when nobody is left. */
  stopWatch(watcher, player) {
    const s = this.byPlayer.get(player);
    if (!s || !s.watchers.has(watcher)) return false;
    this.removeWatcher(s, watcher, "stopped");
    if (s.watchers.size === 0) this.end(s, "stopped");
    return true;
  }
  /** The server ends what `watcher` watches (one player or all) and tells the watcher's page. Returns how many. */
  kick(watcher, player) {
    let n = 0;
    for (const s of [...this.byPlayer.values()]) {
      if (!s.watchers.has(watcher) || player !== void 0 && s.player !== player) continue;
      this.removeWatcher(s, watcher, "closed");
      this.d.ended(watcher, { player: Number(s.player), reason: "closed" });
      if (s.watchers.size === 0) this.end(s, "stopped");
      n++;
    }
    return n;
  }
  /**
   * `liveParams`: the last request wins and applies to every watcher of the session (the others are told). The bitrate
   * ceiling follows the height and the frame rate.
   */
  params(watcher, player, patch) {
    const s = this.byPlayer.get(player);
    if (!s || !s.watchers.has(watcher)) return null;
    const cfg = this.d.live;
    const oldRelay = this.relayCeiling(s);
    if (patch.height !== void 0) s.height = Math.min(cfg.maxHeight, Math.max(144, Math.round(patch.height)));
    if (patch.fps !== void 0) s.fps = Math.min(cfg.maxFps, Math.max(1, Math.round(patch.fps)));
    const old = s.ceiling;
    s.ceiling = this.ceilingFor(s.height, s.fps);
    const rates = s.ceiling === old ? {} : { bitrate: s.ceiling, bytesPerSecond: this.playerRates(s.ceiling).bytesPerSecond };
    this.d.toPlayer(player, { action: "params", sid: s.sid, params: { height: s.height, fps: s.fps, ...rates } });
    const relay = this.relayCeiling(s);
    if (s.ceiling !== old) s.bitrate = s.told = s.ceiling;
    if (s.ceiling !== old || relay !== oldRelay) {
      for (const [id, v] of s.votes) if (v.bitrate >= oldRelay) s.votes.delete(id);
      this.recompute(s);
    }
    const now = { height: s.height, fps: s.fps, bitrate: relay };
    for (const id of s.watchers.keys()) if (id !== watcher) this.d.changed(id, { player: Number(player), ...now });
    return now;
  }
  /** `liveRate`: a relay watcher's wish. The session runs at the minimum over fresh votes. Returns the session bitrate. */
  rate(watcher, player, bitrate) {
    const s = this.byPlayer.get(player);
    const w = s == null ? void 0 : s.watchers.get(watcher);
    if (!s || !w) return null;
    if (w.path === "relay") {
      s.votes.set(watcher, { bitrate, at: this.d.now() });
      this.recompute(s);
    }
    return s.bitrate;
  }
  recompute(s) {
    var _a;
    const cfg = this.d.live;
    const votes = [];
    for (const [id, v] of s.votes) if (((_a = s.watchers.get(id)) == null ? void 0 : _a.path) === "relay") votes.push(v);
    const next = aggregateBitrate(votes, this.d.now(), { min: cfg.minBitrate, max: this.relayCeiling(s) });
    if (next === s.bitrate) return;
    s.bitrate = next;
    if (s.encoderOn) this.tellBitrate(s);
  }
  tellBitrate(s) {
    if (s.told === s.bitrate) return;
    s.told = s.bitrate;
    this.d.toPlayer(s.player, { action: "bitrate", sid: s.sid, bitrate: s.bitrate });
  }
  /** `fxshot:lframe` from `src`: relayed to the relay watchers of src's own session only. */
  frame(src, raw2) {
    const s = this.byPlayer.get(src);
    if (!s || typeof raw2 !== "object" || raw2 === null) return false;
    const f = raw2;
    if (f.sid !== s.sid || typeof f.data !== "string" || f.data.length === 0 || typeof f.key !== "boolean") return false;
    if (!Number.isInteger(f.seq) || f.seq < 0 || typeof f.ts !== "number" || !Number.isFinite(f.ts)) return false;
    if (typeof f.codec !== "string" || f.codec.length > 40 || !Number.isInteger(f.width) || !Number.isInteger(f.height)) return false;
    if (f.data.length > LIVE_MAX_FRAME) {
      this.stats.dropped++;
      return false;
    }
    const frame = {
      sid: s.sid,
      seq: f.seq,
      key: f.key,
      ts: f.ts,
      codec: f.codec,
      width: f.width,
      height: f.height,
      data: f.data
    };
    const bps = frame.data.length <= LIVE_SMALL_FRAME ? null : latentRateFor(s.ceiling, this.d.live.bitrate, this.d.live.bytesPerSecond);
    for (const [id, w] of s.watchers) if (w.path === "relay") this.d.toWatcher(id, frame, bps);
    this.stats.relayed++;
    return true;
  }
  /**
   * `fxshot:rtc` (sid, peer, msg) from `src`. Forwarded only between the session's player and one of its RTC
   * watchers: the player addresses a watcher, a watcher addresses the player. Returns true when forwarded or handled.
   * `claimed` is the role the sender says it plays; it only decides when both fit, which is an admin watching
   * themselves (src, player and watcher are the same id). It can never grant a role the pairing does not.
   */
  rtc(src, sid, peer, raw2, claimed) {
    var _a, _b;
    if (typeof sid !== "string" || typeof peer !== "string" && typeof peer !== "number") return false;
    const other = String(peer);
    let s;
    for (const x of this.byPlayer.values()) if (x.sid === sid) s = x;
    if (!s) return false;
    let role;
    let watcher;
    const asPlayer = src === s.player && ((_a = s.watchers.get(other)) == null ? void 0 : _a.path) === "rtc";
    const asWatcher = other === s.player && ((_b = s.watchers.get(src)) == null ? void 0 : _b.path) === "rtc";
    if (asPlayer && !(asWatcher && claimed === "watcher")) {
      role = "player";
      watcher = other;
    } else if (asWatcher) {
      role = "watcher";
      watcher = src;
    } else return false;
    const msg = parseSignal(raw2, role);
    if (!msg) return false;
    const w = s.watchers.get(watcher);
    if (!this.budget.take(`${s.sid}:${watcher}`)) {
      this.d.log.warn(`live: watcher ${watcher} exceeded the signaling budget, using the relay`);
      this.moveToRelay(s, watcher, true);
      return false;
    }
    if (msg.t === "fallback") {
      if (w.mode === "webrtc") return false;
      this.moveToRelay(s, watcher, false);
      return true;
    }
    if (role === "player") this.d.toRtc(watcher, s.sid, s.player, "watcher", msg);
    else this.d.toRtc(s.player, s.sid, watcher, "player", msg);
    return true;
  }
  /** The watcher continues on the relay: the peer connection is closed and the player is asked for a keyframe. */
  moveToRelay(s, watcher, tellWatcher) {
    const w = s.watchers.get(watcher);
    if (!w || w.path === "relay") return;
    w.path = "relay";
    this.budget.drop(`${s.sid}:${watcher}`);
    this.d.toRtc(s.player, s.sid, watcher, "player", { t: "bye" });
    if (tellWatcher) this.d.toRtc(watcher, s.sid, s.player, "watcher", { t: "fallback" });
    this.syncEncoder(s);
    this.d.toPlayer(s.player, { action: "key", sid: s.sid });
  }
  /** `playerDropped`: ends the session of that player and removes the player as a watcher everywhere. */
  playerDropped(src) {
    const own = this.byPlayer.get(src);
    if (own) this.end(own, "player_dropped");
    for (const s of [...this.byPlayer.values()]) {
      if (!s.watchers.has(src)) continue;
      this.removeWatcher(s, src, "watcher_dropped");
      if (s.watchers.size === 0) this.end(s, "stopped");
    }
  }
  stopAll(reason = "resource_stop") {
    for (const s of [...this.byPlayer.values()]) this.end(s, reason);
  }
  end(s, reason) {
    if (this.byPlayer.get(s.player) !== s) return;
    this.byPlayer.delete(s.player);
    this.d.timers.clear(s.timer);
    for (const [id, w] of s.watchers) {
      this.budget.drop(`${s.sid}:${id}`);
      if (w.path !== "rtc") continue;
      this.d.toRtc(id, s.sid, s.player, "watcher", { t: "bye" });
      if (reason !== "player_dropped") this.d.toRtc(s.player, s.sid, id, "player", { t: "bye" });
    }
    if (reason !== "player_dropped") this.d.toPlayer(s.player, { action: "stop", sid: s.sid });
    if (reason !== "stopped") for (const w of s.watchers.keys()) this.d.ended(w, { player: Number(s.player), reason });
    const left = [...s.watchers];
    s.watchers.clear();
    s.votes.clear();
    for (const [id, w] of left) this.tellStopped(s, id, w, reason);
  }
};

// src/server/mediastream.ts
var import_node_fs5 = require("node:fs");
var MEDIA_PIECE_BYTES = 262144;
var MEDIA_AHEAD_BYTES = 4 * 1024 * 1024;
var MediaStreamer = class {
  constructor(deps) {
    this.deps = deps;
    this.active = /* @__PURE__ */ new Map();
  }
  /** Starts streaming `path`; resolves when the last piece was queued (or the transfer ended early). */
  start(admin, rid, path, total, mime) {
    this.cancel(admin);
    const t2 = { rid, cancelled: false };
    this.active.set(admin, t2);
    return this.run(admin, t2, path, total, mime).finally(() => {
      if (this.active.get(admin) === t2) this.active.delete(admin);
    });
  }
  /** Cancels the admin's transfer (new request, mediaCancel, drop). Returns whether one was running. */
  cancel(admin, rid) {
    const t2 = this.active.get(admin);
    if (!t2 || rid !== void 0 && t2.rid !== rid) return false;
    t2.cancelled = true;
    this.active.delete(admin);
    return true;
  }
  isActive(admin) {
    return this.active.has(admin);
  }
  cancelAll() {
    for (const t2 of this.active.values()) t2.cancelled = true;
    this.active.clear();
  }
  async run(admin, t2, path, total, mime) {
    var _a;
    const d = this.deps;
    const pieceBytes = d.pieceBytes ?? MEDIA_PIECE_BYTES;
    const ahead = d.aheadBytes ?? MEDIA_AHEAD_BYTES;
    let fh;
    const startedAt = d.now();
    let wire = 0;
    let seq = 0;
    let offset = 0;
    let outcome = { done: false };
    try {
      fh = await import_node_fs5.promises.open(path, "r");
      const buf = Buffer.allocUnsafe(pieceBytes);
      while (offset < total && !t2.cancelled) {
        const queued = wire - d.bytesPerSecond * (d.now() - startedAt) / 1e3;
        if (queued > ahead) {
          await d.sleep(Math.ceil((queued - ahead) / d.bytesPerSecond * 1e3));
          continue;
        }
        const want = Math.min(pieceBytes, total - offset);
        const r = await fh.read(buf, 0, want, offset);
        if (t2.cancelled) break;
        if (r.bytesRead <= 0) throw new Error("file ended early");
        const data = buf.toString("base64", 0, r.bytesRead);
        d.send(admin, { rid: t2.rid, seq, offset, total, mime, data }, d.bytesPerSecond);
        wire += data.length;
        seq++;
        offset += r.bytesRead;
      }
      outcome = { done: offset >= total && !t2.cancelled };
    } catch (e) {
      outcome = { done: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      await (fh == null ? void 0 : fh.close().catch(() => void 0));
    }
    if (!t2.cancelled && (outcome.done || outcome.error)) (_a = d.onEnd) == null ? void 0 : _a.call(d, admin, t2.rid, outcome);
  }
};

// src/server/discordlink.ts
var CDN_HOSTS = ["cdn.discordapp.com", "media.discordapp.net"];
var MARGIN_MS = 10 * 6e4;
var MAX_CACHED = 500;
var str = (v) => typeof v === "string" && v !== "" ? v : void 0;
function parseDiscordMessage(body, kind) {
  var _a, _b;
  let j;
  try {
    j = JSON.parse(body);
  } catch {
    return {};
  }
  if (typeof j !== "object" || j === null) return {};
  const files = Array.isArray(j.attachments) ? j.attachments : [];
  const file = files.find((a) => (a == null ? void 0 : a.filename) !== "thumb.jpg");
  const url = str(file == null ? void 0 : file.url) ?? (kind === "image" && Array.isArray(j.embeds) ? str((_b = (_a = j.embeds[0]) == null ? void 0 : _a.image) == null ? void 0 : _b.url) : void 0);
  const id = str(j.id);
  return { ...id && /^\d{1,25}$/.test(id) ? { msg: id } : {}, ...url ? { url } : {} };
}
function discordExpiry(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !CDN_HOSTS.includes(u.hostname)) return null;
  const ex = u.searchParams.get("ex");
  return ex && /^[0-9a-f]{1,12}$/i.test(ex) ? parseInt(ex, 16) * 1e3 : 0;
}
function messageUrl(webhook, msg) {
  const u = new URL(webhook);
  u.pathname = `${u.pathname.replace(/\/+$/, "")}/messages/${msg}`;
  return u.toString();
}
function createDiscordLinks(deps) {
  const cache = /* @__PURE__ */ new Map();
  const usable = (url) => {
    const ex = url ? discordExpiry(url) : null;
    return ex !== null && ex - MARGIN_MS > deps.now();
  };
  return async (webhook, id, kind, r) => {
    if (!r.ok) return null;
    if (r.url && r.url.startsWith("https://") && discordExpiry(r.url) === null) return r.url;
    if (usable(r.url)) return r.url;
    const key = `${id}:${r.msg ?? ""}`;
    const known = cache.get(key);
    if (usable(known)) return known;
    cache.delete(key);
    if (!r.msg) return null;
    try {
      const res = await deps.send({ url: messageUrl(webhook, r.msg), method: "GET", headers: {}, body: new Uint8Array(0), timeoutMs: 1e4 });
      if (res.status !== 200) {
        if (res.status !== 404) deps.log.warn(`discord answered HTTP ${res.status} for the message of capture ${id}`);
        return null;
      }
      const { url } = parseDiscordMessage(res.body, kind);
      if (!url || discordExpiry(url) === null) return null;
      if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value);
      cache.set(key, url);
      return url;
    } catch {
      deps.log.warn(`discord could not be reached for the message of capture ${id}`);
      return null;
    }
  };
}

// src/server/panel.ts
var import_node_fs6 = require("node:fs");

// src/shared/cleanup.ts
var DAY_MS = 864e5;
var sizeOf = (e) => e.file ? e.bytes : 0;
function storageOf(entries, r, defaultWarnBytes = r.warnTotalBytes) {
  let count = 0;
  let bytes = 0;
  for (const e of entries) {
    count++;
    bytes += sizeOf(e);
  }
  return { count, bytes, warnBytes: r.warnTotalBytes, defaultWarnBytes, maxBytes: r.maxTotalBytes, days: r.days };
}
function isPlayer(e, p) {
  var _a;
  if (/^\d+$/.test(p)) return String(e.player.id) === p;
  return ((_a = e.player.license) == null ? void 0 : _a.toLowerCase()) === p || e.player.name.toLowerCase().includes(p);
}
function selectCleanup(entries, f) {
  var _a;
  const player = (_a = f.player) == null ? void 0 : _a.trim().toLowerCase();
  const now = Date.parse(f.until);
  const cutoff = f.olderThanDays ? now - f.olderThanDays * DAY_MS : Infinity;
  const until = f.through ? Math.min(now, Date.parse(f.through)) : now;
  let kept = 0;
  const hits = [];
  for (const e of entries) {
    const at = Date.parse(e.time);
    if (!(at <= until) || !(at < cutoff)) continue;
    if (f.kind && e.kind !== f.kind) continue;
    if (player && !isPlayer(e, player)) continue;
    if (f.keepFlagged && e.flagged) {
      kept++;
      continue;
    }
    if (f.freeBytes !== void 0 && !e.file) continue;
    hits.push(e);
  }
  hits.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || (a.id < b.id ? -1 : 1));
  const out = [];
  let bytes = 0;
  for (const e of hits) {
    if (f.oldest !== void 0 && out.length >= f.oldest) break;
    if (f.freeBytes !== void 0 && bytes >= f.freeBytes) break;
    out.push(e);
    bytes += sizeOf(e);
  }
  const names = /* @__PURE__ */ new Map();
  for (const e of out) names.set(e.player.name, (names.get(e.player.name) ?? 0) + 1);
  return {
    ids: out.map((e) => e.id),
    bytes,
    players: [...names].sort((a, b) => b[1] - a[1]).map(([n]) => n),
    ...out.length ? { oldest: out[0].time, newest: out[out.length - 1].time } : {},
    kept
  };
}
function parseCleanupArgs(args, nowIso) {
  if (typeof args !== "object" || args === null || Array.isArray(args)) return null;
  const o = args;
  if (typeof o.dryRun !== "boolean" || typeof o.keepFlagged !== "boolean") return null;
  const known = ["dryRun", "keepFlagged", "player", "kind", "olderThanDays", "oldest", "freeBytes", "until", "through"];
  if (Object.keys(o).some((k) => !known.includes(k))) return null;
  const f = { keepFlagged: o.keepFlagged, until: nowIso };
  if (!o.dryRun) {
    if (typeof o.until !== "string" || Number.isNaN(Date.parse(o.until))) return null;
    if (typeof o.through !== "string" || Number.isNaN(Date.parse(o.through))) return null;
    f.until = o.until;
    f.through = o.through;
  }
  if (o.player !== void 0) {
    if (typeof o.player !== "string" || o.player.trim() === "" || o.player.length > 64) return null;
    f.player = o.player;
  }
  if (o.kind !== void 0) {
    if (o.kind !== "image" && o.kind !== "video" && o.kind !== "replay") return null;
    f.kind = o.kind;
  }
  for (const [k, max] of [["olderThanDays", 3650], ["oldest", 1e6], ["freeBytes", 1024 ** 5]]) {
    const v = o[k];
    if (v === void 0) continue;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > max) return null;
    f[k] = v;
  }
  return { dryRun: o.dryRun, filter: f };
}
var WARN_MAX_GB = 10240;
function parseWarnLimitArgs(args) {
  const gb = typeof args === "object" && args !== null ? args.gb : void 0;
  if (gb === null) return null;
  return typeof gb === "number" && Number.isInteger(gb) && gb >= 0 && gb <= WARN_MAX_GB ? gb * 1024 ** 3 : void 0;
}

// src/shared/retention.ts
var DAY_MS2 = 864e5;
function selectRetention(entries, policy, nowMs) {
  const all = [...entries].sort((a, b) => a.time < b.time ? -1 : a.time > b.time ? 1 : a.id < b.id ? -1 : 1);
  const protectedEntry = (e) => policy.keepFlagged && e.flagged === true;
  const ids = [];
  const gone = /* @__PURE__ */ new Set();
  let freed = 0;
  let byAge = 0;
  let bySize = 0;
  if (policy.days > 0) {
    const cutoff = nowMs - policy.days * DAY_MS2;
    for (const e of all) {
      const t2 = Date.parse(e.time);
      if (Number.isNaN(t2) || t2 >= cutoff || protectedEntry(e)) continue;
      ids.push(e.id);
      gone.add(e.id);
      byAge++;
      if (e.file) freed += e.bytes;
    }
  }
  if (policy.maxTotalBytes > 0) {
    let total = 0;
    for (const e of all) if (e.file && !gone.has(e.id)) total += e.bytes;
    for (const e of all) {
      if (total <= policy.maxTotalBytes) break;
      if (!e.file || gone.has(e.id) || protectedEntry(e)) continue;
      ids.push(e.id);
      gone.add(e.id);
      total -= e.bytes;
      freed += e.bytes;
      bySize++;
    }
  }
  return { ids, byAge, bySize, freedBytes: freed };
}

// src/shared/settings.ts
var SETTING_GROUPS = {
  replay: [
    { path: "replay.enabled", type: "bool" },
    { path: "replay.seconds", type: "int", min: 5, max: 120, unit: "s" },
    { path: "replay.fps", type: "pick", min: 5, max: 30, options: [10, 15, 20, 30], unit: "fps" },
    { path: "replay.height", type: "pick", min: 240, max: 1080, options: [360, 480, 540, 720, 1080], unit: "p" }
  ],
  report: [
    { path: "report.enabled", type: "bool" },
    { path: "report.screenshot", type: "bool" },
    { path: "report.replaySeconds", type: "int", min: 1, max: 120, unit: "s" },
    { path: "report.cooldownSeconds", type: "pick", min: 0, max: 86400, options: [0, 30, 60, 120, 300, 600], unit: "s" },
    { path: "report.flag", type: "bool" }
  ],
  capture: [
    { path: "defaultClip.duration", type: "int", min: 1, max: 600, unit: "s" },
    { path: "maxClipSeconds", type: "int", min: 1, max: 600, unit: "s" },
    { path: "defaultClip.quality", type: "quality", scale: "video" },
    { path: "defaultClip.height", type: "pick", min: 72, max: 2160, options: [480, 720, 1080, 1440], unit: "p" },
    { path: "defaultClip.fps", type: "pick", min: 1, max: 60, options: [15, 30, 60], unit: "fps" },
    { path: "defaultImage.encoding", type: "enum", options: ["png", "jpg", "webp"] },
    { path: "defaultImage.quality", type: "quality", scale: "image" }
  ],
  live: [
    { path: "live.enabled", type: "bool" },
    { path: "live.maxHeight", type: "pick", min: 144, max: 1080, options: [360, 480, 720, 1080], unit: "p" },
    { path: "live.maxFps", type: "pick", min: 1, max: 60, options: [15, 30, 60], unit: "fps" },
    { path: "live.maxWatchPerAdmin", type: "int", min: 1, max: 9, unit: "" },
    { path: "live.maxSessions", type: "int", min: 1, max: 32, unit: "" },
    { path: "live.notifyPlayer", type: "bool" }
  ],
  storage: [
    { path: "retention.days", type: "int", min: 0, max: 3650, unit: "days" },
    { path: "retention.maxTotalBytes", type: "size" },
    { path: "retention.warnTotalBytes", type: "size" }
  ],
  watermark: [
    { path: "watermark.enabled", type: "bool" },
    { path: "watermark.text", type: "text", max: 200 },
    { path: "watermark.position", type: "enum", options: ["top-left", "top-right", "bottom-left", "bottom-right"] }
  ]
};
var SETTINGS = new Map(Object.values(SETTING_GROUPS).flat().map((s) => [s.path, s]));
var MAX_SIZE_GB = 10240;
function checkSetting(s, v) {
  const int = (min, max) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : void 0;
  switch (s.type) {
    case "bool":
      return typeof v === "boolean" ? v : void 0;
    case "int":
    case "pick":
      return int(s.min, s.max);
    case "size":
      return int(0, MAX_SIZE_GB * 1024 ** 3);
    case "quality":
      return typeof v === "number" && v >= 0 && v <= 1 ? v : void 0;
    case "enum":
      return typeof v === "string" && s.options.includes(v) ? v : void 0;
    case "text": {
      if (typeof v !== "string") return void 0;
      const text = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
      return text === "" || Array.from(text).length > s.max || /^convar:/i.test(text) ? void 0 : text;
    }
  }
}
function parseSettingsSave(args) {
  if (typeof args !== "object" || args === null) return null;
  const { set, dryRun } = args;
  if (typeof set !== "object" || set === null || Array.isArray(set) || dryRun !== void 0 && typeof dryRun !== "boolean") return null;
  const out = {};
  for (const [path, raw2] of Object.entries(set)) {
    const spec = SETTINGS.get(path);
    const v = spec && checkSetting(spec, raw2);
    if (v === void 0) return null;
    out[path] = v;
  }
  return Object.keys(out).length > 0 ? { set: out, dryRun: dryRun === true } : null;
}
function parseStoredSettings(text) {
  const out = {};
  let o;
  try {
    o = JSON.parse(text || "{}");
  } catch {
    return out;
  }
  if (typeof o !== "object" || o === null) return out;
  for (const [path, raw2] of Object.entries(o)) {
    const spec = SETTINGS.get(path);
    const v = spec && checkSetting(spec, raw2);
    if (v !== void 0) out[path] = v;
  }
  return out;
}
var isRec4 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function overlay(raw2, set) {
  const out = isRec4(raw2) ? { ...raw2 } : {};
  for (const [path, v] of Object.entries(set)) {
    const [a, b] = path.split(".");
    if (b === void 0) out[a] = v;
    else out[a] = { ...isRec4(out[a]) ? out[a] : {}, [b]: v };
  }
  return out;
}
function readSettings(config2) {
  const out = {};
  for (const path of SETTINGS.keys()) {
    const [a, b] = path.split(".");
    const top = config2[a];
    out[path] = b === void 0 ? top : top[b];
  }
  return out;
}

// src/server/panel.ts
var PANEL_SMALL_RESPONSE = 12e3;
function toPanelEntry(e, thumb) {
  return {
    id: e.id,
    time: e.time,
    kind: e.kind,
    mime: e.mime,
    bytes: e.bytes,
    ...e.width !== void 0 ? { width: e.width } : {},
    ...e.height !== void 0 ? { height: e.height } : {},
    ...e.durationMs !== void 0 ? { durationMs: e.durationMs } : {},
    hasFile: !!e.file,
    ...thumb ? { thumb } : {},
    player: { id: e.player.id, name: e.player.name },
    source: e.source,
    ...e.by ? { by: e.by } : {},
    ...e.reason ? { reason: e.reason } : {},
    targets: e.targets,
    sha256: e.sha256,
    signed: !!e.sig,
    flagged: e.flagged === true,
    blank: e.blank,
    ...e.codec ? { codec: e.codec } : {}
  };
}
function permsOf(allowed) {
  return { panel: allowed(PERM_ACE.panel), capture: allowed(PERM_ACE.capture), live: allowed(PERM_ACE.live), manage: allowed(PERM_ACE.manage), settings: allowed(PERM_ACE.settings) };
}
var ok = (data) => ({ ok: true, data });
var fail = (error) => ({ ok: false, error });
function createPanel(deps) {
  const { config: config2, catalog: catalog2 } = deps;
  const perms = (src) => permsOf((ace) => deps.allowed(src, ace));
  function infoFor(src) {
    return {
      perms: perms(src),
      locale: config2.locale,
      pageSize: config2.panel.pageSize,
      accent: config2.panel.accent,
      version: deps.version ?? "",
      admin: { id: Number(src) || 0, name: deps.playerName(src) ?? "" },
      targets: Object.keys(config2.targets),
      features: { replay: config2.replay.enabled, live: config2.live.enabled && config2.live.maxSessions > 0 },
      live: {
        transport: config2.live.transport,
        maxWatchPerAdmin: config2.live.maxWatchPerAdmin,
        maxHeight: config2.live.maxHeight,
        maxFps: config2.live.maxFps,
        height: config2.live.height,
        fps: config2.live.fps,
        rtcTimeoutSeconds: config2.live.rtcTimeoutSeconds
      },
      limits: { maxClipSeconds: config2.maxClipSeconds, replaySeconds: config2.replay.seconds, replayMaxAfter: config2.replay.maxAfterSeconds }
    };
  }
  function open(src, start) {
    return openAt(src, start) === null;
  }
  function openAt(src, start) {
    if (!config2.panel.enabled) return "forbidden";
    const p = perms(src);
    if (!p.panel || (start == null ? void 0 : start.tab) === "live" && !p.live) return "forbidden";
    if ((start == null ? void 0 : start.tab) === "live" && (!config2.live.enabled || config2.live.maxSessions <= 0)) return "live_off";
    deps.emitOpen(src, { ...infoFor(src), ...start ? { start } : {} });
    return null;
  }
  async function readThumb(id) {
    try {
      const p = await catalog2.thumbPath(id);
      if (!p) return void 0;
      return `data:image/jpeg;base64,${(await import_node_fs6.promises.readFile(p)).toString("base64")}`;
    } catch {
      return void 0;
    }
  }
  async function present(e) {
    return toPanelEntry(e, e.thumb ? await readThumb(e.id) : void 0);
  }
  const named = (name) => Object.prototype.hasOwnProperty.call(config2.targets, name);
  async function doList(args) {
    const q = parseListArgs(args, config2.panel.pageSize);
    if (!q) return fail("bad_request");
    const page = await catalog2.list(q);
    const items = await Promise.all(page.items.map(present));
    return ok({ items, ...page.next ? { next: page.next } : {} });
  }
  function doPlayers() {
    const list = deps.players().map((p) => ({
      id: p.id,
      name: p.name,
      ping: p.ping,
      replay: config2.replay.enabled,
      live: config2.live.enabled && config2.live.maxSessions > 0,
      watched: deps.live.isLive(String(p.id))
    }));
    return ok({ players: list });
  }
  function doCapture(src, rid, args) {
    const a = parseCaptureArgs(args, { maxClipSeconds: config2.maxClipSeconds, replaySeconds: config2.replay.seconds, replayMaxAfter: config2.replay.maxAfterSeconds });
    if (!a) return fail("bad_request");
    const adminName = deps.playerName(src) ?? "";
    const targets = a.targets ?? config2.panel.targets;
    const options = a.kind === "image" ? applyImageDefaults(a.options, config2.defaultImage) : a.options;
    deps.request(
      {
        player: a.player,
        kind: a.kind,
        options,
        targets,
        reason: a.reason,
        source: "panel",
        by: { id: Number(src), name: adminName }
      },
      (err, result) => {
        void announce(src, rid, a.player, a.kind, err, result);
      }
    );
    return ok({ started: true });
  }
  function doLiveRecord(src, rid, args) {
    const o = typeof args === "object" && args !== null ? args : null;
    const player = parsePlayerArgs(o);
    if (!o || !player) return fail("bad_request");
    const QUALITIES2 = ["low", "medium", "high", "max"];
    if (o.quality !== void 0 && o.quality !== null && (typeof o.quality !== "string" || !QUALITIES2.includes(o.quality))) return fail("bad_request");
    if (!deps.live.isWatching(src, player)) return fail("not_found");
    const options = { duration: config2.maxClipSeconds };
    if (typeof o.quality === "string") options.quality = o.quality;
    deps.request(
      {
        player,
        kind: "video",
        options,
        targets: config2.panel.targets,
        reason: "live recording",
        source: "panel",
        by: { id: Number(src), name: deps.playerName(src) ?? "" }
      },
      (err, result) => {
        void announce(src, rid, player, "video", err, result);
      }
    );
    return ok({ started: true });
  }
  function doCaptureStop(args) {
    const player = parsePlayerArgs(args);
    if (!player) return fail("bad_request");
    const cur = deps.currentRequest(player);
    if (!cur || cur.kind !== "video") return fail("not_found");
    deps.stopRequest(player, cur.id);
    return ok({});
  }
  async function announce(src, rid, player, kind, err, result) {
    try {
      if (err === null && result) {
        const entry = await catalog2.get(result.id);
        if (entry) return deps.emitEv(src, "captured", { rid, entry: await present(entry) });
        err = "target_failed";
      }
      deps.emitEv(src, "failed", { rid, player: Number(player), kind, error: err ?? "capture_failed" });
    } catch (e) {
      deps.log.warn(`panel: could not report a capture: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  function s3Url(e) {
    for (const [name, r] of Object.entries(e.targets)) {
      const t2 = named(name) ? config2.targets[name] : void 0;
      if ((t2 == null ? void 0 : t2.type) === "s3" && r.ok && typeof r.url === "string" && r.url.startsWith("https://")) return r.url;
    }
    return void 0;
  }
  async function fromDiscord(e) {
    for (const [name, r] of Object.entries(e.targets)) {
      const t2 = named(name) ? config2.targets[name] : void 0;
      if ((t2 == null ? void 0 : t2.type) !== "discord") continue;
      const url = await deps.discordLink(t2.webhook, e.id, e.kind, r);
      if (url) return ok({ url, target: name, mime: e.mime, kind: e.kind, codec: e.codec });
    }
    return fail("no_file");
  }
  async function doMedia(src, rid, args) {
    const id = parseIdArgs(args);
    if (!id) return fail("bad_request");
    const e = await catalog2.get(id);
    if (!e) return fail("not_found");
    const url = s3Url(e);
    if (url) return ok({ url, mime: e.mime, kind: e.kind, codec: e.codec });
    const path = await catalog2.filePath(id);
    if (!path) return fromDiscord(e);
    let size;
    try {
      size = (await import_node_fs6.promises.stat(path)).size;
    } catch {
      return fromDiscord(e);
    }
    if (size <= 0) return fail("no_file");
    void deps.media.start(src, rid, path, size, e.mime).catch((err) => deps.log.warn(`panel: media transfer failed: ${err instanceof Error ? err.message : String(err)}`));
    return ok({ total: size, mime: e.mime, kind: e.kind, codec: e.codec });
  }
  async function doSendTo(args) {
    const a = parseSendToArgs(args);
    if (!a) return fail("bad_request");
    if (!named(a.target)) return fail("bad_request");
    const e = await catalog2.get(a.id);
    if (!e) return fail("not_found");
    const path = await catalog2.filePath(a.id);
    if (!path) return fail("no_file");
    let size;
    try {
      size = (await import_node_fs6.promises.stat(path)).size;
    } catch {
      return fail("no_file");
    }
    let thumb;
    try {
      const tp = e.thumb ? await catalog2.thumbPath(a.id) : null;
      if (tp) thumb = new Uint8Array(await import_node_fs6.promises.readFile(tp));
    } catch {
    }
    const cap = {
      id: e.id,
      player: String(e.player.id),
      playerName: e.player.name,
      kind: e.kind,
      path,
      temp: false,
      size,
      sha256: e.sha256,
      ...thumb ? { thumb } : {},
      mime: e.mime,
      width: e.width,
      height: e.height,
      durationMs: e.durationMs,
      blank: e.blank,
      placeholder: false,
      reason: e.reason
    };
    const [r] = await deps.deliver(cap, [a.target]);
    if (!r || !r.ok) return fail((r == null ? void 0 : r.error) ?? "target_failed");
    return ok({ target: a.target, ...r.url ? { url: r.url } : {} });
  }
  const storage = async () => ok(storageOf(await catalog2.all(), config2.retention, Number(deps.settings.file["retention.warnTotalBytes"])));
  function saveSettings(src, set) {
    const changes = deps.settings.save(set);
    if (changes.length === 0) return;
    const show = (v) => JSON.stringify(v);
    deps.log.info(`panel: ${deps.playerName(src) ?? "?"} (${src}) changed ${changes.map((c) => `${c.path} ${show(c.from)} -> ${show(c.to)}`).join(", ")}`);
  }
  async function doSettingsSave(src, args) {
    const a = parseSettingsSave(args);
    if (!a) return fail("bad_request");
    if (a.dryRun) {
      const all = await catalog2.all();
      const now = selectRetention(all, config2.retention, Date.now());
      const then = selectRetention(all, deps.settings.preview(a.set).retention, Date.now());
      return ok({ count: Math.max(0, then.ids.length - now.ids.length), bytes: Math.max(0, then.freedBytes - now.freedBytes) });
    }
    saveSettings(src, a.set);
    return ok({ ...deps.settings.info(), info: infoFor(src) });
  }
  let cleaning = false;
  async function doCleanup(src, args) {
    const a = parseCleanupArgs(args, (/* @__PURE__ */ new Date()).toISOString());
    if (!a) return fail("bad_request");
    const { ids, players, ...plan } = selectCleanup(await catalog2.all(), a.filter);
    if (a.dryRun) return ok({ ...plan, count: ids.length, players: players.slice(0, 3), playerCount: players.length, until: a.filter.until });
    if (cleaning) return fail("busy");
    cleaning = true;
    let deleted = 0;
    try {
      for (const id of ids) if (await catalog2.delete(id, true)) deleted++;
      if (deleted > 0) await catalog2.compactIfNeeded().catch(() => false);
    } finally {
      cleaning = false;
      if (deleted > 0) deps.log.info(`panel: ${deps.playerName(src) ?? "?"} (${src}) deleted ${deleted} capture(s), ${(plan.bytes / 1048576).toFixed(1)} MB`);
    }
    return ok({ deleted, bytes: plan.bytes });
  }
  async function flagOp(id, flag) {
    const done = flag ? await catalog2.flag(id) : await catalog2.unflag(id);
    if (!done) return fail("not_found");
    return ok({ id, flagged: flag });
  }
  async function dispatch(op, src, rid, args) {
    switch (op) {
      case "players":
        return doPlayers();
      case "list":
        return doList(args);
      case "capture":
        return doCapture(src, rid, args);
      case "media":
        return doMedia(src, rid, args);
      case "mediaCancel": {
        deps.media.cancel(src);
        return ok({});
      }
      case "flag":
      case "unflag": {
        const id = parseIdArgs(args);
        return id ? flagOp(id, op === "flag") : fail("bad_request");
      }
      case "delete": {
        const id = parseIdArgs(args);
        if (!id) return fail("bad_request");
        return await catalog2.delete(id, true) ? ok({ id }) : fail("not_found");
      }
      case "storage":
        return storage();
      case "warnLimit": {
        const bytes = parseWarnLimitArgs(args);
        if (bytes === void 0) return fail("bad_request");
        saveSettings(src, { "retention.warnTotalBytes": bytes ?? deps.settings.file["retention.warnTotalBytes"] });
        return storage();
      }
      case "settings":
        return ok(deps.settings.info());
      case "settingsSave":
        return doSettingsSave(src, args);
      case "cleanup":
        return doCleanup(src, args);
      case "verify": {
        const id = parseIdArgs(args);
        if (!id) return fail("bad_request");
        return ok(await deps.verify(id));
      }
      case "liveStart": {
        const a = parseLiveStartArgs(args);
        if (!a) return fail("bad_request");
        const r = deps.live.start(src, a.player, a.transport);
        if (!r.ok) return fail(r.error);
        return ok({
          sid: r.sid,
          player: Number(a.player),
          name: deps.playerName(a.player) ?? "",
          params: r.params,
          transport: r.transport,
          // the embedded view has no panel info to read these from
          locale: config2.locale,
          rtcTimeoutSeconds: config2.live.rtcTimeoutSeconds,
          ...r.iceServers ? { iceServers: r.iceServers, iceTransportPolicy: r.iceTransportPolicy } : {}
        });
      }
      case "liveParams": {
        const a = parseLiveParamsArgs(args, { maxHeight: config2.live.maxHeight, maxFps: config2.live.maxFps });
        if (!a) return fail("bad_request");
        const r = deps.live.params(src, a.player, a.patch);
        return r ? ok(r) : fail("not_found");
      }
      case "liveRate": {
        const a = parseLiveRateArgs(args);
        if (!a) return fail("bad_request");
        const r = deps.live.rate(src, a.player, a.bitrate);
        return r === null ? fail("not_found") : ok({ bitrate: r });
      }
      case "liveRecord":
        return doLiveRecord(src, rid, args);
      case "captureStop":
        return doCaptureStop(args);
      case "liveStop": {
        const player = parsePlayerArgs(args);
        if (!player) return fail("bad_request");
        deps.live.stopWatch(src, player);
        return ok({});
      }
      case "sendTo":
        return doSendTo(args);
    }
  }
  async function handle(src, op, rid, args) {
    if (!isRid(rid)) return;
    const respond = (r) => {
      let latent = false;
      try {
        latent = JSON.stringify(r).length > PANEL_SMALL_RESPONSE;
      } catch {
      }
      deps.emitRes(src, rid, r, latent);
    };
    if (!config2.panel.enabled) return respond(fail("forbidden"));
    if (!isPanelOp(op)) return respond(fail("bad_request"));
    const perm = OP_PERM[op];
    if (!deps.allowed(src, PERM_ACE.panel) || !deps.allowed(src, PERM_ACE[perm])) return respond(fail("forbidden"));
    try {
      respond(await dispatch(op, src, rid, args));
    } catch (e) {
      deps.log.error(`panel op ${op} failed: ${e instanceof Error ? e.message : String(e)}`);
      respond(fail("capture_failed"));
    }
  }
  function adminDropped(src) {
    deps.media.cancel(src);
  }
  return { open, openAt, handle, adminDropped, perms };
}

// src/server/http.ts
var TOKEN_RE = /^[0-9a-f]{32}$/;
var STREAM_B64_MAX = Math.ceil(262144 * 4 / 3) + 16;
function header(h, name) {
  if (!h) return void 0;
  for (const k of Object.keys(h)) {
    if (k.toLowerCase() === name) {
      const v = h[k];
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return void 0;
}
function toBytes(data) {
  if (typeof data === "string") return Buffer.from(data, "latin1");
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
}
function intParam(v) {
  return v !== null && /^\d{1,12}$/.test(v) ? Number(v) : NaN;
}
function parseMeta(get) {
  const m = {};
  const n = (k) => {
    const v = get(k);
    return v != null && /^\d{1,9}$/.test(v) ? Number(v) : void 0;
  };
  const w = n("w");
  const h = n("h");
  const d = n("d");
  if (w !== void 0) m.width = w;
  if (h !== void 0) m.height = h;
  if (d !== void 0) m.durationMs = d;
  const blank = get("blank");
  const ph = get("ph");
  if (blank != null) m.blank = blank === "1" || blank === "true";
  if (ph != null) m.placeholder = ph === "1" || ph === "true";
  const hash = get("hash");
  if (hash != null && /^[0-9a-f]{1,64}$/i.test(hash)) m.hash = hash;
  const thumb = get("thumb");
  if (thumb != null && thumb.length > 0 && thumb.length <= THUMB_MAX_B64) {
    const t2 = thumb.replace(/ /g, "+");
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(t2)) m.thumb = t2;
  }
  const codec = get("codec");
  if (codec != null && /^[a-z0-9.]{2,32}$/i.test(codec)) m.codec = codec.toLowerCase();
  return Object.keys(m).length ? m : void 0;
}
function createHttpHandler(deps) {
  const nuiOrigins = /* @__PURE__ */ new Set([`https://cfx-nui-${deps.resourceName}`, `nui://${deps.resourceName}`]);
  return (req, res) => {
    var _a;
    let sent = false;
    const origin = header(req.headers, "origin");
    const corsOk = origin !== void 0 && nuiOrigins.has(origin);
    const respond = (status, body, extra) => {
      var _a2;
      if (sent) return;
      sent = true;
      const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra };
      let text = "";
      if (body !== void 0) {
        text = JSON.stringify(body);
        headers["Content-Type"] = "application/json";
      }
      if (corsOk) {
        headers["Access-Control-Allow-Origin"] = origin;
        headers["Vary"] = "Origin";
      }
      try {
        res.writeHead(status, headers);
        res.send(text);
      } catch (e) {
        (_a2 = deps.log) == null ? void 0 : _a2.error(`could not write HTTP response: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    const fail2 = (status, error, token2, abortAs) => {
      if (token2 && abortAs) deps.manager.abort(token2, abortAs);
      respond(status, { ok: false, error });
    };
    const qIdx = req.path.indexOf("?");
    const pathname = qIdx === -1 ? req.path : req.path.slice(0, qIdx);
    const search = qIdx === -1 ? "" : req.path.slice(qIdx + 1);
    const m = /^\/up\/([^/]+)\/?$/.exec(pathname);
    const method = String(req.method).toUpperCase();
    if (!m || method !== "POST" && method !== "OPTIONS") return respond(404, { ok: false, error: "not_found" });
    if (method === "OPTIONS") {
      return respond(204, void 0, {
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "600"
      });
    }
    const token = m[1];
    if (!TOKEN_RE.test(token)) return respond(404, { ok: false, error: "not_found" });
    const pend = deps.manager.peek(token);
    if (!pend) return respond(403, { ok: false, error: "forbidden" });
    const q = new URLSearchParams(search);
    const mime = q.get("mime") ?? "";
    const params = { i: intParam(q.get("i")), n: intParam(q.get("n")), size: intParam(q.get("size")), mime, meta: parseMeta((k) => q.get(k)) };
    const pre = deps.manager.precheck(token, params);
    if (!pre.ok) return fail2(pre.status, pre.error, token, pre.error);
    const cl = header(req.headers, "content-length");
    if (cl !== void 0) {
      const len = /^\d{1,15}$/.test(cl.trim()) ? Number(cl) : NaN;
      if (!Number.isFinite(len)) return fail2(400, "bad_request", token, "bad_request");
      if (len > pend.chunkBytes + 1024) return fail2(413, "too_large", token, "too_large");
    }
    try {
      req.setDataHandler((data) => {
        var _a2;
        if (sent) return;
        try {
          const bytes = toBytes(data);
          if (bytes.length > pend.chunkBytes) return fail2(413, "too_large", token, "too_large");
          const out = deps.manager.accept(token, params, bytes);
          if (!out.ok) return respond(out.status, { ok: false, error: out.error });
          respond(200, out);
        } catch (e) {
          (_a2 = deps.log) == null ? void 0 : _a2.error(`upload handler failed: ${e instanceof Error ? e.message : String(e)}`);
          fail2(500, "upload_failed", token, "upload_failed");
        }
      }, "binary");
    } catch (e) {
      (_a = deps.log) == null ? void 0 : _a.error(`could not read request body: ${e instanceof Error ? e.message : String(e)}`);
      fail2(500, "upload_failed", token, "upload_failed");
    }
  };
}
function handleStreamPiece(manager2, source2, args, log2) {
  const [token, seq, offset, data] = args;
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return false;
  if (!manager2.owns(token, String(source2))) {
    log2 == null ? void 0 : log2.warn(`ignored stream piece from player ${String(source2)} (not the owner of the token)`);
    return false;
  }
  if (typeof seq !== "number" || !Number.isInteger(seq) || typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || typeof data !== "string" || data.length === 0 || data.length > STREAM_B64_MAX) {
    manager2.abort(token, "bad_request");
    return false;
  }
  const bytes = new Uint8Array(Buffer.from(data, "base64"));
  return manager2.acceptPiece(token, String(source2), seq, offset, bytes);
}
function handleStreamEnd(manager2, source2, args, log2) {
  const [token, pieces, size, mime, meta] = args;
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return false;
  if (!manager2.owns(token, String(source2))) {
    log2 == null ? void 0 : log2.warn(`ignored stream end from player ${String(source2)} (not the owner of the token)`);
    return false;
  }
  if (typeof pieces !== "number" || !Number.isInteger(pieces) || typeof size !== "number" || !Number.isInteger(size) || typeof mime !== "string") {
    manager2.abort(token, "bad_request");
    return false;
  }
  return manager2.endStream(token, String(source2), pieces, size, mime, meta);
}
function handleLatentChunk(manager2, source2, args, log2) {
  const [token, index, total, size, mime, data, rawMeta] = args;
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return false;
  if (!manager2.owns(token, String(source2))) {
    log2 == null ? void 0 : log2.warn(`ignored latent chunk from player ${String(source2)} (not the owner of the token)`);
    return false;
  }
  const pend = manager2.peek(token);
  if (typeof data !== "string" || typeof mime !== "string" || data.length > Math.ceil(pend.chunkBytes * 4 / 3) + 16) {
    manager2.abort(token, "bad_request");
    return false;
  }
  let meta;
  if (rawMeta && typeof rawMeta === "object") {
    const r = rawMeta;
    meta = parseMeta((k) => {
      const v = r[k === "w" ? "width" : k === "h" ? "height" : k === "d" ? "durationMs" : k === "ph" ? "placeholder" : k];
      return typeof v === "boolean" ? v ? "1" : "0" : typeof v === "number" || typeof v === "string" ? String(v) : null;
    });
  }
  const bytes = new Uint8Array(Buffer.from(data, "base64"));
  const out = manager2.accept(token, { i: Number(index), n: Number(total), size: Number(size), mime, meta }, bytes, String(source2));
  return out.ok;
}

// src/server/maintenance.ts
var nodePath6 = __toESM(require("node:path"), 1);
var TMP_DIR_NAME = ".tmp";
function tmpDirOf(saveRoot2) {
  return nodePath6.join(saveRoot2, TMP_DIR_NAME);
}
async function runRetention(catalog2, policy, nowMs, log2) {
  const plan = selectRetention(await catalog2.all(), policy, nowMs);
  let deleted = 0;
  for (const id of plan.ids) {
    try {
      if (await catalog2.delete(id, true)) deleted++;
    } catch (e) {
      log2 == null ? void 0 : log2.warn(`retention: could not delete ${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (deleted > 0) await catalog2.compactIfNeeded().catch(() => false);
  const summary = { deleted, byAge: plan.byAge, bySize: plan.bySize, freedBytes: plan.freedBytes };
  if (deleted > 0) log2 == null ? void 0 : log2.info(`retention: deleted ${deleted} capture(s) (${plan.byAge} by age, ${plan.bySize} by size), freed ${(plan.freedBytes / 1048576).toFixed(1)} MB`);
  return summary;
}
async function startupCleanup(saveRoot2, log2) {
  const n = await cleanTmp(tmpDirOf(saveRoot2));
  if (n > 0) log2 == null ? void 0 : log2.info(`removed ${n} leftover temp file(s)`);
  return n;
}

// src/server/nodeio.ts
var import_node_fs7 = require("node:fs");
var http = __toESM(require("node:http"), 1);
var https = __toESM(require("node:https"), 1);
var MAX_RESPONSE_BYTES = 256 * 1024;
var nodeHttpSender = (req) => new Promise((resolve5, reject) => {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    reject(new Error("invalid target URL"));
    return;
  }
  const mod = url.protocol === "http:" ? http : https;
  const headers = req.method === "GET" ? { ...req.headers } : { ...req.headers, "Content-Length": req.body.length };
  const r = mod.request(
    {
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || void 0,
      path: url.pathname + url.search,
      method: req.method,
      headers,
      auth: url.username ? `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}` : void 0,
      timeout: req.timeoutMs
    },
    (res) => {
      const parts = [];
      let n = 0;
      res.on("data", (c) => {
        if (n < MAX_RESPONSE_BYTES) {
          parts.push(c);
          n += c.length;
        }
      });
      res.on(
        "end",
        () => resolve5({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts).toString("utf8") })
      );
      res.on("error", reject);
    }
  );
  const hard = setTimeout(() => r.destroy(new Error("timeout")), req.timeoutMs);
  r.on("timeout", () => r.destroy(new Error("timeout")));
  r.on("error", (e) => {
    clearTimeout(hard);
    reject(e);
  });
  r.on("close", () => clearTimeout(hard));
  r.end(req.method === "GET" ? void 0 : Buffer.from(req.body.buffer, req.body.byteOffset, req.body.byteLength));
});
var nodePutSender = (req) => new Promise((resolve5, reject) => {
  let url;
  try {
    url = new URL(req.url);
  } catch {
    reject(new Error("invalid target URL"));
    return;
  }
  const mod = url.protocol === "http:" ? http : https;
  const headers = { ...req.headers, "Content-Length": req.size };
  const r = mod.request(
    {
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || void 0,
      path: url.pathname + url.search,
      method: "PUT",
      headers,
      timeout: req.timeoutMs
    },
    (res) => {
      const parts = [];
      let n = 0;
      res.on("data", (c) => {
        if (n < MAX_RESPONSE_BYTES) {
          parts.push(c);
          n += c.length;
        }
      });
      res.on(
        "end",
        () => resolve5({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts).toString("utf8") })
      );
      res.on("error", reject);
    }
  );
  const hard = setTimeout(() => r.destroy(new Error("timeout")), req.timeoutMs);
  r.on("timeout", () => r.destroy(new Error("timeout")));
  r.on("error", (e) => {
    clearTimeout(hard);
    reject(e);
  });
  r.on("close", () => clearTimeout(hard));
  if (req.bodyPath) {
    const s = (0, import_node_fs7.createReadStream)(req.bodyPath);
    s.on("error", (e) => r.destroy(e));
    s.pipe(r);
  } else {
    r.end(req.body ? Buffer.from(req.body.buffer, req.body.byteOffset, req.body.byteLength) : void 0);
  }
});

// src/server/paths.ts
var nodePath7 = __toESM(require("node:path"), 1);
function resolveStorageDir(dir, ownResourcePath, resourcePathOf) {
  const d = dir.trim();
  if (d === "") return { ok: false, error: "empty path" };
  if (d.startsWith("@")) {
    const m = /^@([^/\\]+)(?:[/\\](.*))?$/.exec(d);
    if (!m) return { ok: false, error: `bad resource path "${d}"` };
    const base = resourcePathOf(m[1]);
    if (!base) return { ok: false, error: `resource "${m[1]}" not found` };
    return { ok: true, path: nodePath7.resolve(base, m[2] ?? "") };
  }
  if (nodePath7.isAbsolute(d)) return { ok: true, path: nodePath7.resolve(d) };
  return { ok: true, path: nodePath7.resolve(ownResourcePath, d) };
}
function fsAccessHint(message) {
  if (!/ERR_ACCESS_DENIED/.test(message)) return null;
  return `FXServer only lets a resource write inside its own folder (or another resource's after add_filesystem_permission). Use a relative saveDir such as "captures", or "@other-resource/dir".`;
}

// src/server/report.ts
var MAX_TEXT2 = 500;
function cleanReportText(text) {
  return Array.from(String(text ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, MAX_TEXT2).join("");
}
function createReporter(deps) {
  const lastAt = /* @__PURE__ */ new Map();
  const { config: config2 } = deps;
  const loc = config2.locale;
  function report(player, text, cb) {
    const id = String(player);
    const done = (err, out2) => {
      try {
        if (typeof cb === "function") cb(err, out2);
      } catch (e) {
        deps.log.error(`report callback threw: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    if (!config2.report.enabled) {
      deps.reply(id, t(loc, "report.disabled"));
      return done("unsupported");
    }
    const name = deps.playerName(id);
    if (!name) return done("player_dropped");
    const reason = cleanReportText(text);
    if (reason === "") {
      deps.reply(id, t(loc, "report.empty", { cmd: config2.report.command }));
      return done("bad_request");
    }
    const now = deps.now();
    const prev = lastAt.get(id);
    const waitMs = prev === void 0 ? 0 : prev + config2.report.cooldownSeconds * 1e3 - now;
    if (waitMs > 0) {
      deps.reply(id, t(loc, "report.cooldown", { s: Math.ceil(waitMs / 1e3) }));
      return done("rate_limited");
    }
    lastAt.set(id, now);
    const targets = config2.report.targets.length > 0 ? config2.report.targets : ["disk"];
    const common = { player: id, targets, reason, source: "report", flagged: config2.report.flag, by: { id: Number(id), name } };
    const out = {};
    let firstErr = null;
    const finish = () => {
      const ok2 = out.screenshot !== void 0 || out.replay !== void 0;
      if (ok2) {
        deps.reply(id, t(loc, "report.sent"));
        return done(null, out);
      }
      lastAt.delete(id);
      deps.reply(id, t(loc, "report.failed", { err: firstErr ?? "capture_failed" }));
      done(firstErr ?? "capture_failed", out);
    };
    const stepReplay = () => {
      if (!config2.replay.enabled) return finish();
      deps.request(
        { ...common, kind: "replay", options: { before: config2.report.replaySeconds, after: 0 } },
        (err, result) => {
          if (!err && result) out.replay = result;
          else if (err === "replay_off") {
          } else firstErr ??= err;
          finish();
        }
      );
    };
    if (config2.report.screenshot) {
      deps.request({ ...common, kind: "image", options: applyImageDefaults({}, config2.defaultImage) }, (err, result) => {
        if (!err && result) out.screenshot = result;
        else firstErr ??= err;
        stepReplay();
      });
    } else {
      stepReplay();
    }
  }
  return { report };
}

// src/server/settings.ts
var SECTIONS = ["defaultClip", "defaultImage", "retention", "watermark", "replay", "live", "report"];
function createSettings(d) {
  const file = readSettings(d.config);
  let overrides = parseStoredSettings(d.kvp.get());
  const configWith = (set) => mergeConfig(overlay(d.raw, set), d.getConvar).config;
  function apply() {
    const next = configWith(overrides);
    d.config.maxClipSeconds = next.maxClipSeconds;
    for (const s of SECTIONS) Object.assign(d.config[s], next[s]);
  }
  const merged = (set) => Object.fromEntries(Object.entries({ ...overrides, ...set }).filter(([p, v]) => v !== file[p]));
  if (Object.keys(overrides).length > 0) apply();
  return {
    file,
    info: () => ({
      values: readSettings(d.config),
      file,
      changed: Object.keys(overrides),
      caps: { maxFps: d.config.maxFps, maxVideoHeight: d.config.maxVideoHeight }
    }),
    /** what the config would be after `save(set)` */
    preview: (set) => configWith(merged(set)),
    /** Stores checked values; returns what really changed (a value can be held back by a limit). */
    save(set) {
      const before = readSettings(d.config);
      overrides = merged(set);
      d.kvp.set(Object.keys(overrides).length > 0 ? JSON.stringify(overrides) : null);
      apply();
      const changes = Object.entries(readSettings(d.config)).filter(([p, v]) => v !== before[p]).map(([path, to]) => ({ path, from: before[path], to }));
      if (changes.length > 0) d.onChange(changes);
      return changes;
    }
  };
}

// src/server/targets.ts
var nodePath8 = __toESM(require("node:path"), 1);
var import_node_fs8 = require("node:fs");

// src/shared/discord.ts
var DISCORD_LIMITS = { content: 2e3, title: 256, fieldName: 256, fieldValue: 1024, description: 4096 };
function truncate(s, max) {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max - 1).join("") + "\u2026";
}
function defuse(s) {
  return s.replace(/@(everyone|here)/gi, "@\u200B$1");
}
function clean(s, max) {
  return truncate(defuse(String(s ?? "")), max);
}
function fmtBytes(n) {
  if (n >= 1048576) return (n / 1048576).toFixed(2) + " MB";
  if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
  return n + " B";
}
function buildDiscordPayload(meta) {
  const label = meta.kind === "video" ? "Clip" : meta.kind === "replay" ? "Replay" : "Screenshot";
  const name = meta.playerName ? String(meta.playerName) : "unknown";
  const id = meta.playerId !== void 0 ? String(meta.playerId) : "?";
  const ts = meta.timestamp !== void 0 ? new Date(meta.timestamp) : /* @__PURE__ */ new Date();
  const iso = Number.isNaN(ts.getTime()) ? (/* @__PURE__ */ new Date()).toISOString() : ts.toISOString();
  const fields = [
    { name: "Player", value: clean(`${name} (#${id})`, DISCORD_LIMITS.fieldValue), inline: true },
    { name: "Type", value: label, inline: true }
  ];
  if (meta.bytes !== void 0) fields.push({ name: "Size", value: fmtBytes(meta.bytes), inline: true });
  if (meta.width && meta.height) fields.push({ name: "Resolution", value: `${meta.width}x${meta.height}`, inline: true });
  if (meta.durationMs !== void 0) fields.push({ name: "Duration", value: (meta.durationMs / 1e3).toFixed(1) + " s", inline: true });
  const embed = {
    title: clean(`${label} from ${name}`, DISCORD_LIMITS.title),
    color: meta.kind === "video" ? 5793266 : meta.kind === "replay" ? 15105570 : 3066993,
    timestamp: iso,
    fields: fields.map((f) => ({ ...f, name: truncate(f.name, DISCORD_LIMITS.fieldName), value: truncate(f.value, DISCORD_LIMITS.fieldValue) }))
  };
  if (meta.reason) embed.description = clean(meta.reason, DISCORD_LIMITS.description);
  if (meta.link && meta.link.length <= 2e3) {
    embed.url = meta.link;
    if (meta.link.length <= 1e3) fields.push({ name: "File", value: `[open](${meta.link})`, inline: false });
    embed.fields = fields.map((f) => ({ ...f, name: truncate(f.name, DISCORD_LIMITS.fieldName), value: truncate(f.value, DISCORD_LIMITS.fieldValue) }));
  }
  if (meta.kind === "image" && meta.fileName && !meta.link) embed.image = { url: `attachment://${meta.fileName}` };
  else if (meta.thumbFileName) embed.image = { url: `attachment://${meta.thumbFileName}` };
  if (meta.sha256) embed.footer = { text: `sha256:${meta.sha256.slice(0, 16)}` };
  return {
    content: clean(`fxshot: ${label.toLowerCase()} of ${name} (#${id})`, DISCORD_LIMITS.content),
    allowed_mentions: { parse: [] },
    embeds: [embed]
  };
}

// src/shared/multipart.ts
var enc = new TextEncoder();
function esc(s) {
  return s.replace(/\r/g, "%0D").replace(/\n/g, "%0A").replace(/"/g, "%22");
}
function randomBoundary() {
  let s = "----fxshot";
  for (let i = 0; i < 24; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}
function buildMultipart(parts, boundary = randomBoundary()) {
  const chunks = [];
  const crlf = "\r\n";
  for (const p of parts) {
    let head = `--${boundary}${crlf}`;
    if ("filename" in p) {
      head += `Content-Disposition: form-data; name="${esc(p.name)}"; filename="${esc(p.filename)}"${crlf}`;
      head += `Content-Type: ${p.contentType.replace(/[\r\n]/g, "")}${crlf}${crlf}`;
      chunks.push(enc.encode(head), p.data, enc.encode(crlf));
    } else {
      head += `Content-Disposition: form-data; name="${esc(p.name)}"${crlf}${crlf}`;
      chunks.push(enc.encode(head + p.value + crlf));
    }
  }
  chunks.push(enc.encode(`--${boundary}--${crlf}`));
  let len = 0;
  for (const c of chunks) len += c.length;
  const body = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    body.set(c, off);
    off += c.length;
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

// src/shared/names.ts
var KIND_TAG = { shot: "shot", clip: "clip", image: "shot", video: "clip" };
function sanitizeSegment(s) {
  let out = String(s ?? "").replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 64);
  if (out === "") out = "_";
  return out;
}
function pad(n) {
  return String(n).padStart(2, "0");
}
function autoFileName(date, playerId2, kind, ext, id) {
  const d = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const t2 = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  const tag = KIND_TAG[kind] ?? sanitizeSegment(kind);
  const cleanExt = String(ext).replace(/^\./, "").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
  return `${d}_${t2}_p${sanitizeSegment(playerId2)}_${tag}_${sanitizeSegment(id)}.${cleanExt}`;
}

// src/shared/sigv4.ts
var import_node_crypto4 = require("node:crypto");
var ALGORITHM = "AWS4-HMAC-SHA256";
var UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";
function sha256Hex(data) {
  return (0, import_node_crypto4.createHash)("sha256").update(data).digest("hex");
}
function hmac(key, data) {
  return (0, import_node_crypto4.createHmac)("sha256", key).update(data, "utf8").digest();
}
function uriEncode(s, encodeSlash = true) {
  let out = "";
  for (const byte of Buffer.from(s, "utf8")) {
    const c = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-_.~]/.test(c) || c === "/" && !encodeSlash) out += c;
    else out += "%" + byte.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}
function amzDateOf(d) {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}
function canonicalQuery(q) {
  if (!q) return "";
  return Object.keys(q).map((k) => [uriEncode(k), uriEncode(q[k])]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0).map(([k, v]) => `${k}=${v}`).join("&");
}
function canonicalRequestOf(r) {
  const headers = { host: r.host };
  for (const k of Object.keys(r.headers ?? {})) headers[k.toLowerCase()] = String(r.headers[k]).trim().replace(/\s+/g, " ");
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((n) => `${n}:${headers[n]}
`).join("");
  const signedHeaders = names.join(";");
  const canonicalRequest = [r.method.toUpperCase(), uriEncode(r.path, false), canonicalQuery(r.query), canonicalHeaders, signedHeaders, r.payloadHash].join("\n");
  return { canonicalRequest, signedHeaders };
}
function scopeOf(c, amzDate) {
  return `${amzDate.slice(0, 8)}/${c.region}/${c.service ?? "s3"}/aws4_request`;
}
function signingKey(c, amzDate) {
  const kDate = hmac("AWS4" + c.secretAccessKey, amzDate.slice(0, 8));
  const kRegion = hmac(kDate, c.region);
  const kService = hmac(kRegion, c.service ?? "s3");
  return hmac(kService, "aws4_request");
}
function signRequest(r, c) {
  const { canonicalRequest, signedHeaders } = canonicalRequestOf(r);
  const scope = scopeOf(c, r.amzDate);
  const stringToSign = [ALGORITHM, r.amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const signature = (0, import_node_crypto4.createHmac)("sha256", signingKey(c, r.amzDate)).update(stringToSign, "utf8").digest("hex");
  const credential = `${c.accessKeyId}/${scope}`;
  return {
    signature,
    signedHeaders,
    credential,
    authorization: `${ALGORITHM} Credential=${credential}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    canonicalRequest,
    stringToSign
  };
}
function presignQuery(p, c) {
  const q = {
    ...p.query ?? {},
    "X-Amz-Algorithm": ALGORITHM,
    "X-Amz-Credential": `${c.accessKeyId}/${scopeOf(c, p.amzDate)}`,
    "X-Amz-Date": p.amzDate,
    "X-Amz-Expires": String(Math.min(604800, Math.max(1, Math.floor(p.expiresSeconds)))),
    "X-Amz-SignedHeaders": "host"
  };
  const signed = signRequest({ method: p.method, host: p.host, path: p.path, query: q, payloadHash: UNSIGNED_PAYLOAD, amzDate: p.amzDate }, c);
  return { query: `${canonicalQuery(q)}&X-Amz-Signature=${signed.signature}`, signature: signed.signature };
}

// src/server/targets.ts
var TARGET_TIMEOUT_MS = 3e4;
var MAX_RETRY_WAIT_MS = 1e4;
function makeRedactor(config2) {
  const secrets = /* @__PURE__ */ new Set();
  const add = (s) => {
    if (s && s.length >= 6) secrets.add(s);
  };
  for (const t2 of Object.values(config2.targets)) {
    if (t2.type === "s3") {
      add(t2.secretAccessKey);
      continue;
    }
    const url = t2.type === "discord" ? t2.webhook : t2.url;
    add(url);
    try {
      const u = new URL(url);
      add(u.pathname.length > 1 ? u.pathname : void 0);
      add(u.search.length > 1 ? u.search : void 0);
      add(u.username || void 0);
      add(u.password || void 0);
    } catch {
    }
    if (t2.type === "http") for (const v of Object.values(t2.headers)) add(v);
  }
  const list = [...secrets].sort((a, b) => b.length - a.length);
  return (text) => {
    let out = String(text);
    for (const s of list) out = out.split(s).join("[redacted]");
    return out.replace(/https?:\/\/(?:[\w-]+\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/gi, "[redacted]").replace(/X-Amz-Signature=[0-9a-f]+/gi, "X-Amz-Signature=[redacted]");
  };
}
function toDataUri(mime, bytes) {
  return `data:${mime};base64,${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64")}`;
}
function errMessage(e) {
  if (e && typeof e === "object") {
    const o = e;
    if (typeof o.code === "string" && typeof o.message === "string") return `${o.code}: ${o.message}`;
    if (typeof o.message === "string") return o.message;
  }
  return String(e);
}
function headerValue(h, name) {
  for (const k of Object.keys(h)) {
    if (k.toLowerCase() === name) {
      const v = h[k];
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return void 0;
}
async function bytesOf(cap, deps) {
  if (cap.bytes) return cap.bytes;
  if (!cap.path) throw new Error("capture has neither bytes nor a file");
  return deps.fs.readFile(cap.path);
}
async function placeFile(cap, dest, exclusive, deps) {
  if (cap.bytes) {
    await deps.fs.writeFile(dest, cap.bytes, { flag: exclusive ? "wx" : "w" });
    return;
  }
  const src = cap.path;
  if (exclusive) {
    let exists = true;
    try {
      await deps.fs.access(dest);
    } catch {
      exists = false;
    }
    if (exists) throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" });
  }
  if (cap.temp) {
    try {
      await deps.fs.rename(src, dest);
    } catch (e) {
      if ((e == null ? void 0 : e.code) !== "EXDEV") throw e;
      await deps.fs.copyFile(src, dest, exclusive ? import_node_fs8.constants.COPYFILE_EXCL : 0);
      await deps.fs.unlink(src).catch(() => void 0);
    }
    cap.path = dest;
    cap.temp = false;
  } else {
    await deps.fs.copyFile(src, dest, exclusive ? import_node_fs8.constants.COPYFILE_EXCL : 0);
  }
}
async function writeDisk(cap, deps) {
  if (cap.diskPath) {
    await deps.fs.mkdir(nodePath8.dirname(cap.diskPath), { recursive: true });
    await placeFile(cap, cap.diskPath, false, deps);
    return { ok: true, target: "disk", path: cap.diskPath };
  }
  const ext = mimeToExt(cap.mime);
  await deps.fs.mkdir(deps.saveRoot, { recursive: true });
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = attempt === 0 ? cap.id.slice(0, 6) : deps.randomId();
    const file = nodePath8.join(deps.saveRoot, autoFileName(deps.now(), cap.player, cap.kind, ext, id));
    try {
      await placeFile(cap, file, true, deps);
      return { ok: true, target: "disk", path: file };
    } catch (e) {
      lastErr = e;
      if ((e == null ? void 0 : e.code) !== "EEXIST") throw e;
    }
  }
  throw lastErr;
}
async function sendWithRetry(deps, req, allowRetry429) {
  let res = await deps.send(req);
  if (res.status === 429 && allowRetry429) {
    let waitMs = 1e3;
    try {
      const j = JSON.parse(res.body);
      if (typeof j.retry_after === "number" && Number.isFinite(j.retry_after)) waitMs = j.retry_after * 1e3;
    } catch {
      const h = Number(headerValue(res.headers, "retry-after"));
      if (Number.isFinite(h) && h > 0) waitMs = h * 1e3;
    }
    await deps.sleep(Math.min(MAX_RETRY_WAIT_MS, Math.max(0, Math.ceil(waitMs))));
    res = await deps.send(req);
  }
  return res;
}
function kindTag(kind) {
  return kind === "video" ? "clip" : kind === "replay" ? "replay" : "shot";
}
async function sendDiscord(name, t2, cap, deps, link) {
  const ext = mimeToExt(cap.mime);
  const fileName = `fxshot_${kindTag(cap.kind)}_${cap.id.slice(0, 6)}.${ext}`;
  const attachThumb = !!cap.thumb && (cap.kind !== "image" || !!link);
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
    thumbFileName: attachThumb ? "thumb.jpg" : void 0,
    link,
    sha256: cap.sha256
  });
  if (cap.discordContent) payload.content = Array.from(cap.discordContent).slice(0, 2e3).join("").replace(/@(everyone|here)/gi, "@\u200B$1");
  const parts = [{ name: "payload_json", value: JSON.stringify(payload) }];
  let n = 0;
  if (!link) parts.push({ name: `files[${n++}]`, filename: fileName, contentType: cap.mime, data: await bytesOf(cap, deps) });
  if (attachThumb) parts.push({ name: `files[${n++}]`, filename: "thumb.jpg", contentType: "image/jpeg", data: cap.thumb });
  const mp = buildMultipart(parts);
  const url = t2.webhook + (t2.webhook.includes("?") ? "&" : "?") + "wait=true";
  const res = await sendWithRetry(
    deps,
    { url, method: "POST", headers: { "Content-Type": mp.contentType }, body: mp.body, timeoutMs: deps.timeoutMs ?? TARGET_TIMEOUT_MS },
    true
  );
  if (res.status < 200 || res.status >= 300) {
    deps.log.warn(`target "${name}" (discord) answered HTTP ${res.status}`);
    return { ok: false, target: name, error: "target_failed" };
  }
  if (link) return { ok: true, target: name, url: link };
  return { ok: true, target: name, ...parseDiscordMessage(res.body, cap.kind) };
}
async function sendHttp(name, t2, cap, deps) {
  const ext = mimeToExt(cap.mime);
  const fileName = `fxshot_${kindTag(cap.kind)}_${cap.id.slice(0, 6)}.${ext}`;
  const mp = buildMultipart([{ name: t2.field, filename: fileName, contentType: cap.mime, data: await bytesOf(cap, deps) }]);
  const headers = { ...t2.headers };
  for (const k of Object.keys(headers)) if (k.toLowerCase() === "content-type" || k.toLowerCase() === "content-length") delete headers[k];
  headers["Content-Type"] = mp.contentType;
  const res = await deps.send({ url: t2.url, method: "POST", headers, body: mp.body, timeoutMs: deps.timeoutMs ?? TARGET_TIMEOUT_MS });
  if (res.status < 200 || res.status >= 300) {
    deps.log.warn(`target "${name}" (http) answered HTTP ${res.status}`);
    return { ok: false, target: name, error: "target_failed" };
  }
  const out = { ok: true, target: name, response: res.body.slice(0, 2e3) };
  try {
    const j = JSON.parse(res.body);
    if (typeof j.url === "string") out.url = j.url;
    else if (j.data && typeof j.data.url === "string") out.url = j.data.url;
  } catch {
  }
  return out;
}
function s3KeyOf(t2, cap) {
  return `${t2.prefix}fxshot_${kindTag(cap.kind)}_${cap.id}.${mimeToExt(cap.mime)}`;
}
async function sendS3(name, t2, cap, deps) {
  const key = s3KeyOf(t2, cap);
  const endpoint = new URL(t2.endpoint);
  const path = `/${t2.bucket}/${key}`;
  const amzDate = amzDateOf(deps.now());
  const creds = { accessKeyId: t2.accessKeyId, secretAccessKey: t2.secretAccessKey, region: t2.region };
  const signedHeaders = { "content-type": cap.mime, "x-amz-content-sha256": cap.sha256, "x-amz-date": amzDate };
  const signed = signRequest({ method: "PUT", host: endpoint.host, path, headers: signedHeaders, payloadHash: cap.sha256, amzDate }, creds);
  const url = `${endpoint.protocol}//${endpoint.host}${uriEncode(path, false)}`;
  const timeoutMs = deps.timeoutMs ?? Math.min(36e5, Math.max(TARGET_TIMEOUT_MS, Math.ceil(cap.size / 524288) * 1e3));
  const res = await deps.put({
    url,
    headers: { "Content-Type": cap.mime, "x-amz-content-sha256": cap.sha256, "x-amz-date": amzDate, Authorization: signed.authorization },
    ...cap.path ? { bodyPath: cap.path } : { body: cap.bytes },
    size: cap.size,
    timeoutMs
  });
  if (res.status < 200 || res.status >= 300) {
    deps.log.warn(`target "${name}" (s3) answered HTTP ${res.status}`);
    return { ok: false, target: name, error: "target_failed" };
  }
  if (t2.publicBaseUrl) return { ok: true, target: name, url: `${t2.publicBaseUrl}/${uriEncode(key, false)}` };
  const q = presignQuery({ method: "GET", host: endpoint.host, path, expiresSeconds: t2.presignSeconds, amzDate }, creds);
  return { ok: true, target: name, url: `${url}?${q.query}` };
}
async function deliverTargets(cap, targets, deps) {
  const redact2 = makeRedactor(deps.config);
  const memo = /* @__PURE__ */ new Map();
  const run = async (name) => {
    try {
      if (name === "callback") {
        if (cap.kind !== "image") return { ok: false, target: name, error: "unsupported" };
        return { ok: true, target: name, data: toDataUri(cap.mime, await bytesOf(cap, deps)) };
      }
      if (name === "disk") return await writeDisk(cap, deps);
      const t2 = Object.prototype.hasOwnProperty.call(deps.config.targets, name) ? deps.config.targets[name] : void 0;
      if (!t2) return { ok: false, target: name, error: "bad_request" };
      if (cap.size > t2.maxBytes) {
        if (t2.type === "discord" && t2.overflow) {
          const dest = Object.prototype.hasOwnProperty.call(deps.config.targets, t2.overflow) ? deps.config.targets[t2.overflow] : void 0;
          if (dest && dest.type === "s3" && cap.size <= dest.maxBytes) {
            const up = await once(t2.overflow);
            if (!up.ok || !up.url) return { ok: false, target: name, error: "target_failed" };
            return await sendDiscord(name, t2, cap, deps, up.url);
          }
        }
        deps.log.warn(`target "${name}": capture of ${cap.size} bytes exceeds maxBytes ${t2.maxBytes}`);
        return { ok: false, target: name, error: "too_large" };
      }
      if (t2.type === "discord") return await sendDiscord(name, t2, cap, deps);
      if (t2.type === "s3") return await sendS3(name, t2, cap, deps);
      return await sendHttp(name, t2, cap, deps);
    } catch (e) {
      const msg = errMessage(e);
      const hint = fsAccessHint(msg);
      deps.log.error(redact2(`target "${name}" failed: ${msg}${hint ? " " + hint : ""}`));
      return { ok: false, target: name, error: "target_failed" };
    }
  };
  const once = (name) => {
    let p = memo.get(name);
    if (!p) {
      p = run(name);
      memo.set(name, p);
    }
    return p;
  };
  const byName = /* @__PURE__ */ new Map();
  if (targets.includes("disk")) byName.set("disk", await once("disk"));
  await Promise.all(targets.filter((n) => n !== "disk").map(async (n) => byName.set(n, await once(n))));
  return targets.map((n) => byName.get(n));
}

// src/server/verify.ts
async function verifyCapture(deps, idOrFile) {
  if (typeof idOrFile !== "string" || idOrFile.trim() === "" || idOrFile.length > 300) return { ok: false, reason: "not_found" };
  const entry = await deps.catalog.find(idOrFile);
  if (!entry) return { ok: false, reason: "not_found" };
  if (!entry.file) return { ok: false, reason: "no_file", id: entry.id };
  const abs = await deps.catalog.filePath(entry.id);
  if (!abs) return { ok: false, reason: "no_file", id: entry.id };
  let sha;
  try {
    sha = (await hashFile(abs)).sha256;
  } catch {
    return { ok: false, reason: "file_missing", id: entry.id };
  }
  if (sha !== entry.sha256) return { ok: false, reason: "hash_mismatch", id: entry.id, sha256: sha };
  if (!entry.sig) return { ok: false, reason: "unsigned", id: entry.id, sha256: sha };
  const secret = deps.secret();
  if (!secret) return { ok: false, reason: "no_secret", id: entry.id, sha256: sha };
  if (!verifySignature(secret, entry.sig, entry.sha256, entry.id, entry.time)) return { ok: false, reason: "bad_signature", id: entry.id, sha256: sha };
  return { ok: true, reason: "ok", id: entry.id, sha256: sha };
}

// src/server/main.ts
var resourceName = GetCurrentResourceName();
function loadConfig() {
  let raw2;
  const text = LoadResourceFile(resourceName, "config.json");
  const early = [];
  if (typeof text === "string" && text.trim() !== "") {
    try {
      raw2 = JSON.parse(text.replace(/^﻿/, ""));
    } catch (e) {
      early.push(`config.json is not valid JSON (${e instanceof Error ? e.message : String(e)}); using defaults`);
    }
  } else {
    early.push("config.json not found; using defaults");
  }
  const merged = mergeConfig(raw2, (name, def) => GetConvar(name, def ?? ""));
  return { raw: raw2, config: merged.config, warnings: [...early, ...merged.warnings] };
}
var { raw, config, warnings } = loadConfig();
var redact = makeRedactor(config);
var log = {
  info: (m) => console.log(`[fxshot] ${redact(m)}`),
  warn: (m) => console.warn(`[fxshot] ${redact(m)}`),
  error: (m) => console.error(`[fxshot] ${redact(m)}`)
};
for (const w of new Set(warnings)) log.warn(w);
var oldWarnLimit = GetResourceKvpString("warnTotalBytes");
if (oldWarnLimit) {
  if (!GetResourceKvpString("settings")) SetResourceKvp("settings", JSON.stringify({ "retention.warnTotalBytes": Number(oldWarnLimit) }));
  DeleteResourceKvp("warnTotalBytes");
}
var settings = createSettings({
  config,
  raw,
  getConvar: (name, def) => GetConvar(name, def ?? ""),
  kvp: {
    get: () => GetResourceKvpString("settings"),
    set: (v) => v === null ? DeleteResourceKvp("settings") : SetResourceKvp("settings", v)
  },
  onChange: (changes) => {
    const touched = (section) => changes.some((c) => c.path.startsWith(`${section}.`));
    if (touched("replay") || touched("watermark")) pushSettingsToAll();
    if (touched("live") && !config.live.enabled) liveHub.stopAll("stopped");
    if (config.report.enabled) registerReportCommand();
  }
});
if (settings.info().changed.length > 0) log.info(`changed in the panel, instead of config.json: ${settings.info().changed.join(", ")}`);
var ownPath = GetResourcePath(resourceName) || process.cwd();
function storageDir(key, dir, fallback) {
  const r = resolveStorageDir(dir, ownPath, (n) => GetResourcePath(n));
  if (r.ok) return r.path;
  log.warn(`${key} "${dir}": ${r.error}; using "${fallback}" instead`);
  return nodePath9.resolve(ownPath, fallback);
}
var saveRoot = storageDir("saveDir", config.saveDir, "captures");
var compatRoot = storageDir("compatFileNameRoot", config.compatFileNameRoot, "captures");
var targetDeps = {
  config,
  saveRoot,
  fs: import_node_fs9.promises,
  send: nodeHttpSender,
  put: nodePutSender,
  now: () => /* @__PURE__ */ new Date(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  log,
  randomId: () => (0, import_node_crypto5.randomBytes)(3).toString("hex")
};
var signSecret;
function getSecret() {
  if (!config.signing.enabled) return void 0;
  signSecret ??= resolveSignSecret({
    getConvar: (n) => GetConvar(n, ""),
    kvpGet: (k) => GetResourceKvpString(k),
    kvpSet: (k, v) => SetResourceKvp(k, v),
    randomHex: () => (0, import_node_crypto5.randomBytes)(32).toString("hex")
  });
  return signSecret;
}
var catalog = new CatalogStore({ file: nodePath9.join(saveRoot, "catalog.ndjson"), root: saveRoot, log });
var record = createRecorder({ config, saveRoot, catalog, secret: getSecret, now: () => /* @__PURE__ */ new Date(), log });
var serverName = () => GetConvar("sv_projectName", "") || GetConvar("sv_hostname", "");
var fragmentLimit = latentFragmentLimit(
  GetConvar("version", ""),
  GetConvar("rateLimiter_latentEventFlood_rate", ""),
  GetConvar("rateLimiter_latentEventFlood_burst", "")
);
if (fragmentLimit !== null && relayBudget(fragmentLimit).bytesPerSecond < config.upload.latentBytesPerSecond) {
  log.warn(
    `this FXServer build limits latent events (${fragmentLimit}/s per player), so clips and photos upload at about ${Math.round(limitedUploadRate(fragmentLimit, config.upload.latentBytesPerSecond) / 1024)} KiB/s and long clips get a lower bitrate. For full speed add to server.cfg: set rateLimiter_latentEventFlood_rate ${LATENT_SUGGESTED} and set rateLimiter_latentEventFlood_burst ${LATENT_SUGGESTED}`
  );
}
var manager = new RequestManager({
  fragmentLimit,
  config,
  resourceName,
  now: () => Date.now(),
  random: (n) => (0, import_node_crypto5.randomBytes)(n),
  timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) },
  sendRequest: (player, payload) => emitNet("fxshot:req", player, payload),
  playerName: (player) => {
    const n = GetPlayerName(player);
    return typeof n === "string" && n !== "" ? n : void 0;
  },
  tmpDir: tmpDirOf(saveRoot),
  serverName,
  playerLicense: (player) => {
    const l = GetPlayerIdentifierByType(player, "license");
    return typeof l === "string" && l !== "" ? l : void 0;
  },
  deliver: (cap, targets) => deliverTargets(cap, targets, targetDeps),
  record,
  emitCaptured: (info) => emit("fxshot:captured", info),
  log
});
var timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) };
var playerOnline = (p) => {
  const n = GetPlayerName(p);
  return typeof n === "string" && n !== "";
};
function emitLocal(name, info) {
  try {
    emit(name, info);
  } catch (e) {
    log.error(`${name} listener failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
var liveHub = new LiveHub({
  fragmentLimit,
  live: config.live,
  timers,
  now: () => Date.now(),
  randomHex: () => (0, import_node_crypto5.randomBytes)(8).toString("hex"),
  playerOnline,
  toPlayer: (p, payload) => emitNet("fxshot:live", p, payload),
  toWatcher: (w, frame, bps) => {
    if (bps === null) emitNet("fxshot:lframe", w, frame);
    else TriggerLatentClientEvent("fxshot:lframe", w, bps, frame);
  },
  toRtc: (dest, sid, peer, role, msg) => emitNet("fxshot:rtc", dest, sid, peer, msg, role),
  changed: (w, info) => emitNet("fxshot:panel:ev", w, "liveParams", info),
  ended: (w, info) => emitNet("fxshot:panel:ev", w, "liveEnded", info),
  notify: (p) => emitNet("chat:addMessage", p, { color: [90, 200, 120], args: ["fxshot", t(config.locale, "live.notice")] }),
  watchStarted: (info) => emitLocal("fxshot:watchStarted", info),
  watchStopped: (info) => emitLocal("fxshot:watchStopped", info),
  log
});
var media = new MediaStreamer({
  send: (admin, piece, bps) => TriggerLatentClientEvent("fxshot:panel:media", admin, bps, piece.rid, piece.seq, piece.offset, piece.total, piece.mime, piece.data),
  bytesPerSecond: config.panel.mediaBytesPerSecond,
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  onEnd: (admin, rid, o) => {
    if (o.error) emitNet("fxshot:panel:ev", admin, "mediaError", { rid, error: "capture_failed" });
  }
});
var panel = createPanel({
  config,
  catalog,
  allowed: (src, ace) => IsPlayerAceAllowed(src, ace),
  version: GetResourceMetadata(GetCurrentResourceName(), "version", 0) || "",
  playerName: (src) => {
    const n = GetPlayerName(src);
    return typeof n === "string" && n !== "" ? n : void 0;
  },
  players: () => {
    const out = [];
    for (let i = 0, n = GetNumPlayerIndices(); i < n; i++) {
      const id = GetPlayerFromIndex(i);
      out.push({ id: Number(id), name: GetPlayerName(id) || "", ping: GetPlayerPing(id) });
    }
    return out;
  },
  request: (p, cb) => manager.request(p, cb),
  verify: (id) => verifyCapture({ catalog, secret: getSecret }, id),
  deliver: (cap, targets) => deliverTargets(cap, targets, targetDeps),
  media,
  discordLink: createDiscordLinks({ send: nodeHttpSender, now: () => Date.now(), log }),
  live: liveHub,
  currentRequest: (p) => manager.currentRequest(p),
  stopRequest: (p, id) => emitNet("fxshot:stop", p, { id }),
  emitRes: (src, rid, result, latent) => {
    if (latent) TriggerLatentClientEvent("fxshot:panel:res", src, config.panel.mediaBytesPerSecond, rid, result);
    else emitNet("fxshot:panel:res", src, rid, result);
  },
  emitEv: (src, name, data) => emitNet("fxshot:panel:ev", src, name, data),
  emitOpen: (src, payload) => emitNet("fxshot:panel:open", src, payload),
  settings,
  log
});
onNet("fxshot:panel", (op, rid, args) => {
  void panel.handle(String(source), op, rid, args);
});
onNet("fxshot:lframe", (frame) => {
  liveHub.frame(String(source), frame);
});
onNet("fxshot:rtc", (sid, peer, msg, role) => {
  liveHub.rtc(String(source), sid, peer, msg, role);
});
if (config.panel.enabled) {
  RegisterCommand(
    config.panel.command,
    (src) => {
      if (src <= 0) return log.info("the panel opens in game: run it as a player");
      if (!panel.open(String(src))) emitNet("chat:addMessage", src, { color: [220, 90, 90], args: ["fxshot", t(config.locale, "panel.denied")] });
    },
    false
  );
}
var httpHandler = createHttpHandler({ resourceName, manager, log });
SetHttpHandler((req, res) => httpHandler(req, res));
onNet("fxshot:chunk", (...args) => {
  handleLatentChunk(manager, String(source), args, log);
});
onNet("fxshot:spiece", (...args) => {
  handleStreamPiece(manager, String(source), args, log);
});
onNet("fxshot:send", (...args) => {
  handleStreamEnd(manager, String(source), args, log);
});
onNet("fxshot:fail", (token, errorCode) => {
  manager.clientFail(String(source), token, errorCode);
});
on("playerDropped", () => {
  const src = String(source);
  manager.playerDropped(src);
  liveHub.playerDropped(src);
  panel.adminDropped(src);
});
on("onResourceStop", (name) => {
  if (name === resourceName) liveHub.stopAll("resource_stop");
});
setInterval(() => manager.pruneLimiter(), 6e4);
function pushSettings(player) {
  const name = GetPlayerName(String(player));
  if (typeof name !== "string" || name === "") return;
  emitNet("fxshot:cfg", player, buildClientSettings(config, { server: serverName(), playerId: player, playerName: name }));
}
on("playerJoining", () => {
  const src = String(source);
  pushSettings(src);
  setTimeout(() => pushSettings(src), 1e4);
});
onNet("fxshot:cfgRequest", () => pushSettings(String(source)));
function pushSettingsToAll() {
  for (let i = 0, n = GetNumPlayerIndices(); i < n; i++) pushSettings(GetPlayerFromIndex(i));
}
pushSettingsToAll();
void (async () => {
  try {
    await startupCleanup(saveRoot, log);
    await catalog.load();
    await runRetention(catalog, config.retention, Date.now(), log);
  } catch (e) {
    log.warn(`startup maintenance failed: ${e instanceof Error ? e.message : String(e)}`);
  }
})();
setInterval(() => {
  runRetention(catalog, config.retention, Date.now(), log).catch((e) => log.warn(`retention failed: ${e instanceof Error ? e.message : String(e)}`));
}, 36e5);
var api = createApi({ manager, config, compatRoot, log, invokingResource: () => GetInvokingResource() || void 0 });
var reporter = createReporter({
  config,
  now: () => Date.now(),
  playerName: (p) => {
    const n = GetPlayerName(p);
    return typeof n === "string" && n !== "" ? n : void 0;
  },
  request: (p, cb) => manager.request(p, cb),
  reply: (p, msg) => emitNet("chat:addMessage", p, { color: [90, 200, 120], args: ["fxshot", msg] }),
  log
});
var verify = (idOrPath, cb) => {
  const run = verifyCapture({ catalog, secret: getSecret }, idOrPath);
  if (typeof cb === "function") run.then((r) => cb(r)).catch(() => cb({ ok: false, reason: "not_found" }));
  return run;
};
var fxExports = globalThis.exports;
fxExports("requestClientScreenshot", api.requestClientScreenshot);
fxExports("requestScreenshot", api.requestScreenshot);
fxExports("requestClip", api.requestClip);
fxExports("requestReplay", api.requestReplay);
fxExports("verify", verify);
fxExports(
  "report",
  (player, text, cb) => reporter.report(player, text, typeof cb === "function" ? (e, o) => cb(e, o) : void 0)
);
var control = createControl({
  config,
  requestClip: api.requestClip,
  currentRequest: (p) => manager.currentRequest(p),
  playerOfRequest: (id) => manager.playerOfRequest(id),
  stopRequest: (p, id) => emitNet("fxshot:stop", p, { id }),
  live: liveHub,
  openPanel: (admin, start) => panel.openAt(admin, start),
  playerOnline,
  catalog,
  log
});
for (const [name, fn] of Object.entries(control)) fxExports(name, fn);
var FOREIGN = "screenshot-basic";
var foreignState = exactResourceState(
  FOREIGN,
  listResourceNames(GetNumResources(), (i) => GetResourceByFindIndex(i)),
  (n) => GetResourceState(n)
);
function foreignRunning() {
  return foreignState === "started" || foreignState === "starting";
}
if (config.compat.aliasScreenshotBasicExports && resourceName !== FOREIGN) {
  if (foreignRunning()) {
    log.warn(
      `a resource named "${FOREIGN}" is running. The compat alias is NOT registered; stop it (fxshot provides "${FOREIGN}") or rename this folder to "${FOREIGN}".`
    );
  } else {
    if (foreignState !== "missing" && foreignState !== "unknown") {
      log.warn(
        `a resource folder named "${FOREIGN}" exists (state: ${foreignState}). Resources that depend on it may start it instead of fxshot. Move that folder out of resources/.`
      );
    }
    on(`__cfx_export_${FOREIGN}_requestClientScreenshot`, (setCB) => setCB(api.requestClientScreenshot));
    on("onResourceStart", (name) => {
      if (name === FOREIGN) log.warn(`resource "${FOREIGN}" started while fxshot provides it; calls may reach the wrong one. Stop "${FOREIGN}".`);
    });
  }
}
var reportCommand = false;
function reply(src, msg) {
  log.info(msg);
  if (src > 0) emitNet("chat:addMessage", src, { color: [90, 200, 120], args: ["fxshot", msg] });
}
var byObjOf = (src) => src > 0 ? { id: src, name: GetPlayerName(String(src)) } : { name: "console" };
if (config.commands.enabled) {
  const defaultTarget = config.commands.defaultTarget;
  const by = (src) => src > 0 ? GetPlayerName(String(src)) : "console";
  const shotUsage = `usage: /${config.commands.screenshot} <playerId> [target] [low|medium|high|max]`;
  const clipUsage = `usage: /${config.commands.clip} <playerId> [seconds] [target] [low|medium|high|max] [size, e.g. 30mb]`;
  RegisterCommand(
    config.commands.screenshot,
    (src, args) => {
      const p = parseCommandArgs("image", args, defaultTarget);
      if (!p.ok) return reply(src, `${p.error}; ${shotUsage}`);
      const a = p.args;
      api.runCommand(
        "image",
        byObjOf(src),
        a.player,
        { target: a.target, ...a.quality ? { quality: a.quality } : {}, reason: `/${config.commands.screenshot} by ${by(src)}` },
        (err, r) => reply(src, describeResult(`player ${a.player}`, err, r))
      );
    },
    true
  );
  RegisterCommand(
    config.commands.clip,
    (src, args) => {
      const p = parseCommandArgs("video", args, defaultTarget);
      if (!p.ok) return reply(src, `${p.error}; ${clipUsage}`);
      const a = p.args;
      if (a.maxBytes !== void 0 && a.maxBytes > config.maxVideoBytes) {
        reply(src, `size ${(a.maxBytes / 1048576).toFixed(1)} MB is above maxVideoBytes; using ${(config.maxVideoBytes / 1048576).toFixed(1)} MB`);
      }
      const seconds = Math.min(a.duration ?? config.defaultClip.duration, config.maxClipSeconds);
      if (a.duration !== void 0 && a.duration > config.maxClipSeconds) {
        reply(src, `${a.duration} s is above maxClipSeconds (${config.maxClipSeconds}); recording ${seconds} s`);
      }
      reply(src, `player ${a.player}: recording ${seconds} s...`);
      api.runCommand(
        "video",
        byObjOf(src),
        a.player,
        {
          target: a.target,
          duration: a.duration,
          ...a.quality ? { quality: a.quality } : {},
          ...a.maxBytes !== void 0 ? { maxBytes: a.maxBytes } : {},
          reason: `/${config.commands.clip} by ${by(src)}`
        },
        (err, r) => reply(src, describeResult(`player ${a.player}`, err, r))
      );
    },
    true
  );
}
if (config.commands.enabled) {
  const defaultTarget = config.commands.defaultTarget;
  const replayUsage = `usage: /${config.commands.replay} <playerId> [secondsBefore] [secondsAfter] [target...]`;
  RegisterCommand(
    config.commands.replay,
    (src, args) => {
      const p = parseCommandArgs("replay", args, defaultTarget);
      if (!p.ok) return reply(src, `${p.error}; ${replayUsage}`);
      const a = p.args;
      const who = src > 0 ? GetPlayerName(String(src)) : "console";
      api.runCommand(
        "replay",
        byObjOf(src),
        a.player,
        { target: a.targets ?? a.target, before: a.before, after: a.after, reason: `/${config.commands.replay} by ${who}` },
        (err, r) => reply(src, err === "replay_off" ? `player ${a.player}: ${t(config.locale, "replay.off")}` : describeResult(`player ${a.player}`, err, r))
      );
    },
    true
  );
  RegisterCommand(
    config.commands.verify,
    (src, args) => {
      const q = args.join(" ").trim();
      if (q === "") return reply(src, t(config.locale, "verify.usage", { cmd: config.commands.verify }));
      verifyCapture({ catalog, secret: getSecret }, q).then((r) => {
        if (r.reason === "not_found") return reply(src, t(config.locale, "verify.notfound", { q }));
        reply(src, r.ok ? t(config.locale, "verify.ok", { id: r.id ?? q, sha: (r.sha256 ?? "").slice(0, 16) }) : t(config.locale, "verify.fail", { id: r.id ?? q, reason: r.reason }));
      });
    },
    true
  );
}
function registerReportCommand() {
  if (reportCommand) return;
  reportCommand = true;
  RegisterCommand(config.report.command, (src, args) => {
    if (src > 0) reporter.report(src, args.join(" "));
  }, false);
}
if (config.report.enabled) registerReportCommand();
log.info(`ready (saveDir ${saveRoot}, ${Object.keys(config.targets).length} named target(s))`);
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  catalog
});
