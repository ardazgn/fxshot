import { describe, it, expect } from 'vitest';
import { patchWebmDuration, readWebmDurationMs } from '../src/shared/webm';

function vint(n: number, len = 1): number[] {
  const out = new Array(len).fill(0);
  let v = n;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (len - 1);
  return out;
}
const UNKNOWN8 = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
function el(id: number[], data: number[], sizeLen = 1): number[] {
  return [...id, ...vint(data.length, sizeLen), ...data];
}
const u = (n: number, len: number) => Array.from({ length: len }, (_, i) => Math.floor(n / Math.pow(256, len - 1 - i)) % 256);

function f64(v: number): number[] {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return [...b];
}

function build(opts: { seek?: boolean; duration?: number; knownSegment?: boolean; scale?: number }) {
  const ebml = el([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]);
  const infoChildren = [
    ...el([0x2a, 0xd7, 0xb1], u(opts.scale ?? 1_000_000, 4)),
    ...el([0x4d, 0x80], [0x61, 0x62]),
    ...(opts.duration !== undefined ? el([0x44, 0x89], f64(opts.duration)) : []),
  ];
  const info = el([0x15, 0x49, 0xa9, 0x66], infoChildren, 2);
  const seekhead = opts.seek ? el([0x11, 0x4d, 0x9b, 0x74], new Array(40).fill(0x55)) : [];
  const tracks = el([0x16, 0x54, 0xae, 0x6b], [1, 2, 3, 4]);
  const cluster = [0x1f, 0x43, 0xb6, 0x75, ...UNKNOWN8, 0xe7, 0x81, 0x00, 0xa3, 0x84, 9, 9, 9, 9];
  const segBody = [...seekhead, ...info, ...tracks];
  const segHeader = opts.knownSegment
    ? [0x18, 0x53, 0x80, 0x67, ...vint(segBody.length + cluster.length, 8)]
    : [0x18, 0x53, 0x80, 0x67, ...UNKNOWN8];
  return { bytes: new Uint8Array([...ebml, ...segHeader, ...segBody, ...cluster]), clusterLen: cluster.length };
}

describe('patchWebmDuration', () => {
  it('adds a Duration to an unknown-size segment and keeps the cluster untouched', () => {
    const { bytes, clusterLen } = build({});
    expect(readWebmDurationMs(bytes)).toBeNull();
    const p = patchWebmDuration(bytes, 5230)!;
    expect(p).not.toBeNull();
    expect(p.bytes.length).toBe(p.replaced + 11);
    const out = new Uint8Array([...p.bytes, ...bytes.subarray(p.replaced)]);
    expect(readWebmDurationMs(out)).toBeCloseTo(5230, 6);
    expect(out.length).toBe(bytes.length + 11);
    expect([...out.subarray(out.length - clusterLen)]).toEqual([...bytes.subarray(bytes.length - clusterLen)]);
  });
  it('honours a non-default TimecodeScale', () => {
    const { bytes } = build({ scale: 1000 });
    const p = patchWebmDuration(bytes, 2000)!;
    const out = new Uint8Array([...p.bytes, ...bytes.subarray(p.replaced)]);
    expect(readWebmDurationMs(out)).toBeCloseTo(2000, 6);
  });
  it('updates a known segment size', () => {
    const { bytes } = build({ knownSegment: true });
    const p = patchWebmDuration(bytes, 1000)!;
    const out = new Uint8Array([...p.bytes, ...bytes.subarray(p.replaced)]);
    // find segment header
    const at = out.findIndex((_, i) => out[i] === 0x18 && out[i + 1] === 0x53 && out[i + 2] === 0x80 && out[i + 3] === 0x67);
    let size = 0;
    for (let i = 1; i < 8; i++) size = size * 256 + out[at + 4 + i]!;
    expect(at + 4 + 8 + size).toBe(out.length);
  });
  it('voids a stale SeekHead with the same length', () => {
    const { bytes } = build({ seek: true });
    const p = patchWebmDuration(bytes, 1000)!;
    const out = new Uint8Array([...p.bytes, ...bytes.subarray(p.replaced)]);
    expect(out.findIndex((_, i) => out[i] === 0x11 && out[i + 1] === 0x4d && out[i + 2] === 0x9b && out[i + 3] === 0x74)).toBe(-1);
    expect(readWebmDurationMs(out)).toBeCloseTo(1000, 6);
  });
  it('overwrites an existing duration in place', () => {
    const { bytes } = build({ duration: 0 });
    const p = patchWebmDuration(bytes, 7000)!;
    expect(p.bytes.length).toBe(p.replaced);
    const out = new Uint8Array([...p.bytes, ...bytes.subarray(p.replaced)]);
    expect(readWebmDurationMs(out)).toBeCloseTo(7000, 6);
  });
  it('returns null for junk, truncated heads and bad durations', () => {
    expect(patchWebmDuration(new Uint8Array([1, 2, 3, 4, 5]), 1000)).toBeNull();
    expect(patchWebmDuration(new Uint8Array(0), 1000)).toBeNull();
    const { bytes } = build({});
    expect(patchWebmDuration(bytes.subarray(0, 30), 1000)).toBeNull();
    expect(patchWebmDuration(bytes, 0)).toBeNull();
    expect(patchWebmDuration(bytes, NaN)).toBeNull();
  });
});
