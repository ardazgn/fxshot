import { describe, it, expect } from 'vitest';
import { ChunkAssembler } from '../src/shared/chunks';

const u = (...n: number[]) => new Uint8Array(n);
const base = { total: 3, size: 6, maxBytes: 100, maxChunkBytes: 4 };

describe('ChunkAssembler', () => {
  it('assembles out-of-order in index order', () => {
    const a = new ChunkAssembler(base);
    expect(a.add(2, u(5, 6))).toBe('ok');
    expect(a.add(0, u(1, 2))).toBe('ok');
    expect(a.isComplete).toBe(false);
    expect(a.add(1, u(3, 4))).toBe('done');
    expect(a.isComplete).toBe(true);
    expect(a.received).toBe(6);
    expect(Array.from(a.result())).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('rejects bad index', () => {
    const a = new ChunkAssembler(base);
    expect(a.add(-1, u(1))).toBe('index_out_of_range');
    expect(a.add(3, u(1))).toBe('index_out_of_range');
    expect(a.add(1.5, u(1))).toBe('index_out_of_range');
    expect(a.add(NaN, u(1))).toBe('index_out_of_range');
  });
  it('rejects duplicates without changing state', () => {
    const a = new ChunkAssembler(base);
    a.add(0, u(1, 2));
    expect(a.add(0, u(9, 9))).toBe('duplicate');
    expect(a.received).toBe(2);
  });
  it('rejects oversize chunk and empty chunk', () => {
    const a = new ChunkAssembler(base);
    expect(a.add(0, u(1, 2, 3, 4, 5))).toBe('chunk_too_large');
    expect(a.add(0, u())).toBe('empty_chunk');
    expect(a.received).toBe(0);
  });
  it('rejects running total over size', () => {
    const a = new ChunkAssembler({ total: 2, size: 5, maxBytes: 100, maxChunkBytes: 4 });
    a.add(0, u(1, 2, 3, 4));
    expect(a.add(1, u(5, 6))).toBe('size_exceeded');
    expect(a.received).toBe(4);
    expect(a.add(1, u(5))).toBe('done');
  });
  it('rejects running total over maxBytes', () => {
    const a = new ChunkAssembler({ total: 3, size: 6, maxBytes: 6, maxChunkBytes: 4 });
    a.add(0, u(1, 2, 3, 4));
    expect(a.add(1, u(5, 6, 7))).toBe('too_large');
  });
  it('size mismatch when complete but short', () => {
    const a = new ChunkAssembler({ total: 2, size: 6, maxBytes: 100, maxChunkBytes: 4 });
    a.add(0, u(1, 2));
    expect(a.add(1, u(3))).toBe('size_mismatch');
  });
  it('result throws if incomplete', () => {
    expect(() => new ChunkAssembler(base).result()).toThrow();
  });
  it('validates params', () => {
    expect(ChunkAssembler.validate(base)).toBeNull();
    expect(() => new ChunkAssembler({ ...base, total: 0 })).toThrow();
    expect(() => new ChunkAssembler({ ...base, total: 1.5 })).toThrow();
    expect(() => new ChunkAssembler({ ...base, size: 0 })).toThrow();
    expect(() => new ChunkAssembler({ ...base, size: 1000 })).toThrow();
    expect(() => new ChunkAssembler({ ...base, total: 10 })).toThrow();
    expect(() => new ChunkAssembler({ ...base, maxChunkBytes: 0 })).toThrow();
  });
  it('single chunk', () => {
    const a = new ChunkAssembler({ total: 1, size: 2, maxBytes: 10, maxChunkBytes: 10 });
    expect(a.add(0, u(7, 8))).toBe('done');
    expect(Array.from(a.result())).toEqual([7, 8]);
  });
});
