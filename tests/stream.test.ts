import { describe, it, expect } from 'vitest';
import { StreamAssembler } from '../src/shared/stream';
import { chooseVideoBitrate, streamBitrateCap } from '../src/shared/bitrate';

const b = (...n: number[]) => new Uint8Array(n);

describe('StreamAssembler', () => {
  it('in order', () => {
    const a = new StreamAssembler({ maxBytes: 100 });
    expect(a.add(0, b(1, 2))).toBe('ok');
    expect(a.add(1, b(3))).toBe('ok');
    expect(a.end(2, 3)).toBe('done');
    expect([...a.result()]).toEqual([1, 2, 3]);
  });
  it('out of order, result is in seq order', () => {
    const a = new StreamAssembler({ maxBytes: 100 });
    expect(a.add(2, b(5, 6))).toBe('ok');
    expect(a.add(0, b(1))).toBe('ok');
    expect(a.end(3, 6)).toBe("ok");
    expect(a.isComplete).toBe(false);
    expect(a.add(1, b(2, 3, 4))).toBe('done');
    expect([...a.result()]).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('end before pieces', () => {
    const a = new StreamAssembler({ maxBytes: 100 });
    expect(a.end(2, 3)).toBe('ok');
    expect(a.add(1, b(9))).toBe('ok');
    expect(a.add(0, b(7, 8))).toBe('done');
    expect([...a.result()]).toEqual([7, 8, 9]);
  });
  it('end after all pieces completes', () => {
    const a = new StreamAssembler({ maxBytes: 100 });
    a.add(0, b(1));
    a.add(1, b(2));
    expect(a.end(2, 2)).toBe('done');
  });
  it('duplicate seq', () => {
    const a = new StreamAssembler({ maxBytes: 100 });
    a.add(0, b(1));
    expect(a.add(0, b(1))).toBe('duplicate');
  });
  it('seq bounds', () => {
    const a = new StreamAssembler({ maxBytes: 100 });
    expect(a.add(100000, b(1))).toBe('bad_seq');
    expect(a.add(99999, b(1))).toBe('ok');
    expect(a.add(-1, b(1))).toBe('bad_seq');
    expect(a.add(1.5, b(1))).toBe('bad_seq');
    expect(a.add(NaN, b(1))).toBe('bad_seq');
  });
  it('seq beyond declared end / end below a received seq', () => {
    const a = new StreamAssembler({ maxBytes: 100 });
    a.end(2, 2);
    expect(a.add(2, b(1))).toBe('bad_seq');
    const c = new StreamAssembler({ maxBytes: 100 });
    c.add(5, b(1));
    expect(c.end(3, 3)).toBe('bad_end');
  });
  it('oversize and empty pieces', () => {
    const a = new StreamAssembler({ maxBytes: 10_000_000 });
    expect(a.add(0, new Uint8Array(262145))).toBe('piece_too_large');
    expect(a.add(0, new Uint8Array(262144))).toBe('ok');
    expect(a.add(1, new Uint8Array(0))).toBe('empty_piece');
  });
  it('running total over maxBytes', () => {
    const a = new StreamAssembler({ maxBytes: 5 });
    expect(a.add(0, b(1, 2, 3))).toBe('ok');
    expect(a.add(1, b(1, 2, 3))).toBe('too_large');
  });
  it('declared size over maxBytes', () => {
    const a = new StreamAssembler({ maxBytes: 5 });
    expect(a.end(1, 6)).toBe('too_large');
  });
  it('size mismatch at completion and bad end args', () => {
    const a = new StreamAssembler({ maxBytes: 100 });
    a.add(0, b(1, 2));
    expect(a.end(1, 5)).toBe('size_mismatch');
    const c = new StreamAssembler({ maxBytes: 100 });
    c.end(2, 5);
    c.add(0, b(1, 2));
    expect(c.add(1, b(1))).toBe('size_mismatch');
    const d = new StreamAssembler({ maxBytes: 100 });
    expect(d.end(0, 5)).toBe('bad_end');
    expect(d.end(2, 1)).toBe('bad_end');
    expect(d.end(1.5, 5)).toBe('bad_end');
    expect(d.end(2, 4)).toBe('ok');
    expect(d.end(2, 4)).toBe('bad_end');
  });
  it('result throws while incomplete', () => {
    const a = new StreamAssembler({ maxBytes: 100 });
    a.add(0, b(1));
    expect(() => a.result()).toThrow();
  });
});

describe('streamBitrateCap / chooseVideoBitrate', () => {
  it('10 s clip: cap far above any quality bitrate; 300 s at 1 MiB/s is about 8.3 Mbit/s', () => {
    expect(streamBitrateCap(1_048_576, 10)).toBe(Math.floor(8 * 1_048_576 * 4 * 0.9));
    expect(streamBitrateCap(1_048_576, 10)).toBeGreaterThan(30_000_000);
    expect(streamBitrateCap(1_048_576, 300)).toBe(Math.floor(((8 * 1_048_576 * 330) / 300) * 0.9));
    expect(streamBitrateCap(1_048_576, 300) / 1_048_576).toBeCloseTo(7.9, 1);
  });
  it('degenerate input', () => {
    expect(streamBitrateCap(0, 10)).toBe(0);
    expect(streamBitrateCap(1000, 0)).toBe(0);
  });
  it('chooseVideoBitrate takes the minimum of quality, budget and cap', () => {
    // short clip: quality wins
    expect(chooseVideoBitrate({ quality: 8_000_000, maxBytes: 50_000_000, durationSec: 10, latentBps: 1_048_576 })).toBe(8_000_000);
    // long clip: cap wins
    const cap = streamBitrateCap(1_048_576, 300);
    expect(chooseVideoBitrate({ quality: 20_000_000, maxBytes: 500_000_000, durationSec: 300, latentBps: 1_048_576 })).toBe(cap);
    // budget wins
    expect(chooseVideoBitrate({ quality: 20_000_000, maxBytes: 10_000_000, durationSec: 300, latentBps: 4_000_000 })).toBe(
      Math.floor(((10_000_000 * 8) / 300) * 0.85) < 500_000 ? 500_000 : Math.floor(((10_000_000 * 8) / 300) * 0.85),
    );
  });
  it('explicit bitrate replaces quality and budget but is still capped', () => {
    expect(chooseVideoBitrate({ explicit: 3_000_000, quality: 8e6, maxBytes: 1000, durationSec: 10, latentBps: 1_048_576 })).toBe(3_000_000);
    expect(chooseVideoBitrate({ explicit: 20_000_000, quality: 8e6, durationSec: 300, latentBps: 1_048_576 })).toBe(streamBitrateCap(1_048_576, 300));
  });
  it('no latentBps (buffered clip): no cap', () => {
    expect(chooseVideoBitrate({ quality: 8_000_000, durationSec: 300 })).toBe(8_000_000);
    expect(chooseVideoBitrate({ explicit: 9_000_000, quality: 1, durationSec: 300 })).toBe(9_000_000);
  });
});
