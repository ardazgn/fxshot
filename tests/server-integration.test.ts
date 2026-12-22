import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import { createApi } from '../src/server/api';
import { CatalogStore } from '../src/server/catalogstore';
import { handleLatentChunk, handleStreamEnd, handleStreamPiece, parseMeta } from '../src/server/http';
import { tmpDirOf } from '../src/server/maintenance';
import { nodePutSender } from '../src/server/nodeio';
import { createRecorder } from '../src/server/record';
import { LARGE_RESULT_BYTES } from '../src/server/requests';
import type { CaptureResult } from '../src/server/requests';
import { deliverTargets, makeRedactor } from '../src/server/targets';
import type { TargetDeps } from '../src/server/targets';
import { verifyCapture } from '../src/server/verify';
import { readWebmDurationMs } from '../src/shared/webm';
import { PNG, makeHarness, makeLog, tempDir, testConfig, waitFor } from './server-harness';

// A real RequestManager wired to the real target fan-out, recorder and catalog on a temp folder.
function real(cfgOver: Record<string, unknown> = {}) {
  const saveRoot = tempDir();
  const all = { replay: { enabled: true }, ...cfgOver };
  const { log, lines } = makeLog();
  let h!: ReturnType<typeof makeHarness>;
  const catalog = new CatalogStore({ file: nodePath.join(saveRoot, 'catalog.ndjson'), root: saveRoot, log });
  const secret = () => 'test-secret';
  const targetDeps = (): TargetDeps => ({
    config: h.config, saveRoot, fs: fsp, put: nodePutSender,
    send: async () => ({ status: 200, headers: {}, body: '{}' }),
    now: () => new Date(2026, 11, 16, 10, 0, 0), sleep: async () => undefined, log, randomId: () => 'abc123',
  });
  h = makeHarness(
    {
      tmpDir: tmpDirOf(saveRoot),
      deliver: (cap, t) => deliverTargets(cap, t, targetDeps()),
      record: (i) => createRecorder({ config: h.config, saveRoot, catalog, secret, now: () => new Date('2026-12-16T10:00:00.000Z'), log })(i),
    },
    all,
  );
  return { h, saveRoot, catalog, secret, config: h.config, lines, log };
}

// WebM like in server-stream.test.ts: EBML, unknown size Segment, Info without Duration, Tracks, a Cluster.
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
const U8 = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
function webm(payload = 5000): Uint8Array {
  const ebml = el([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]);
  const info = el([0x15, 0x49, 0xa9, 0x66], [...el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40, 0x00]), ...el([0x4d, 0x80], [0x61, 0x62])], 2);
  const tracks = el([0x16, 0x54, 0xae, 0x6b], [1, 2, 3, 4]);
  const cluster = [0x1f, 0x43, 0xb6, 0x75, ...U8, 0xe7, 0x81, 0x00];
  return new Uint8Array([...ebml, 0x18, 0x53, 0x80, 0x67, ...U8, ...info, ...tracks, ...cluster, ...new Array(payload).fill(0).map((_, i) => (i * 7) & 0xff)]);
}
const JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

