import { describe, it, expect } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import { PNG, flush, makeHarness, waitFor } from './server-harness';
import { handleStreamEnd, handleStreamPiece } from '../src/server/http';
import { cleanTmp } from '../src/server/capturefile';
import { autoClipBudget } from '../src/server/requests';
import type { CaptureResult } from '../src/server/requests';
import type { ErrorCode } from '../src/shared/errors';
import { createHash } from 'node:crypto';
import { readWebmDurationMs } from '../src/shared/webm';

// --- minimal WebM (EBML header, unknown-size Segment, Info without Duration, Tracks, one Cluster) ---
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
const el = (id: number[], data: number[], sizeLen = 1) => [...id, ...vint(data.length, sizeLen), ...data];
const UNKNOWN8 = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
function webm(payload = 3000): Uint8Array {
  const ebml = el([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]);
  const info = el([0x15, 0x49, 0xa9, 0x66], [...el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40, 0x00].slice(0, 4)), ...el([0x4d, 0x80], [0x61, 0x62])], 2);
  const tracks = el([0x16, 0x54, 0xae, 0x6b], [1, 2, 3, 4]);
  const cluster = [0x1f, 0x43, 0xb6, 0x75, ...UNKNOWN8, 0xe7, 0x81, 0x00];
  const body = new Array(payload).fill(0).map((_, i) => (i * 7) & 0xff);
  return new Uint8Array([...ebml, 0x18, 0x53, 0x80, 0x67, ...UNKNOWN8, ...info, ...tracks, ...cluster, ...body]);
}
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
interface Piece {
  seq: number;
  offset: number;
  data: Uint8Array;
}
function split(data: Uint8Array, size: number): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < data.length; i += size) out.push({ seq: out.length, offset: i, data: data.subarray(i, i + size) });
  return out;
}
const META = { width: 1280, height: 720, durationMs: 5230, blank: false, placeholder: false, hash: 'abcdef12' };

type Res = { err: ErrorCode | null | undefined; result?: CaptureResult; called: number };
function clip(h: ReturnType<typeof makeHarness>, player: string | number = 1, extra: Record<string, unknown> = {}, kind: 'video' | 'replay' = 'video') {
  const out: Res = { err: undefined, called: 0 };
  h.manager.request({ player, kind, ...extra }, (err, result) => {
    out.err = err;
    out.result = result;
    out.called++;
  });
  const sent = h.sent[h.sent.length - 1]!;
  return { out, token: sent.payload.upload.token, payload: sent.payload };
}
const put = (h: ReturnType<typeof makeHarness>, token: string, p: Piece, player = '1') => h.manager.acceptPiece(token, player, p.seq, p.offset, p.data);
const partFiles = async (h: ReturnType<typeof makeHarness>) => (await fsp.readdir(h.tmpDir).catch(() => [] as string[])).filter((n) => n.endsWith('.part') || n.endsWith('.fin'));

