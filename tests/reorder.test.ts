import { describe, it, expect } from 'vitest';
import { ReorderBuffer } from '../src/shared/reorder';

const f = (seq: number, key = false) => ({ seq, key });
const seqs = (a: { seq: number }[]) => a.map((x) => x.seq);

describe('ReorderBuffer', () => {
  it('passes frames through in order', () => {
    const b = new ReorderBuffer<ReturnType<typeof f>>();
    const out: number[] = [];
    [f(0, true), f(1), f(2)].forEach((x, i) => {
      b.push(x, i);
      out.push(...seqs(b.pull(i)));
    });
    expect(out).toEqual([0, 1, 2]);
    expect(b.stats).toMatchObject({ emitted: 3, dropped: 0, late: 0, skips: 0 });
  });

  it('puts a swapped pair back in order without waiting for the window', () => {
    const b = new ReorderBuffer<ReturnType<typeof f>>();
    b.push(f(0, true), 0);
    expect(seqs(b.pull(0))).toEqual([0]);
    b.push(f(2), 5);
    expect(b.pull(5)).toEqual([]); // 1 is missing: hold 2
    b.push(f(1), 10);
    expect(seqs(b.pull(10))).toEqual([1, 2]);
  });

  it('a swap at the very start waits for the keyframe', () => {
    const b = new ReorderBuffer<ReturnType<typeof f>>();
    b.push(f(1), 0);
    expect(b.pull(0)).toEqual([]);
    expect(b.needsKey).toBe(true);
    b.push(f(0, true), 1);
    expect(seqs(b.pull(1))).toEqual([0, 1]);
    expect(b.needsKey).toBe(false);
  });

  it('a gap that does not fill in 300 ms skips to the next keyframe and drops what cannot be decoded', () => {
    const b = new ReorderBuffer<ReturnType<typeof f>>();
    b.push(f(0, true), 0);
    b.pull(0);
    b.push(f(2), 10);
    b.push(f(3), 20);
    b.push(f(4, true), 30);
    b.push(f(5), 40);
    expect(b.pull(100)).toEqual([]);
    expect(b.pull(309)).toEqual([]); // oldest waiting frame arrived at 10 -> not yet 300 ms
    expect(seqs(b.pull(310))).toEqual([4, 5]);
    expect(b.stats.skips).toBe(1);
    expect(b.stats.dropped).toBe(2); // 2 and 3
    // the missing frame turning up now is late
    b.push(f(1), 400);
    expect(b.pull(400)).toEqual([]);
    expect(b.stats.late).toBe(1);
  });

  it('a gap with no keyframe buffered drops everything and asks for a keyframe', () => {
    const b = new ReorderBuffer<ReturnType<typeof f>>();
    b.push(f(0, true), 0);
    b.pull(0);
    b.push(f(2), 10);
    b.push(f(3), 20);
    expect(b.pull(400)).toEqual([]);
    expect(b.needsKey).toBe(true);
    expect(b.stats.dropped).toBe(2);
    // deltas keep being ignored until a keyframe shows up, then decoding resumes there
    b.push(f(4), 500);
    expect(b.pull(500)).toEqual([]);
    b.push(f(6, true), 600);
    b.push(f(7), 601);
    expect(seqs(b.pull(601))).toEqual([6, 7]);
    expect(b.needsKey).toBe(false);
  });

  it('gives up on a gap early once 8 frames are queued behind it', () => {
    const b = new ReorderBuffer<ReturnType<typeof f>>();
    b.push(f(0, true), 0);
    b.pull(0);
    b.push(f(2, true), 1);
    for (let s = 3; s <= 8; s++) b.push(f(s), 2);
    expect(b.pull(3)).toEqual([]); // 7 frames queued: still waiting
    b.push(f(9), 4);
    expect(seqs(b.pull(4))).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(b.stats.skips).toBe(1);
  });

  it('ignores late and duplicate frames', () => {
    const b = new ReorderBuffer<ReturnType<typeof f>>();
    b.push(f(0, true), 0);
    b.push(f(1), 0);
    expect(seqs(b.pull(0))).toEqual([0, 1]);
    b.push(f(1), 5); // duplicate of a frame already emitted
    b.push(f(0, true), 5);
    expect(b.pull(5)).toEqual([]);
    expect(b.stats.late).toBe(2);
    b.push(f(3), 6);
    b.push(f(3), 7); // duplicate while queued
    expect(b.stats.late).toBe(3);
    expect(b.pending).toBe(1);
  });

  it('honours custom window and frame limits; reset starts over', () => {
    const b = new ReorderBuffer<ReturnType<typeof f>>(50, 3);
    b.push(f(0, true), 0);
    b.pull(0);
    b.push(f(2, true), 10);
    expect(b.pull(59)).toEqual([]);
    expect(seqs(b.pull(60))).toEqual([2]);
    b.reset();
    expect(b.needsKey).toBe(true);
    b.push(f(0, true), 100);
    expect(seqs(b.pull(100))).toEqual([0]);
  });
});
