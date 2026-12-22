import { describe, expect, it } from 'vitest';
import { ABR_RULES, AbrController, VOTE_FRESH_MS, aggregateBitrate } from '../src/shared/abr';
import type { AbrInput } from '../src/shared/abr';

const MIN = 150_000;
const MAX = 900_000;

/** A fake clock that feeds one-second steps. `delay` is the queueing delay (ms) of each frame of the step. */
function rig(opts: { initial?: number } = {}) {
  const c = new AbrController({ min: MIN, max: MAX, initial: opts.initial });
  let now = 100_000;
  const base = 5_000; // arbitrary clock offset: only the excess over the minimum counts
  const step = (over: Partial<AbrInput> & { delay?: number; n?: number } = {}): number | null => {
    now += 1000;
    const n = over.n ?? 15;
    const delay = over.delay ?? 0;
    return c.step({ now, frames: over.frames ?? n, skips: over.skips ?? 0, drifts: over.drifts ?? Array.from({ length: n }, () => base + delay) });
  };
  return { c, step, now: () => now, advance: (ms: number) => void (now += ms) };
}

describe('AbrController', () => {
  it('starts at max (or the given start) and holds while the path is fine', () => {
    expect(rig().c.target).toBe(MAX);
    expect(rig({ initial: 400_000 }).c.target).toBe(400_000);
    const r = rig();
    for (let i = 0; i < 20; i++) expect(r.step()).toBeNull();
    expect(r.c.target).toBe(MAX);
  });

  it('drops to 0.7x when the p50 queueing delay is above 700 ms', () => {
    const r = rig();
    r.step(); // establishes the minimum drift
    // the p50 covers the last 2 s: one bad second among a good one is only the midpoint (450 ms)
    expect(r.step({ delay: 900 })).toBeNull();
    expect(r.step({ delay: 900 })).toBe(Math.round(MAX * 0.7));
    expect(r.c.target).toBe(630_000);
  });

  it('does not react to delay at exactly 700 ms, nor to a single slow frame (p50)', () => {
    const r = rig();
    r.step();
    expect(r.step({ delay: 700 })).toBeNull();
    const r2 = rig();
    r2.step();
    expect(r2.step({ drifts: [5000, 5000, 5000, 5000, 9000] })).toBeNull();
  });

  it('any gap skip drops the target, even with low delay', () => {
    const r = rig();
    r.step();
    expect(r.step({ skips: 1 })).toBe(630_000);
  });

  it('never goes below min and reports no change at the floor', () => {
    const r = rig({ initial: MIN + 10_000 });
    r.step();
    expect(r.step({ skips: 1 })).toBe(MIN);
    r.advance(5000);
    expect(r.step({ skips: 1 })).toBeNull();
    expect(r.c.target).toBe(MIN);
  });

  it('changes at most once per 2 s', () => {
    const r = rig();
    r.step();
    expect(r.step({ skips: 1 })).toBe(630_000); // t = 2 s
    expect(r.step({ skips: 1 })).toBeNull(); // 1 s later: too soon
    expect(r.step({ skips: 1 })).toBe(Math.round(630_000 * 0.7)); // 2 s after the change
  });

  it('raises by 1.15x only after 8 s of delay < 250 ms and no skips', () => {
    const r = rig({ initial: 500_000 });
    const results: (number | null)[] = [];
    for (let i = 0; i < 9; i++) results.push(r.step({ delay: 100 }));
    // first good second is t = 1 s; 8 s later (the 9th step) the target goes up
    expect(results.slice(0, 8)).toEqual(Array(8).fill(null));
    expect(results[8]).toBe(Math.round(500_000 * 1.15));
    // the hold starts again after a raise
    for (let i = 0; i < 7; i++) expect(r.step({ delay: 100 })).toBeNull();
    expect(r.step({ delay: 100 })).toBe(Math.round(575_000 * 1.15));
  });

  it('a bad second resets the good streak; mid-range delay holds without counting as good', () => {
    const r = rig({ initial: 500_000 });
    for (let i = 0; i < 6; i++) r.step({ delay: 100 });
    r.step({ delay: 1100 }); // 1000 ms over the best case; the 2 s p50 is 500 ms: hold (not bad, not good), streak broken
    const res: (number | null)[] = [];
    for (let i = 0; i < 10; i++) res.push(r.step({ delay: 100 }));
    // the 2 s window still holds the slow second for one more step (p50 500 is not "good"), then 8 s of good
    expect(res.slice(0, 9).every((x) => x === null)).toBe(true);
    expect(res[9]).not.toBeNull();
  });

  it('never exceeds max', () => {
    const r = rig({ initial: 880_000 });
    let last: number | null = null;
    for (let i = 0; i < 12; i++) last = r.step({ delay: 0 }) ?? last;
    expect(last).toBe(MAX);
    for (let i = 0; i < 30; i++) expect(r.step({ delay: 0 })).toBeNull();
  });

  it('seconds without frames are not good', () => {
    const r = rig({ initial: 500_000 });
    for (let i = 0; i < 20; i++) expect(r.step({ n: 0, frames: 0, drifts: [] })).toBeNull();
    expect(r.c.target).toBe(500_000);
  });

  it('the delay is relative to the smallest drift ever seen (the clocks are not synchronised)', () => {
    const r = rig();
    r.step({ drifts: [9000, 9000, 9000] }); // constant 9 s offset is not delay
    expect(r.step({ drifts: [9000, 9000, 9000] })).toBeNull();
    expect(r.c.delayP50(r.now())).toBe(0);
    expect(r.step({ drifts: [9900, 9900, 9900] })).toBeNull(); // 900 ms over base but p50 over 2 s still mixes in the 0s? no: only 2 steps
    expect(r.c.delayP50(r.now())).toBeGreaterThan(0);
  });

  it('the median uses only the last 2 seconds', () => {
    const r = rig();
    r.step({ drifts: [0, 0, 0] });
    r.step({ drifts: [3000, 3000, 3000] });
    // at the third step the first second has left the window: [3000..] and [0..] (excess 3000 and 3000)
    r.step({ drifts: [3000, 3000, 3000] });
    expect(r.c.delayP50(r.now())).toBe(3000);
  });

  it('keeps the vote fresh: refresh every 5 s while below max, never at max', () => {
    const r = rig();
    expect(r.c.refreshDue(r.now())).toBe(false);
    r.step();
    r.step({ skips: 1 });
    expect(r.c.refreshDue(r.now())).toBe(true);
    r.c.markSent(r.now());
    r.advance(4999);
    expect(r.c.refreshDue(r.now())).toBe(false);
    r.advance(1);
    expect(r.c.refreshDue(r.now())).toBe(true);
    expect(ABR_RULES.refreshMs).toBeLessThan(VOTE_FRESH_MS);
  });
});

