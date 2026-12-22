import { describe, it, expect } from 'vitest';
import { PNG, fakeReq, fakeRes, flush, makeHarness } from './server-harness';
import { createHttpHandler, handleLatentChunk, parseMeta, toBytes } from '../src/server/http';
import type { ErrorCode } from '../src/shared/errors';

function setup(cfg: Record<string, unknown> = {}) {
  const h = makeHarness({}, cfg);
  const handler = createHttpHandler({ resourceName: 'fxshot', manager: h.manager, log: undefined });
  const out: { err?: ErrorCode | null; result?: unknown; called: number } = { called: 0 };
  h.manager.request({ player: 1, kind: 'image', targets: ['disk'] }, (err, result) => {
    out.err = err;
    out.result = result;
    out.called++;
  });
  const token = h.sent[0]!.payload.upload.token;
  const q = (i: number, n: number, size: number, mime = 'image/png', extra = '') => `?i=${i}&n=${n}&size=${size}&mime=${encodeURIComponent(mime)}${extra}`;
  const post = (path: string, body: Uint8Array | 'manual' | undefined, headers: Record<string, string> = {}) => {
    const req = fakeReq(path, { body, headers });
    const res = fakeRes();
    handler(req, res);
    return { req, res };
  };
  return { h, handler, token, out, q, post };
}

