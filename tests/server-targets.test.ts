import { afterAll, describe, expect, it } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as nodePath from 'node:path';
import { createHash } from 'node:crypto';
import { deliverTargets, makeRedactor } from '../src/server/targets';
import type { Capture, HttpSendRequest, HttpSendResponse, TargetDeps } from '../src/server/targets';
import { nodePutSender } from '../src/server/nodeio';
import { PNG, WEBM, makeLog, testConfig } from './server-harness';

const tmp = fsp.mkdtemp(nodePath.join(os.tmpdir(), 'fxshot-test-'));
afterAll(async () => fsp.rm(await tmp, { recursive: true, force: true }));

const WEBHOOK = 'https://discord.com/api/webhooks/123/SECRETTOKEN';

function cap(over: Partial<Capture> = {}): Capture {
  const base: Capture = { id: 'abcdef123456', player: '12', playerName: 'Arda', kind: 'image', bytes: PNG(100), size: 0, sha256: '', mime: 'image/png', width: 640, height: 360, blank: false, placeholder: false, reason: 'because' };
  const c = { ...base, ...over };
  if (c.bytes && over.size === undefined) c.size = c.bytes.length;
  if (c.bytes && over.sha256 === undefined) c.sha256 = createHash('sha256').update(c.bytes).digest('hex');
  return c;
}

async function mkDeps(over: Partial<TargetDeps> = {}, sends: HttpSendRequest[] = [], respond?: (r: HttpSendRequest, n: number) => HttpSendResponse | Error) {
  const { log, lines } = makeLog();
  const sleeps: number[] = [];
  let n = 0;
  const deps: TargetDeps = {
    config: testConfig(),
    saveRoot: nodePath.join(await tmp, 'caps'),
    fs: fsp,
    put: nodePutSender,
    send: async (r) => {
      sends.push(r);
      const out = respond ? respond(r, n++) : { status: 200, headers: {}, body: '{}' };
      if (out instanceof Error) throw out;
      return out;
    },
    now: () => new Date(2026, 11, 15, 21, 4, 5),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    log,
    randomId: () => Math.random().toString(16).slice(2, 8),
    ...over,
  };
  return { deps, lines, sleeps, sends };
}

const text = (u: Uint8Array) => Buffer.from(u).toString('latin1');

describe('deliverTargets: callback and disk', () => {
  it('callback returns a data URI for images, unsupported for video', async () => {
    const { deps } = await mkDeps();
    const [r] = await deliverTargets(cap(), ['callback'], deps);
    expect(r!.ok).toBe(true);
    expect(r!.data).toBe('data:image/png;base64,' + Buffer.from(cap().bytes!).toString('base64'));
    const [v] = await deliverTargets(cap({ kind: 'video', bytes: WEBM(), mime: 'video/webm' }), ['callback'], deps);
    expect(v).toMatchObject({ ok: false, error: 'unsupported' });
  });

  it('disk writes an auto-named file (mkdir -p) and never overwrites', async () => {
    const { deps } = await mkDeps();
    const [a] = await deliverTargets(cap(), ['disk'], deps);
    expect(a!.ok).toBe(true);
    expect(nodePath.basename(a!.path!)).toBe('2026-12-15_21-04-05_p12_shot_abcdef.png');
    expect(nodePath.dirname(a!.path!)).toBe(deps.saveRoot);
    expect(Array.from(await fsp.readFile(a!.path!))).toEqual(Array.from(cap().bytes!));
    // same capture id + second again: different file, first untouched
    const [b] = await deliverTargets(cap({ bytes: PNG(5) }), ['disk'], deps);
    expect(b!.ok).toBe(true);
    expect(b!.path).not.toBe(a!.path);
    expect((await fsp.readFile(a!.path!)).length).toBe(cap().bytes!.length);
  });

  it('disk with a compat diskPath overwrites and creates directories', async () => {
    const { deps } = await mkDeps();
    const p = nodePath.join(await tmp, 'compat', 'sub', 'x.png');
    await deliverTargets(cap({ diskPath: p, bytes: PNG(10) }), ['disk'], deps);
    const [r] = await deliverTargets(cap({ diskPath: p, bytes: PNG(20) }), ['disk'], deps);
    expect(r).toMatchObject({ ok: true, path: p });
    expect((await fsp.readFile(p)).length).toBe(8 + 20);
  });

  it('disk failure is target_failed, others continue', async () => {
    const denied = async (): Promise<never> => { throw Object.assign(new Error('EACCES: denied'), { code: 'EACCES' }); };
    const bad = { ...fsp, mkdir: async () => undefined, writeFile: denied };
    const { deps, lines } = await mkDeps({ fs: bad });
    const res = await deliverTargets(cap(), ['disk', 'callback'], deps);
    expect(res[0]).toMatchObject({ ok: false, error: 'target_failed' });
    expect(res[1]!.ok).toBe(true);
    expect(lines.some((l) => l.startsWith('E '))).toBe(true);
  });

  it('unknown target name => bad_request', async () => {
    const { deps } = await mkDeps();
    expect((await deliverTargets(cap(), ['nope'], deps))[0]).toMatchObject({ ok: false, error: 'bad_request' });
  });
});

