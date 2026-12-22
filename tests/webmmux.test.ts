import { describe, it, expect } from 'vitest';
import { codecFamily, muxWebm, CLUSTER_MAX_MS } from '../src/shared/webmmux';
import type { MuxFrame } from '../src/shared/webmmux';
import { sniffMime } from '../src/shared/magic';
import { patchWebmDuration, readWebmDurationMs } from '../src/shared/webm';

// --- tiny EBML walker (independent of the muxer) ---
interface Node {
  id: number;
  start: number;
  dataStart: number;
  end: number;
  children?: Node[];
}
const MASTERS = new Set([0x18538067, 0x114d9b74, 0x4dbb, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0x1f43b675, 0x1c53bb6b, 0xbb, 0xb7, 0x1a45dfa3]);

function parse(b: Uint8Array, start = 0, end = b.length): Node[] {
  const out: Node[] = [];
  let p = start;
  while (p < end) {
    let idLen = 1;
    while (!(b[p]! & (0x80 >> (idLen - 1)))) idLen++;
    let id = 0;
    for (let i = 0; i < idLen; i++) id = id * 256 + b[p + i]!;
    let q = p + idLen;
    let sl = 1;
    while (!(b[q]! & (0x80 >> (sl - 1)))) sl++;
    let size = b[q]! & (0xff >> sl);
    for (let i = 1; i < sl; i++) size = size * 256 + b[q + i]!;
    const dataStart = q + sl;
    const n: Node = { id, start: p, dataStart, end: dataStart + size };
    expect(n.end).toBeLessThanOrEqual(end);
    if (MASTERS.has(id)) n.children = parse(b, dataStart, n.end);
    out.push(n);
    p = n.end;
  }
  return out;
}
const uint = (b: Uint8Array, n: Node) => {
  let v = 0;
  for (let i = n.dataStart; i < n.end; i++) v = v * 256 + b[i]!;
  return v;
};
const find = (nodes: Node[], id: number) => nodes.filter((n) => n.id === id);

const frame = (ts: number, key: boolean, size = 10): MuxFrame => ({ ts, key, data: new Uint8Array(size).fill(key ? 0xaa : 0xbb) });

function mux(frames: MuxFrame[], codec: 'vp8' | 'vp9' = 'vp8') {
  const bytes = muxWebm({ codec, width: 960, height: 540, frames });
  const top = parse(bytes);
  const seg = find(top, 0x18538067)[0]!;
  return { bytes, top, seg, kids: seg.children! };
}

