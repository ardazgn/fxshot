import { describe, it, expect } from 'vitest';
import { bitrateForBudget, defaultBitrate } from '../src/shared/bitrate';

describe('bitrate', () => {
  it('fits budget with 15% margin', () => {
    expect(bitrateForBudget(18874368, 10)).toBe(Math.floor(((18874368 * 8) / 10) * 0.85));
  });
  it('clamps', () => {
    expect(bitrateForBudget(1_000, 30)).toBe(500_000);
    expect(bitrateForBudget(1e10, 1)).toBe(16_000_000);
    expect(bitrateForBudget(1e10, 1, { max: 8_000_000 })).toBe(8_000_000);
    expect(bitrateForBudget(1000, 30, { min: 100_000 })).toBe(100_000);
  });
  it('bad input returns min', () => {
    expect(bitrateForBudget(1000, 0)).toBe(500_000);
    expect(bitrateForBudget(0, 10)).toBe(500_000);
    expect(bitrateForBudget(1000, NaN)).toBe(500_000);
  });
  it('defaultBitrate ~0.3 bpp', () => {
    expect(defaultBitrate(1280, 720, 30)).toBe(Math.round(1280 * 720 * 30 * 0.3));
    expect(defaultBitrate(16, 16, 15)).toBe(500_000);
    expect(defaultBitrate(3840, 2160, 60)).toBe(16_000_000);
    expect(defaultBitrate(1280, 720, 30, {}, 1.6)).toBe(Math.round(1280 * 720 * 30 * 0.3 * 1.6));
    expect(defaultBitrate(1920, 1080, 30, { max: 20_000_000 }, 1.6)).toBe(20_000_000);
  });
});
