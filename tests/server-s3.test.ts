import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as nodePath from 'node:path';
import { nodePutSender } from '../src/server/nodeio';
import { deliverTargets, s3KeyOf } from '../src/server/targets';
import type { Capture, HttpSendRequest, TargetDeps } from '../src/server/targets';
import { presignQuery, signRequest } from '../src/shared/sigv4';
import { PNG, WEBM, makeLog, tempDir, testConfig } from './server-harness';

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}
let server: http.Server;
let base = '';
let seen: Seen[] = [];
let status = 200;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(parts) });
      res.statusCode = status;
      res.end(status === 200 ? '' : '<Error/>');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const NOW = new Date('2026-12-16T10:11:12.000Z');
const THUMB = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);

function s3cfg(over: Record<string, unknown> = {}) {
  return { type: 's3', endpoint: base, region: 'auto', bucket: 'evidence', accessKeyId: 'AKTEST', secretAccessKey: 'SKTEST', prefix: 'fxshot', ...over };
}
function cap(over: Partial<Capture> = {}): Capture {
  const bytes = over.bytes ?? PNG(2000);
  return { id: '0123456789abcdef', player: '12', playerName: 'Arda', kind: 'image', bytes, size: bytes.length, sha256: sha(bytes), mime: 'image/png', width: 640, height: 360, blank: false, placeholder: false, ...over };
}
function deps(config: ReturnType<typeof testConfig>, sends: HttpSendRequest[] = []): { deps: TargetDeps; lines: string[] } {
  const { log, lines } = makeLog();
  return {
    lines,
    deps: {
      config,
      saveRoot: tempDir(),
      fs: fsp,
      put: nodePutSender,
      send: async (r) => {
        sends.push(r);
        return { status: 200, headers: {}, body: JSON.stringify({ attachments: [{ url: 'https://cdn.discordapp.com/a/b.png' }] }) };
      },
      now: () => NOW,
      sleep: async () => undefined,
      log,
      randomId: () => 'rnd000',
    },
  };
}

