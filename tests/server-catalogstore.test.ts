import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import { CatalogStore } from '../src/server/catalogstore';
import { runRetention } from '../src/server/maintenance';
import { createRecorder, decodeThumb, relativeInside } from '../src/server/record';
import { verifyCapture } from '../src/server/verify';
import { hashFile } from '../src/server/capturefile';
import type { CatalogEntry } from '../src/shared/catalog';
import { resolveSignSecret, shortHash, signCapture, verifySignature } from '../src/shared/signing';
import type { Capture } from '../src/server/targets';
import { PNG, makeLog, tempDir, testConfig } from './server-harness';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

function entry(id: string, time: string, over: Partial<CatalogEntry> = {}): CatalogEntry {
  return { id, time, kind: 'image', mime: 'image/png', bytes: 10, player: { id: 1, name: 'A' }, source: 'command', targets: {}, sha256: 'f'.repeat(64), blank: false, ...over };
}

describe('CatalogStore', () => {
  it('appends, reloads, flags, deletes (files too) and survives a torn last line', async () => {
    const root = tempDir();
    const file = nodePath.join(root, 'catalog.ndjson');
    const s = new CatalogStore({ file, root, now: () => new Date('2026-12-16T10:00:00Z') });
    await fsp.writeFile(nodePath.join(root, 'a.png'), 'x');
    await fsp.writeFile(nodePath.join(root, 'a.png.thumb.jpg'), 'x');
    await s.append(entry('a', '2026-12-16T09:00:00.000Z', { file: 'a.png', thumb: 'a.png.thumb.jpg' }));
    await s.append(entry('b', '2026-12-16T09:30:00.000Z'));
    expect(await s.flag('a')).toBe(true);
    expect(await s.flag('nope')).toBe(false);
    expect((await s.get('a'))!.flagged).toBe(true);
    expect((await s.list({ limit: 10, flagged: true })).items.map((e) => e.id)).toEqual(['a']);
    expect((await s.find('a.png'))!.id).toBe('a');
    expect((await s.find('b'))!.id).toBe('b');
    expect(await s.find('zzz')).toBeUndefined();

    await fsp.appendFile(file, '{"id":"torn","time":"x"'); // crashed write
    const s2 = new CatalogStore({ file, root });
    expect((await s2.all()).map((e) => e.id).sort()).toEqual(['a', 'b']);
    expect((await s2.get('a'))!.flagged).toBe(true);

    expect(await s2.unflag('a')).toBe(true);
    expect(await s2.delete('a')).toBe(true);
    expect(await s2.delete('a')).toBe(false);
    await expect(fsp.stat(nodePath.join(root, 'a.png'))).rejects.toThrow();
    await expect(fsp.stat(nodePath.join(root, 'a.png.thumb.jpg'))).rejects.toThrow();
    const s3 = new CatalogStore({ file, root });
    expect((await s3.all()).map((e) => e.id)).toEqual(['b']);
  });

  it('compacts on load when more than 30 % of the lines are updates', async () => {
    const root = tempDir();
    const file = nodePath.join(root, 'catalog.ndjson');
    const s = new CatalogStore({ file, root });
    for (let i = 0; i < 4; i++) await s.append(entry('e' + i, `2026-12-0${i + 1}T00:00:00.000Z`));
    await s.delete('e0', false);
    await s.delete('e1', false);
    expect((await fsp.readFile(file, 'utf8')).trim().split('\n')).toHaveLength(6);
    const s2 = new CatalogStore({ file, root });
    await s2.load();
    expect((await fsp.readFile(file, 'utf8')).trim().split('\n')).toHaveLength(2);
    expect((await s2.all()).map((e) => e.id).sort()).toEqual(['e2', 'e3']);
  });

  it('never deletes outside the root, even if the catalog was edited by hand', async () => {
    const root = tempDir();
    const outside = nodePath.join(tempDir(), 'victim.txt');
    await fsp.writeFile(outside, 'keep me');
    const s = new CatalogStore({ file: nodePath.join(root, 'catalog.ndjson'), root });
    await s.append(entry('evil', '2026-12-01T00:00:00.000Z', { file: nodePath.relative(root, outside).split(nodePath.sep).join('/') }));
    await s.delete('evil');
    expect(await fsp.readFile(outside, 'utf8')).toBe('keep me');
    expect(await s.filePath('evil')).toBeNull();
  });
});

