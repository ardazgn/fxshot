import type { Crop } from './options';

export interface Size {
  w: number;
  h: number;
}

export interface GeometryOptions {
  crop?: Crop;
  width?: number;
  height?: number;
  maxWidth?: number;
  maxHeight?: number;
  scale?: number;
  /** Round output dimensions down to even numbers (min 2), for video codecs. */
  evenDims?: boolean;
}

export interface Output {
  width: number;
  height: number;
  /** Source rectangle in fractions (0..1) of the full source texture. */
  uv: { x: number; y: number; w: number; h: number };
  /** Source rectangle in whole pixels. */
  srcRect: { x: number; y: number; w: number; h: number };
  /** Bilinear taps per output pixel, per axis (1..8). */
  taps: { x: number; y: number };
}

export function evenDims(n: number): number {
  return Math.max(2, Math.floor(n / 2) * 2);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function pos(v: number | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

export function computeOutput(src: Size, opts: GeometryOptions = {}): Output {
  const sw = Math.max(1, src.w);
  const sh = Math.max(1, src.h);

  // 1. crop, in source pixels
  let cx = 0;
  let cy = 0;
  let cw = sw;
  let ch = sh;
  const c = opts.crop;
  if (c && [c.x, c.y, c.w, c.h].every((n) => Number.isFinite(n)) && c.w > 0 && c.h > 0 && c.x >= 0 && c.y >= 0) {
    const fractional = c.x <= 1 && c.y <= 1 && c.w <= 1 && c.h <= 1;
    const px = fractional ? c.x * sw : c.x;
    const py = fractional ? c.y * sh : c.y;
    const pw = fractional ? c.w * sw : c.w;
    const ph = fractional ? c.h * sh : c.h;
    cx = Math.min(Math.floor(px), sw - 1);
    cy = Math.min(Math.floor(py), sh - 1);
    cw = clamp(Math.round(pw), 1, sw - cx);
    ch = clamp(Math.round(ph), 1, sh - cy);
  }

  // 2. explicit width/height
  let w = cw;
  let h = ch;
  if (pos(opts.width) && pos(opts.height)) {
    w = opts.width;
    h = opts.height;
  } else if (pos(opts.width)) {
    w = opts.width;
    h = (ch * opts.width) / cw;
  } else if (pos(opts.height)) {
    h = opts.height;
    w = (cw * opts.height) / ch;
  }
  // never upscale beyond the cropped source (keeps the requested aspect)
  const up = Math.max(w / cw, h / ch);
  if (up > 1) {
    w /= up;
    h /= up;
  }

  // 3. scale
  if (pos(opts.scale)) {
    const s = clamp(opts.scale, 0.05, 1);
    w *= s;
    h *= s;
  }

  // 4. fit inside maxWidth/maxHeight
  let fit = 1;
  if (pos(opts.maxWidth)) fit = Math.min(fit, opts.maxWidth / w);
  if (pos(opts.maxHeight)) fit = Math.min(fit, opts.maxHeight / h);
  w *= fit;
  h *= fit;

  let ow = Math.max(1, Math.round(w));
  let oh = Math.max(1, Math.round(h));
  if (opts.evenDims) {
    ow = evenDims(ow);
    oh = evenDims(oh);
  }

  return {
    width: ow,
    height: oh,
    uv: { x: cx / sw, y: cy / sh, w: cw / sw, h: ch / sh },
    srcRect: { x: cx, y: cy, w: cw, h: ch },
    taps: {
      x: clamp(Math.ceil(cw / ow), 1, 8),
      y: clamp(Math.ceil(ch / oh), 1, 8),
    },
  };
}