describe('deliverTargets: per-target maxBytes', () => {
  it('too_large only for the target that is too small', async () => {
    const sends: HttpSendRequest[] = [];
    const { deps } = await mkDeps({}, sends);
    const big = cap({ bytes: PNG(70_000) });
    const res = await deliverTargets(big, ['tiny', 'archive', 'callback'], deps);
    expect(res.find((r) => r.target === 'tiny')).toMatchObject({ ok: false, error: 'too_large' });
    expect(res.find((r) => r.target === 'archive')!.ok).toBe(true);
    expect(res.find((r) => r.target === 'callback')!.ok).toBe(true);
    expect(sends).toHaveLength(1);
    expect(sends[0]!.url).toBe('https://store.example.com/up/KEY123');
  });
});

describe('deliverTargets: discord', () => {
  const okBody = JSON.stringify({ id: '1', attachments: [{ url: 'https://cdn.discordapp.com/attachments/1/2/shot.png' }] });

  it('builds a wait=true multipart with payload_json and files[0] and returns the attachment URL', async () => {
    const sends: HttpSendRequest[] = [];
    const { deps } = await mkDeps({}, sends, () => ({ status: 200, headers: {}, body: okBody }));
    const [r] = await deliverTargets(cap({ discordContent: 'hello @everyone' }), ['reports'], deps);
    expect(r).toEqual({ ok: true, target: 'reports', url: 'https://cdn.discordapp.com/attachments/1/2/shot.png', msg: '1' });
    expect(sends).toHaveLength(1);
    const s = sends[0]!;
    expect(s.url).toBe(WEBHOOK + '?wait=true');
    expect(s.method).toBe('POST');
    expect(s.timeoutMs).toBe(30_000);
    const m = /^multipart\/form-data; boundary=(.+)$/.exec(s.headers['Content-Type']!);
    expect(m).toBeTruthy();
    const body = text(s.body);
    expect(body.startsWith(`--${m![1]}\r\n`)).toBe(true);
    expect(body).toContain('name="payload_json"');
    expect(body).toContain('name="files[0]"; filename="fxshot_shot_abcdef.png"');
    expect(body).toContain('Content-Type: image/png');
    const json = JSON.parse(/name="payload_json"\r\n\r\n(.*?)\r\n--/s.exec(body)![1]!);
    expect(json.allowed_mentions).toEqual({ parse: [] });
    expect(json.content).toContain('hello');
    expect(json.content).not.toContain('@everyone');
    expect(json.embeds[0].description).toBe('because');
    expect(json.embeds[0].image.url).toBe('attachment://fxshot_shot_abcdef.png');
    expect(json.embeds[0].fields.find((f: { name: string }) => f.name === 'Player').value).toBe('Arda (#12)');
    // the raw image bytes are embedded
    expect(body).toContain(text(cap().bytes!));
  });

  it('retries once after 429 retry_after, then succeeds', async () => {
    const sends: HttpSendRequest[] = [];
    const { deps, sleeps } = await mkDeps({}, sends, (_r, n) => (n === 0 ? { status: 429, headers: {}, body: '{"retry_after": 0.5}' } : { status: 200, headers: {}, body: okBody }));
    const [r] = await deliverTargets(cap(), ['reports'], deps);
    expect(r!.ok).toBe(true);
    expect(sends).toHaveLength(2);
    expect(sleeps).toEqual([500]);
  });

  it('gives up after a second 429', async () => {
    const sends: HttpSendRequest[] = [];
    const { deps } = await mkDeps({}, sends, () => ({ status: 429, headers: {}, body: '{"retry_after": 1}' }));
    const [r] = await deliverTargets(cap(), ['reports'], deps);
    expect(r).toMatchObject({ ok: false, error: 'target_failed' });
    expect(sends).toHaveLength(2);
  });

  it('non-2xx is target_failed and logs no secret', async () => {
    const { deps, lines } = await mkDeps({}, [], () => ({ status: 404, headers: {}, body: 'Unknown Webhook' }));
    const [r] = await deliverTargets(cap(), ['reports'], deps);
    expect(r).toMatchObject({ ok: false, error: 'target_failed' });
    expect(lines.join('\n')).not.toContain('SECRETTOKEN');
  });

  it('redacts the webhook (full URL, path and token) from error logs', async () => {
    const err = Object.assign(new Error(`connect ECONNREFUSED while posting to ${WEBHOOK}?wait=true (path /api/webhooks/123/SECRETTOKEN)`), { code: 'ECONNREFUSED' });
    const { deps, lines } = await mkDeps({}, [], () => err);
    const [r] = await deliverTargets(cap(), ['reports'], deps);
    expect(r).toMatchObject({ ok: false, error: 'target_failed' });
    const all = lines.join('\n');
    expect(all).toContain('ECONNREFUSED');
    expect(all).not.toContain('SECRETTOKEN');
    expect(all).not.toContain('discord.com/api/webhooks');
    expect(all).toContain('[redacted]');
  });

  it('video clips are sent with the webm content type', async () => {
    const sends: HttpSendRequest[] = [];
    const { deps } = await mkDeps({}, sends, () => ({ status: 200, headers: {}, body: okBody }));
    await deliverTargets(cap({ kind: 'video', bytes: WEBM(200), mime: 'video/webm', durationMs: 5000 }), ['reports'], deps);
    const body = text(sends[0]!.body);
    expect(body).toContain('filename="fxshot_clip_abcdef.webm"');
    expect(body).toContain('Content-Type: video/webm');
    expect(body).not.toContain('attachment://');
  });
});

