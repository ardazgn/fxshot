import { describe, it, expect } from 'vitest';
import { computeOutput, evenDims } from '../src/shared/geometry';

const src = { w: 1920, h: 1080 };

describe('computeOutput', () => {
  it('passthrough', () => {
    expect(computeOutput(src)).toMatchObject({ width: 1920, height: 1080, uv: { x: 0, y: 0, w: 1, h: 1 }, taps: { x: 1, y: 1 } });
  });
  it('width only keeps aspect', () => {
    const o = computeOutput(src, { width: 960 });
    expect([o.width, o.height]).toEqual([960, 540]);
    expect(o.taps).toEqual({ x: 2, y: 2 });
  });
  it('height only keeps aspect', () => {
    const o = computeOutput(src, { height: 540 });
    expect([o.width, o.height]).toEqual([960, 540]);
  });
  it('both given are respected', () => {
    const o = computeOutput(src, { width: 500, height: 500 });
    expect([o.width, o.height]).toEqual([500, 500]);
  });
  it('never upscales', () => {
    expect(computeOutput(src, { width: 4000 })).toMatchObject({ width: 1920, height: 1080 });
    const o = computeOutput(src, { width: 3840, height: 1080 });
    expect(o.width).toBeLessThanOrEqual(1920);
    expect(o.height).toBeLessThanOrEqual(1080);
    expect(o.width / o.height).toBeCloseTo(3840 / 1080, 1);
  });
  it('scale', () => {
    expect(computeOutput(src, { scale: 0.5 })).toMatchObject({ width: 960, height: 540 });
    expect(computeOutput(src, { scale: 0.01 })).toMatchObject({ width: 96, height: 54 });
    expect(computeOutput(src, { scale: 5 })).toMatchObject({ width: 1920, height: 1080 });
  });
  it('maxWidth / maxHeight fit inside', () => {
    expect(computeOutput(src, { maxWidth: 640 })).toMatchObject({ width: 640, height: 360 });
    expect(computeOutput(src, { maxHeight: 360 })).toMatchObject({ width: 640, height: 360 });
    expect(computeOutput(src, { maxWidth: 640, maxHeight: 100 })).toMatchObject({ height: 100, width: 178 });
    expect(computeOutput(src, { maxWidth: 5000 })).toMatchObject({ width: 1920 });
  });
  it('fractional crop', () => {
    const o = computeOutput(src, { crop: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } });
    expect(o).toMatchObject({ width: 960, height: 540, uv: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } });
    expect(o.srcRect).toEqual({ x: 960, y: 540, w: 960, h: 540 });
  });
  it('pixel crop', () => {
    const o = computeOutput(src, { crop: { x: 100, y: 200, w: 400, h: 300 } });
    expect(o).toMatchObject({ width: 400, height: 300 });
    expect(o.uv.x).toBeCloseTo(100 / 1920);
    expect(o.uv.h).toBeCloseTo(300 / 1080);
  });
  it('crop is clamped to source', () => {
    const o = computeOutput(src, { crop: { x: 1900, y: 1000, w: 500, h: 500 } });
    expect(o.srcRect).toEqual({ x: 1900, y: 1000, w: 20, h: 80 });
    expect(o.width).toBe(20);
    const o2 = computeOutput(src, { crop: { x: 5000, y: 5000, w: 10, h: 10 } });
    expect(o2.srcRect.x).toBe(1919);
    expect(o2.width).toBeGreaterThanOrEqual(1);
  });
  it('invalid crop ignored', () => {
    expect(computeOutput(src, { crop: { x: -1, y: 0, w: 10, h: 10 } })).toMatchObject({ width: 1920 });
    expect(computeOutput(src, { crop: { x: 0, y: 0, w: 0, h: 10 } })).toMatchObject({ width: 1920 });
    expect(computeOutput(src, { crop: { x: NaN, y: 0, w: 1, h: 1 } })).toMatchObject({ width: 1920 });
  });
  it('width applies after crop (no upscale beyond crop)', () => {
    const o = computeOutput(src, { crop: { x: 0, y: 0, w: 400, h: 300 }, width: 800 });
    expect([o.width, o.height]).toEqual([400, 300]);
  });
  it('taps clamp 1..8', () => {
    expect(computeOutput(src, { width: 16 }).taps.x).toBe(8);
    expect(computeOutput(src, { width: 1000 }).taps.x).toBe(2);
    expect(computeOutput(src, {}).taps).toEqual({ x: 1, y: 1 });
  });
  it('outputs are integers >= 1', () => {
    const o = computeOutput({ w: 3, h: 3 }, { scale: 0.05 });
    expect(o.width).toBe(1);
    expect(o.height).toBe(1);
    const o2 = computeOutput({ w: 1921, h: 1081 }, { scale: 0.333 });
    expect(Number.isInteger(o2.width) && Number.isInteger(o2.height)).toBe(true);
  });
  it('evenDims', () => {
    expect(evenDims(7)).toBe(6);
    expect(evenDims(1)).toBe(2);
    expect(evenDims(8)).toBe(8);
    const o = computeOutput({ w: 1921, h: 1081 }, { evenDims: true });
    expect([o.width, o.height]).toEqual([1920, 1080]);
    const t = computeOutput({ w: 1, h: 1 }, { evenDims: true });
    expect([t.width, t.height]).toEqual([2, 2]);
  });
  it('degenerate source does not crash', () => {
    const o = computeOutput({ w: 0, h: 0 }, { width: 10 });
    expect(o.width).toBeGreaterThanOrEqual(1);
  });
});
