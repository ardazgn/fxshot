import { describe, it, expect } from 'vitest';
import { analyzeSample, PLACEHOLDER_RGB } from '../src/shared/frame';

function fill(n: number, r: number, g: number, bl: number, a = 255): Uint8Array {
  const u = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) u.set([r, g, bl, a], i * 4);
  return u;
}

describe('analyzeSample', () => {
  it('uniform black is blank', () => {
    const r = analyzeSample(fill(16, 0, 0, 0));
    expect(r.blank).toBe(true);
    expect(r.placeholder).toBe(false);
    expect(r.mean).toBe(0);
    expect(r.stddev).toBe(0);
  });
  it('uniform grey is blank with mean', () => {
    const r = analyzeSample(fill(16, 128, 128, 128));
    expect(r.blank).toBe(true);
    expect(r.mean).toBeCloseTo(128, 3);
  });
  it('varied is not blank', () => {
    const u = new Uint8Array(16 * 4);
    for (let i = 0; i < 16; i++) u.set([i * 16, i * 16, i * 16, 255], i * 4);
    const r = analyzeSample(u);
    expect(r.blank).toBe(false);
    expect(r.stddev).toBeGreaterThan(30);
  });
  it('stddev threshold is 2', () => {
    const u = new Uint8Array(8 * 4);
    for (let i = 0; i < 8; i++) { const v = i % 2 ? 105 : 100; u.set([v, v, v, 255], i * 4); }
    expect(analyzeSample(u).blank).toBe(false);
    for (let i = 0; i < 8; i++) { const v = i % 2 ? 103 : 100; u.set([v, v, v, 255], i * 4); }
    expect(analyzeSample(u).blank).toBe(true);
  });
  it('placeholder detection with tolerance', () => {
    expect(PLACEHOLDER_RGB).toEqual([255, 0, 255]);
    expect(analyzeSample(fill(4, 255, 0, 255)).placeholder).toBe(true);
    expect(analyzeSample(fill(4, 253, 2, 254)).placeholder).toBe(true);
    expect(analyzeSample(fill(4, 252, 0, 255)).placeholder).toBe(false);
    const u = fill(4, 255, 0, 255);
    u.set([0, 0, 0, 255], 4);
    expect(analyzeSample(u).placeholder).toBe(false);
  });
  it('ignores alpha', () => {
    expect(analyzeSample(fill(4, 255, 0, 255, 0)).placeholder).toBe(true);
    expect(analyzeSample(fill(4, 10, 20, 30, 0)).hash).toBe(analyzeSample(fill(4, 10, 20, 30, 255)).hash);
  });
  it('hash is stable, 8 hex chars, quantised', () => {
    const a = analyzeSample(fill(4, 16, 32, 48));
    expect(a.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(analyzeSample(fill(4, 17, 33, 49)).hash).toBe(a.hash);
    expect(analyzeSample(fill(4, 32, 32, 48)).hash).not.toBe(a.hash);
  });
  it('empty input', () => {
    const r = analyzeSample(new Uint8Array(0));
    expect(r.hash).toBe('811c9dc5');
    expect(r.blank).toBe(true);
    expect(r.placeholder).toBe(false);
  });
});