describe('end to end: stream -> disk -> catalog -> verify', () => {
  it('a streamed replay is moved into saveDir, patched, thumbnailed, signed, catalogued and verifiable', async () => {
    const { h, saveRoot, catalog, secret } = real();
    let res: CaptureResult | undefined;
    let err: unknown = 'unset';
    h.manager.request({ player: 1, kind: 'replay', source: 'command', by: { id: 9, name: 'Admin' }, reason: 'look', targets: ['disk'], options: { before: 10 } }, (e, r) => {
      err = e;
      res = r;
    });
    const { token, id } = { token: h.sent[0]!.payload.upload.token, id: h.sent[0]!.payload.id };
    const data = webm(3000);
    const pieces: [number, number, Uint8Array][] = [];
    for (let o = 0, i = 0; o < data.length; o += 1000, i++) pieces.push([i, o, data.subarray(o, o + 1000)]);
    for (const [seq, off, d] of [...pieces].reverse()) expect(handleStreamPiece(h.manager, 1, [token, seq, off, b64(d)])).toBe(true);
    expect(handleStreamEnd(h.manager, 1, [token, pieces.length, data.length, 'video/webm', { width: 960, height: 540, durationMs: 7000, blank: false, placeholder: false, hash: 'ab', thumb: JPEG_B64, codec: 'vp9' }])).toBe(true);
    await waitFor(() => err !== 'unset');

    expect(err).toBeNull();
    const path = res!.path!;
    expect(nodePath.dirname(path)).toBe(saveRoot);
    expect(nodePath.basename(path)).toMatch(/^\d{4}-\d\d-\d\d_10-00-00_p1_replay_[0-9a-f]{6}\.webm$/);
    const onDisk = new Uint8Array(await fsp.readFile(path));
    expect(readWebmDurationMs(onDisk)).toBeCloseTo(7000, 3);
    expect(res).toMatchObject({ kind: 'replay', bytes: onDisk.length, sha256: createHash('sha256').update(onDisk).digest('hex') });
    expect(res!.sig).toMatch(/^[0-9a-f]{64}$/);
    // temp area is empty, thumbnail sits next to the file
    expect(await fsp.readdir(nodePath.join(saveRoot, '.tmp'))).toEqual([]);
    await fsp.stat(path + '.thumb.jpg');

    const e = (await catalog.get(id))!;
    expect(e).toMatchObject({
      kind: 'replay', source: 'replay', by: { id: 9, name: 'Admin' }, reason: 'look', codec: 'vp9', hud: true, file: nodePath.basename(path), thumb: nodePath.basename(path) + '.thumb.jpg',
      player: { id: 1, name: 'Player1' }, bytes: onDisk.length, durationMs: 7000, width: 960, targets: { disk: { ok: true } }, blank: false,
    });
    const raw = (await fsp.readFile(nodePath.join(saveRoot, 'catalog.ndjson'), 'utf8')).trim().split('\n');
    expect(raw).toHaveLength(1);

    const deps = { catalog, secret };
    expect(await verifyCapture(deps, id)).toMatchObject({ ok: true });
    await fsp.appendFile(path, 'x');
    expect(await verifyCapture(deps, id)).toMatchObject({ ok: false, reason: 'hash_mismatch' });
  });

  it('streams without a disk target leave no file; the entry has only the remote url', async () => {
    const { h, saveRoot, catalog } = real();
    let done = false;
    h.manager.request({ player: 2, kind: 'video', targets: ['archive'] }, () => (done = true));
    const token = h.sent[0]!.payload.upload.token;
    const data = webm(500);
    handleStreamPiece(h.manager, 2, [token, 0, 0, b64(data)]);
    handleStreamEnd(h.manager, 2, [token, 1, data.length, 'video/webm', { durationMs: 1000, thumb: JPEG_B64 }]);
    await waitFor(() => done);
    const e = (await catalog.get(h.sent[0]!.payload.id))!;
    expect(e.file).toBeUndefined();
    expect(e.thumb).toBe(`.thumbs/${e.id}.jpg`);
    expect(e.targets).toEqual({ archive: { ok: true } });
    expect((await fsp.readdir(nodePath.join(saveRoot, '.tmp'))).length).toBe(0);
  });

  it('images: meta thumb over the latent path ends up as <file>.thumb.jpg and in the catalog', async () => {
    const { h, saveRoot, catalog } = real();
    let res: CaptureResult | undefined;
    h.manager.request({ player: 1, kind: 'image', targets: ['disk', 'callback'] }, (_e, r) => (res = r));
    const token = h.sent[0]!.payload.upload.token;
    const png = PNG(500);
    expect(handleLatentChunk(h.manager, 1, [token, 0, 1, png.length, 'image/png', b64(png), { width: 640, height: 360, thumb: JPEG_B64, hash: 'cd' }])).toBe(true);
    await waitFor(() => res !== undefined);
    expect(res!.data).toBe(`data:image/png;base64,${b64(png)}`);
    expect(Buffer.compare(await fsp.readFile(res!.path!), Buffer.from(png))).toBe(0);
    await fsp.stat(res!.path! + '.thumb.jpg');
    expect(await catalog.get(res!.id)).toMatchObject({ source: 'export', width: 640, sha256: res!.sha256 });
  });

  it('new API: callback above 32 MiB gives the path (a disk copy is made), compat keeps the data URI', async () => {
    const big = new Uint8Array(LARGE_RESULT_BYTES + 1000);
    big.set(PNG(10));
    const a = real({ maxImageBytes: 104857600, upload: { chunkBytes: 4194304 } });
    let res: CaptureResult | undefined;
    a.h.manager.request({ player: 1, kind: 'image', targets: ['callback'] }, (_e, r) => (res = r));
    const t1 = a.h.sent[0]!.payload.upload.token;
    const chunks = Math.ceil(big.length / 4194304);
    for (let i = 0; i < chunks; i++) expect(handleLatentChunk(a.h.manager, 1, [t1, i, chunks, big.length, 'image/png', b64(big.subarray(i * 4194304, (i + 1) * 4194304))])).toBe(true);
    await waitFor(() => res !== undefined);
    expect(res!.data).toBeUndefined();
    expect(res!.path).toBeTruthy();
    expect(res!.targets.callback).toMatchObject({ ok: true, path: res!.path });
    expect((await fsp.stat(res!.path!)).size).toBe(big.length);

    const b = real({ maxImageBytes: 104857600, upload: { chunkBytes: 4194304 } });
    const api = createApi({ manager: b.h.manager, config: b.config, compatRoot: b.saveRoot, log: b.log });
    let data: unknown;
    api.requestClientScreenshot(1, {}, (_e: unknown, d: unknown) => (data = d));
    const t2 = b.h.sent[0]!.payload.upload.token;
    for (let i = 0; i < chunks; i++) handleLatentChunk(b.h.manager, 1, [t2, i, chunks, big.length, 'image/png', b64(big.subarray(i * 4194304, (i + 1) * 4194304))]);
    await waitFor(() => data !== undefined);
    expect(typeof data).toBe('string');
    expect((data as string).startsWith('data:image/png;base64,')).toBe(true);
  }, 20_000);
});