describe('deliverTargets: http target', () => {
  it('posts multipart with the configured field and headers; Content-Type is ours', async () => {
    const sends: HttpSendRequest[] = [];
    const { deps } = await mkDeps({}, sends, () => ({ status: 201, headers: {}, body: '{"data":{"url":"https://store.example.com/f/1.png"}}' }));
    const [r] = await deliverTargets(cap(), ['archive'], deps);
    expect(r).toMatchObject({ ok: true, url: 'https://store.example.com/f/1.png' });
    const s = sends[0]!;
    expect(s.headers['Authorization']).toBe('Bearer HEADERSECRET');
    expect(s.headers['Content-Type']).toMatch(/^multipart\/form-data/);
    expect(text(s.body)).toContain('name="file"; filename="fxshot_shot_abcdef.png"');
  });

  it('redacts URL path secrets and header values', () => {
    const red = makeRedactor(testConfig());
    const s = red('x https://store.example.com/up/KEY123 y Bearer HEADERSECRET z /api/webhooks/123/SECRETTOKEN');
    expect(s).not.toContain('KEY123');
    expect(s).not.toContain('HEADERSECRET');
    expect(s).not.toContain('SECRETTOKEN');
  });

  it('a throwing sender only fails its own target', async () => {
    const { deps } = await mkDeps({}, [], () => new Error('boom'));
    const res = await deliverTargets(cap(), ['archive', 'callback'], deps);
    expect(res[0]).toMatchObject({ ok: false, error: 'target_failed' });
    expect(res[1]!.ok).toBe(true);
  });
});

