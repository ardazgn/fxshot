import { describe, it, expect } from 'vitest';
import { PNG, WEBM, flush, makeHarness } from './server-harness';
import type { ErrorCode } from '../src/shared/errors';
import type { CaptureResult } from '../src/server/requests';

type Res = { err: ErrorCode | null | undefined; result?: CaptureResult; called: number };
function req(h: ReturnType<typeof makeHarness>, player: string | number, kind: 'image' | 'video' = 'image', extra: Record<string, unknown> = {}) {
  const out: Res = { err: undefined, called: 0 };
  h.manager.request({ player, kind, ...extra }, (err, result) => {
    out.err = err;
    out.result = result;
    out.called++;
  });
  return out;
}
const last = (h: ReturnType<typeof makeHarness>) => h.sent[h.sent.length - 1]!.payload;

describe('RequestManager lifecycle', () => {
  it('sends the 4.1 payload with a path containing the resource name and token', () => {
    const h = makeHarness();
    req(h, 1);
    const p = last(h);
    expect(h.sent[0]!.player).toBe('1');
    expect(p.kind).toBe('image');
    expect(p.upload.token).toMatch(/^[0-9a-f]{32}$/);
    expect(p.upload.path).toBe(`/fxshot/up/${p.upload.token}`);
    expect(p.upload.chunkBytes).toBe(h.config.upload.chunkBytes);
    expect(p.upload.maxBytes).toBe(h.config.maxImageBytes);
    expect(p.upload.mode).toBe('auto');
    expect(p.opts).toMatchObject({ encoding: 'jpg', hud: true });
  });

  it('rejects offline players and unknown targets', () => {
    const h = makeHarness();
    expect(req(h, 99).err).toBe('player_dropped');
    expect(req(h, 1, 'image', { targets: 'nope' }).err).toBe('bad_request');
    expect(h.sent).toHaveLength(0);
  });

  it('busy: one pending per player, other players unaffected', () => {
    const h = makeHarness();
    expect(req(h, 1).called).toBe(0);
    expect(req(h, 1).err).toBe('busy');
    const other = req(h, 2);
    expect(other.called).toBe(0);
    expect(h.sent).toHaveLength(2);
  });

  it('global pending cap', () => {
    const h = makeHarness({}, { rateLimit: { maxPendingGlobal: 2 } });
    h.online.add('4');
    req(h, 1);
    req(h, 2);
    expect(req(h, 3).err).toBe('busy');
  });

  it('rate limit per player per kind (and failed attempts do not burn quota)', () => {
    const h = makeHarness({}, { rateLimit: { imagesPerMinute: 2, clipsPerMinute: 1 } });
    for (let i = 0; i < 2; i++) {
      const r = req(h, 1);
      h.manager.abort(last(h).upload.token, 'timeout');
      expect(r.err).toBe('timeout');
    }
    expect(req(h, 1).err).toBe('rate_limited');
    // clips have their own counter, other players their own
    expect(req(h, 1, 'video').called).toBe(0);
    h.manager.abort(last(h).upload.token, 'timeout');
    expect(req(h, 1, 'video').err).toBe('rate_limited');
    expect(req(h, 2).called).toBe(0);
    h.advance(61_000);
    expect(req(h, 1).called).toBe(0);
  });

  it('times out with cb("timeout") and frees the player', () => {
    const h = makeHarness();
    const r = req(h, 1);
    const token = last(h).upload.token;
    h.advance(19_999);
    expect(r.called).toBe(0);
    h.advance(2);
    expect(r).toMatchObject({ err: 'timeout', called: 1 });
    expect(h.manager.peek(token)).toBeUndefined();
    expect(req(h, 1).called).toBe(0); // free again
  });

  it('video TTL = timeout + clip duration + upload grace', () => {
    const h = makeHarness();
    const r = req(h, 1, 'video', { options: { duration: 10 } });
    expect(last(h).kind).toBe('video');
    expect(last(h).upload.maxBytes).toBe(h.config.maxVideoBytes);
    h.advance(20_000 + 9_999 + 40_000);
    expect(r.called).toBe(0);
    h.advance(2);
    expect(r.err).toBe('timeout');
  });

  it('options.timeout overrides the default (clamped)', () => {
    const h = makeHarness();
    const r = req(h, 1, 'image', { options: { timeout: 1 } });
    h.advance(4_999);
    expect(r.called).toBe(0);
    h.advance(2);
    expect(r.err).toBe('timeout');
  });

  it('player drop fails pending with player_dropped', () => {
    const h = makeHarness();
    const r = req(h, 1);
    req(h, 2);
    h.manager.playerDropped('1');
    expect(r).toMatchObject({ err: 'player_dropped', called: 1 });
    expect(h.manager.pendingCount).toBe(1);
    h.manager.playerDropped('7'); // unknown: no-op
  });

  it('fxshot:fail only from the owner, maps unknown codes', () => {
    const h = makeHarness();
    const r = req(h, 1);
    const token = last(h).upload.token;
    h.manager.clientFail('2', token, 'busy');
    expect(r.called).toBe(0);
    h.manager.clientFail('1', token, 'capture_unavailable');
    expect(r.err).toBe('capture_unavailable');
    const r2 = req(h, 1);
    h.manager.clientFail('1', last(h).upload.token, 'weird');
    expect(r2.err).toBe('capture_failed');
  });

  it('a throwing callback does not break the manager', () => {
    const h = makeHarness();
    h.manager.request({ player: 1, kind: 'image' }, () => {
      throw new Error('lua boom');
    });
    h.manager.playerDropped('1');
    expect(h.lines.some((l) => l.includes('callback threw'))).toBe(true);
  });

  it('token is one-time: a completed upload cannot be reused', async () => {
    const h = makeHarness();
    const r = req(h, 1);
    const token = last(h).upload.token;
    const png = PNG();
    const out = h.manager.accept(token, { i: 0, n: 1, size: png.length, mime: 'image/png' }, png);
    expect(out).toMatchObject({ ok: true, done: true });
    await flush();
    expect(r.called).toBe(1);
    expect(h.manager.peek(token)).toBeUndefined();
    expect(h.manager.accept(token, { i: 0, n: 1, size: png.length, mime: 'image/png' }, png)).toMatchObject({ ok: false, status: 403 });
    expect(r.called).toBe(1);
  });

  it('completion: delivers, emits fxshot:captured, calls cb(null, result)', async () => {
    const h = makeHarness();
    const r = req(h, 1, 'image', { targets: ['disk', 'reports'], reason: 'why' });
    const token = last(h).upload.token;
    const png = PNG(40);
    const a = png.slice(0, 20);
    const b = png.slice(20);
    expect(h.manager.accept(token, { i: 0, n: 2, size: png.length, mime: 'image/png', meta: { width: 640, height: 360, blank: false } }, a)).toEqual({ ok: true, done: false });
    const out = h.manager.accept(token, { i: 1, n: 2, size: png.length, mime: 'image/png', meta: { placeholder: false, hash: 'abcd' } }, b);
    expect(out).toMatchObject({ ok: true, done: true, result: { bytes: png.length, mime: 'image/png' } });
    await flush();
    expect(h.delivered).toHaveLength(1);
    expect(h.delivered[0]!.targets).toEqual(['disk', 'reports']);
    expect(Array.from(h.delivered[0]!.cap.bytes!)).toEqual(Array.from(png));
    expect(h.delivered[0]!.cap).toMatchObject({ size: png.length });
    expect(h.delivered[0]!.cap.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(h.delivered[0]!.cap).toMatchObject({ player: '1', playerName: 'Player1', reason: 'why', width: 640, height: 360, hash: 'abcd' });
    expect(r.err).toBeNull();
    expect(r.result).toMatchObject({ player: 1, kind: 'image', bytes: png.length, mime: 'image/png', urls: ['https://cdn/x.png'] });
    expect(r.result!.path).toMatch(/\.png$/);
    expect(r.result!.targets.reports).toMatchObject({ ok: true });
    expect(h.captured).toHaveLength(1);
    expect(h.captured[0]).toMatchObject({ player: 1, kind: 'image', width: 640, bytes: png.length, urls: ['https://cdn/x.png'] });
    expect(h.captured[0]).not.toHaveProperty('data');
    // player is free again
    expect(req(h, 1).called).toBe(0);
  });

  it('all targets failing reports the first error with the result attached', async () => {
    const h = makeHarness();
    h.deliverResults = (_c, t) => t.map((x) => ({ ok: false, target: x, error: 'too_large' as const }));
    const r = req(h, 1, 'image', { targets: 'reports' });
    const png = PNG();
    h.manager.accept(last(h).upload.token, { i: 0, n: 1, size: png.length, mime: 'image/png' }, png);
    await flush();
    expect(r.err).toBe('too_large');
    expect(r.result!.targets.reports).toMatchObject({ ok: false, error: 'too_large' });
  });

  it('mime mismatch / wrong family / unknown bytes => bad_request and abort', () => {
    const h = makeHarness();
    let r = req(h, 1);
    let png = PNG();
    expect(h.manager.accept(last(h).upload.token, { i: 0, n: 1, size: png.length, mime: 'image/jpeg' }, png)).toMatchObject({ ok: false, error: 'bad_request' });
    expect(r.err).toBe('bad_request');
    r = req(h, 1);
    const junk = new Uint8Array(32).fill(7);
    expect(h.manager.accept(last(h).upload.token, { i: 0, n: 1, size: 32, mime: 'image/png' }, junk)).toMatchObject({ ok: false, error: 'bad_request' });
    r = req(h, 1, 'video');
    png = PNG();
    expect(h.manager.accept(last(h).upload.token, { i: 0, n: 1, size: png.length, mime: 'image/png' }, png)).toMatchObject({ ok: false, error: 'bad_request' });
    expect(r.err).toBe('bad_request');
    const v = req(h, 2, 'video');
    const w = WEBM();
    expect(h.manager.accept(last(h).upload.token, { i: 0, n: 1, size: w.length, mime: 'video/webm;codecs=vp9' }, w)).toMatchObject({ ok: true, done: true });
    expect(v.called).toBe(0); // still delivering
  });

  it('rejects out-of-order, duplicate, inconsistent and oversized chunks', () => {
    const h = makeHarness();
    const png = PNG(40);
    let r = req(h, 1);
    let tk = last(h).upload.token;
    expect(h.manager.accept(tk, { i: 1, n: 2, size: png.length, mime: 'image/png' }, png.slice(20))).toMatchObject({ ok: false, error: 'bad_request' });
    expect(r.err).toBe('bad_request');

    r = req(h, 1);
    tk = last(h).upload.token;
    h.manager.accept(tk, { i: 0, n: 2, size: png.length, mime: 'image/png' }, png.slice(0, 20));
    expect(h.manager.accept(tk, { i: 0, n: 2, size: png.length, mime: 'image/png' }, png.slice(0, 20))).toMatchObject({ ok: false, error: 'bad_request' });
    expect(r.err).toBe('bad_request');

    r = req(h, 1);
    tk = last(h).upload.token;
    h.manager.accept(tk, { i: 0, n: 2, size: png.length, mime: 'image/png' }, png.slice(0, 20));
    expect(h.manager.accept(tk, { i: 1, n: 3, size: png.length, mime: 'image/png' }, png.slice(20))).toMatchObject({ ok: false, error: 'bad_request' });

    r = req(h, 1);
    tk = last(h).upload.token;
    expect(h.manager.accept(tk, { i: 0, n: 1, size: h.config.maxImageBytes + 1, mime: 'image/png' }, png)).toMatchObject({ ok: false, error: 'too_large', status: 413 });
    expect(r.err).toBe('too_large');

    r = req(h, 1);
    tk = last(h).upload.token;
    const big = new Uint8Array(h.config.upload.chunkBytes + 1);
    expect(h.manager.accept(tk, { i: 0, n: 2, size: big.length + 5, mime: 'image/png' }, big)).toMatchObject({ ok: false, error: 'too_large' });

    r = req(h, 1);
    tk = last(h).upload.token;
    // declared 100 bytes but the chunks add up to less
    h.manager.accept(tk, { i: 0, n: 2, size: 100, mime: 'image/png' }, png.slice(0, 20));
    expect(h.manager.accept(tk, { i: 1, n: 2, size: 100, mime: 'image/png' }, png.slice(20, 30))).toMatchObject({ ok: false, error: 'bad_request' });
  });

  it('too few chunks for the size (server-mandated chunk size) is rejected', () => {
    const h = makeHarness({}, { upload: { chunkBytes: 16384 } });
    req(h, 1);
    const pre = h.manager.precheck(last(h).upload.token, { i: 0, n: 1, size: 40000, mime: 'image/png' });
    expect(pre).toMatchObject({ ok: false, error: 'bad_request' });
  });

  it('a request whose sendRequest throws fails with upload_failed', () => {
    const h = makeHarness({
      sendRequest: () => {
        throw new Error('x');
      },
    });
    expect(req(h, 1).err).toBe('upload_failed');
    expect(h.manager.pendingCount).toBe(0);
  });

  it('latent fallback may restart at index 0 after a delivered-but-unreadable HTTP chunk, once', async () => {
    const h = makeHarness();
    const r = req(h, 2);
    const token = last(h).upload.token;
    const png = PNG(40);
    const a = png.slice(0, 20);
    const b = png.slice(20);
    const p = (i: number) => ({ i, n: 2, size: png.length, mime: 'image/png' });
    // HTTP chunk 0 arrived, but the NUI could not read the reply and switches to latent from 0.
    expect(h.manager.accept(token, p(0), a)).toEqual({ ok: true, done: false });
    expect(h.manager.accept(token, p(0), a, '2')).toEqual({ ok: true, done: false });
    // Once on latent, HTTP chunks are refused.
    expect(h.manager.accept(token, p(1), b)).toMatchObject({ ok: false });
    await flush();
    expect(r.err).toBe('bad_request');
  });

  it('latent restart at 0 completes the upload', async () => {
    const h = makeHarness();
    const r = req(h, 3);
    const token = last(h).upload.token;
    const png = PNG(40);
    const p = (i: number) => ({ i, n: 2, size: png.length, mime: 'image/png' });
    h.manager.accept(token, p(0), png.slice(0, 20));
    h.manager.accept(token, p(0), png.slice(0, 20), '3');
    expect(h.manager.accept(token, p(1), png.slice(20), '3')).toMatchObject({ ok: true, done: true });
    await flush();
    expect(r.err).toBeNull();
  });

  it('latent chunks may arrive out of order (FXServer sends latent events round-robin)', async () => {
    const h = makeHarness();
    const r = req(h, 2);
    const token = last(h).upload.token;
    const png = PNG(60);
    const p = (i: number) => ({ i, n: 3, size: png.length, mime: 'image/png' });
    expect(h.manager.accept(token, p(2), png.slice(40), '2')).toEqual({ ok: true, done: false });
    expect(h.manager.accept(token, p(0), png.slice(0, 20), '2')).toEqual({ ok: true, done: false });
    expect(h.manager.accept(token, p(1), png.slice(20, 40), '2')).toMatchObject({ ok: true, done: true });
    await flush();
    expect(r.err).toBeNull();
  });

  it('latent duplicates and out-of-range indexes still fail; HTTP stays ordered', async () => {
    const h = makeHarness();
    const png = PNG(40);
    const p = (i: number) => ({ i, n: 2, size: png.length, mime: 'image/png' });
    let r = req(h, 2);
    let token = last(h).upload.token;
    h.manager.accept(token, p(1), png.slice(20), '2');
    expect(h.manager.accept(token, p(1), png.slice(20), '2')).toMatchObject({ ok: false, error: 'bad_request' });
    await flush();
    expect(r.err).toBe('bad_request');

    r = req(h, 2);
    token = last(h).upload.token;
    expect(h.manager.accept(token, p(2), png.slice(20), '2')).toMatchObject({ ok: false, error: 'bad_request' });

    r = req(h, 3);
    token = last(h).upload.token;
    expect(h.manager.accept(token, p(1), png.slice(20))).toMatchObject({ ok: false, error: 'bad_request' });
  });

  it('switching from HTTP to latent resets even when the first latent chunk is not index 0', async () => {
    const h = makeHarness();
    const r = req(h, 3);
    const token = last(h).upload.token;
    const png = PNG(40);
    const p = (i: number) => ({ i, n: 2, size: png.length, mime: 'image/png' });
    h.manager.accept(token, p(0), png.slice(0, 20));
    expect(h.manager.accept(token, p(1), png.slice(20), '3')).toEqual({ ok: true, done: false });
    expect(h.manager.accept(token, p(0), png.slice(0, 20), '3')).toMatchObject({ ok: true, done: true });
    await flush();
    expect(r.err).toBeNull();
  });
});

describe('RequestManager.currentRequest (9.10.4 stop a clip early)', () => {
  it('names the pending request with the id the client received, and forgets it when it fails', () => {
    const h = makeHarness();
    expect(h.manager.currentRequest('1')).toBeUndefined();
    h.manager.request({ player: 1, kind: 'video', source: 'panel', by: { id: 9, name: 'Admin' } }, () => {});
    const cur = h.manager.currentRequest('1')!;
    expect(cur).toMatchObject({ id: last(h).id, kind: 'video', source: 'panel', by: { id: 9, name: 'Admin' } });
    expect(h.manager.currentRequest('2')).toBeUndefined();
    h.manager.playerDropped('1');
    expect(h.manager.currentRequest('1')).toBeUndefined();
  });
});

describe('FXServer builds that limit latent events', () => {
  const upload = (over: Parameters<typeof makeHarness>[0], kind: 'image' | 'video') => {
    const h = makeHarness(over);
    let err: unknown = null;
    h.manager.request({ player: '1', kind, options: { duration: 10 }, targets: 'disk' }, (e) => (err = e));
    return { h, up: last(h).upload, err: () => err };
  };
  it('tells the client its budget, uses small pieces and waits longer', () => {
    const a = upload({ fragmentLimit: 150 }, 'image');
    expect(a.up).toMatchObject({ fragmentsPerSecond: 120, latentBps: 120 * 2047, chunkBytes: 65536 });
    a.h.advance(100_000); // 15 MB at half the budget take longer than the plain 20 s
    expect(a.err()).toBeNull();
    a.h.advance(100_000);
    expect(a.err()).toBe('timeout');
    const v = upload({ fragmentLimit: 150 }, 'video');
    v.h.advance(130_000);
    expect(v.err()).toBeNull();
  });
  it('changes nothing on other builds', () => {
    const a = upload({}, 'image');
    expect(a.up).not.toHaveProperty('fragmentsPerSecond');
    expect(a.up).toMatchObject({ latentBps: 1048576, chunkBytes: 819200 });
    a.h.advance(21_000);
    expect(a.err()).toBe('timeout');
  });
});