describe('RequestManager stream flow (offsets, written to disk)', () => {
  it('payload.upload.stream is true for video and replay, false for image', () => {
    const h = makeHarness({}, { replay: { enabled: true } });
    h.manager.request({ player: 1, kind: 'image' }, () => {});
    expect(h.sent[0]!.payload.upload.stream).toBe(false);
    h.manager.request({ player: 2, kind: 'video' }, () => {});
    expect(h.sent[1]!.payload.upload.stream).toBe(true);
    h.manager.request({ player: 3, kind: 'replay' }, () => {});
    expect(h.sent[2]!.payload.upload.stream).toBe(true);
  });

  it('out of order pieces, end last: written at their offsets, duration patched in the file, delivered', async () => {
    const h = makeHarness();
    const { out, token } = clip(h);
    const data = webm();
    const pieces = split(data, 700);
    expect(readWebmDurationMs(data)).toBeNull();
    for (const p of [...pieces].reverse()) expect(put(h, token, p)).toBe(true);
    expect(out.called).toBe(0);
    expect(h.manager.endStream(token, '1', pieces.length, data.length, 'video/webm', META)).toBe(true);
    await waitFor(() => out.called > 0);
    expect(out.err).toBeNull();
    expect(h.delivered).toHaveLength(1);
    const { cap, fileBytes } = h.delivered[0]!;
    expect(cap.mime).toBe('video/webm');
    expect(cap.durationMs).toBe(5230);
    expect(cap.width).toBe(1280);
    expect(cap.bytes).toBeUndefined();
    expect(cap.path).toMatch(/\.part$/);
    expect(readWebmDurationMs(fileBytes!)).toBeCloseTo(5230, 3);
    expect(cap.size).toBe(fileBytes!.length);
    expect(fileBytes!.length).toBeGreaterThan(data.length); // Duration element was added
    expect(cap.sha256).toBe(createHash('sha256').update(fileBytes!).digest('hex'));
    // the tail after the head is byte-identical to what was sent
    expect(Buffer.from(fileBytes!.subarray(fileBytes!.length - 1000)).equals(Buffer.from(data.subarray(data.length - 1000)))).toBe(true);
    expect(h.manager.peek(token)).toBeUndefined();
    expect(h.captured).toHaveLength(1);
    expect(h.captured[0]).toMatchObject({ sha256: cap.sha256, source: 'export' });
    expect(await partFiles(h)).toEqual([]); // nothing moved it to disk, so the temp file is gone
  });

  it('end first, pieces afterwards (last piece completes it)', async () => {
    const h = makeHarness();
    const { out, token } = clip(h);
    const data = webm();
    const pieces = split(data, 1000);
    expect(h.manager.endStream(token, '1', pieces.length, data.length, 'video/webm', META)).toBe(true);
    for (const i of [2, 0, 3, 1]) if (pieces[i]) put(h, token, pieces[i]!);
    for (let i = 4; i < pieces.length; i++) put(h, token, pieces[i]!);
    await waitFor(() => out.called > 0);
    expect(out.err).toBeNull();
    expect(h.delivered).toHaveLength(1);
  });

  it('without durationMs the bytes stay untouched', async () => {
    const h = makeHarness();
    const { out, token } = clip(h);
    const data = webm(100);
    put(h, token, { seq: 0, offset: 0, data });
    h.manager.endStream(token, '1', 1, data.length, 'video/webm', { ...META, durationMs: undefined });
    await waitFor(() => out.called > 0);
    expect([...h.delivered[0]!.fileBytes!]).toEqual([...data]);
  });

  it('a failed duration patch keeps the bytes (junk after a webm magic)', async () => {
    const h = makeHarness();
    const { out, token } = clip(h);
    const junk = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5]);
    put(h, token, { seq: 0, offset: 0, data: junk });
    h.manager.endStream(token, '1', 1, junk.length, 'video/webm', META);
    await waitFor(() => out.called > 0);
    expect([...h.delivered[0]!.fileBytes!]).toEqual([...junk]);
  });

  it('keeps meta thumb and codec for the recorder', async () => {
    const h = makeHarness();
    const { out, token } = clip(h);
    const data = webm(60);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
    put(h, token, { seq: 0, offset: 0, data });
    h.manager.endStream(token, '1', 1, data.length, 'video/webm', { ...META, thumb: jpg, codec: 'VP9' });
    await waitFor(() => out.called > 0);
    expect([...h.delivered[0]!.cap.thumb!]).toEqual([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  });

  it('wrong owner is ignored and does not abort', () => {
    const h = makeHarness();
    const { out, token } = clip(h);
    expect(h.manager.acceptPiece(token, '2', 0, 0, webm(10))).toBe(false);
    expect(h.manager.endStream(token, '2', 1, 5, 'video/webm', META)).toBe(false);
    expect(out.called).toBe(0);
    expect(h.manager.peek(token)).toBeDefined();
  });

  it('size overrun (offset + length above maxBytes) aborts with too_large', () => {
    const h = makeHarness({}, { maxVideoBytes: 65536 });
    const { out, token } = clip(h);
    const piece = webm(40000);
    expect(h.manager.acceptPiece(token, '1', 0, 0, piece)).toBe(true);
    expect(h.manager.acceptPiece(token, '1', 1, 40004, piece)).toBe(false);
    expect(out).toMatchObject({ err: 'too_large', called: 1 });
    expect(h.manager.peek(token)).toBeUndefined();
  });

  it('a far offset beyond maxBytes is too_large even for a small piece', () => {
    const h = makeHarness({}, { maxVideoBytes: 65536 });
    const { out, token } = clip(h);
    expect(h.manager.acceptPiece(token, '1', 0, 70000, webm(10))).toBe(false);
    expect(out.err).toBe('too_large');
  });

  it('errors abort with bad_request: duplicate, overlap, gap/size mismatch, wrong mime, image bytes, negative offset, pieces for an image request', async () => {
    const data = webm(100);
    const whole: Piece = { seq: 0, offset: 0, data };
    let h = makeHarness();
    let c = clip(h);
    put(h, c.token, whole);
    put(h, c.token, whole);
    expect(c.out.err).toBe('bad_request');

    h = makeHarness();
    c = clip(h);
    put(h, c.token, whole);
    put(h, c.token, { seq: 1, offset: 50, data: webm(20) }); // overlaps
    expect(c.out.err).toBe('bad_request');

    h = makeHarness();
    c = clip(h);
    put(h, c.token, whole);
    h.manager.endStream(c.token, '1', 1, data.length + 1, 'video/webm', META);
    expect(c.out.err).toBe('bad_request');

    h = makeHarness();
    c = clip(h);
    put(h, c.token, { seq: 0, offset: 0, data });
    put(h, c.token, { seq: 1, offset: data.length + 10, data: webm(8) }); // leaves a gap of 10 bytes
    h.manager.endStream(c.token, '1', 2, data.length + 10 + 12, 'video/webm', META);
    expect(c.out.err).toBe('bad_request'); // 112 + 12 bytes arrived, 134 declared

    h = makeHarness();
    c = clip(h);
    put(h, c.token, whole);
    h.manager.endStream(c.token, '1', 1, data.length, 'image/png', META);
    expect(c.out.err).toBe('bad_request');

    h = makeHarness();
    c = clip(h);
    const png = PNG(50);
    put(h, c.token, { seq: 0, offset: 0, data: png });
    h.manager.endStream(c.token, '1', 1, png.length, 'video/webm', META);
    await waitFor(() => c.out.called > 0);
    expect(c.out.err).toBe('bad_request'); // claims webm, bytes are a PNG
    expect(await partFiles(h)).toEqual([]);

    h = makeHarness();
    c = clip(h);
    expect(put(h, c.token, { seq: 0, offset: -1, data })).toBe(false);
    expect(c.out.err).toBe('bad_request');

    h = makeHarness();
    const o: Res = { err: undefined, called: 0 };
    h.manager.request({ player: 1, kind: 'image' }, (e) => {
      o.err = e;
      o.called++;
    });
    h.manager.acceptPiece(h.sent[0]!.payload.upload.token, '1', 0, 0, data);
    expect(o.err).toBe('bad_request');
  });

  it('piece larger than 262144 bytes and seq >= 100000 abort', () => {
    let h = makeHarness();
    let c = clip(h);
    expect(h.manager.acceptPiece(c.token, '1', 0, 0, new Uint8Array(262145))).toBe(false);
    expect(c.out.err).toBe('bad_request');
    h = makeHarness();
    c = clip(h);
    expect(h.manager.acceptPiece(c.token, '1', 100000, 0, webm(5))).toBe(false);
    expect(c.out.err).toBe('bad_request');
  });

  it('abort (timeout, player drop, client fail) deletes the part file', async () => {
    const h = makeHarness();
    const c = clip(h, 1, {});
    put(h, c.token, { seq: 0, offset: 0, data: webm(100) });
    await new Promise((r) => setTimeout(r, 40));
    expect(await partFiles(h)).toEqual([`${c.payload.id}.part`]);
    h.manager.playerDropped('1');
    expect(c.out.err).toBe('player_dropped');
    await new Promise((r) => setTimeout(r, 60));
    expect(await partFiles(h)).toEqual([]);

    const c2 = clip(h, 2, {});
    put(h, c2.token, { seq: 0, offset: 0, data: webm(100) }, '2');
    await new Promise((r) => setTimeout(r, 40));
    h.advance(20_000 + 10_000 + 40_000 + 1);
    expect(c2.out.err).toBe('timeout');
    await new Promise((r) => setTimeout(r, 60));
    expect(await partFiles(h)).toEqual([]);
  });

  it('startup cleanup removes leftover .part files', async () => {
    const h = makeHarness();
    await fsp.mkdir(h.tmpDir, { recursive: true });
    await fsp.writeFile(nodePath.join(h.tmpDir, 'old.part'), 'x');
    await fsp.writeFile(nodePath.join(h.tmpDir, 'old.part.fin'), 'x');
    await fsp.writeFile(nodePath.join(h.tmpDir, 'keep.txt'), 'x');
    expect(await cleanTmp(h.tmpDir)).toBe(2);
    expect(await fsp.readdir(h.tmpDir)).toEqual(['keep.txt']);
  });

  it('stream cannot be completed twice (token spent)', async () => {
    const h = makeHarness();
    const { token, out } = clip(h);
    const data = webm(50);
    put(h, token, { seq: 0, offset: 0, data });
    h.manager.endStream(token, '1', 1, data.length, 'video/webm', META);
    expect(h.manager.acceptPiece(token, '1', 1, data.length, data)).toBe(false);
    await waitFor(() => out.called > 0);
    expect(h.delivered).toHaveLength(1);
  });

  it('the result path is the one the disk target reported', async () => {
    const h = makeHarness();
    const dest = nodePath.join(h.tmpDir, '..', 'final.webm');
    const movedTo = dest;
    h.deliverResults = (_cap, t) => t.map((x) => ({ ok: true, target: x, path: dest }));
    const { token, out } = clip(h);
    const data = webm(60);
    put(h, token, { seq: 0, offset: 0, data });
    h.manager.endStream(token, '1', 1, data.length, 'video/webm', { ...META, durationMs: undefined });
    await waitFor(() => out.called > 0);
    expect(out.result!.path).toBe(movedTo);
  });
});

