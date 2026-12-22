export const PLACEHOLDER_RGB: readonly [number, number, number] = [255, 0, 255];

export interface FrameAnalysis {
  mean: number;
  stddev: number;
  blank: boolean;
  placeholder: boolean;
  hash: string;
}

/** Analyse RGBA bytes (alpha ignored). Luminance is Rec.709 on 0..255. */
export function analyzeSample(rgba: Uint8Array): FrameAnalysis {
  const n = Math.floor(rgba.length / 4);
  if (n === 0) return { mean: 0, stddev: 0, blank: true, placeholder: false, hash: '811c9dc5' };
  let sum = 0;
  let sumSq = 0;
  let placeholder = true;
  let h = 0x811c9dc5;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4]!;
    const g = rgba[i * 4 + 1]!;
    const b = rgba[i * 4 + 2]!;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += lum;
    sumSq += lum * lum;
    if (
      Math.abs(r - PLACEHOLDER_RGB[0]) > 2 ||
      Math.abs(g - PLACEHOLDER_RGB[1]) > 2 ||
      Math.abs(b - PLACEHOLDER_RGB[2]) > 2
    ) {
      placeholder = false;
    }
    h = Math.imul(h ^ (r >> 4), 0x01000193);
    h = Math.imul(h ^ (g >> 4), 0x01000193);
    h = Math.imul(h ^ (b >> 4), 0x01000193);
  }
  const mean = sum / n;
  const stddev = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  return {
    mean,
    stddev,
    blank: stddev < 2,
    placeholder,
    hash: (h >>> 0).toString(16).padStart(8, '0'),
  };
}