describe('recorder', () => {
  async function setup(over: Record<string, unknown> = {}) {
    const root = tempDir();
    const catalog = new CatalogStore({ file: nodePath.join(root, 'catalog.ndjson'), root });
    const { log, lines } = makeLog();
    const config = testConfig(over);
    const rec = createRecorder({ config, saveRoot: root, catalog, secret: () => 'sekrit', now: () => new Date('2026-12-16T10:00:00.000Z'), log });
    return { root, catalog, rec, lines, config };
  }
  const cap = (over: Partial<Capture> = {}): Capture => {
    const bytes = PNG(40);
    return { id: 'abcd1234abcd1234', player: '7', playerName: 'Arda', kind: 'image', bytes, size: bytes.length, sha256: sha(bytes), mime: 'image/png', width: 640, height: 360, blank: false, placeholder: false, thumb: JPEG, reason: 'why', ...over };
  };

  it('writes <file>.thumb.jpg next to the disk file, signs and appends', async () => {
    const { root, catalog, rec } = await setup();
    const file = nodePath.join(root, 'sub', 'shot.png');
    const e = await rec({ cap: cap(), results: [{ ok: true, target: 'disk', path: file }, { ok: true, target: 'reports', url: 'https://cdn/x.png' }, { ok: true, target: 'callback', data: 'data:' }], source: 'command', by: { id: 3, name: 'Admin' }, hud: true });
    expect(e).toMatchObject({
      id: 'abcd1234abcd1234', time: '2026-12-16T10:00:00.000Z', kind: 'image', bytes: 48, file: 'sub/shot.png', thumb: 'sub/shot.png.thumb.jpg',
      player: { id: 7, name: 'Arda' }, source: 'command', by: { id: 3, name: 'Admin' }, reason: 'why', hud: true, width: 640,
    });
    expect(e.targets).toEqual({ disk: { ok: true }, reports: { ok: true, url: 'https://cdn/x.png' } });
    expect(e.sig).toBe(signCapture('sekrit', e.sha256, e.id, e.time));
    expect([...(await fsp.readFile(nodePath.join(root, 'sub', 'shot.png.thumb.jpg')))]).toEqual([...JPEG]);
    expect((await catalog.get(e.id))!.sig).toBe(e.sig);
  });

  it('without a disk file the thumb goes to .thumbs/<id>.jpg and no `file` is recorded', async () => {
    const { root, rec } = await setup();
    const e = await rec({ cap: cap(), results: [{ ok: true, target: 'reports', url: 'https://cdn/x.png' }], source: 'export', by: { resource: 'myres' } });
    expect(e.file).toBeUndefined();
    expect(e.thumb).toBe('.thumbs/abcd1234abcd1234.jpg');
    expect(e.by).toEqual({ resource: 'myres' });
    await fsp.stat(nodePath.join(root, '.thumbs', 'abcd1234abcd1234.jpg'));
  });

  it('thumbnails:false, compat and signing:false', async () => {
    const off = await setup({ thumbnails: false });
    expect((await off.rec({ cap: cap(), results: [{ ok: true, target: 'disk', path: nodePath.join(off.root, 'a.png') }], source: 'export' })).thumb).toBeUndefined();
    const compat = await setup();
    expect((await compat.rec({ cap: cap(), results: [{ ok: true, target: 'disk', path: nodePath.join(compat.root, 'a.png') }], source: 'compat' })).thumb).toBeUndefined();
    const nosig = await setup({ signing: { enabled: false } });
    expect((await nosig.rec({ cap: cap(), results: [], source: 'export' })).sig).toBeUndefined();
  });

  it('a file outside saveDir (compat fileName elsewhere) is not recorded as `file`; report is flagged', async () => {
    const { root, rec } = await setup();
    const e = await rec({ cap: cap({ thumb: undefined }), results: [{ ok: true, target: 'disk', path: nodePath.join(tempDir(), 'x.png') }], source: 'report', flagged: true });
    expect(e.file).toBeUndefined();
    expect(e.flagged).toBe(true);
    expect(relativeInside(root, nodePath.join(root, '..', 'x'))).toBeUndefined();
    expect(relativeInside(root, root)).toBeUndefined();
    expect(relativeInside(root, nodePath.join(root, 'a', 'b.png'))).toBe('a/b.png');
  });

  it('decodeThumb accepts only small base64 JPEGs', () => {
    expect([...decodeThumb(Buffer.from(JPEG).toString('base64'))!]).toEqual([...JPEG]);
    expect(decodeThumb(Buffer.from(PNG()).toString('base64'))).toBeUndefined();
    expect(decodeThumb('A'.repeat(65537))).toBeUndefined();
    expect(decodeThumb('not base64!')).toBeUndefined();
    expect(decodeThumb(undefined)).toBeUndefined();
    expect(decodeThumb('')).toBeUndefined();
  });
});

