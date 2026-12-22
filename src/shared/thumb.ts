/** Largest size that fits `w` x `h` inside `maxW` x `maxH` keeping aspect, never upscaling, at least 1 px. */
export function fitInside(w: number, h: number, maxW: number, maxH: number): { width: number; height: number } {
  if (!(w > 0) || !(h > 0)) return { width: 1, height: 1 };
  const s = Math.min(1, maxW / w, maxH / h);
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}