describe('exports: source and by', () => {
  it('requestScreenshot/requestClip/requestReplay are "export" with the invoking resource; compat is "compat"', async () => {
    const { h, config, saveRoot, catalog } = real();
    const api = createApi({ manager: h.manager, config, compatRoot: saveRoot, log: makeLog().log, invokingResource: () => 'my_resource' });
    const sources: Record<string, unknown> = {};
    const finishImage = async (tag: string, player: number) => {
      const idx = h.sent.length - 1;
      const png = PNG(60);
      handleLatentChunk(h.manager, player, [h.sent[idx]!.payload.upload.token, 0, 1, png.length, 'image/png', b64(png)]);
      await waitFor(() => h.captured.length === Object.keys(sources).length + 1);
      sources[tag] = (await catalog.get(h.sent[idx]!.payload.id))!;
    };
    api.requestScreenshot(1, {}, () => {});
    await finishImage('export', 1);
    api.requestClientScreenshot(2, {}, () => {});
    await finishImage('compat', 2);
    expect(sources.export).toMatchObject({ source: 'export', by: { resource: 'my_resource' } });
    expect(sources.compat).toMatchObject({ source: 'compat' });
  });

  it('requestReplay fails with replay_off without contacting the client when disabled', () => {
    const h = makeHarness();
    const api = createApi({ manager: h.manager, config: h.config, compatRoot: '/x', log: makeLog().log });
    const out: unknown[] = [];
    api.requestReplay(1, { before: 10 }, (...a: unknown[]) => out.push(...a));
    expect(out[0]).toBe('replay_off');
    expect(h.sent).toHaveLength(0);
  });

  it('requestReplay sends kind replay with clamped options; commands use source command', () => {
    const h = makeHarness({}, { replay: { enabled: true, seconds: 20, maxAfterSeconds: 5 } });
    const api = createApi({ manager: h.manager, config: h.config, compatRoot: '/x', log: makeLog().log });
    api.requestReplay(1, { before: 99, after: 99, target: 'disk' }, () => {});
    expect(h.sent[0]!.payload.kind).toBe('replay');
    expect(h.sent[0]!.payload.opts).toMatchObject({ before: 20, after: 5 });
    api.runCommand('replay', { id: 7, name: 'Adm' }, 2, { before: 5, target: ['disk'] }, () => {});
    expect(h.sent[1]!.payload.kind).toBe('replay');
    expect(h.sent[1]!.payload.opts).toMatchObject({ before: 5, after: 0 });
  });

  it('a caller cannot choose source/flagged through options', async () => {
    const { h, config, saveRoot, catalog } = real();
    const api = createApi({ manager: h.manager, config, compatRoot: saveRoot, log: makeLog().log });
    api.requestScreenshot(1, { source: 'report', flagged: true, by: { name: 'fake' } }, () => {});
    const png = PNG(60);
    handleLatentChunk(h.manager, 1, [h.sent[0]!.payload.upload.token, 0, 1, png.length, 'image/png', b64(png)]);
    await waitFor(() => h.captured.length === 1);
    const e = (await catalog.get(h.sent[0]!.payload.id))!;
    expect(e.source).toBe('export');
    expect(e.flagged).toBeUndefined();
    expect(e.by).toBeUndefined();
  });
});

describe('parseMeta thumb/codec and the redactor', () => {
  it('reads thumb (+ restored from spaces) and codec', () => {
    const q = new Map([['thumb', JPEG_B64.replace('+', ' ')], ['codec', 'VP9']]);
    const m = parseMeta((k) => q.get(k) ?? null)!;
    expect(m.thumb).toBe(JPEG_B64);
    expect(m.codec).toBe('vp9');
    expect(parseMeta((k) => (k === 'thumb' ? 'not base64!!' : null))).toBeUndefined();
    expect(parseMeta((k) => (k === 'thumb' ? 'A'.repeat(70000) : null))).toBeUndefined();
    expect(parseMeta((k) => (k === 'codec' ? 'bad codec;' : null))).toBeUndefined();
  });
  it('the redactor hides the s3 secret key and presigned signatures', () => {
    const config = testConfig({ targets: { r2: { type: 's3', endpoint: 'https://a.example.com', bucket: 'b', accessKeyId: 'AK12345', secretAccessKey: 'SUPERSECRET' } } });
    const red = makeRedactor(config);
    const s = red('failed SUPERSECRET at https://a.example.com/b/k?X-Amz-Signature=0123abcdef&x=1');
    expect(s).not.toContain('SUPERSECRET');
    expect(s).not.toContain('0123abcdef');
  });
});