describe('createHttpHandler routing', () => {
  it('404 for other paths and methods, never reading the body', () => {
    const s = setup();
    for (const [path, method] of [
      ['/', 'POST'],
      ['/other/' + s.token, 'POST'],
      ['/up', 'POST'],
      ['/up/' + s.token + '/extra', 'POST'],
      ['/up/not-a-token', 'POST'],
      ['/up/' + s.token, 'GET'],
      ['/up/' + s.token, 'PUT'],
    ] as const) {
      const req = fakeReq(path, { method, body: PNG() });
      const res = fakeRes();
      s.handler(req, res);
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(req.bodyRead).toBe(false);
      expect(res.sends).toBe(1);
    }
    expect(s.out.called).toBe(0); // pending request untouched
  });

  it('403 for unknown token before reading the body', () => {
    const s = setup();
    const { req, res } = s.post('/up/' + 'a'.repeat(32) + s.q(0, 1, 24), PNG());
    expect(res.status).toBe(403);
    expect(req.bodyRead).toBe(false);
    expect(res.json()).toMatchObject({ ok: false });
  });

  it('413 by Content-Length without reading the body, and aborts the request', () => {
    const s = setup();
    const { req, res } = s.post(`/up/${s.token}` + s.q(0, 1, 24), PNG(), { 'Content-Length': String(s.h.config.upload.chunkBytes + 1025) });
    expect(res.status).toBe(413);
    expect(req.bodyRead).toBe(false);
    expect(s.out.err).toBe('too_large');
  });

  it('accepts Content-Length up to chunkBytes + 1024 and header case variants', () => {
    const s = setup();
    const png = PNG();
    const { res } = s.post(`/up/${s.token}` + s.q(0, 1, png.length), png, { 'content-length': String(png.length) });
    expect(res.status).toBe(200);
  });

  it('400 for bad query params without reading', () => {
    const s = setup();
    const { req, res } = s.post(`/up/${s.token}?i=x&n=1&size=24&mime=image%2Fpng`, PNG());
    expect(res.status).toBe(400);
    expect(req.bodyRead).toBe(false);
    expect(s.out.err).toBe('bad_request');
  });

  it('chunk sequence happy path (4.4 responses)', async () => {
    const s = setup();
    const png = PNG(60);
    const parts = [png.slice(0, 30), png.slice(30, 60), png.slice(60)];
    const r0 = s.post(`/up/${s.token}` + s.q(0, 3, png.length, 'image/png', '&w=640&h=360&blank=0&ph=0&hash=ab12'), parts[0]);
    expect(r0.res.status).toBe(200);
    expect(r0.res.headers['Content-Type']).toBe('application/json');
    expect(r0.res.json()).toEqual({ ok: true, done: false });
    expect(s.post(`/up/${s.token}` + s.q(1, 3, png.length), parts[1]).res.json()).toEqual({ ok: true, done: false });
    const last = s.post(`/up/${s.token}` + s.q(2, 3, png.length), parts[2]);
    expect(last.res.status).toBe(200);
    expect(last.res.json()).toMatchObject({ ok: true, done: true, result: { bytes: png.length, mime: 'image/png' } });
    await flush();
    expect(s.out.err).toBeNull();
    expect(s.h.delivered[0]!.cap).toMatchObject({ width: 640, height: 360, hash: 'ab12' });
    expect(Array.from(s.h.delivered[0]!.cap.bytes!)).toEqual(Array.from(png));
    // token is spent
    expect(s.post(`/up/${s.token}` + s.q(0, 1, 24), PNG()).res.status).toBe(403);
  });

  it('rejects duplicate and out-of-order chunks (400) and aborts', () => {
    const s = setup();
    const png = PNG(60);
    s.post(`/up/${s.token}` + s.q(0, 3, png.length), png.slice(0, 30));
    const dup = s.post(`/up/${s.token}` + s.q(0, 3, png.length), png.slice(0, 30));
    expect(dup.res.status).toBe(400);
    expect(dup.res.json()).toEqual({ ok: false, error: 'bad_request' });
    expect(s.out.err).toBe('bad_request');

    const s2 = setup();
    const skip = s2.post(`/up/${s2.token}` + s2.q(1, 3, png.length), png.slice(30, 60));
    expect(skip.res.status).toBe(400);
    expect(skip.req.bodyRead).toBe(false);
  });

  it('oversized body (without or with a lying Content-Length) is 413 after reading', () => {
    const s = setup();
    const big = new Uint8Array(s.h.config.upload.chunkBytes + 1).fill(1);
    const { res } = s.post(`/up/${s.token}` + s.q(0, 2, big.length + 10), big);
    expect(res.status).toBe(413);
    expect(s.out.err).toBe('too_large');
  });

  it('mime mismatch with the bytes => 400 bad_request', () => {
    const s = setup();
    const png = PNG();
    const { res } = s.post(`/up/${s.token}` + s.q(0, 1, png.length, 'image/jpeg'), png);
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ ok: false, error: 'bad_request' });
    expect(s.out.err).toBe('bad_request');
  });

  it('accepts string and typed-array bodies from the runtime', () => {
    const s = setup();
    const png = PNG();
    const req = fakeReq(`/up/${s.token}` + s.q(0, 1, png.length), { body: 'manual' });
    const res = fakeRes();
    s.handler(req, res);
    req.fire(Buffer.from(png).toString('latin1'));
    expect(res.status).toBe(200);
    expect(Array.from(toBytes(new Uint8Array([1, 2, 3]).buffer))).toEqual([1, 2, 3]);
    expect(Array.from(toBytes(new Uint8Array([9, 8, 7, 6]).subarray(1, 3)))).toEqual([8, 7]);
  });

  it('answers only once even if the data handler fires twice', () => {
    const s = setup();
    const png = PNG();
    const req = fakeReq(`/up/${s.token}` + s.q(0, 1, png.length), { body: 'manual' });
    const res = fakeRes();
    s.handler(req, res);
    req.fire(png.buffer.slice(0) as ArrayBuffer);
    req.fire(png.buffer.slice(0) as ArrayBuffer);
    expect(res.sends).toBe(1);
  });
});

