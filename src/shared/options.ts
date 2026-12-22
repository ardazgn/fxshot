export type Encoding = 'jpg' | 'png' | 'webp';

export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Limits {
  maxClipSeconds: number;
  maxFps: number;
  maxVideoHeight: number;
  maxVideoBytes: number;
  defaultDuration: number;
  defaultFps: number;
  defaultHeight: number;
  /** Applied when a clip request does not give maxBytes. Optional. */
  defaultMaxBytes?: number;
  /** Video quality 0..1 when a clip request does not give one (default 0.75 = 'high'). */
  defaultQuality?: number;
}

export interface ImageOptions {
  encoding: Encoding;
  quality: number;
  width?: number;
  height?: number;
  maxWidth?: number;
  maxHeight?: number;
  scale?: number;
  crop?: Crop;
  hud: boolean;
  headers?: Record<string, string>;
  /** 9.5 key this colour out to transparency (forces png/webp). */
  chromaKey?: ChromaKey;
  /** 9.5 crop transparent margins after chroma keying. */
  trim?: boolean;
  /** 9.5 resolved by the server; undefined = no watermark */
  watermark?: import('./protocol').WatermarkSpec;
}

/** 9.5 colour '#rrggbb'; tolerance and softness 0..1 (distance in normalised RGB). */
export interface ChromaKey {
  color: string;
  tolerance: number;
  softness: number;
}

/** 9.3 a slice of the replay buffer: `before` seconds before the request and up to `after` seconds after it. */
export interface ReplayOptions {
  before: number;
  after: number;
  /** size budget set by the server (smallest named target maxBytes, else maxVideoBytes); the NUI may truncate */
  maxBytes?: number;
  watermark?: import('./protocol').WatermarkSpec;
}

export interface VideoOptions {
  duration: number;
  fps: number;
  height: number;
  width?: number;
  bitrate?: number;
  maxBytes?: number;
  /** 0..1, see videoQualityFactor (0.75 = 'high' = the default bitrate). */
  quality: number;
  hud: boolean;
  /** 9.5 resolved by the server; undefined = no watermark */
  watermark?: import('./protocol').WatermarkSpec;
}

export const DEFAULT_QUALITY = 0.92;

export type QualityPreset = 'low' | 'medium' | 'high' | 'max';
/** Image presets are encoder quality (jpg/webp; PNG is lossless and ignores it). */
export const IMAGE_QUALITY_PRESETS: Record<QualityPreset, number> = { low: 0.6, medium: 0.8, high: 0.92, max: 1 };
/** Video presets are points on the 0..1 video quality scale (see videoQualityFactor). */
export const VIDEO_QUALITY_PRESETS: Record<QualityPreset, number> = { low: 0.25, medium: 0.5, high: 0.75, max: 1 };
export const DEFAULT_VIDEO_QUALITY = VIDEO_QUALITY_PRESETS.high;

function presetOf(v: unknown): QualityPreset | undefined {
  if (typeof v !== 'string') return undefined;
  const k = v.trim().toLowerCase();
  return k === 'low' || k === 'medium' || k === 'high' || k === 'max' ? k : undefined;
}

/** 'low' | 'medium' | 'high' | 'max' or a number 0..1 (encoder quality); undefined if not given/invalid. */
export function parseImageQuality(v: unknown): number | undefined {
  const p = presetOf(v);
  if (p) return IMAGE_QUALITY_PRESETS[p];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : undefined;
}

/** 'low' | 'medium' | 'high' | 'max' or a number 0..1; undefined if not given/invalid. */
export function parseVideoQuality(v: unknown): number | undefined {
  const p = presetOf(v);
  if (p) return VIDEO_QUALITY_PRESETS[p];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : undefined;
}

/**
 * Multiplier on the default bitrate (0.3 bits/pixel/frame) for a 0..1 video quality, piecewise linear:
 * 0 -> 0.25x, 0.25 (low) -> 0.4x, 0.5 (medium) -> 0.65x, 0.75 (high) -> 1x, 1 (max) -> 1.6x.
 */