describe('signing and verify', () => {
  it('HMAC sign / verify', () => {
    const sig = signCapture('s', 'abc', 'id1', '2026-12-16T10:00:00.000Z');
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(verifySignature('s', sig, 'abc', 'id1', '2026-12-16T10:00:00.000Z')).toBe(true);
    expect(verifySignature('other', sig, 'abc', 'id1', '2026-12-16T10:00:00.000Z')).toBe(false);
    expect(verifySignature('s', sig, 'abd', 'id1', '2026-12-16T10:00:00.000Z')).toBe(false);
    expect(verifySignature('s', sig, 'abc', 'id2', '2026-12-16T10:00:00.000Z')).toBe(false);
    expect(verifySignature('s', sig, 'abc', 'id1', '2026-12-16T10:00:01.000Z')).toBe(false);
    expect(verifySignature('s', 'zz', 'abc', 'id1', 't')).toBe(false);
    expect(verifySignature('s', '', 'abc', 'id1', 't')).toBe(false);
    expect(shortHash('0123456789abcdef0123')).toBe('sha256:0123456789abcdef');
  });

  it('secret: convar first, else KVP, created once', () => {
    const kvp = new Map<string, string>();
    let n = 0;
    const src = (convar = '') => ({ getConvar: () => convar, kvpGet: (k: string) => kvp.get(k), kvpSet: (k: string, v: string) => void kvp.set(k, v), randomHex: () => 'r' + ++n });
    expect(resolveSignSecret(src('fromcfg'))).toBe('fromcfg');
    expect(kvp.size).toBe(0);
    expect(resolveSignSecret(src())).toBe('r1');
    expect(resolveSignSecret(src())).toBe('r1');
    expect(kvp.get('fxshot:sign_secret')).toBe('r1');
    expect(n).toBe(1);
  });

  async function stored() {
    const root = tempDir();
    const catalog = new CatalogStore({ file: nodePath.join(root, 'catalog.ndjson'), root });
    const rec = createRecorder({ config: testConfig(), saveRoot: root, catalog, secret: () => 'sekrit', now: () => new Date('2026-12-16T10:00:00.000Z'), log: makeLog().log });
    const bytes = PNG(500);
    const file = nodePath.join(root, 'shot.png');
    await fsp.writeFile(file, bytes);
    const e = await rec({ cap: { id: 'id0123456789abcd', player: '1', kind: 'image', bytes, size: bytes.length, sha256: sha(bytes), mime: 'image/png', blank: false, placeholder: false }, results: [{ ok: true, target: 'disk', path: file }], source: 'export' });
    return { root, catalog, file, e, bytes };
  }

  it('verifies an untouched file by id and by file name', async () => {
    const { catalog, e } = await stored();
    const deps = { catalog, secret: () => 'sekrit' as string | undefined };
    expect(await verifyCapture(deps, e.id)).toMatchObject({ ok: true, reason: 'ok', id: e.id });
    expect(await verifyCapture(deps, 'shot.png')).toMatchObject({ ok: true });
  });
  it('detects a changed file, a missing file, a forged signature, unknown ids', async () => {
    const { catalog, file, e, bytes } = await stored();
    const deps = { catalog, secret: () => 'sekrit' as string | undefined };
    expect(await verifyCapture({ ...deps, secret: () => 'other' }, e.id)).toMatchObject({ ok: false, reason: 'bad_signature' });
    expect(await verifyCapture({ ...deps, secret: () => undefined }, e.id)).toMatchObject({ ok: false, reason: 'no_secret' });
    const edited = new Uint8Array(bytes);
    edited[100] ^= 1;
    await fsp.writeFile(file, edited);
    expect(await verifyCapture(deps, e.id)).toMatchObject({ ok: false, reason: 'hash_mismatch' });
    await fsp.rm(file);
    expect(await verifyCapture(deps, e.id)).toMatchObject({ ok: false, reason: 'file_missing' });
    expect(await verifyCapture(deps, 'nope')).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await verifyCapture(deps, 42)).toMatchObject({ ok: false, reason: 'not_found' });
  });
  it('an entry without signature is reported as unsigned, one without file as no_file', async () => {
    const root = tempDir();
    const catalog = new CatalogStore({ file: nodePath.join(root, 'catalog.ndjson'), root });
    const bytes = PNG(20);
    await fsp.writeFile(nodePath.join(root, 'u.png'), bytes);
    await catalog.append(entry('u', '2026-12-01T00:00:00.000Z', { file: 'u.png', sha256: sha(bytes) }));
    await catalog.append(entry('r', '2026-12-01T00:00:01.000Z'));
    const deps = { catalog, secret: () => 'sekrit' as string | undefined };
    expect(await verifyCapture(deps, 'u')).toMatchObject({ ok: false, reason: 'unsigned' });
    expect(await verifyCapture(deps, 'r')).toMatchObject({ ok: false, reason: 'no_file' });
  });
  it('hashFile streams a file', async () => {
    const f = nodePath.join(tempDir(), 'h.bin');
    const data = new Uint8Array(300_000).map((_, i) => i & 0xff);
    await fsp.writeFile(f, data);
    expect(await hashFile(f)).toEqual({ sha256: sha(data), size: 300_000 });
  });
});