describe('replay requests', () => {
  it('replay_off without contacting the client when replay is disabled (default)', () => {
    const h = makeHarness();
    const out: Res = { err: undefined, called: 0 };
    h.manager.request({ player: 1, kind: 'replay' }, (err) => {
      out.err = err;
      out.called++;
    });
    expect(out).toMatchObject({ err: 'replay_off', called: 1 });
    expect(h.sent).toHaveLength(0);
  });

  it('payload kind replay, options clamped to replay.seconds / maxAfterSeconds, stream, maxBytes', () => {
    const h = makeHarness({}, { replay: { enabled: true, seconds: 30, maxAfterSeconds: 10 } });
    const c = clip(h, 1, { options: { before: 999, after: 99 }, targets: ['reports'] }, 'replay');
    expect(c.payload.kind).toBe('replay');
    expect(c.payload.opts).toMatchObject({ before: 30, after: 10, maxBytes: 20971520 });
    expect(c.payload.upload).toMatchObject({ stream: true, maxBytes: h.config.maxVideoBytes });
    const c2 = clip(h, 2, { options: { before: 0, after: -5 } }, 'replay');
    expect(c2.payload.opts).toMatchObject({ before: 1, after: 0 });
    const c3 = clip(h, 3, {}, 'replay');
    expect(c3.payload.opts).toMatchObject({ before: 30, after: 0, maxBytes: h.config.maxVideoBytes });
  });

  it('TTL = timeout + after + 40 s', () => {
    const h = makeHarness({}, { replay: { enabled: true } });
    const c = clip(h, 1, { options: { before: 20, after: 5 } }, 'replay');
    h.advance(20_000 + 5_000 + 40_000 - 1);
    expect(c.out.called).toBe(0);
    h.advance(2);
    expect(c.out.err).toBe('timeout');
  });

  it('rate limited with clipsPerMinute', () => {
    const h = makeHarness({}, { replay: { enabled: true }, rateLimit: { clipsPerMinute: 1 } });
    const a = clip(h, 1, {}, 'replay');
    h.manager.abort(a.token, 'timeout');
    expect(clip(h, 1, {}, 'replay').out.err).toBe('rate_limited');
  });

  it('catalog source: replay requests from commands/exports are "replay", report stays "report"', async () => {
    const h = makeHarness({}, { replay: { enabled: true } });
    const c = clip(h, 1, { source: 'command', by: { id: 5, name: 'Admin' } }, 'replay');
    const data = webm(40);
    put(h, c.token, { seq: 0, offset: 0, data });
    h.manager.endStream(c.token, '1', 1, data.length, 'video/webm', { ...META, durationMs: undefined });
    await waitFor(() => c.out.called > 0);
    expect(h.captured[0]).toMatchObject({ kind: 'replay', source: 'replay' });
    const r = clip(h, 2, { source: 'report', flagged: true }, 'replay');
    put(h, r.token, { seq: 0, offset: 0, data }, '2');
    h.manager.endStream(r.token, '2', 1, data.length, 'video/webm', { ...META, durationMs: undefined });
    await waitFor(() => r.out.called > 0);
    expect(h.captured[1]).toMatchObject({ kind: 'replay', source: 'report' });
  });
});