describe('deliverTargets: files (streamed clips)', () => {
  async function tempClip(len = 3000) {
    const dir = nodePath.join(await tmp, 'tmpclips');
    await fsp.mkdir(dir, { recursive: true });
    const bytes = WEBM(len);
    const path = nodePath.join(dir, `c${Math.random().toString(16).slice(2)}.part`);
    await fsp.writeFile(path, bytes);
    return { path, bytes, cap: cap({ kind: 'video', mime: 'video/webm', bytes: undefined, path, temp: true, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }) };
  }
  const exists = (p: string) => fsp.access(p).then(() => true, () => false);

  it('the first disk target moves the temp file; the name follows the pattern; the path is updated', async () => {
    const { deps } = await mkDeps();
    const { path, bytes, cap: c } = await tempClip();
    const [r] = await deliverTargets(c, ['disk'], deps);
    expect(r).toMatchObject({ ok: true });
    expect(nodePath.basename(r!.path!)).toBe('2026-12-15_21-04-05_p12_clip_abcdef.webm');
    expect(await exists(path)).toBe(false);
    expect(Array.from(await fsp.readFile(r!.path!))).toEqual(Array.from(bytes));
    expect(c.path).toBe(r!.path);
    expect(c.temp).toBe(false);
  });

  it('disk first, then the other targets read the moved file; a second disk copy keeps the first', async () => {
    const sends: HttpSendRequest[] = [];
    const { deps } = await mkDeps({}, sends, () => ({ status: 201, headers: {}, body: '{}' }));
    const { path, bytes, cap: c } = await tempClip();
    const res = await deliverTargets(c, ['archive', 'disk'], deps);
    expect(res.map((x) => x.target)).toEqual(['archive', 'disk']);
    expect(res.every((x) => x.ok)).toBe(true);
    expect(text(sends[0]!.body)).toContain(text(bytes));
    expect(await exists(path)).toBe(false);
    const again = await deliverTargets(c, ['disk'], deps); // not temp any more: copy, never overwrite
    expect(again[0]!.ok).toBe(true);
    expect(again[0]!.path).not.toBe(res[1]!.path);
    expect(await exists(res[1]!.path!)).toBe(true);
  });

  it('without a disk target the temp file stays for the caller to remove', async () => {
    const { deps } = await mkDeps({}, [], () => ({ status: 201, headers: {}, body: '{}' }));
    const { path, cap: c } = await tempClip();
    await deliverTargets(c, ['archive'], deps);
    expect(await exists(path)).toBe(true);
  });

  it('a compat diskPath overwrites an existing file from a temp file', async () => {
    const { deps } = await mkDeps();
    const dest = nodePath.join(await tmp, 'compat2', 'v.webm');
    await fsp.mkdir(nodePath.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, 'old');
    const { bytes, cap: c } = await tempClip(100);
    const [r] = await deliverTargets({ ...c, diskPath: dest }, ['disk'], deps);
    expect(r).toMatchObject({ ok: true, path: dest });
    expect((await fsp.readFile(dest)).length).toBe(bytes.length);
  });

  it('sizes use cap.size (not bytes) for the per target limit', async () => {
    const { deps } = await mkDeps();
    const { cap: c } = await tempClip(70_000);
    expect((await deliverTargets(c, ['tiny'], deps))[0]).toMatchObject({ ok: false, error: 'too_large' });
  });
});
