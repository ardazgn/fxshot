"use strict";
(() => {
  // src/shared/compat.ts
  function objectOrEmpty(v) {
    return typeof v === "object" && v !== null ? v : {};
  }
  function shiftScreenshotArgs(options, cb) {
    if (cb === void 0) {
      return { options: { encoding: "jpg" }, cb: options };
    }
    return { options: objectOrEmpty(options), cb };
  }
  function shiftUploadArgs(url, field, options, cb) {
    if (cb === void 0) {
      return { url, field, options: { headers: {}, encoding: "jpg" }, cb: options };
    }
    return { url, field, options: objectOrEmpty(options), cb };
  }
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
  function parseIceServers(raw, warn2, path = "live.iceServers") {
    if (!Array.isArray(raw)) return null;
    const out = [];
    raw.forEach((item, i) => {
      const at = `${path}[${i}]`;
      if (out.length >= MAX_ICE_SERVERS) {
        if (i === MAX_ICE_SERVERS) warn2(`${path}: only the first ${MAX_ICE_SERVERS} servers are used`);
        return;
      }
      if (!isRec(item)) return warn2(`${at}: expected an object, entry dropped`);
      const list = typeof item.urls === "string" ? [item.urls] : Array.isArray(item.urls) ? item.urls : null;
      if (!list || list.length === 0 || list.length > MAX_ICE_URLS) return warn2(`${at}.urls: expected a url or a list of 1..${MAX_ICE_URLS} urls, entry dropped`);
      const urls = [];
      for (const u of list) {
        if (typeof u !== "string" || !URL_RE.test(u.trim())) return warn2(`${at}.urls: every url must start with stun:, stuns:, turn: or turns:, entry dropped`);
        urls.push(u.trim());
      }
      const needsAuth = urls.some((u) => TURN_RE.test(u));
      let username;
      let credential;
      if (item.username !== void 0 && item.username !== "") {
        if (typeof item.username !== "string" || item.username.length > 256) return warn2(`${at}.username: invalid, entry dropped`);
        username = item.username;
      }
      if (item.credential !== void 0 && item.credential !== "") {
        if (typeof item.credential !== "string" || item.credential.length > 512) return warn2(`${at}.credential: invalid, entry dropped`);
        credential = item.credential;
      }
      if (needsAuth && (!username || !credential)) return warn2(`${at}: a turn server needs a username and a credential (is the convar set?), entry dropped`);
      const entry = { urls: typeof item.urls === "string" ? urls[0] : urls };
      if (username) entry.username = username;
      if (credential) entry.credential = credential;
      out.push(entry);
    });
    return out;
  }

  // src/shared/signaling.ts
  var SIGNAL_TYPES = ["offer", "answer", "ice", "bye", "fallback"];
  var SIGNAL_MAX_BYTES = 16 * 1024;
  var SDP_MAX = 15 * 1024;
  var CANDIDATE_MAX = 2e3;
  function isRec2(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  function parseCandidate(raw) {
    if (!isRec2(raw) || typeof raw.candidate !== "string" || raw.candidate.length > CANDIDATE_MAX) return null;
    const out = { candidate: raw.candidate };
    if (raw.sdpMid !== void 0 && raw.sdpMid !== null) {
      if (typeof raw.sdpMid !== "string" || raw.sdpMid.length > 64) return null;
      out.sdpMid = raw.sdpMid;
    }
    if (raw.sdpMLineIndex !== void 0 && raw.sdpMLineIndex !== null) {
      const n = raw.sdpMLineIndex;
      if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 255) return null;
      out.sdpMLineIndex = n;
    }
    if (raw.usernameFragment !== void 0 && raw.usernameFragment !== null) {
      if (typeof raw.usernameFragment !== "string" || raw.usernameFragment.length > 128) return null;
      out.usernameFragment = raw.usernameFragment;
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
  function parseSignal(raw, from) {
    if (!isRec2(raw) || typeof raw.t !== "string" || !SIGNAL_TYPES.includes(raw.t)) return null;
    const t = raw.t;
    if (!ALLOWED[t].includes(from)) return null;
    let size;
    try {
      size = JSON.stringify(raw).length;
    } catch {
      return null;
    }
    if (size > SIGNAL_MAX_BYTES) return null;
    const out = { t };
    if (t === "offer" || t === "answer") {
      if (typeof raw.sdp !== "string" || raw.sdp.length === 0 || raw.sdp.length > SDP_MAX) return null;
      out.sdp = raw.sdp;
    } else if (t === "ice") {
      if (raw.candidate !== void 0 && raw.candidate !== null) {
        const c = parseCandidate(raw.candidate);
        if (!c) return null;
        out.candidate = c;
      }
    }
    return out;
  }

  // src/shared/relaylimit.ts
  var LATENT_FRAGMENT_BYTES = 2047;
  function fragmentsOf(chars) {
    return Math.ceil((chars + 250) / LATENT_FRAGMENT_BYTES);
  }

  // src/shared/uploadqueue.ts
  var UploadQueue = class {
    constructor(setTimeout2, rate, onIdle) {
      this.setTimeout = setTimeout2;
      this.rate = rate;
      this.onIdle = onIdle;
      this.items = [];
      this.waiting = false;
    }
    get busy() {
      return this.waiting;
    }
    push(chars, send) {
      this.items.push({ chars, send });
      if (!this.waiting) this.next();
    }
    /** Drops what was not sent yet (the request failed). */
    clear() {
      this.items = [];
    }
    next() {
      const it = this.items.shift();
      if (!it) {
        this.waiting = false;
        this.onIdle();
        return;
      }
      this.waiting = true;
      const perSecond = Math.max(1, this.rate());
      this.setTimeout(() => this.next(), Math.ceil(fragmentsOf(it.chars) / perSecond * 1e3));
      it.send(Math.floor(perSecond * LATENT_FRAGMENT_BYTES));
    }
  };

  // src/client/controller.ts
  var IMAGE_TIMEOUT_MS = 15e3;
  var VIDEO_EXTRA_TIMEOUT_MS = 6e4;
  var REPLAY_EXTRA_TIMEOUT_MS = 55e3;
  var HUD_LEAD_FRAMES = 3;
  var HUD_FAILSAFE_MS = 1e3;
  var EARLY_STOP_MS = 500;
  var LIVE_DEFAULT_BPS = 262144;
  var CLIENT_LIMITS = {
    maxClipSeconds: 30,
    maxFps: 60,
    maxVideoHeight: 1080,
    maxVideoBytes: 52428800,
    defaultDuration: 10,
    defaultFps: 30,
    defaultHeight: 1080,
    defaultMaxBytes: 18874368
  };
  function wantsHudHidden(kind, opts) {
    return kind !== "replay" && opts.hud === false;
  }
  function timeoutFor(kind, opts) {
    if (kind === "replay") {
      const r = opts;
      return Math.round((r.before + r.after) * 1e3) + REPLAY_EXTRA_TIMEOUT_MS;
    }
    if (kind === "video") {
      const d = opts.duration;
      return Math.round((Number.isFinite(d) ? d : 10) * 1e3) + VIDEO_EXTRA_TIMEOUT_MS;
    }
    return IMAGE_TIMEOUT_MS;
  }
  var TOKEN_RE = /^[0-9a-f]{32}$/;
  var PATH_RE = /^\/[^/?#\s]{1,64}\/up\/[0-9a-f]{32}$/;
  var UPLOAD_MODES = ["http", "latent", "auto"];
  function isRecord2(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  function clampNum(v, lo, hi, dflt) {
    return typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : dflt;
  }
  function parseServerRequest(raw) {
    if (!isRecord2(raw)) return { ok: false };
    const up = raw.upload;
    if (!isRecord2(up)) return { ok: false };
    const token = typeof up.token === "string" && TOKEN_RE.test(up.token) ? up.token : void 0;
    if (!token) return { ok: false };
    if (raw.kind !== "image" && raw.kind !== "video" && raw.kind !== "replay") return { ok: false, token };
    if (typeof up.path !== "string" || !PATH_RE.test(up.path)) return { ok: false, token };
    if (typeof up.mode !== "string" || !UPLOAD_MODES.includes(up.mode)) return { ok: false, token };
    const maxBytes = clampNum(up.maxBytes, 1, 1073741824, 52428800);
    const kind = raw.kind;
    const opts = kind === "image" ? normalizeImageOptions(raw.opts) : kind === "replay" ? normalizeReplayOptions(raw.opts, 120, 30) : normalizeVideoOptions(raw.opts, {
      maxClipSeconds: 600,
      maxFps: 60,
      maxVideoHeight: 2160,
      maxVideoBytes: maxBytes,
      defaultDuration: 10,
      defaultFps: 30,
      defaultHeight: 1080,
      defaultMaxBytes: maxBytes
    });
    return {
      ok: true,
      req: {
        ...typeof raw.id === "string" && SID_RE.test(raw.id) ? { id: raw.id } : {},
        kind,
        opts,
        token,
        path: up.path,
        chunkBytes: clampNum(up.chunkBytes, 4096, 1048576, 819200),
        latentBps: clampNum(up.latentBps, 8192, 8388608, 1048576),
        ...up.fragmentsPerSecond !== void 0 ? { fragmentsPerSecond: clampNum(up.fragmentsPerSecond, 10, 1e5, 120) } : {},
        uploadMode: up.mode,
        stream: up.stream === true
      }
    };
  }
  var LIVE_ACTIONS = ["start", "stop", "key", "params", "bitrate", "encoder", "rtcWatch"];
  var SID_RE = /^[0-9A-Za-z_-]{1,64}$/;
  function parseClientSettings(raw) {
    if (!isRecord2(raw)) return null;
    let replay = null;
    if (raw.replay !== null && raw.replay !== void 0) {
      const r = raw.replay;
      if (!isRecord2(r)) return null;
      replay = {
        seconds: clampNum(r.seconds, 5, 120, 30),
        fps: clampNum(r.fps, 5, 30, 20),
        height: clampNum(r.height, 240, 1080, 540),
        bitrate: clampNum(r.bitrate, 0, 2e7, 0),
        keyframeSeconds: clampNum(r.keyframeSeconds, 1, 10, 1),
        maxAfterSeconds: clampNum(r.maxAfterSeconds, 0, 30, 10),
        hud: r.hud !== false
      };
    }
    let watermark = null;
    if (raw.watermark !== null && raw.watermark !== void 0) {
      if (!isWatermarkSpec(raw.watermark)) return null;
      watermark = raw.watermark;
    }
    return { replay, watermark, locale: typeof raw.locale === "string" ? raw.locale.slice(0, 8) : "en" };
  }
  var PEER_RE = /^\d{1,5}$/;
  function parseLiveMessage(raw) {
    if (!isRecord2(raw)) return null;
    const action = raw.action;
    if (typeof action !== "string" || !LIVE_ACTIONS.includes(action)) return null;
    if (typeof raw.sid !== "string" || !SID_RE.test(raw.sid)) return null;
    const msg = { type: "live", action, sid: raw.sid };
    let bps = null;
    if (action === "start") {
      const p = raw.params;
      if (!isRecord2(p)) return null;
      bps = clampNum(p.bytesPerSecond, 8192, 8388608, LIVE_DEFAULT_BPS);
      const params = {
        fps: clampNum(p.fps, 1, 60, 15),
        height: clampNum(p.height, 144, 1080, 480),
        bitrate: clampNum(p.bitrate, 1e5, 8e6, 9e5),
        keyframeSeconds: clampNum(p.keyframeSeconds, 1, 10, 2),
        bytesPerSecond: bps
      };
      if (p.fragmentsPerSecond !== void 0) params.fragmentsPerSecond = clampNum(p.fragmentsPerSecond, 10, 1e5, 120);
      msg.params = params;
      if (raw.relay === false) msg.relay = false;
    } else if (action === "params") {
      const p = raw.params;
      if (!isRecord2(p)) return null;
      const patch = {};
      if (p.height !== void 0) {
        if (typeof p.height !== "number" || !Number.isFinite(p.height)) return null;
        patch.height = clampNum(p.height, 144, 1080, 480);
      }
      if (p.fps !== void 0) {
        if (typeof p.fps !== "number" || !Number.isFinite(p.fps)) return null;
        patch.fps = clampNum(p.fps, 1, 60, 15);
      }
      if (patch.height === void 0 && patch.fps === void 0) return null;
      if (p.bitrate !== void 0) patch.bitrate = clampNum(p.bitrate, 5e4, 8e6, 9e5);
      if (p.bytesPerSecond !== void 0) bps = clampNum(p.bytesPerSecond, 8192, 8388608, LIVE_DEFAULT_BPS);
      msg.patch = patch;
    } else if (action === "bitrate") {
      if (typeof raw.bitrate !== "number" || !Number.isFinite(raw.bitrate)) return null;
      msg.bitrate = clampNum(raw.bitrate, 2e4, 8e6, 9e5);
    } else if (action === "encoder") {
      if (typeof raw.on !== "boolean") return null;
      msg.on = raw.on;
    } else if (action === "rtcWatch") {
      const w = typeof raw.watcher === "number" ? String(raw.watcher) : raw.watcher;
      if (typeof w !== "string" || !PEER_RE.test(w)) return null;
      msg.watcher = w;
      msg.iceServers = parseIceServers(raw.iceServers ?? [], () => void 0) ?? [];
      msg.policy = isIcePolicy(raw.policy) ? raw.policy : "all";
    }
    return { msg, bps };
  }
  var CaptureController = class {
    constructor(deps2) {
      this.deps = deps2;
      this.current = null;
      this.ready = false;
      this.uaLogged = false;
      this.settings = null;
      /** `fragments`: the relay's budget on a limited server, `told`: what the NUI was told last */
      this.live = null;
      /** fragments per second for uploads while one runs on a limited server, else null */
      this.uploadRate = null;
      this.caps = null;
      this.queue = new UploadQueue(
        (fn, ms) => deps2.setTimeout(fn, ms),
        () => (this.uploadRate ?? 1) * (this.sharing() ? 0.5 : 1),
        () => this.uploadDone()
      );
    }
    isBusy() {
      return this.current !== null;
    }
    /** Begins a capture. Never calls `req.onDone` synchronously on `busy`: the caller decides how to report it. */
    start(req) {
      if (this.current) return { ok: false, error: "busy" };
      const id = this.deps.genId();
      const msg = {
        type: "capture",
        id,
        kind: req.kind,
        opts: req.opts,
        screen: this.deps.screen(),
        deliver: req.deliver
      };
      const cur = { id, req, hudOn: false, timer: null, failsafe: null, sent: false, leadDone: false, msg };
      this.current = cur;
      if (req.fragmentsPerSecond) {
        this.uploadRate = Math.min(req.fragmentsPerSecond, (req.latentBps ?? Infinity) / LATENT_FRAGMENT_BYTES);
        this.shareLive();
      }
      cur.timer = this.deps.setTimeout(() => this.finish(cur, { ok: false, error: "timeout" }, true), timeoutFor(req.kind, req.opts));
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
    handleStop(raw) {
      if (!isRecord2(raw) || typeof raw.id !== "string") return false;
      const cur = this.current;
      if (!cur || cur.req.serverId !== raw.id || cur.req.kind !== "video") return false;
      if (cur.grabbed) this.deps.sendNui({ type: "stop", id: cur.id });
      else cur.stopEarly = true;
      return true;
    }
    /** Ask the NUI to end a start/stop recording early. */
    stop() {
      const cur = this.current;
      if (!cur || !cur.req.recording || !cur.sent) return false;
      this.deps.sendNui({ type: "stop", id: cur.id });
      return true;
    }
    isRecording() {
      return !!this.current && !!this.current.req.recording;
    }
    /** Entry point of the `fxshot:req` net event. */
    handleServerRequest(raw) {
      const parsed = parseServerRequest(raw);
      if (!parsed.ok) {
        this.deps.warn("ignoring malformed fxshot:req");
        if (parsed.token) this.deps.failServer(parsed.token, "bad_request");
        return;
      }
      const r = parsed.req;
      const streamRate = r.fragmentsPerSecond ? Math.floor(r.latentBps * (3 / 4)) : r.latentBps;
      const out = this.start({
        kind: r.kind,
        opts: r.opts,
        latentBps: r.latentBps,
        ...r.fragmentsPerSecond ? { fragmentsPerSecond: r.fragmentsPerSecond } : {},
        ...r.id ? { serverId: r.id } : {},
        deliver: {
          mode: "server",
          endpoint: `http://${this.deps.serverEndpoint()}${r.path}`,
          token: r.token,
          chunkBytes: r.chunkBytes,
          uploadMode: r.uploadMode,
          ...r.stream && (r.kind === "video" || r.kind === "replay") ? { stream: true, latentBps: streamRate } : {}
        },
        // failure reporting to the server happens in finish() for server deliveries
        onDone: () => {
        }
      });
      if (!out.ok) this.deps.failServer(r.token, out.error);
    }
    // ---- NUI callbacks ------------------------------------------------------------------------------------
    onReady(caps) {
      this.ready = true;
      if (caps && typeof caps === "object") {
        this.caps = caps;
        if (!this.uaLogged && typeof caps.cef === "string") {
          this.uaLogged = true;
          this.deps.log?.(`NUI user agent: ${caps.cef.slice(0, 300)}`);
        }
      }
      if (this.settings) this.deps.sendNui({ type: "config", settings: this.settings });
      const cur = this.current;
      if (cur) this.send(cur);
    }
    onGrabbed(body) {
      const cur = this.current;
      if (!cur || !body || body.id !== cur.id) return;
      if (cur.req.kind === "image") this.releaseHud(cur);
      cur.grabbed = true;
      if (cur.stopEarly) {
        this.deps.setTimeout(() => {
          if (this.current === cur) this.deps.sendNui({ type: "stop", id: cur.id });
        }, EARLY_STOP_MS);
      }
    }
    onChunk(body) {
      const cur = this.current;
      if (!cur || !body || body.id !== cur.id) return;
      const d = cur.req.deliver;
      if (d.mode !== "server" || body.token !== d.token) return;
      if (typeof body.data !== "string") return;
      this.upload(cur.req, body.data.length + (body.meta?.thumb?.length ?? 0), (bps) => this.deps.forwardChunk(bps, body));
    }
    /** DESIGN 4.6: one recorded piece of a streamed clip. */
    onSPiece(body) {
      const cur = this.current;
      if (!cur || !body || body.id !== cur.id) return;
      const d = cur.req.deliver;
      if (d.mode !== "server" || body.token !== d.token) return;
      if (typeof body.data !== "string" || typeof body.seq !== "number" || !Number.isInteger(body.seq)) return;
      if (typeof body.offset !== "number" || !Number.isInteger(body.offset) || body.offset < 0) return;
      this.upload(cur.req, body.data.length, (bps) => this.deps.forwardSPiece(bps, d.token, body.seq, body.offset, body.data));
    }
    upload(req, chars, send) {
      if (this.uploadRate === null) send(req.latentBps ?? 1048576);
      else this.queue.push(chars, send);
    }
    /** Whether the live relay and an upload have to share the fragment budget. */
    sharing() {
      return this.uploadRate !== null && !!this.live?.relay && !!this.live.fragments;
    }
    /** Tells the NUI's live sender which part of the budget it has now. */
    shareLive() {
      const l = this.live;
      if (!l?.fragments) return;
      const now = this.sharing() ? Math.floor(l.fragments / 2) : l.fragments;
      if (now === l.told) return;
      l.told = now;
      this.deps.sendNui({ type: "live", action: "budget", sid: l.sid, fragmentsPerSecond: now });
    }
    /** The upload is over when the capture finished and every piece had its time. */
    uploadDone() {
      if (this.queue.busy || this.current?.req.fragmentsPerSecond) return;
      this.uploadRate = null;
      this.shareLive();
    }
    /** 9.3 `fxshot:cfg`: remember the settings and hand them to the NUI (now if it is ready, else at onReady). */
    handleConfig(raw) {
      const s = parseClientSettings(raw);
      if (!s) {
        this.deps.warn("ignoring malformed fxshot:cfg");
        return;
      }
      this.settings = s;
      if (this.ready) this.deps.sendNui({ type: "config", settings: s });
    }
    /** 9.4 `fxshot:live` from the server: forwarded to the NUI's live encoder. */
    handleLive(raw) {
      const p = parseLiveMessage(raw);
      if (!p) {
        this.deps.warn("ignoring malformed fxshot:live");
        return;
      }
      if (p.msg.action === "start") {
        const fragments = p.msg.params?.fragmentsPerSecond ?? null;
        this.live = { sid: p.msg.sid, bps: p.bps ?? LIVE_DEFAULT_BPS, relay: p.msg.relay !== false, fragments, told: fragments };
      } else if (p.msg.action === "stop" && this.live?.sid === p.msg.sid) this.live = null;
      else if (this.live?.sid !== p.msg.sid) return;
      else if (p.bps !== null) this.live.bps = p.bps;
      if (p.msg.action === "encoder" && this.live) this.live.relay = p.msg.on === true;
      this.deps.sendNui(p.msg);
      this.shareLive();
    }
    /** 9.10.1 `fxshot:rtc` for the player role: signaling from a watching admin, handed to the NUI's RTC sender. */
    handleRtc(sid, peer, raw) {
      if (typeof sid !== "string" || this.live?.sid !== sid) return;
      const p = typeof peer === "number" ? String(peer) : peer;
      if (typeof p !== "string" || !PEER_RE.test(p)) return;
      const msg = parseSignal(raw, "watcher");
      if (!msg) return;
      const out = { type: "rtc", sid, peer: p, msg };
      this.deps.sendNui(out);
    }
    /**
     * NUI -> server signaling (`fxshot_rtc` callback, from the player's sender and from the admin panel alike). The
     * shape is checked here; the server checks the pairing and the budget.
     */
    onRtcOut(body) {
      if (!isRecord2(body) || typeof body.sid !== "string" || !SID_RE.test(body.sid)) return;
      const peer = typeof body.peer === "number" ? String(body.peer) : body.peer;
      if (typeof peer !== "string" || !PEER_RE.test(peer)) return;
      if (body.role !== "player" && body.role !== "watcher") return;
      const msg = parseSignal(body.msg, body.role);
      if (!msg) return;
      this.deps.forwardRtc(body.sid, peer, msg, body.role);
    }
    /** 9.4 NUI -> client: one encoded live frame; forwarded to the server for the active session only. */
    onLive(f) {
      const l = this.live;
      if (!l || !f || typeof f !== "object" || f.sid !== l.sid) return;
      if (typeof f.data !== "string" || f.data.length === 0 || typeof f.key !== "boolean") return;
      if (!Number.isInteger(f.seq) || f.seq < 0 || typeof f.ts !== "number" || !Number.isFinite(f.ts)) return;
      if (typeof f.codec !== "string" || !Number.isInteger(f.width) || !Number.isInteger(f.height)) return;
      const frame = { sid: f.sid, seq: f.seq, key: f.key, ts: f.ts, codec: f.codec, width: f.width, height: f.height, data: f.data };
      this.deps.forwardLiveFrame(frame, l.bps);
    }
    /** DESIGN 4.6: end marker of a streamed clip. */
    onSEnd(body) {
      const cur = this.current;
      if (!cur || !body || body.id !== cur.id) return;
      const d = cur.req.deliver;
      if (d.mode !== "server" || body.token !== d.token) return;
      if (typeof body.pieces !== "number" || !Number.isInteger(body.pieces) || typeof body.size !== "number" || !Number.isInteger(body.size)) return;
      if (typeof body.mime !== "string" || typeof body.meta !== "object" || body.meta === null) return;
      this.deps.forwardSEnd(d.token, body.pieces, body.size, body.mime, body.meta);
    }
    onResult(body) {
      const cur = this.current;
      if (!cur || !body || body.id !== cur.id) return;
      if (body.ok) {
        this.finish(cur, { ok: true, data: body.data, response: body.response, meta: body.meta }, false);
      } else {
        this.finish(cur, { ok: false, error: toErrorCode(body.error), meta: body.meta }, false);
      }
    }
    // ---- internals ----------------------------------------------------------------------------------------
    send(cur) {
      if (this.current !== cur || cur.sent || !cur.leadDone) return;
      if (!this.ready) return;
      cur.sent = true;
      this.deps.sendNui(cur.msg);
      if (cur.hudOn && cur.req.kind === "image") {
        cur.failsafe = this.deps.setTimeout(() => this.releaseHud(cur), HUD_FAILSAFE_MS);
      }
    }
    releaseHud(cur) {
      if (cur.failsafe !== null) {
        this.deps.clearTimeout(cur.failsafe);
        cur.failsafe = null;
      }
      if (cur.hudOn) {
        cur.hudOn = false;
        this.deps.stopHudHide();
      }
    }
    finish(cur, result, tellNui) {
      if (this.current !== cur) return;
      this.current = null;
      if (cur.timer !== null) this.deps.clearTimeout(cur.timer);
      this.releaseHud(cur);
      if (tellNui && cur.sent) this.deps.sendNui({ type: "stop", id: cur.id });
      const d = cur.req.deliver;
      if (!result.ok && d.mode === "server") {
        this.queue.clear();
        this.deps.failServer(d.token, result.error ?? "capture_failed");
      }
      if (this.uploadRate !== null) this.uploadDone();
      try {
        cur.req.onDone(result);
      } catch (e) {
        this.deps.warn("callback error: " + String(e));
      }
    }
  };

  // src/client/api.ts
  function shouldAliasCompat(ownName, screenshotBasicState) {
    if (ownName === "screenshot-basic") return false;
    return screenshotBasicState !== "started";
  }
  function safeCall(cb, warn2, ...args) {
    if (typeof cb !== "function") return;
    try {
      cb(...args);
    } catch (e) {
      warn2("callback error: " + String(e));
    }
  }
  function isRecord3(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  function toCaptureResult(r) {
    const m = r.meta;
    return {
      data: r.data,
      response: r.response,
      bytes: m?.bytes ?? 0,
      width: m?.width ?? 0,
      height: m?.height ?? 0,
      mime: m?.mime ?? "",
      blank: m?.blank ?? false,
      placeholder: m?.placeholder ?? false,
      hash: m?.hash ?? "",
      durationMs: m?.durationMs,
      truncated: m?.truncated
    };
  }
  function createApi(ctrl, warn2) {
    function legacyFail(name, out, cb) {
      warn2(`${name}: ${out.error === "busy" ? "another capture is already running" : out.error}`);
      safeCall(cb, warn2, "");
    }
    function runLegacy(name, kind, opts, deliver, cb) {
      const out = ctrl.start({
        kind,
        opts,
        deliver,
        onDone: (r) => {
          if (r.ok) safeCall(cb, warn2, deliver.mode === "callback" ? r.data ?? "" : r.response ?? "");
          else {
            warn2(`${name} failed: ${r.error}`);
            safeCall(cb, warn2, "");
          }
        }
      });
      if (!out.ok) legacyFail(name, out, cb);
    }
    function requestScreenshot(options, cb) {
      const a = shiftScreenshotArgs(options, cb);
      runLegacy("requestScreenshot", "image", normalizeImageOptions(a.options), { mode: "callback" }, a.cb);
    }
    function requestScreenshotUpload(url, field, options, cb) {
      const a = shiftUploadArgs(url, field, options, cb);
      const opts = normalizeImageOptions(a.options);
      runLegacy(
        "requestScreenshotUpload",
        "image",
        opts,
        { mode: "url", url: String(a.url), field: String(a.field), headers: opts.headers ?? {} },
        a.cb
      );
    }
    function headersOf(o) {
      return normalizeImageOptions({ headers: o.headers }).headers;
    }
    function newDeliver(options, headers) {
      if (typeof options.url === "string" && options.url !== "") {
        return {
          mode: "url",
          url: options.url,
          field: typeof options.field === "string" && options.field ? options.field : "file",
          headers: headers ?? {}
        };
      }
      return { mode: "callback" };
    }
    function runNew(kind, opts, deliver, cb, recording = false) {
      const out = ctrl.start({
        kind,
        opts,
        deliver,
        recording,
        onDone: (r) => {
          if (r.ok) safeCall(cb, warn2, null, toCaptureResult(r));
          else safeCall(cb, warn2, r.error ?? "capture_failed", r.meta ? toCaptureResult(r) : null);
        }
      });
      if (!out.ok) safeCall(cb, warn2, out.error, null);
      return out;
    }
    function screenshot(options, cb) {
      if (typeof options === "function") {
        cb = options;
        options = {};
      }
      const o = isRecord3(options) ? options : {};
      const opts = normalizeImageOptions(applyImageDefaults(o, { encoding: "jpg", quality: DEFAULT_QUALITY }));
      runNew("image", opts, newDeliver(o, opts.headers), cb);
    }
    function clip(options, cb) {
      if (typeof options === "function") {
        cb = options;
        options = {};
      }
      const o = isRecord3(options) ? options : {};
      const opts = normalizeVideoOptions(o, CLIENT_LIMITS);
      runNew("video", opts, newDeliver(o, headersOf(o)), cb);
    }
    let recordingCb = null;
    function startRecording(options, cb) {
      const o = isRecord3(options) ? options : {};
      const opts = normalizeVideoOptions(o, CLIENT_LIMITS);
      recordingCb = null;
      const out = ctrl.start({
        kind: "video",
        opts,
        deliver: newDeliver(o, headersOf(o)),
        recording: true,
        onDone: (r) => {
          const stopCb = recordingCb;
          recordingCb = null;
          const args = r.ok ? [null, toCaptureResult(r)] : [r.error ?? "capture_failed", null];
          safeCall(cb, warn2, ...args);
          safeCall(stopCb, warn2, ...args);
        }
      });
      if (!out.ok) {
        warn2("startRecording: " + out.error);
        return false;
      }
      return out.id;
    }
    function stopRecording(cb) {
      if (!ctrl.isRecording()) {
        safeCall(cb, warn2, "bad_request", null);
        return false;
      }
      recordingCb = cb ?? null;
      return ctrl.stop();
    }
    function getCapabilities() {
      return ctrl.caps;
    }
    return { requestScreenshot, requestScreenshotUpload, screenshot, clip, startRecording, stopRecording, getCapabilities };
  }

  // src/client/embed.ts
  var EMBED_POLL_MS = 4e3;
  var EMBED_GONE_MS = 5e3;
  var EMBED_MAX_VIEWS = 16;
  var MAX_WAITING = 90;
  var ID_RE = /^[a-z0-9]{6,24}$/;
  var RID_RE = /^[a-z0-9]{1,16}$/;
  var OPS = ["liveStart", "liveStop", "liveParams", "liveRate"];
  function isRecord4(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  function playerOf(v) {
    const s = typeof v === "number" ? String(v) : v;
    return typeof s === "string" && /^\d{1,5}$/.test(s) ? s : null;
  }
  var EmbedBridge = class {
    constructor(d) {
      this.d = d;
      this.views = /* @__PURE__ */ new Map();
    }
    get size() {
      return this.views.size;
    }
    /** NUI callback `fxshot_embed_poll` { id }: answered with the waiting events, or later. */
    onPoll(body, reply) {
      const id = isRecord4(body) ? body.id : void 0;
      if (typeof id !== "string" || !ID_RE.test(id)) return reply([]);
      let v = this.views.get(id);
      if (!v) {
        if (this.views.size >= EMBED_MAX_VIEWS) return reply([]);
        v = { id, queue: [], poll: null, timer: null, player: null, sid: null };
        this.views.set(id, v);
        v.queue.push({ ev: "hello" });
      }
      this.answer(v);
      v.poll = reply;
      this.arm(v, EMBED_POLL_MS, () => this.flush(v, true));
      if (v.queue.length > 0) this.flush(v);
    }
    /** NUI callback `fxshot_embed` { id, op, rid, args }. */
    onCall(body) {
      if (!isRecord4(body) || typeof body.id !== "string") return;
      const v = this.views.get(body.id);
      if (!v) return;
      if (body.op === "bye") return this.drop(v);
      if (typeof body.op !== "string" || !OPS.includes(body.op) || typeof body.rid !== "string" || !RID_RE.test(body.rid)) return;
      const player = isRecord4(body.args) ? playerOf(body.args.player) : null;
      if (!player) return;
      if (body.op === "liveStart") {
        for (const o of this.views.values()) {
          if (o === v || o.player !== player) continue;
          this.unwatch(o);
          this.push(o, { ev: "liveEnded", data: { reason: "replaced" } });
        }
        if (v.player !== null && v.player !== player) this.unwatch(v);
        v.player = player;
      } else if (v.player !== player) return;
      this.d.emitServer(body.op, `e.${v.id}.${body.rid}`, body.args);
      if (body.op === "liveStop") v.player = v.sid = null;
    }
    /** `fxshot:panel:res`; true when the answer belongs to an iframe. */
    onRes(rid, result) {
      const m = typeof rid === "string" ? /^e\.([a-z0-9]+)\.([a-z0-9]+)$/.exec(rid) : null;
      if (!m) return false;
      const v = this.views.get(m[1]);
      if (!v || !isRecord4(result)) return true;
      const data = result.data;
      if (isRecord4(data) && typeof data.sid === "string" && v.player !== null && playerOf(data.player) === v.player) v.sid = data.sid;
      this.push(v, { ev: "res", rid: m[2], result });
      return true;
    }
    /** `fxshot:panel:ev`: quality changes and the end of a watched session. */
    onEv(name, data) {
      if (name !== "liveParams" && name !== "liveEnded" || !isRecord4(data)) return;
      const v = this.byPlayer(playerOf(data.player));
      if (!v) return;
      if (name === "liveEnded") v.player = v.sid = null;
      this.push(v, { ev: name, data });
    }
    onLiveFrame(frame) {
      if (this.views.size === 0 || !isRecord4(frame) || typeof frame.sid !== "string") return;
      for (const v of this.views.values()) {
        if (v.sid !== frame.sid && !(v.sid === null && v.player !== null)) continue;
        if (v.queue.length < MAX_WAITING) this.push(v, { ev: "lframe", data: frame });
      }
    }
    /** `fxshot:rtc` for the watcher role; true when an iframe watches that player. */
    onRtc(sid, peer, raw) {
      const v = this.byPlayer(playerOf(peer));
      if (!v || typeof sid !== "string" || v.sid !== null && v.sid !== sid) return false;
      const msg = parseSignal(raw, "player") ?? parseSignal(raw, "watcher");
      if (msg) this.push(v, { ev: "rtc", data: { sid, msg } });
      return true;
    }
    byPlayer(player) {
      if (player !== null) {
        for (const v of this.views.values()) if (v.player === player) return v;
      }
      return void 0;
    }
    push(v, event) {
      v.queue.push(event);
      if (v.poll) this.flush(v);
    }
    arm(v, ms, fn) {
      this.d.clearTimeout(v.timer);
      v.timer = this.d.setTimeout(fn, ms);
    }
    answer(v) {
      const p = v.poll;
      v.poll = null;
      p?.([]);
    }
    flush(v, evenEmpty = false) {
      const p = v.poll;
      if (!p || !evenEmpty && v.queue.length === 0) return;
      v.poll = null;
      this.arm(v, EMBED_GONE_MS, () => this.drop(v));
      p(v.queue.splice(0));
    }
    unwatch(v) {
      if (v.player !== null) this.d.emitServer("liveStop", `e.${v.id}.x`, { player: Number(v.player) });
      v.player = v.sid = null;
    }
    drop(v) {
      if (this.views.get(v.id) !== v) return;
      this.views.delete(v.id);
      this.d.clearTimeout(v.timer);
      this.unwatch(v);
      this.answer(v);
    }
  };

  // src/client/panel.ts
  var OP_RE = /^[A-Za-z]{1,24}$/;
  var RID_RE2 = /^[A-Za-z0-9_.:-]{1,64}$/;
  var UNBLOCK_DELAY_MS = 250;
  function isRecord5(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  var PanelBridge = class {
    constructor(d) {
      this.d = d;
      this.isOpen = false;
      /** players this panel watches (or asked to watch): ended when the panel closes, whatever the page still sends */
      this.watched = /* @__PURE__ */ new Set();
      this.stops = 0;
    }
    get open() {
      return this.isOpen;
    }
    nui(ev, data) {
      this.d.sendNui({ type: "panel", ev, data });
    }
    /** `fxshot:panel:open` from the server. */
    onOpen(payload) {
      if (!isRecord5(payload)) return;
      if (!isRecord5(payload.start)) this.stopWatching();
      this.isOpen = true;
      this.d.blockControls(true);
      this.d.setFocus(true);
      this.nui("open", payload);
    }
    close() {
      const was = this.isOpen;
      this.isOpen = false;
      this.stopWatching();
      this.d.setFocus(false);
      this.nui("close", {});
      if (was) this.d.setTimeout(() => this.d.blockControls(false), UNBLOCK_DELAY_MS);
    }
    stopWatching() {
      for (const player of this.watched) this.d.emitServer("liveStop", `c.${++this.stops}`, { player });
      this.watched.clear();
    }
    /** NUI callback `fxshot_panel` { op, rid, args }. */
    onNui(body) {
      if (!isRecord5(body) || typeof body.op !== "string" || !OP_RE.test(body.op)) return;
      if (body.op === "close") return this.close();
      if (!this.isOpen || typeof body.rid !== "string" || !RID_RE2.test(body.rid)) return;
      const player = isRecord5(body.args) ? Number(body.args.player) : NaN;
      if (body.op === "liveStart" && Number.isInteger(player)) this.watched.add(player);
      else if (body.op === "liveStop") this.watched.delete(player);
      this.d.emitServer(body.op, body.rid, body.args);
    }
    onRes(rid, result) {
      if (this.isOpen && typeof rid === "string" && isRecord5(result)) this.nui("res", { rid, result });
    }
    onEv(name, data) {
      if (name === "liveEnded" && isRecord5(data)) this.watched.delete(Number(data.player));
      if (this.isOpen && typeof name === "string") this.nui("event", { name, data });
    }
    onMedia(rid, seq, offset, total, mime, data) {
      if (!this.isOpen || typeof rid !== "string" || typeof data !== "string" || typeof mime !== "string") return;
      if (!Number.isInteger(seq) || !Number.isInteger(offset) || !Number.isInteger(total)) return;
      this.nui("media", { rid, seq, offset, total, mime, data });
    }
    /** `fxshot:lframe` for a watching admin. */
    onLiveFrame(frame) {
      if (!this.isOpen || !isRecord5(frame) || typeof frame.sid !== "string" || typeof frame.data !== "string") return;
      this.nui("lframe", frame);
    }
    /**
     * `fxshot:rtc` for the watcher role: signaling from the watched player, handed to the admin's live tile. Dropped
     * while the panel is closed (nobody can answer).
     */
    onRtc(sid, peer, raw) {
      if (!this.isOpen || typeof sid !== "string" || sid.length > 64) return;
      const p = typeof peer === "number" ? String(peer) : peer;
      if (typeof p !== "string" || !/^\d{1,5}$/.test(p)) return;
      const msg = parseSignal(raw, "player") ?? parseSignal(raw, "watcher");
      if (msg) this.nui("rtc", { sid, peer: p, msg });
    }
  };

  // src/client/main.ts
  var RESOURCE = GetCurrentResourceName();
  var log = (m) => console.log(`[fxshot] ${m}`);
  var warn = (m) => console.warn(`[fxshot] ${m}`);
  var hudTick = null;
  var idCounter = 0;
  var deps = {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h),
    sendNui: (msg) => {
      SendNuiMessage(JSON.stringify(msg));
    },
    startHudHide: () => {
      if (hudTick !== null) return;
      hudTick = setTick(() => {
        HideHudAndRadarThisFrame();
        ThefeedHideThisFrame();
      });
    },
    stopHudHide: () => {
      if (hudTick === null) return;
      clearTick(hudTick);
      hudTick = null;
    },
    waitFrames: (n, cb) => {
      let left = n;
      const t = setTick(() => {
        left -= 1;
        if (left <= 0) {
          clearTick(t);
          cb();
        }
      });
    },
    screen: () => {
      const [width, height] = GetActiveScreenResolution();
      return { width, height };
    },
    serverEndpoint: () => GetCurrentServerEndpoint(),
    forwardChunk: (bps, c) => {
      TriggerLatentServerEvent("fxshot:chunk", bps, c.token, c.index, c.total, c.size, c.mime, c.data, c.meta);
    },
    forwardSPiece: (bps, token, seq, offset, data) => {
      TriggerLatentServerEvent("fxshot:spiece", bps, token, seq, offset, data);
    },
    forwardLiveFrame: (frame, bps) => {
      TriggerLatentServerEvent("fxshot:lframe", bps, frame);
    },
    forwardRtc: (sid, peer, msg, role) => {
      emitNet("fxshot:rtc", sid, peer, msg, role);
    },
    log,
    forwardSEnd: (token, pieces, size, mime, meta) => {
      emitNet("fxshot:send", token, pieces, size, mime, meta);
    },
    failServer: (token, code) => {
      emitNet("fxshot:fail", token, code);
    },
    genId: () => `c${++idCounter}-${Math.floor(Math.random() * 4294967295).toString(36)}`,
    warn
  };
  var controller = new CaptureController(deps);
  var api = createApi(controller, warn);
  function nuiCallback(name, handler) {
    RegisterNuiCallbackType(name);
    on("__cfx_nui:" + name, (data, cb) => {
      try {
        cb({});
      } catch (_) {
      }
      try {
        handler(data);
      } catch (e) {
        warn(`${name} handler failed: ${String(e)}`);
      }
    });
  }
  nuiCallback("fxshot_ready", (d) => controller.onReady(d && d.caps));
  nuiCallback("fxshot_grabbed", (d) => controller.onGrabbed(d));
  nuiCallback("fxshot_chunk", (d) => controller.onChunk(d));
  nuiCallback("fxshot_spiece", (d) => controller.onSPiece(d));
  nuiCallback("fxshot_send", (d) => controller.onSEnd(d));
  nuiCallback("fxshot_result", (d) => controller.onResult(d));
  nuiCallback("fxshot_live", (d) => controller.onLive(d));
  nuiCallback("fxshot_rtc", (d) => controller.onRtcOut(d));
  var blockTick = null;
  var panel = new PanelBridge({
    sendNui: deps.sendNui,
    setFocus: (on2) => {
      SetNuiFocus(on2, on2);
      if (on2) SetNuiFocusKeepInput(false);
    },
    emitServer: (op, rid, args) => emitNet("fxshot:panel", op, rid, args),
    blockControls: (on2) => {
      if (on2 && blockTick === null) {
        blockTick = setTick(() => {
          DisableControlAction(0, 200, true);
          DisableControlAction(0, 322, true);
        });
      } else if (!on2 && blockTick !== null) {
        clearTick(blockTick);
        blockTick = null;
      }
    },
    setTimeout: (fn, ms) => setTimeout(fn, ms)
  });
  nuiCallback("fxshot_panel", (d) => panel.onNui(d));
  onNet("fxshot:panel:open", (payload) => panel.onOpen(payload));
  var embed = new EmbedBridge({
    emitServer: (op, rid, args) => emitNet("fxshot:panel", op, rid, args),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h)
  });
  nuiCallback("fxshot_embed", (d) => embed.onCall(d));
  RegisterNuiCallbackType("fxshot_embed_poll");
  on("__cfx_nui:fxshot_embed_poll", (data, cb) => {
    embed.onPoll(data, (events) => {
      try {
        cb(events);
      } catch (_) {
      }
    });
  });
  onNet("fxshot:panel:res", (rid, result) => {
    if (!embed.onRes(rid, result)) panel.onRes(rid, result);
  });
  onNet("fxshot:panel:ev", (name, data) => {
    embed.onEv(name, data);
    panel.onEv(name, data);
  });
  onNet(
    "fxshot:panel:media",
    (rid, seq, offset, total, mime, data) => panel.onMedia(rid, seq, offset, total, mime, data)
  );
  onNet("fxshot:lframe", (frame) => {
    embed.onLiveFrame(frame);
    panel.onLiveFrame(frame);
  });
  on("onResourceStop", (name) => {
    if (name === RESOURCE && panel.open) SetNuiFocus(false, false);
  });
  onNet("fxshot:req", (raw) => controller.handleServerRequest(raw));
  onNet("fxshot:cfg", (raw) => controller.handleConfig(raw));
  onNet("fxshot:stop", (raw) => controller.handleStop(raw));
  onNet("fxshot:rtc", (sid, peer, msg, role) => {
    if (role === "player") controller.handleRtc(sid, peer, msg);
    else if (role === "watcher" && !embed.onRtc(sid, peer, msg)) panel.onRtc(sid, peer, msg);
  });
  onNet("fxshot:live", (raw) => controller.handleLive(raw));
  emitNet("fxshot:cfgRequest");
  var exported = {
    requestScreenshot: api.requestScreenshot,
    requestScreenshotUpload: api.requestScreenshotUpload,
    screenshot: api.screenshot,
    clip: api.clip,
    startRecording: api.startRecording,
    stopRecording: api.stopRecording,
    getCapabilities: api.getCapabilities
  };
  var fxExports = globalThis.exports;
  for (const name of Object.keys(exported)) fxExports(name, exported[name]);
  var sbState = exactResourceState(
    "screenshot-basic",
    listResourceNames(GetNumResources(), (i) => GetResourceByFindIndex(i)),
    (n) => GetResourceState(n)
  );
  if (shouldAliasCompat(RESOURCE, sbState)) {
    for (const name of ["requestScreenshot", "requestScreenshotUpload"]) {
      on(`__cfx_export_screenshot-basic_${name}`, (setCB) => setCB(exported[name]));
    }
  } else if (RESOURCE !== "screenshot-basic") {
    warn(
      `resource 'screenshot-basic' is ${sbState}: not taking over its client exports. Stop/remove it so fxshot can replace it.`
    );
  }
  log("client ready");
})();