describe('auto size budget', () => {
  const opt = (h: ReturnType<typeof makeHarness>, c: { payload: { opts: unknown } }) => (c.payload.opts as { maxBytes?: number }).maxBytes;

  it('disk -> maxVideoBytes', () => {
    const h = makeHarness();
    expect(opt(h, clip(h, 1, { targets: 'disk' }))).toBe(h.config.maxVideoBytes);
  });
  it('discord target -> its maxBytes; smallest of several wins', () => {
    const h = makeHarness();
    expect(opt(h, clip(h, 1, { targets: ['reports'] }))).toBe(20971520);
    const h2 = makeHarness();
    expect(opt(h2, clip(h2, 1, { targets: ['disk', 'reports', 'tiny'] }))).toBe(65536);
    const h3 = makeHarness();
    expect(opt(h3, clip(h3, 1, { targets: ['disk', 'reports'] }))).toBe(20971520);
  });
  it('explicit request maxBytes wins', () => {
    const h = makeHarness();
    expect(opt(h, clip(h, 1, { targets: ['reports'], options: { maxBytes: 5_000_000 } }))).toBe(5_000_000);
  });
  it('numeric defaultClip.maxBytes still applies', () => {
    const h = makeHarness({}, { defaultClip: { maxBytes: 7_000_000 } });
    expect(opt(h, clip(h, 1, { targets: ['reports'] }))).toBe(7_000_000);
  });
  it('autoClipBudget never exceeds maxVideoBytes', () => {
    const h = makeHarness({}, { maxVideoBytes: 1_000_000 });
    expect(autoClipBudget(h.config, ['reports'])).toBe(1_000_000);
    expect(autoClipBudget(h.config, ['callback', 'disk'])).toBe(1_000_000);
    expect(autoClipBudget(h.config, ['nope'])).toBe(1_000_000);
  });
});

