import { describe, expect, it } from 'vitest';
import { RangeTracker } from '../src/shared/ranges';

const T = (maxBytes = 1_000_000) => new RangeTracker({ maxBytes });

describe('RangeTracker', () => {
  it('completes when the ranges cover [0, size) exactly, in any order, end first or last', () => {
    const t = T();
    expect(t.add(2, 200, 100)).toBe('ok');
    expect(t.add(0, 0, 100)).toBe('ok');
    expect(t.end(3, 300)).toBe('ok');
    expect(t.add(1, 100, 100)).toBe('done');
    expect(t.isComplete).toBe(true);
    expect(t.received).toBe(300);

    const u = T();
    u.add(0, 0, 50);
    u.add(1, 50, 50);
    expect(u.end(2, 100)).toBe('done');
  });
  it('rejects duplicates, overlaps (every kind), bad seq/offset/length', () => {
    const t = T();
    t.add(0, 100, 100);
    expect(t.add(0, 500, 10)).toBe('duplicate');
    expect(t.add(1, 150, 10)).toBe('overlap'); // inside
    expect(t.add(1, 50, 100)).toBe('overlap'); // overlaps the head
    expect(t.add(1, 150, 100)).toBe('overlap'); // overlaps the tail
    expect(t.add(1, 0, 300)).toBe('overlap'); // swallows
    expect(t.add(1, 200, 10)).toBe('ok'); // touching is fine
    expect(t.add(2, 90, 10)).toBe('ok');
    expect(t.add(-1, 0, 1)).toBe('bad_seq');
    expect(t.add(100000, 0, 1)).toBe('bad_seq');
    expect(t.add(1.5, 0, 1)).toBe('bad_seq');
    expect(t.add(5, -1, 1)).toBe('bad_offset');
    expect(t.add(5, 1.5, 1)).toBe('bad_offset');
    expect(t.add(5, 900, 0)).toBe('empty_piece');
    expect(t.add(5, 900, 262145)).toBe('piece_too_large');
  });
  it('rejects ranges above maxBytes, even tiny pieces at a far offset', () => {
    const t = T(1000);
    expect(t.add(0, 990, 11)).toBe('too_large');
    expect(t.add(0, 2000, 1)).toBe('too_large');
    expect(t.add(0, 990, 10)).toBe('ok');
    expect(t.end(1, 5000)).toBe('too_large');
  });
  it('a gap makes the totals disagree', () => {
    const t = T();
    t.add(0, 0, 100);
    t.add(1, 150, 100); // gap of 50
    expect(t.end(2, 250)).toBe('size_mismatch');
  });
  it('end validation', () => {
    const t = T();
    t.add(0, 0, 10);
    t.add(3, 10, 10);
    expect(t.end(3, 20)).toBe('bad_end'); // seq 3 >= pieces
    expect(T().end(0, 10)).toBe('bad_end');
    expect(T().end(1, 0)).toBe('bad_end');
    expect(T().end(5, 3)).toBe('bad_end');
    const u = T();
    u.add(0, 0, 100);
    expect(u.end(1, 50)).toBe('size_mismatch');
    const v = T();
    v.add(0, 200, 100);
    expect(v.end(1, 250)).toBe('size_mismatch'); // range ends past size
    const w = T();
    expect(w.end(1, 10)).toBe('ok');
    expect(w.end(1, 10)).toBe('bad_end'); // twice
    expect(w.add(1, 10, 1)).toBe('bad_seq'); // seq beyond pieces
    expect(w.add(0, 5, 10)).toBe('size_mismatch'); // would exceed the declared size
  });
  it('keeps only seq -> range metadata, not the bytes (count and size)', () => {
    const t = T();
    for (let i = 0; i < 1000; i++) t.add(i, i * 100, 100);
    expect(t.count).toBe(1000);
    expect(t.received).toBe(100000);
    expect(t.end(1000, 100000)).toBe('done');
  });
  it('constructor validates', () => {
    expect(() => new RangeTracker({ maxBytes: 0 })).toThrow(RangeError);
  });
});