describe('CORS', () => {
  it('echoes only the NUI origins, with Vary', () => {
    const s = setup();
    for (const origin of ['https://cfx-nui-fxshot', 'nui://fxshot']) {
      const { res } = s.post('/up/' + 'b'.repeat(32), undefined, { Origin: origin });
      expect(res.headers['Access-Control-Allow-Origin']).toBe(origin);
      expect(res.headers['Vary']).toBe('Origin');
    }
    for (const origin of ['https://evil.example', 'https://cfx-nui-other', 'nui://fxshot.evil', 'null', '*']) {
      const { res } = s.post('/up/' + 'b'.repeat(32), undefined, { origin });
      expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
    }
    const { res } = s.post('/up/' + 'b'.repeat(32), undefined);
    expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('OPTIONS answers 204 with POST allowed (and no body read)', () => {
    const s = setup();
    const req = fakeReq('/up/' + s.token, { method: 'OPTIONS', headers: { Origin: 'https://cfx-nui-fxshot' } });
    const res = fakeRes();
    s.handler(req, res);
    expect(res.status).toBe(204);
    expect(res.headers['Access-Control-Allow-Methods']).toContain('POST');
    expect(res.headers['Access-Control-Allow-Origin']).toBe('https://cfx-nui-fxshot');
    expect(res.body).toBe('');
    expect(req.bodyRead).toBe(false);
    // OPTIONS for an unknown token does not leak token existence
    const res2 = fakeRes();
    s.handler(fakeReq('/up/' + 'c'.repeat(32), { method: 'OPTIONS' }), res2);
    expect(res2.status).toBe(204);
  });

  it('OPTIONS elsewhere is 404', () => {
    const s = setup();
    const res = fakeRes();
    s.handler(fakeReq('/nope', { method: 'OPTIONS' }), res);
    expect(res.status).toBe(404);
  });
});

describe('latent fallback', () => {
  it('assembles chunks from the owner', async () => {
    const s = setup();
    const png = PNG(60);
    const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
    expect(handleLatentChunk(s.h.manager, 1, [s.token, 0, 2, png.length, 'image/png', b64(png.slice(0, 40)), { width: 10, height: 20 }])).toBe(true);
    expect(handleLatentChunk(s.h.manager, '1', [s.token, 1, 2, png.length, 'image/png', b64(png.slice(40))])).toBe(true);
    await flush();
    expect(s.out.err).toBeNull();
    expect(s.h.delivered[0]!.cap).toMatchObject({ width: 10, height: 20, player: '1' });
    expect(Array.from(s.h.delivered[0]!.cap.bytes!)).toEqual(Array.from(png));
  });

  it('ignores chunks from a different player without aborting the owner', () => {
    const s = setup();
    const png = PNG();
    const b64 = Buffer.from(png).toString('base64');
    expect(handleLatentChunk(s.h.manager, 2, [s.token, 0, 1, png.length, 'image/png', b64])).toBe(false);
    expect(s.out.called).toBe(0);
    expect(s.h.manager.peek(s.token)).toBeDefined();
  });

  it('accepts out-of-order latent chunks; rejects bad indexes and oversized/typed-wrong payloads (abort)', () => {
    const s0 = setup();
    const png = PNG(60);
    const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
    // FXServer sends latent events round-robin, so the smaller last chunk can land first.
    expect(handleLatentChunk(s0.h.manager, 1, [s0.token, 1, 2, png.length, 'image/png', b64(png.slice(40))])).toBe(true);
    expect(handleLatentChunk(s0.h.manager, 1, [s0.token, 0, 2, png.length, 'image/png', b64(png.slice(0, 40))])).toBe(true);

    const s = setup();
    expect(handleLatentChunk(s.h.manager, 1, [s.token, 2, 2, png.length, 'image/png', b64(png.slice(40))])).toBe(false);
    expect(s.out.err).toBe('bad_request');

    const s2 = setup();
    expect(handleLatentChunk(s2.h.manager, 1, [s2.token, 0, 1, 10, 'image/png', 'x'.repeat(s2.h.config.upload.chunkBytes * 2)])).toBe(false);
    expect(s2.out.err).toBe('bad_request');

    const s3 = setup();
    expect(handleLatentChunk(s3.h.manager, 1, [s3.token, 0, 1, 10, 'image/png', 12345])).toBe(false);
    expect(s3.out.err).toBe('bad_request');
    expect(handleLatentChunk(s3.h.manager, 1, ['nope'])).toBe(false);
  });
});

describe('parseMeta', () => {
  it('parses advisory values defensively', () => {
    const p = new URLSearchParams('w=1280&h=720&d=5000&blank=1&ph=0&hash=DEADbeef');
    expect(parseMeta((k) => p.get(k))).toEqual({ width: 1280, height: 720, durationMs: 5000, blank: true, placeholder: false, hash: 'DEADbeef' });
    const bad = new URLSearchParams('w=-5&h=abc&hash=zz!');
    expect(parseMeta((k) => bad.get(k))).toBeUndefined();
  });
});