export function videoQualityFactor(q: number): number {
  const pts: [number, number][] = [[0, 0.25], [0.25, 0.4], [0.5, 0.65], [0.75, 1], [1, 1.6]];
  const x = Number.isFinite(q) ? Math.min(1, Math.max(0, q)) : DEFAULT_VIDEO_QUALITY;
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i]!;
    const [x0, y0] = pts[i - 1]!;
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return pts[pts.length - 1]![1];
}
export const FPS_STEPS = [15, 24, 30, 60] as const;
export const MIN_BITRATE = 250_000;
export const MAX_BITRATE = 20_000_000;
const MAX_DIM = 16384;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function posInt(v: unknown, max = MAX_DIM): number | undefined {
  if (!finite(v) || v < 1) return undefined;
  return Math.min(max, Math.floor(v));
}

export function normalizeEncoding(v: unknown): Encoding {
  if (typeof v !== 'string') return 'jpg';
  switch (v.trim().toLowerCase()) {
    case 'png':
      return 'png';
    case 'webp':
      return 'webp';
    default:
      return 'jpg'; // jpg, jpeg and anything unknown
  }
}

export function encodingToMime(e: Encoding): string {
  return e === 'png' ? 'image/png' : e === 'webp' ? 'image/webp' : 'image/jpeg';
}

export function mimeToExt(mime: string): string {
  const base = String(mime).split(';')[0]!.trim().toLowerCase();
  switch (base) {
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'video/webm':
      return 'webm';
    case 'video/mp4':
      return 'mp4';
    default:
      return 'bin';
  }
}

function normalizeCrop(v: unknown): Crop | undefined {
  if (!isRecord(v)) return undefined;
  const { x, y, w, h } = v;
  if (!finite(x) || !finite(y) || !finite(w) || !finite(h)) return undefined;
  if (x < 0 || y < 0 || w <= 0 || h <= 0) return undefined;
  return { x, y, w, h };
}

function normalizeHeaders(v: unknown): Record<string, string> | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, string> = {};
  for (const k of Object.keys(v)) {
    const val = v[k];
    if (typeof val === 'string') out[k] = val;
  }
  return out;
}

export function normalizeImageOptions(input: unknown, _limits?: Partial<Limits>): ImageOptions {
  const o = isRecord(input) ? input : {};
  const out: ImageOptions = {
    encoding: normalizeEncoding(o.encoding),
    quality: parseImageQuality(o.quality) ?? DEFAULT_QUALITY,
    hud: typeof o.hud === 'boolean' ? o.hud : true,
  };
  const width = posInt(o.width);
  const height = posInt(o.height);
  const maxWidth = posInt(o.maxWidth);
  const maxHeight = posInt(o.maxHeight);
  if (width !== undefined) out.width = width;
  if (height !== undefined) out.height = height;
  if (maxWidth !== undefined) out.maxWidth = maxWidth;
  if (maxHeight !== undefined) out.maxHeight = maxHeight;
  if (finite(o.scale)) out.scale = clamp(o.scale, 0.05, 1);
  const crop = normalizeCrop(o.crop);
  if (crop) out.crop = crop;
  const headers = normalizeHeaders(o.headers);
  if (headers) out.headers = headers;
  const key = normalizeChromaKey(o.chromaKey);
  if (key) {
    out.chromaKey = key;
    // transparency needs an alpha channel: jpg becomes png
    if (out.encoding === 'jpg') out.encoding = 'png';
  }
  if (o.trim === true) out.trim = true;
  if (isWatermarkSpec(o.watermark)) out.watermark = o.watermark;
  return out;
}

const HEX_COLOR_RE = /^#?([0-9a-f]{6})$/i;

/** 9.5 '#00ff00' or { color, tolerance?, softness? }; undefined if invalid. */
export function normalizeChromaKey(v: unknown): ChromaKey | undefined {
  const r = isRecord(v) ? v : { color: v };
  if (typeof r.color !== 'string') return undefined;
  const m = HEX_COLOR_RE.exec(r.color.trim());
  if (!m) return undefined;
  return {
    color: '#' + m[1]!.toLowerCase(),
    tolerance: finite(r.tolerance) ? clamp(r.tolerance, 0, 1) : 0.25,
    softness: finite(r.softness) ? clamp(r.softness, 0, 1) : 0.1,
  };
}