describe('s3 target', () => {
  it('sends one signed streamed PUT (path style) with the file hash, and returns a presigned link', async () => {
    seen = [];
    status = 200;
    const config = testConfig({ targets: { r2: s3cfg() } });
    const c = cap();
    const { deps: d } = deps(config);
    const [r] = await deliverTargets(c, ['r2'], d);
    expect(r).toMatchObject({ ok: true, target: 'r2' });
    expect(seen).toHaveLength(1);
    const s = seen[0]!;
    const key = 'fxshot/fxshot_shot_0123456789abcdef.png';
    expect(s3KeyOf(config.targets.r2 as never, c)).toBe(key);
    expect(s.method).toBe('PUT');
    expect(s.url).toBe(`/evidence/${key}`);
    expect(s.headers['content-type']).toBe('image/png');
    expect(s.headers['x-amz-content-sha256']).toBe(c.sha256);
    expect(s.headers['x-amz-date']).toBe('20261216T101112Z');
    expect(s.headers['content-length']).toBe(String(c.size));
    expect(Buffer.compare(s.body, Buffer.from(c.bytes!))).toBe(0);
    // the signature is exactly what sigv4 computes for these inputs (host header includes the port)
    const host = new URL(base).host;
    const want = signRequest(
      { method: 'PUT', host, path: `/evidence/${key}`, headers: { 'content-type': 'image/png', 'x-amz-content-sha256': c.sha256, 'x-amz-date': '20261216T101112Z' }, payloadHash: c.sha256, amzDate: '20261216T101112Z' },
      { accessKeyId: 'AKTEST', secretAccessKey: 'SKTEST', region: 'auto' },
    );
    expect(s.headers.authorization).toBe(want.authorization);
    expect(s.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKTEST\/20261216\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    // presigned GET link
    const q = presignQuery({ method: 'GET', host, path: `/evidence/${key}`, expiresSeconds: 604800, amzDate: '20261216T101112Z' }, { accessKeyId: 'AKTEST', secretAccessKey: 'SKTEST', region: 'auto' });
    expect(r!.url).toBe(`${base}/evidence/${key}?${q.query}`);
    expect(r!.url).toContain('X-Amz-Expires=604800');
  });

  it('streams a file from disk (clips) and uses publicBaseUrl when set', async () => {
    seen = [];
    const config = testConfig({ targets: { r2: s3cfg({ publicBaseUrl: 'https://cdn.example.com/media/', prefix: '' }) } });
    const dir = tempDir();
    const file = nodePath.join(dir, 'clip.part');
    const bytes = new Uint8Array(900_000).map((_, i) => (i * 31) & 0xff);
    bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
    await fsp.writeFile(file, bytes);
    const c = cap({ kind: 'video', mime: 'video/webm', bytes: undefined, path: file, temp: true, size: bytes.length, sha256: sha(bytes) });
    const [r] = await deliverTargets(c, ['r2'], deps(config).deps);
    expect(r).toMatchObject({ ok: true, url: 'https://cdn.example.com/media/fxshot_clip_0123456789abcdef.webm' });
    expect(seen[0]!.url).toBe('/evidence/fxshot_clip_0123456789abcdef.webm');
    expect(seen[0]!.headers['content-length']).toBe(String(bytes.length));
    expect(Buffer.compare(seen[0]!.body, Buffer.from(bytes))).toBe(0);
  });

  it('non-2xx and connection errors are target_failed; the secret never reaches the log', async () => {
    seen = [];
    status = 403;
    const config = testConfig({ targets: { r2: s3cfg() } });
    const a = deps(config);
    expect((await deliverTargets(cap(), ['r2'], a.deps))[0]).toMatchObject({ ok: false, error: 'target_failed' });
    status = 200;
    const b = deps(testConfig({ targets: { r2: s3cfg({ endpoint: 'http://127.0.0.1:1' }) } }));
    expect((await deliverTargets(cap(), ['r2'], b.deps))[0]).toMatchObject({ ok: false, error: 'target_failed' });
    expect([...a.lines, ...b.lines].join('\n')).not.toContain('SKTEST');
  });

  it('per target maxBytes applies', async () => {
    const config = testConfig({ targets: { r2: s3cfg({ maxBytes: 65536 }) } });
    seen = [];
    expect((await deliverTargets(cap({ bytes: PNG(70_000) }), ['r2'], deps(config).deps))[0]).toMatchObject({ ok: false, error: 'too_large' });
    expect(seen).toHaveLength(0);
  });
});

describe('discord overflow', () => {
  // built lazily: the port of the local server is only known after beforeAll
  const mk = () => ({
    r2: s3cfg(),
    hook: { type: 'discord', webhook: 'https://discord.com/api/webhooks/123/SECRETTOKEN', maxBytes: 65536, overflow: 'r2' },
    plain: { type: 'discord', webhook: 'https://discord.com/api/webhooks/124/OTHERTOKEN', maxBytes: 65536 },
  });
  const big = () => cap({ bytes: PNG(100_000), thumb: THUMB });
  const text = (u: Uint8Array) => Buffer.from(u).toString('latin1');

  it('uploads to the s3 target and posts the link with the thumb as embed image (no media attachment)', async () => {
    seen = [];
    const sends: HttpSendRequest[] = [];
    const config = testConfig({ targets: mk() });
    const c = big();
    const [r] = await deliverTargets(c, ['hook'], deps(config, sends).deps);
    expect(r).toMatchObject({ ok: true, target: 'hook' });
    expect(r!.url).toContain('/evidence/fxshot/fxshot_shot_0123456789abcdef.png?X-Amz-Algorithm=');
    expect(seen).toHaveLength(1);
    expect(sends).toHaveLength(1);
    const body = text(sends[0]!.body);
    const json = JSON.parse(/name="payload_json"\r\n\r\n(.*?)\r\n--/s.exec(body)![1]!);
    expect(json.embeds[0].url).toBe(r!.url);
    expect(json.embeds[0].image.url).toBe('attachment://thumb.jpg');
    expect(json.embeds[0].footer.text).toBe(`sha256:${c.sha256.slice(0, 16)}`);
    expect(body).toContain('name="files[0]"; filename="thumb.jpg"');
    expect(body).not.toContain('filename="fxshot_shot_');
    expect(body).not.toContain(text(c.bytes!.subarray(20, 80))); // the media itself is not in the message
  });

  it('reuses the s3 upload when the s3 target was requested as well (one PUT)', async () => {
    seen = [];
    const sends: HttpSendRequest[] = [];
    const res = await deliverTargets(big(), ['hook', 'r2'], deps(testConfig({ targets: mk() }), sends).deps);
    expect(res.map((x) => x.ok)).toEqual([true, true]);
    expect(seen).toHaveLength(1);
    expect(res[0]!.url).toBe(res[1]!.url);
  });

  it('small files are attached as before; without overflow a big file is skipped as too_large', async () => {
    seen = [];
    const sends: HttpSendRequest[] = [];
    const config = testConfig({ targets: mk() });
    await deliverTargets(cap({ bytes: PNG(100) }), ['hook'], deps(config, sends).deps);
    expect(seen).toHaveLength(0);
    expect(text(sends[0]!.body)).toContain('filename="fxshot_shot_012345.png"');
    const r = await deliverTargets(big(), ['plain'], deps(config, sends).deps);
    expect(r[0]).toMatchObject({ ok: false, error: 'too_large' });
    expect(sends).toHaveLength(1);
  });

  it('a failing s3 upload fails the discord target; a file above the s3 limit too', async () => {
    seen = [];
    status = 500;
    const sends: HttpSendRequest[] = [];
    expect((await deliverTargets(big(), ['hook'], deps(testConfig({ targets: mk() }), sends).deps))[0]).toMatchObject({ ok: false, error: 'target_failed' });
    expect(sends).toHaveLength(0);
    status = 200;
    const small = { ...mk(), r2: s3cfg({ maxBytes: 70_000 }) };
    expect((await deliverTargets(big(), ['hook'], deps(testConfig({ targets: small }), sends).deps))[0]).toMatchObject({ ok: false, error: 'too_large' });
  });

  it('videos carry thumb.jpg as the embed image even when they are attached', async () => {
    const sends: HttpSendRequest[] = [];
    const bytes = WEBM(500);
    const c = cap({ kind: 'video', mime: 'video/webm', bytes, size: bytes.length, sha256: sha(bytes), thumb: THUMB, durationMs: 4000 });
    await deliverTargets(c, ['hook'], deps(testConfig({ targets: mk() }), sends).deps);
    const body = text(sends[0]!.body);
    const json = JSON.parse(/name="payload_json"\r\n\r\n(.*?)\r\n--/s.exec(body)![1]!);
    expect(json.embeds[0].image.url).toBe('attachment://thumb.jpg');
    expect(body).toContain('name="files[0]"; filename="fxshot_clip_012345.webm"');
    expect(body).toContain('name="files[1]"; filename="thumb.jpg"');
  });
});
