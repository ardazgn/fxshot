import { describe, it, expect } from 'vitest';
import { alphaBounds, cropUv } from '../src/shared/alpha';
import { fillWatermarkTemplate, watermarkFontPx, watermarkLayout } from '../src/shared/wmtext';
import { fitInside } from '../src/shared/thumb';

function img(w: number, h: number, set: [number, number, number][]) {
  const a = new Uint8Array(w * h * 4);
  for (const [x, y, alpha] of set) a[(y * w + x) * 4 + 3] = alpha;
  return a;
}

describe('alphaBounds', () => {
  it('finds the bounding box of opaque pixels', () => {
    const a = img(10, 8, [[2, 3, 255], [6, 5, 255], [4, 4, 128]]);
    expect(alphaBounds(a, 10, 8)).toEqual({ x: 2, y: 3, w: 5, h: 3 });
  });
  it('returns the full image when everything is opaque, null when nothing is', () => {
    const full = new Uint8Array(4 * 3 * 4).fill(255);
    expect(alphaBounds(full, 4, 3)).toEqual({ x: 0, y: 0, w: 4, h: 3 });
    expect(alphaBounds(new Uint8Array(4 * 3 * 4), 4, 3)).toBeNull();
  });
  it('ignores alpha at or below the threshold (default 0.02 = 5/255)', () => {
    expect(alphaBounds(img(3, 3, [[1, 1, 5]]), 3, 3)).toBeNull();
    expect(alphaBounds(img(3, 3, [[1, 1, 6]]), 3, 3)).toEqual({ x: 1, y: 1, w: 1, h: 1 });
    expect(alphaBounds(img(3, 3, [[1, 1, 100]]), 3, 3, 0.5)).toBeNull();
  });
  it('handles single pixels at the corners and bad input', () => {
    expect(alphaBounds(img(5, 5, [[0, 0, 255]]), 5, 5)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(alphaBounds(img(5, 5, [[4, 4, 255]]), 5, 5)).toEqual({ x: 4, y: 4, w: 1, h: 1 });
    expect(alphaBounds(new Uint8Array(3), 5, 5)).toBeNull();
    expect(alphaBounds(new Uint8Array(0), 0, 0)).toBeNull();
  });
});

describe('cropUv', () => {
  it('maps a pixel rect of the output to the matching sub-rect of the uv', () => {
    const uv = cropUv({ x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, { x: 25, y: 10, w: 50, h: 40 }, 100, 80);
    expect(uv.x).toBeCloseTo(0.1 + 0.5 * 0.25);
    expect(uv.y).toBeCloseTo(0.2 + 0.4 * 0.125);
    expect(uv.w).toBeCloseTo(0.25);
    expect(uv.h).toBeCloseTo(0.2);
  });
});

describe('fillWatermarkTemplate', () => {
  const d = new Date(2026, 11, 5, 9, 4, 7); // local time
  it('fills {date} and {time} in local time, every occurrence', () => {
    expect(fillWatermarkTemplate('srv | {date} {time} | {date}', d)).toBe('srv | 2026-12-05 09:04:07 | 2026-12-05');
  });
  it('leaves other text and unknown placeholders alone', () => {
    expect(fillWatermarkTemplate('#12 Bob {x}', d)).toBe('#12 Bob {x}');
    expect(fillWatermarkTemplate('', d)).toBe('');
  });
});

describe('watermark layout', () => {
  it('font px is size x height, at least 8', () => {
    expect(watermarkFontPx({ size: 0.022 }, 1080)).toBe(24);
    expect(watermarkFontPx({ size: 0.022 }, 100)).toBe(8);
  });
  it('places the box in the corner with a 1.5 % margin', () => {
    const m = Math.round(0.015 * 1000);
    expect(watermarkLayout('top-left', 2000, 1000, 200, 40)).toEqual({ x: m, y: m, w: 200, h: 40 });
    expect(watermarkLayout('bottom-right', 2000, 1000, 200, 40)).toEqual({ x: 2000 - m - 200, y: 1000 - m - 40, w: 200, h: 40 });
    expect(watermarkLayout('top-right', 2000, 1000, 200, 40)).toEqual({ x: 2000 - m - 200, y: m, w: 200, h: 40 });
    expect(watermarkLayout('bottom-left', 2000, 1000, 200, 40)).toEqual({ x: m, y: 1000 - m - 40, w: 200, h: 40 });
  });
  it('scales a too wide box down to the room left', () => {
    const b = watermarkLayout('bottom-left', 400, 200, 800, 40);
    expect(b.w).toBeCloseTo(400 - 2 * 3);
    expect(b.h).toBeCloseTo(40 * (b.w / 800));
    expect(b.x).toBe(3);
  });
});

describe('fitInside', () => {
  it('fits 320x180 keeping aspect and never upscales', () => {
    expect(fitInside(1920, 1080, 320, 180)).toEqual({ width: 320, height: 180 });
    expect(fitInside(1000, 1000, 320, 180)).toEqual({ width: 180, height: 180 });
    expect(fitInside(100, 50, 320, 180)).toEqual({ width: 100, height: 50 });
    expect(fitInside(0, 5, 320, 180)).toEqual({ width: 1, height: 1 });
  });
});
