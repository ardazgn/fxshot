import { describe, it, expect } from 'vitest';
import { ReplayRing, replayBitrate } from '../src/shared/replayring';
import type { RingChunk } from '../src/shared/replayring';

const c = (ts: number, key: boolean, size = 100): RingChunk => ({ ts, key, bytes: new Uint8Array(size) });

/** keyframe every second, 4 chunks per second (250 ms apart) */
function fill(r: ReplayRing, fromSec: number, toSec: number) {
  for (let t = fromSec * 1000; t < toSec * 1000; t += 250) r.push(c(t, t % 1000 === 0));
}

describe('ReplayRing', () => {
  it('ignores chunks before the first keyframe', () => {
    const r = new ReplayRing(10, 1e6);
    expect(r.push(c(0, false))).toBe(false);
    expect(r.slice(0)).toEqual([]);
    expect(r.push(c(10, true))).toBe(true);
    expect(r.push(c(20, false))).toBe(true);
    expect(r.slice(0)).toHaveLength(2);
    expect(r.latestTs).toBe(20);
  });

  it('drops whole GOPs once the next GOP alone covers the window', () => {
    const r = new ReplayRing(5, 1e9);
    fill(r, 0, 5);
    expect(r.gopCount).toBe(5);
    // newest chunk is at 4750; GOP 1 starts at 1000 => 3750 < 5000, nothing dropped yet
    fill(r, 5, 6);
    // newest 5750, GOP1 start 1000 => 4750 < 5000
    r.push(c(6000, true));
    // GOP1 start 1000: 6000-1000 >= 5000 -> drop GOP0 (0..); GOP2 start 2000: 4000 < 5000 -> stop
    expect(r.gopCount).toBe(6);
    expect(r.slice(0)[0]!.ts).toBe(1000);
    // every GOP is whole: the first remaining chunk is a keyframe
    expect(r.slice(0)[0]!.key).toBe(true);
    r.push(c(7000, true));
    expect(r.slice(0)[0]!.ts).toBe(2000);
    // at least `seconds` of history is always kept
    expect(r.latestTs! - r.slice(0)[0]!.ts).toBeGreaterThanOrEqual(5000);
  });

  it('slice(fromTs) starts at the last keyframe at or before fromTs', () => {
    const r = new ReplayRing(60, 1e9);
    fill(r, 0, 5);
    const s = r.slice(2600);
    expect(s[0]!.ts).toBe(2000);
    expect(s[0]!.key).toBe(true);
    expect(s[s.length - 1]!.ts).toBe(4750);
    expect(r.slice(3000)[0]!.ts).toBe(3000); // exactly on a keyframe
    expect(r.slice(-5)[0]!.ts).toBe(0); // older than the buffer: from the oldest keyframe
    expect(r.slice(99999)[0]!.ts).toBe(4000); // newer than everything: the last GOP
  });

  it('memory guard drops oldest GOPs above the byte limit but keeps the newest GOP', () => {
    const r = new ReplayRing(1000, 1000);
    for (let g = 0; g < 10; g++) {
      r.push(c(g * 1000, true, 300));
      r.push(c(g * 1000 + 500, false, 300));
    }
    expect(r.bytes).toBeLessThanOrEqual(1000);
    expect(r.gopCount).toBe(1); // 600 bytes per GOP
    expect(r.slice(0)[0]!.ts).toBe(9000);
    const two = new ReplayRing(1000, 1300);
    for (let g = 0; g < 10; g++) {
      two.push(c(g * 1000, true, 300));
      two.push(c(g * 1000 + 500, false, 300));
    }
    expect(two.gopCount).toBe(2);
    expect(two.slice(0)[0]!.ts).toBe(8000);
    // one GOP larger than the limit stays (never empty)
    const big = new ReplayRing(1000, 100);
    big.push(c(0, true, 500));
    expect(big.gopCount).toBe(1);
    expect(big.bytes).toBe(500);
  });

  it('byte accounting survives dropping and clear()', () => {
    const r = new ReplayRing(2, 1e9);
    fill(r, 0, 10);
    const sum = r.slice(0).reduce((n, x) => n + x.bytes.length, 0);
    expect(r.bytes).toBe(sum);
    r.clear();
    expect(r.bytes).toBe(0);
    expect(r.latestTs).toBeNull();
    expect(r.slice(0)).toEqual([]);
  });
});

describe('replayBitrate', () => {
  it('uses the configured value, else 0.12 bits/pixel/frame with a floor', () => {
    expect(replayBitrate(960, 540, 20, 1_500_000)).toBe(1_500_000);
    expect(replayBitrate(960, 540, 20, 0)).toBe(Math.round(960 * 540 * 20 * 0.12));
    expect(replayBitrate(320, 180, 5, 0)).toBe(300_000);
  });
});