describe('runRetention', () => {
  it('deletes by age then size, removes files, skips flagged, appends delete ops', async () => {
    const root = tempDir();
    const catalog = new CatalogStore({ file: nodePath.join(root, 'catalog.ndjson'), root });
    const now = Date.parse('2026-12-31T00:00:00.000Z');
    const day = 86_400_000;
    const mk = async (id: string, ageDays: number, over: Partial<CatalogEntry> = {}) => {
      await fsp.writeFile(nodePath.join(root, id + '.png'), 'x'.repeat(100));
      await catalog.append(entry(id, new Date(now - ageDays * day).toISOString(), { file: id + '.png', bytes: 100, ...over }));
    };
    await mk('ancient', 90);
    await mk('ancientFlag', 90, { flagged: true });
    await mk('mid', 20);
    await mk('new1', 2);
    await mk('new2', 1);
    const { log, lines } = makeLog();
    const sum = await runRetention(catalog, { days: 30, maxTotalBytes: 250, keepFlagged: true }, now, log);
    expect(sum).toMatchObject({ deleted: 3, byAge: 1, bySize: 2 }); // flagged 100 + new2 100 fit into 250
    expect((await catalog.all()).map((e) => e.id).sort()).toEqual(['ancientFlag', 'new2']);
    await expect(fsp.stat(nodePath.join(root, 'ancient.png'))).rejects.toThrow();
    await fsp.stat(nodePath.join(root, 'ancientFlag.png'));
    expect(lines.join('\n')).toMatch(/retention: deleted 3/);
    const reloaded = new CatalogStore({ file: nodePath.join(root, 'catalog.ndjson'), root });
    expect((await reloaded.all()).map((e) => e.id).sort()).toEqual(['ancientFlag', 'new2']);
  });
});