const WM_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
/** A resolved watermark as the server puts it into opts (9.5). */
export function isWatermarkSpec(v: unknown): v is import('./protocol').WatermarkSpec {
  return (
    isRecord(v) &&
    typeof v.text === 'string' &&
    v.text.length > 0 &&
    v.text.length <= 200 &&
    typeof v.position === 'string' &&
    WM_POSITIONS.includes(v.position) &&
    finite(v.opacity) &&
    v.opacity >= 0 &&
    v.opacity <= 1 &&
    finite(v.size) &&
    v.size > 0 &&
    v.size <= 0.2
  );
}

/** 9.3 before 1..maxBefore (default maxBefore), after 0..maxAfter (default 0). */
export function normalizeReplayOptions(input: unknown, maxBefore: number, maxAfter: number): ReplayOptions {
  const o = isRecord(input) ? input : {};
  const out: ReplayOptions = {
    before: Math.round(clamp(finite(o.before) ? o.before : maxBefore, 1, Math.max(1, maxBefore))),
    after: Math.round(clamp(finite(o.after) ? o.after : 0, 0, Math.max(0, maxAfter))),
  };
  if (isWatermarkSpec(o.watermark)) out.watermark = o.watermark;
  return out;
}

/** Nearest allowed fps step, never above `maxFps` (falls back to the lowest step). */
export function snapFps(fps: number, maxFps: number): number {
  const allowed = FPS_STEPS.filter((s) => s <= maxFps);
  const pool: readonly number[] = allowed.length ? allowed : [FPS_STEPS[0]];
  let best = pool[0]!;
  for (const s of pool) if (Math.abs(s - fps) < Math.abs(best - fps)) best = s;
  return best;
}

export function normalizeVideoOptions(input: unknown, limits: Limits): VideoOptions {
  const o = isRecord(input) ? input : {};
  const duration = clamp(finite(o.duration) ? o.duration : limits.defaultDuration, 1, Math.max(1, limits.maxClipSeconds));
  const fps = snapFps(finite(o.fps) ? o.fps : limits.defaultFps, limits.maxFps);
  const h = posInt(o.height) ?? limits.defaultHeight;
  const out: VideoOptions = {
    duration,
    fps,
    height: Math.max(1, Math.min(h, limits.maxVideoHeight)),
    quality: parseVideoQuality(o.quality) ?? limits.defaultQuality ?? DEFAULT_VIDEO_QUALITY,
    hud: typeof o.hud === 'boolean' ? o.hud : true,
  };
  if (isWatermarkSpec(o.watermark)) out.watermark = o.watermark;
  const width = posInt(o.width);
  if (width !== undefined) out.width = width;
  if (finite(o.bitrate) && o.bitrate > 0) out.bitrate = clamp(Math.floor(o.bitrate), MIN_BITRATE, MAX_BITRATE);
  const mb = finite(o.maxBytes) && o.maxBytes > 0 ? Math.floor(o.maxBytes) : limits.defaultMaxBytes;
  if (mb !== undefined) out.maxBytes = Math.max(1, Math.min(mb, limits.maxVideoBytes));
  return out;
}

/**
 * Format/quality for fxshot's own image API. An explicit encoding always wins. A quality without an encoding
 * means the caller wants a lossy setting, so it uses JPEG (or PNG for 'max' / 1). Otherwise the configured
 * default applies.
 */
export function applyImageDefaults(
  given: Record<string, unknown>,
  def: { encoding: Encoding; quality: number },
): Record<string, unknown> {
  if (given.encoding !== undefined && given.encoding !== null) return { quality: def.quality, ...given };
  const q = parseImageQuality(given.quality);
  if (q !== undefined) return { ...given, encoding: q >= 1 ? 'png' : 'jpg' };
  return { ...given, encoding: def.encoding, quality: def.quality };
}