describe('aggregateBitrate', () => {
  const o = { min: 150_000, max: 900_000 };
  it('takes the minimum over fresh votes and clamps to [min, max]', () => {
    expect(aggregateBitrate([{ bitrate: 700_000, at: 1000 }, { bitrate: 400_000, at: 2000 }], 3000, o)).toBe(400_000);
    expect(aggregateBitrate([{ bitrate: 10_000, at: 1000 }], 2000, o)).toBe(150_000);
    expect(aggregateBitrate([{ bitrate: 5_000_000, at: 1000 }], 2000, o)).toBe(900_000);
  });
  it('drops votes older than 10 s (the boundary is still fresh)', () => {
    const votes = [{ bitrate: 300_000, at: 0 }, { bitrate: 800_000, at: 9000 }];
    expect(aggregateBitrate(votes, 10_000, o)).toBe(300_000);
    expect(aggregateBitrate(votes, 10_001, o)).toBe(800_000);
    expect(aggregateBitrate(votes, 19_001, o)).toBe(900_000); // nobody fresh: the ceiling
  });
  it('without votes the session runs at max; non-finite votes are ignored', () => {
    expect(aggregateBitrate([], 0, o)).toBe(900_000);
    expect(aggregateBitrate([{ bitrate: NaN, at: 0 }], 0, o)).toBe(900_000);
    expect(aggregateBitrate(new Set([{ bitrate: 500_000, at: 0 }]), 0, { ...o, freshMs: 50 })).toBe(500_000);
  });
});