describe('handleStreamPiece / handleStreamEnd validation', () => {
  function setup() {
    const h = makeHarness();
    const c = clip(h);
    return { h, ...c };
  }
  it('ignores bad tokens and non-owners without aborting', () => {
    const s = setup();
    expect(handleStreamPiece(s.h.manager, 1, ['nope', 0, 0, 'AAAA'])).toBe(false);
    expect(handleStreamPiece(s.h.manager, 2, [s.token, 0, 0, 'AAAA'])).toBe(false);
    expect(handleStreamEnd(s.h.manager, 2, [s.token, 1, 4, 'video/webm', META])).toBe(false);
    expect(handleStreamEnd(s.h.manager, 1, [42, 1, 4, 'video/webm', META])).toBe(false);
    expect(s.out.called).toBe(0);
    expect(s.h.manager.peek(s.token)).toBeDefined();
  });
  it('aborts the owner on malformed piece args', () => {
    for (const args of [
      (t: string) => [t, '0', 0, 'AAAA'],
      (t: string) => [t, 1.5, 0, 'AAAA'],
      (t: string) => [t, 0, '0', 'AAAA'],
      (t: string) => [t, 0, -4, 'AAAA'],
      (t: string) => [t, 0, 1.5, 'AAAA'],
      (t: string) => [t, 0, 0, 12],
      (t: string) => [t, 0, 0, ''],
      (t: string) => [t, 0, 0, 'A'.repeat(Math.ceil((262144 * 4) / 3) + 17)],
    ]) {
      const s = setup();
      expect(handleStreamPiece(s.h.manager, 1, args(s.token))).toBe(false);
      expect(s.out.err).toBe('bad_request');
    }
  });
  it('accepts a base64 piece at the size limit', () => {
    const s = setup();
    const full = new Uint8Array(262144);
    full.set([0x1a, 0x45, 0xdf, 0xa3]);
    const text = b64(full);
    expect(text.length).toBeLessThanOrEqual(Math.ceil((262144 * 4) / 3) + 16);
    expect(handleStreamPiece(s.h.manager, '1', [s.token, 0, 0, text])).toBe(true);
    expect(s.out.called).toBe(0);
  });
  it('aborts the owner on malformed end args', () => {
    for (const args of [
      (t: string) => [t, '1', 4, 'video/webm', META],
      (t: string) => [t, 1, 4.5, 'video/webm', META],
      (t: string) => [t, 1, 4, 7, META],
    ]) {
      const s = setup();
      expect(handleStreamEnd(s.h.manager, 1, args(s.token))).toBe(false);
      expect(s.out.err).toBe('bad_request');
    }
  });
  it('full flow through the handlers with base64 and offsets', async () => {
    const s = setup();
    const data = webm(2000);
    const pieces = split(data, 900);
    expect(handleStreamEnd(s.h.manager, '1', [s.token, pieces.length, data.length, 'video/webm', META])).toBe(true);
    for (const i of [1, 2, 0]) if (pieces[i]) expect(handleStreamPiece(s.h.manager, '1', [s.token, pieces[i]!.seq, pieces[i]!.offset, b64(pieces[i]!.data)])).toBe(true);
    await waitFor(() => s.out.called > 0);
    expect(s.out.err).toBeNull();
    expect(s.h.delivered).toHaveLength(1);
  });
  it('a non-object meta is tolerated', async () => {
    const s = setup();
    const data = webm(50);
    handleStreamPiece(s.h.manager, 1, [s.token, 0, 0, b64(data)]);
    expect(handleStreamEnd(s.h.manager, 1, [s.token, 1, data.length, 'video/webm', 'junk'])).toBe(true);
    await waitFor(() => s.out.called > 0);
    expect(s.out.err).toBeNull();
  });
});