describe('muxWebm', () => {
  const frames = [frame(1000, true), frame(1050, false), frame(1100, false), frame(2000, true), frame(2050, false)];

  it('sniffs as video/webm and has EBML header + one Segment of known size covering the file', () => {
    const { bytes, top, seg } = mux(frames);
    expect(sniffMime(bytes)).toBe('video/webm');
    expect(top.map((n) => n.id)).toEqual([0x1a45dfa3, 0x18538067]);
    expect(seg.end).toBe(bytes.length);
    const doc = find(top[0]!.children!, 0x4282)[0]!;
    expect(new TextDecoder().decode(bytes.subarray(doc.dataStart, doc.end))).toBe('webm');
  });

  it('writes Info with 1 ms timecode scale, duration and app names; the existing reader finds the duration', () => {
    const { bytes, kids } = mux(frames);
    const info = find(kids, 0x1549a966)[0]!;
    const scale = find(info.children!, 0x2ad7b1)[0]!;
    expect(uint(bytes, scale)).toBe(1_000_000);
    const app = find(info.children!, 0x5741)[0]!;
    expect(new TextDecoder().decode(bytes.subarray(app.dataStart, app.end))).toBe('fxshot');
    // last frame at 1050 ms, gap to the previous one 50 ms
    expect(readWebmDurationMs(bytes)).toBeCloseTo(1100, 6);
    // the server's duration patch keeps the file valid
    const p = patchWebmDuration(bytes, 1234)!;
    const out = new Uint8Array([...p.bytes, ...bytes.subarray(p.replaced)]);
    expect(readWebmDurationMs(out)).toBeCloseTo(1234, 6);
    expect(out.length).toBe(bytes.length);
    expect(sniffMime(out)).toBe('video/webm');
  });

  it('describes one video track with codec id and size (vp8 and vp9)', () => {
    for (const [c, id] of [['vp8', 'V_VP8'], ['vp9', 'V_VP9']] as const) {
      const { bytes, kids } = mux(frames, c);
      const entry = find(find(kids, 0x1654ae6b)[0]!.children!, 0xae)[0]!;
      const codec = find(entry.children!, 0x86)[0]!;
      expect(new TextDecoder().decode(bytes.subarray(codec.dataStart, codec.end))).toBe(id);
      const video = find(entry.children!, 0xe0)[0]!;
      expect(uint(bytes, find(video.children!, 0xb0)[0]!)).toBe(960);
      expect(uint(bytes, find(video.children!, 0xba)[0]!)).toBe(540);
      expect(uint(bytes, find(entry.children!, 0x83)[0]!)).toBe(1); // video
    }
  });

  it('starts a cluster at every keyframe, rebases time to 0, with relative timecodes and key flags', () => {
    const { bytes, kids } = mux(frames);
    const clusters = find(kids, 0x1f43b675);
    expect(clusters).toHaveLength(2);
    const tc = clusters.map((c) => uint(bytes, find(c.children!, 0xe7)[0]!));
    expect(tc).toEqual([0, 1000]);
    const blocks = clusters.map((c) => find(c.children!, 0xa3));
    expect(blocks.map((b) => b.length)).toEqual([3, 2]);
    const info = blocks.flat().map((n) => ({
      track: bytes[n.dataStart],
      rel: (bytes[n.dataStart + 1]! << 8) | bytes[n.dataStart + 2]!,
      flags: bytes[n.dataStart + 3],
      payload: n.end - n.dataStart - 4,
    }));
    expect(info.map((i) => i.rel)).toEqual([0, 50, 100, 0, 50]);
    expect(info.map((i) => i.flags)).toEqual([0x80, 0, 0, 0x80, 0]);
    expect(info.every((i) => i.track === 0x81 && i.payload === 10)).toBe(true);
    // frame bytes are copied verbatim
    expect(bytes[blocks[0]![0]!.dataStart + 4]).toBe(0xaa);
    expect(bytes[blocks[0]![1]!.dataStart + 4]).toBe(0xbb);
  });

  it('splits long GOPs into clusters of at most 5 s', () => {
    const f: MuxFrame[] = [frame(0, true)];
    for (let t = 1000; t <= 12000; t += 1000) f.push(frame(t, false));
    const { bytes, kids } = mux(f);
    const clusters = find(kids, 0x1f43b675);
    const tc = clusters.map((c) => uint(bytes, find(c.children!, 0xe7)[0]!));
    expect(tc).toEqual([0, 5000, 10000]);
    expect(CLUSTER_MAX_MS).toBe(5000);
    // relative timecodes stay small
    for (const c of clusters) for (const n of find(c.children!, 0xa3)) expect((bytes[n.dataStart + 1]! << 8) | bytes[n.dataStart + 2]!).toBeLessThan(5000);
  });

  it('writes one CuePoint per cluster pointing at the cluster offset inside the segment', () => {
    const { bytes, seg, kids } = mux(frames);
    const clusters = find(kids, 0x1f43b675);
    const cues = find(kids, 0x1c53bb6b)[0]!;
    const points = find(cues.children!, 0xbb);
    expect(points).toHaveLength(clusters.length);
    points.forEach((cp, i) => {
      expect(uint(bytes, find(cp.children!, 0xb3)[0]!)).toBe(i === 0 ? 0 : 1000);
      const pos = find(find(cp.children!, 0xb7)[0]!.children!, 0xf1)[0]!;
      expect(seg.dataStart + uint(bytes, pos)).toBe(clusters[i]!.start);
    });
    // Cues is the last element
    expect(cues.end).toBe(seg.end);
  });

  it('SeekHead points at Info, Tracks and Cues', () => {
    const { bytes, seg, kids } = mux(frames);
    const sh = find(kids, 0x114d9b74)[0]!;
    const seeks = find(sh.children!, 0x4dbb);
    const targets = seeks.map((s) => {
      const idEl = find(s.children!, 0x53ab)[0]!;
      let id = 0;
      for (let i = idEl.dataStart; i < idEl.end; i++) id = id * 256 + bytes[i]!;
      return [id, seg.dataStart + uint(bytes, find(s.children!, 0x53ac)[0]!)];
    });
    for (const [id, pos] of targets) {
      const n = kids.find((k) => k.id === id)!;
      expect(n.start).toBe(pos);
    }
    expect(targets.map((t) => t[0])).toEqual([0x1549a966, 0x1654ae6b, 0x1c53bb6b]);
  });

  it('single frame and explicit last-frame length', () => {
    const one = muxWebm({ codec: 'vp8', width: 2, height: 2, frames: [frame(5, true)], lastFrameMs: 40 });
    expect(readWebmDurationMs(one)).toBeCloseTo(40, 6);
    expect(readWebmDurationMs(muxWebm({ codec: 'vp8', width: 2, height: 2, frames: [frame(5, true)] }))).toBeCloseTo(33, 6);
  });

  it('rejects empty input, a leading delta frame and bad sizes', () => {
    expect(() => muxWebm({ codec: 'vp8', width: 2, height: 2, frames: [] })).toThrow();
    expect(() => muxWebm({ codec: 'vp8', width: 2, height: 2, frames: [frame(0, false)] })).toThrow();
    expect(() => muxWebm({ codec: 'vp8', width: 0, height: 2, frames: [frame(0, true)] })).toThrow();
  });
});

describe('codecFamily', () => {
  it('maps codec strings', () => {
    expect(codecFamily('vp8')).toBe('vp8');
    expect(codecFamily('vp09.00.10.08')).toBe('vp9');
    expect(codecFamily('VP9')).toBe('vp9');
    expect(codecFamily('avc1.42E01E')).toBeNull();
  });
});
