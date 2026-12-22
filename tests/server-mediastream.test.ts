import { describe, expect, it, vi } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import { MEDIA_AHEAD_BYTES, MEDIA_PIECE_BYTES, MediaStreamer } from '../src/server/mediastream';
import type { MediaPiece } from '../src/server/mediastream';
import { tempDir } from './server-harness';

async function bigFile(bytes: number): Promise<{ path: string; data: Buffer }> {
  const data = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) data[i] = (i * 31 + (i >> 8)) & 0xff;
  const path = nodePath.join(tempDir(), 'm.webm');
  await fsp.writeFile(path, data);
  return { path, data };
}

/** Virtual clock: sleeping just advances it, so pacing is deterministic and instant. */
function rig(bps: number, over: Partial<ConstructorParameters<typeof MediaStreamer>[0]> = {}) {
  let clock = 1_000;
  const sleeps: number[] = [];
  const sent: { admin: string; p: MediaPiece; at: number }[] = [];
  const ends: { admin: string; rid: string; done: boolean; error?: string }[] = [];
  const s = new MediaStreamer({
    send: (admin, p) => sent.push({ admin, p, at: clock }),
    bytesPerSecond: bps,
    now: () => clock,
    sleep: (ms) => {
      sleeps.push(ms);
      clock += ms;
      return Promise.resolve();
    },
    onEnd: (admin, rid, o) => ends.push({ admin, rid, ...o }),
    ...over,
  });
  return { s, sent, sleeps, ends, clock: () => clock };
}

describe('MediaStreamer', () => {
  it('sends 256 KiB pieces in order with offsets and reproduces the file', async () => {
    const { path, data } = await bigFile(MEDIA_PIECE_BYTES * 2 + 1234);
    const r = rig(1 << 30);
    await r.s.start('7', 'rid1', path, data.length, 'video/webm');
    expect(r.sent.map((x) => x.p.seq)).toEqual([0, 1, 2]);
    expect(r.sent.map((x) => x.p.offset)).toEqual([0, MEDIA_PIECE_BYTES, MEDIA_PIECE_BYTES * 2]);
    expect(r.sent.every((x) => x.p.rid === 'rid1' && x.p.total === data.length && x.p.mime === 'video/webm' && x.admin === '7')).toBe(true);
    const joined = Buffer.concat(r.sent.map((x) => Buffer.from(x.p.data, 'base64')));
    expect(joined.equals(data)).toBe(true);
    expect(Buffer.from(r.sent[2]!.p.data, 'base64').length).toBe(1234);
    expect(r.ends).toEqual([{ admin: '7', rid: 'rid1', done: true }]);
    expect(r.s.isActive('7')).toBe(false);
  });

  it('never lets the queue run more than ~4 MiB ahead of the configured rate', async () => {
    const total = 6 * 1024 * 1024;
    const { path, data } = await bigFile(total);
    const bps = 262144;
    const r = rig(bps);
    const t0 = r.clock();
    await r.s.start('1', 'r', path, data.length, 'video/webm');
    const piece = Math.ceil((MEDIA_PIECE_BYTES * 4) / 3);
    let wire = 0;
    for (const x of r.sent) {
      const queuedBefore = wire - (bps * (x.at - t0)) / 1000;
      expect(queuedBefore).toBeLessThanOrEqual(MEDIA_AHEAD_BYTES);
      wire += x.p.data.length;
    }
    // the first ~4 MiB goes out at once, the rest is paced: total time is about (wire - 4 MiB) / bps
    const expected = ((wire - MEDIA_AHEAD_BYTES) / bps) * 1000;
    expect(r.sleeps.length).toBeGreaterThan(0);
    expect(r.clock() - t0).toBeGreaterThan(expected - piece / bps * 1000 - 50);
    expect(r.clock() - t0).toBeLessThan(expected + 50);
    expect(r.sent.filter((x) => x.at === t0).length).toBeGreaterThanOrEqual(12);
  });

  it('cancel stops the transfer without an end event; a new transfer cancels the old one', async () => {
    const { path, data } = await bigFile(MEDIA_PIECE_BYTES * 6);
    let r!: ReturnType<typeof rig>;
    r = rig(1 << 30, {
      send: (admin, p) => {
        r.sent.push({ admin, p, at: 0 });
        if (p.rid === 'a' && p.seq === 1) void r.s.start('9', 'b', path, data.length, 'video/webm');
      },
    });
    await r.s.start('9', 'a', path, data.length, 'video/webm');
    await vi.waitFor(() => expect(r.ends).toHaveLength(1), { timeout: 4000 });
    const a = r.sent.filter((x) => x.p.rid === 'a');
    const b = r.sent.filter((x) => x.p.rid === 'b');
    expect(a.length).toBe(2);
    expect(b.length).toBe(6);
    expect(r.ends.map((e) => e.rid)).toEqual(['b']);

    const r2 = rig(1 << 30);
    const run = r2.s.start('3', 'c', path, data.length, 'video/webm');
    expect(r2.s.cancel('3', 'other')).toBe(false);
    expect(r2.s.cancel('3', 'c')).toBe(true);
    await run;
    expect(r2.sent.length).toBeLessThan(6);
    expect(r2.ends).toEqual([]);
  });

  it('keeps one transfer per admin, not per server', async () => {
    const { path, data } = await bigFile(MEDIA_PIECE_BYTES * 2);
    const r = rig(1 << 30);
    await Promise.all([r.s.start('1', 'x', path, data.length, 'video/webm'), r.s.start('2', 'y', path, data.length, 'video/webm')]);
    expect(r.sent.filter((s) => s.admin === '1').length).toBe(2);
    expect(r.sent.filter((s) => s.admin === '2').length).toBe(2);
  });

  it('reports a missing file as an error end', async () => {
    const r = rig(1 << 30);
    await r.s.start('1', 'x', nodePath.join(tempDir(), 'nope.webm'), 100, 'video/webm');
    expect(r.sent).toEqual([]);
    expect(r.ends[0]!.done).toBe(false);
    expect(r.ends[0]!.error).toBeTruthy();
  });

  it('reports a file that is shorter than announced', async () => {
    const { path } = await bigFile(1000);
    const r = rig(1 << 30);
    await r.s.start('1', 'x', path, 5000, 'video/webm');
    expect(r.ends[0]!.error).toMatch(/early/);
  });
});
