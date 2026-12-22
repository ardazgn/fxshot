// 9.5 trim: bounding box of non-transparent pixels, and the matching crop of a uv rect. Pure.

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Bounding box of pixels whose alpha is above `threshold` (0..1, default 0.02) in a top-down RGBA buffer.
 * Returns null when no pixel qualifies or the buffer is too short.
 */
export function alphaBounds(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, threshold = 0.02): PixelRect | null {
  if (!(w > 0) || !(h > 0) || rgba.length < w * h * 4) return null;
  const limit = Math.floor(threshold * 255);
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (rgba[row + x * 4 + 3]! > limit) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** The uv rect (fractions of the source) that selects the pixel rect `b` out of an output of `w` x `h` drawn from `uv`. */
export function cropUv(uv: { x: number; y: number; w: number; h: number }, b: PixelRect, w: number, h: number) {
  return {
    x: uv.x + (uv.w * b.x) / w,
    y: uv.y + (uv.h * b.y) / h,
    w: (uv.w * b.w) / w,
    h: (uv.h * b.h) / h,
  };
}
