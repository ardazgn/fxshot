export interface BitrateRange {
  min?: number;
  max?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Bitrate (bits/s) that keeps `seconds` of video under `maxBytes`, with 15% container/overhead margin. */
export function bitrateForBudget(maxBytes: number, seconds: number, range: BitrateRange = {}): number {
  const min = range.min ?? 500_000;
  const max = range.max ?? 16_000_000;
  if (!(seconds > 0) || !(maxBytes > 0)) return min;
  return clamp(Math.floor(((maxBytes * 8) / seconds) * 0.85), min, max);
}

/**
 * About 0.3 bits per pixel per frame (720p30 = 8.3 Mbit/s). CEF encodes VP9/VP8 in software with realtime
 * settings, which needs far more bits than an offline encode: 0.1 bpp (2.8 Mbit/s at 720p30) smeared motion
 * in the in-game test.
 */
export function defaultBitrate(width: number, height: number, fps: number, range: BitrateRange = {}, factor = 1): number {
  const min = range.min ?? 500_000;
  const max = range.max ?? 16_000_000;
  return clamp(Math.round(width * height * fps * 0.3 * factor), min, max);
}

/**
 * Highest bitrate (bits/s) a streamed clip may use so the player's latent queue never holds more than about
 * 30 s of upload: floor(8 * latentBps * (duration + 30) / duration * 0.9).
 */
export function streamBitrateCap(latentBps: number, durationSec: number): number {
  if (!(latentBps > 0) || !(durationSec > 0)) return 0;
  return Math.floor(((8 * latentBps * (durationSec + 30)) / durationSec) * 0.9);
}

export interface VideoBitrateInput {
  /** Explicit bitrate from the caller. */
  explicit?: number;
  /** Quality-derived bitrate. */
  quality: number;
  maxBytes?: number;
  durationSec: number;
  /** Present for streamed clips. */
  latentBps?: number;
}

/** DESIGN 4.6: min(quality, size budget, stream cap); an explicit bitrate replaces quality and budget. */
export function chooseVideoBitrate(i: VideoBitrateInput): number {
  const cap = i.latentBps !== undefined ? streamBitrateCap(i.latentBps, i.durationSec) : Infinity;
  const capped = cap > 0 ? cap : Infinity;
  if (i.explicit !== undefined) return Math.min(i.explicit, capped);
  const budget = i.maxBytes ? bitrateForBudget(i.maxBytes, i.durationSec) : Infinity;
  return Math.min(i.quality, budget, capped);
}
