// Live view quality parameters (DESIGN 9.10.2): clamping of what an admin asks for. Pure.

export const HEIGHT_CHOICES = [240, 360, 480, 720, 1080] as const;
export const FPS_CHOICES = [10, 15, 30, 60] as const;
export const MIN_LIVE_HEIGHT = 144;

export interface LiveCaps {
  maxHeight: number;
  maxFps: number;
}
export interface LiveParamsPatch {
  height?: number;
  fps?: number;
}

/**
 * Validates `{height?, fps?}` from the panel. Numbers are rounded and clamped to the config caps. Returns null when
 * a field has the wrong type or neither field is present.
 */
export function clampLiveParams(raw: { height?: unknown; fps?: unknown }, caps: LiveCaps): LiveParamsPatch | null {
  const out: LiveParamsPatch = {};
  if (raw.height !== undefined && raw.height !== null) {
    if (typeof raw.height !== 'number' || !Number.isFinite(raw.height)) return null;
    out.height = Math.min(caps.maxHeight, Math.max(MIN_LIVE_HEIGHT, Math.round(raw.height)));
  }
  if (raw.fps !== undefined && raw.fps !== null) {
    if (typeof raw.fps !== 'number' || !Number.isFinite(raw.fps)) return null;
    out.fps = Math.min(caps.maxFps, Math.max(1, Math.round(raw.fps)));
  }
  return out.height === undefined && out.fps === undefined ? null : out;
}

/** The values a quality menu offers: the presets within the caps plus the session's current value. */
export function qualityChoices(caps: LiveCaps, current: { height: number; fps: number }): { heights: number[]; fps: number[] } {
  const heights = new Set<number>(HEIGHT_CHOICES.filter((h) => h <= caps.maxHeight));
  const fps = new Set<number>(FPS_CHOICES.filter((f) => f <= caps.maxFps));
  heights.add(Math.min(caps.maxHeight, Math.max(MIN_LIVE_HEIGHT, current.height)));
  fps.add(Math.min(caps.maxFps, Math.max(1, current.fps)));
  return { heights: [...heights].sort((a, b) => a - b), fps: [...fps].sort((a, b) => a - b) };
}

/** Bitrate relative to 480p; heights in between are interpolated. 0.9 Mbit/s at 480p gives 2.5 at 720p and 4 at 1080p. */
const RATE_CURVE: readonly (readonly [number, number])[] = [
  [144, 0.2],
  [240, 0.4],
  [360, 0.65],
  [480, 1],
  [720, 2.5 / 0.9],
  [1080, 4 / 0.9],
];

/**
 * The bitrate ceiling of a live session: `base` is the rate at 480p, clamped to [min, max]. Up to 30 fps the rate
 * does not depend on the frame rate; 60 fps gets 1.5x.
 */
export function bitrateFor(height: number, fps: number, o: { base: number; min: number; max: number }): number {
  const fpsFactor = 1 + Math.min(1, Math.max(0, (fps - 30) / 30)) * 0.5;
  let f = RATE_CURVE[0]![1];
  for (let i = 1; i < RATE_CURVE.length; i++) {
    const [h0, f0] = RATE_CURVE[i - 1]!;
    const [h1, f1] = RATE_CURVE[i]!;
    if (height >= h1) f = f1;
    else if (height > h0) {
      f = f0 + ((f1 - f0) * (height - h0)) / (h1 - h0);
      break;
    } else break;
  }
  return Math.min(o.max, Math.max(o.min, Math.round(o.base * f * fpsFactor)));
}

/** Latent event rate (bytes/s) for a session at `ceiling`: the configured rate belongs to `base` and grows with the ceiling. */
export function latentRateFor(ceiling: number, base: number, configured: number): number {
  return Math.round(configured * Math.max(1, ceiling / base));
}

/** Picks that load the watched player noticeably: the panel asks before it applies them. */
export const HEAVY_HEIGHT = 1080;
export const HEAVY_FPS = 60;
