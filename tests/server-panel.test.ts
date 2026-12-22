import { describe, expect, it } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import { CatalogStore } from '../src/server/catalogstore';
import { PANEL_SMALL_RESPONSE, createPanel, toPanelEntry } from '../src/server/panel';
import type { PanelDeps } from '../src/server/panel';
import { createSettings } from '../src/server/settings';
import type { SettingChange } from '../src/server/settings';
import type { RequestCallback, RequestParams } from '../src/server/requests';
import type { Capture, TargetResult } from '../src/server/targets';
import type { CatalogEntry } from '../src/shared/catalog';
import { OP_PERM, PANEL_OPS, parseCaptureArgs, parseListArgs, parsePlayerArgs, parseSendToArgs } from '../src/shared/panelops';
import type { PanelResult } from '../src/shared/panelops';
import { makeLog, tempDir, testConfig } from './server-harness';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);

function entry(id: string, time: string, over: Partial<CatalogEntry> = {}): CatalogEntry {
  return { id, time, kind: 'image', mime: 'image/png', bytes: 10, player: { id: 5, name: 'Alice', license: 'license:abc' }, source: 'command', targets: {}, sha256: 'f'.repeat(64), sig: 'sig', blank: false, ...over };
}

async function rig(opts: { aces?: string[]; cfg?: Record<string, unknown>; entries?: CatalogEntry[]; current?: { id: string; kind: 'image' | 'video' | 'replay'; source: string } | null } = {}) {
  const root = tempDir();
  const catalog = new CatalogStore({ file: nodePath.join(root, 'catalog.ndjson'), root, now: () => new Date('2026-12-16T12:00:00Z') });
  for (const e of opts.entries ?? []) await catalog.append(e);
  const aces = new Set(opts.aces ?? ['fxshot.panel', 'fxshot.capture', 'fxshot.live', 'fxshot.manage']);
  const res: { src: string; rid: string; result: PanelResult; latent: boolean }[] = [];
  const evs: { src: string; name: string; data: any }[] = [];
  const opens: { src: string; payload: any }[] = [];
  const requests: { p: RequestParams; cb: RequestCallback }[] = [];
  const delivered: { cap: Capture; targets: string[] }[] = [];
  const mediaStarts: any[] = [];
  const mediaCancels: string[] = [];
  const liveCalls: any[] = [];
  const stops: [string, string][] = [];
  const current: { id: string; kind: 'image' | 'video' | 'replay'; source: string } | undefined = opts.current === undefined ? { id: 'req1', kind: 'video', source: 'panel' } : opts.current ?? undefined;
  const config = testConfig({ panel: { pageSize: 2 }, replay: { enabled: true }, ...(opts.cfg ?? {}) });
  let kvp: string | null = null;
  const changes: SettingChange[] = [];
  const settings = createSettings({ config, raw: { panel: { pageSize: 2 }, replay: { enabled: true }, ...(opts.cfg ?? {}) }, getConvar: () => 'SECRET', kvp: { get: () => kvp, set: (v) => (kvp = v) }, onChange: (c) => void changes.push(...c) });
  const logged = makeLog();
  const deps: PanelDeps = {
    config,
    settings,
    catalog,
    allowed: (src, ace) => aces.has(ace) && src !== '99',
    playerName: (s) => (s === '1' ? 'Admin' : undefined),
    players: () => [{ id: 5, name: 'Alice', ping: 30 }],
    request: (p, cb) => requests.push({ p, cb }),
    verify: async (id) => ({ ok: true, reason: 'ok', id, sha256: 'x' }),
    deliver: async (cap, targets) => {
      delivered.push({ cap, targets });
      return targets.map((t): TargetResult => (t === 'tiny' ? { ok: false, target: t, error: 'too_large' } : { ok: true, target: t, url: 'https://cdn.example/x' }));
    },
    media: {
      start: async (...a: unknown[]) => {
        mediaStarts.push(a);
      },
      cancel: (a: string) => {
        mediaCancels.push(a);
        return true;
      },
    } as PanelDeps['media'],
    discordLink: async (webhook, id, _kind, t) => (t.msg ? `https://cdn.discordapp.com/${id}?hook=${webhook.length > 0}` : null),
    live: {
      start: (w: string, p: string, t?: unknown) => {
        liveCalls.push(['start', w, p, ...(t ? [t] : [])]);
        return p === '5'
          ? { ok: true as const, sid: 'abcd', transport: 'relay' as const, params: { fps: 15, height: 480, bitrate: 900000, minBitrate: 150000 } }
          : p === '7'
            ? { ok: false as const, error: 'watch_limit' as const }
            : { ok: false as const, error: 'player_dropped' as const };
      },
      params: (w: string, p: string, patch: unknown) => {
        liveCalls.push(['params', w, p, patch]);
        return p === '5' ? { height: 360, fps: 10 } : null;
      },
      rate: (w: string, p: string, bitrate: number) => {
        liveCalls.push(['rate', w, p, bitrate]);
        return p === '5' ? 700000 : null;
      },
      isWatching: (w: string, p: string) => p === '5' && w !== '2',
      stopWatch: (w: string, p: string) => {
        liveCalls.push(['stop', w, p]);
        return true;
      },
      isLive: (p: string) => p === '5',
    } as unknown as PanelDeps['live'],
    currentRequest: (p: string) => (p === '5' ? current : undefined),
    stopRequest: (p: string, id: string) => void stops.push([p, id]),
    emitRes: (src, rid, result, latent) => res.push({ src, rid, result, latent }),
    emitEv: (src, name, data) => evs.push({ src, name, data }),
    emitOpen: (src, payload) => opens.push({ src, payload }),
    log: logged.log,
  };
  const panel = createPanel(deps);
  return { panel, catalog, root, aces, res, evs, opens, requests, delivered, mediaStarts, mediaCancels, liveCalls, stops, config, changes, lines: logged.lines, kvp: () => kvp };
}

describe('panel op contract', () => {
  it('maps every op to a permission', () => {
    expect(Object.keys(OP_PERM).sort()).toEqual([...PANEL_OPS].sort());
    expect(OP_PERM.verify).toBe('panel');
    expect(OP_PERM.capture).toBe('capture');
    expect(OP_PERM.liveStart).toBe('live');
    expect(OP_PERM.delete).toBe('manage');
    expect(OP_PERM.sendTo).toBe('manage');
  });

  it('validates args', () => {
    expect(parsePlayerArgs({ player: 5 })).toBe('5');
    expect(parsePlayerArgs({ player: '12' })).toBe('12');
    for (const bad of [null, {}, { player: 0 }, { player: -1 }, { player: 1.5 }, { player: 'a' }, { player: '1e3' }, { player: 999999 }]) expect(parsePlayerArgs(bad)).toBeNull();
    expect(parseListArgs(undefined, 24)).toEqual({ limit: 24 });
    expect(parseListArgs({ player: 'bob', kind: 'video', source: 'panel', flagged: true, text: 'x', before: 't|i', junk: 1 }, 10)).toEqual({ limit: 10, player: 'bob', kind: 'video', source: 'panel', flagged: true, text: 'x', before: 't|i' });
    for (const bad of ['x', { kind: 'gif' }, { source: 'web' }, { flagged: 'yes' }, { text: 5 }]) expect(parseListArgs(bad, 10)).toBeNull();
    const lim = { maxClipSeconds: 30, replaySeconds: 30, replayMaxAfter: 10 };
    expect(parseCaptureArgs({ player: 5, kind: 'video', options: { duration: 99, quality: 'low', evil: 1 }, reason: ' hi\n there ' }, lim)).toEqual({ player: '5', kind: 'video', options: { duration: 30, quality: 'low' }, reason: 'hi  there' });
    expect(parseCaptureArgs({ player: 5, kind: 'replay', options: { before: 20, after: 99, quality: 'high' } }, lim)!.options).toEqual({ before: 20, after: 10 });
    expect(parseCaptureArgs({ player: 5, kind: 'image' }, lim)!.options).toEqual({});
    for (const bad of [{ player: 5, kind: 'gif' }, { player: 5, kind: 'image', options: { quality: 'ultra' } }, { player: 5, kind: 'video', options: { duration: 'x' } }, { player: 5, kind: 'image', targets: [] }, { player: 5, kind: 'image', targets: [1] }, { kind: 'image' }]) expect(parseCaptureArgs(bad, lim)).toBeNull();
    expect(parseSendToArgs({ id: 'abc', target: 'reports' })).toEqual({ id: 'abc', target: 'reports' });
    expect(parseSendToArgs({ id: 'abc', target: '../x' })).toBeNull();
  });
});

describe('panel handle: gating and rid', () => {
  it('echoes the rid and answers bad_request for unknown ops and bad args', async () => {
    const r = await rig();
    await r.panel.handle('1', 'nope', 'rid-1', {});
    await r.panel.handle('1', 'flag', 'rid-2', { id: '../x' });
    await r.panel.handle('1', 42, 'rid-3', {});
    expect(r.res.map((x) => [x.rid, x.result])).toEqual([
      ['rid-1', { ok: false, error: 'bad_request' }],
      ['rid-2', { ok: false, error: 'bad_request' }],
      ['rid-3', { ok: false, error: 'bad_request' }],
    ]);
  });

  it('cannot answer without a usable rid', async () => {
    const r = await rig();
    await r.panel.handle('1', 'players', undefined, {});
    await r.panel.handle('1', 'players', 'bad rid!', {});
    await r.panel.handle('1', 'players', 'x'.repeat(100), {});
    expect(r.res).toEqual([]);
  });

  it('checks the ACE of every op and answers forbidden', async () => {
    const r = await rig({ aces: ['fxshot.panel'], entries: [entry('a1', '2026-12-16T10:00:00.000Z')] });
    const ops: [string, unknown][] = [
      ['capture', { player: 5, kind: 'image' }],
      ['liveStart', { player: 5 }],
      ['liveStop', { player: 5 }],
      ['flag', { id: 'a1' }],
      ['unflag', { id: 'a1' }],
      ['delete', { id: 'a1' }],
      ['sendTo', { id: 'a1', target: 'reports' }],
    ];
    for (const [op, args] of ops) await r.panel.handle('1', op, `r-${op}`, args);
    expect(r.res.every((x) => !x.result.ok && x.result.error === 'forbidden')).toBe(true);
    expect(r.res).toHaveLength(ops.length);
    expect(r.requests).toEqual([]);
    expect(r.liveCalls).toEqual([]);
    expect((await r.catalog.get('a1'))!.flagged).toBeUndefined();
    // panel-level ops still work
    await r.panel.handle('1', 'players', 'p', {});
    await r.panel.handle('1', 'verify', 'v', { id: 'a1' });
    await r.panel.handle('1', 'list', 'l', {});
    expect(r.res.slice(ops.length).every((x) => x.result.ok)).toBe(true);
  });

  it('refuses everything without fxshot.panel, and when the panel is disabled', async () => {
    const r = await rig({ aces: ['fxshot.manage'] });
    await r.panel.handle('1', 'flag', 'a', { id: 'x' });
    expect(r.res[0]!.result).toEqual({ ok: false, error: 'forbidden' });
    const off = await rig({ cfg: { panel: { enabled: false } } });
    await off.panel.handle('1', 'players', 'a', {});
    expect(off.res[0]!.result).toEqual({ ok: false, error: 'forbidden' });
    expect(off.panel.open('1')).toBe(false);
  });

  it('opens with perms, locale, page size and target names; refuses without fxshot.panel', async () => {
    const r = await rig({ aces: ['fxshot.panel', 'fxshot.live'], cfg: { locale: 'tr' } });
    expect(r.panel.open('1')).toBe(true);
    const p = r.opens[0]!.payload;
    expect(p.perms).toEqual({ panel: true, capture: false, live: true, manage: false, settings: false });
    expect(p.locale).toBe('tr');
    expect(p.pageSize).toBe(2);
    expect(p.targets).toEqual(['reports', 'archive', 'tiny']);
    expect(p.features.replay).toBe(true);
    expect(p.accent).toBe('#228be6');
    expect(p.admin.id).toBe(1);
    const none = await rig({ aces: [] });
    expect(none.panel.open('1')).toBe(false);
    expect(none.opens).toEqual([]);
  });
});

describe('panel ops', () => {
  it('players lists online players with availability', async () => {
    const r = await rig();
    await r.panel.handle('1', 'players', 'p', undefined);
    expect(r.res[0]!.result).toEqual({ ok: true, data: { players: [{ id: 5, name: 'Alice', ping: 30, replay: true, live: true, watched: true }] } });
  });

  it('list pages newest first with a cursor, filters, and inlines thumbs as data URIs', async () => {
    const root0 = await rig();
    const thumbRel = 'a.png.thumb.jpg';
    await fsp.writeFile(nodePath.join(root0.root, thumbRel), JPEG);
    await root0.catalog.append(entry('e1', '2026-12-16T10:00:00.000Z', { thumb: thumbRel, file: 'a.png' }));
    await root0.catalog.append(entry('e2', '2026-12-16T11:00:00.000Z', { kind: 'video', player: { id: 6, name: 'Bob' } }));
    await root0.catalog.append(entry('e3', '2026-12-16T12:00:00.000Z', { thumb: 'missing.jpg' }));
    await root0.panel.handle('1', 'list', 'l1', {});
    const first = root0.res[0]!.result as { ok: true; data: { items: any[]; next?: string } };
    expect(first.data.items.map((e) => e.id)).toEqual(['e3', 'e2']); // pageSize 2
    expect(first.data.next).toBeTruthy();
    expect(first.data.items[0].thumb).toBeUndefined(); // thumb file missing: no thumb, no error
    expect(JSON.stringify(first)).not.toContain('license');
    expect(JSON.stringify(first)).not.toContain('"file"');
    await root0.panel.handle('1', 'list', 'l2', { before: first.data.next });
    const second = root0.res[1]!.result as { ok: true; data: { items: any[]; next?: string } };
    expect(second.data.items.map((e) => e.id)).toEqual(['e1']);
    expect(second.data.next).toBeUndefined();
    expect(second.data.items[0].thumb).toBe(`data:image/jpeg;base64,${JPEG.toString('base64')}`);
    expect(second.data.items[0]).toMatchObject({ hasFile: true, signed: true, flagged: false });
    await root0.panel.handle('1', 'list', 'l3', { kind: 'video' });
    expect(((root0.res[2]!.result as any).data.items as any[]).map((e) => e.id)).toEqual(['e2']);
    await root0.panel.handle('1', 'list', 'l4', { player: 'bob' });
    expect(((root0.res[3]!.result as any).data.items as any[]).map((e) => e.id)).toEqual(['e2']);
  });

  it('sends big list answers as latent events and small ones normally', async () => {
    const r = await rig({ cfg: { panel: { pageSize: 2 } } });
    await fsp.writeFile(nodePath.join(r.root, 't.jpg'), Buffer.concat([JPEG, Buffer.alloc(20000, 7)]));
    await r.catalog.append(entry('big', '2026-12-16T10:00:00.000Z', { thumb: 't.jpg' }));
    await r.panel.handle('1', 'list', 'a', {});
    await r.panel.handle('1', 'players', 'b', {});
    expect(JSON.stringify(r.res[0]!.result).length).toBeGreaterThan(PANEL_SMALL_RESPONSE);
    expect(r.res[0]!.latent).toBe(true);
    expect(r.res[1]!.latent).toBe(false);
  });

  it('capture goes through the request manager as source panel with by and reason, then pushes captured', async () => {
    const r = await rig({ entries: [entry('cap1', '2026-12-16T10:00:00.000Z')] });
    await r.panel.handle('1', 'capture', 'rc', { player: 5, kind: 'video', options: { duration: 8, quality: 'medium' }, reason: 'check' });
    expect(r.res[0]).toMatchObject({ rid: 'rc', result: { ok: true, data: { started: true } } });
    const { p, cb } = r.requests[0]!;
    expect(p).toMatchObject({ player: '5', kind: 'video', source: 'panel', by: { id: 1, name: 'Admin' }, reason: 'check', targets: ['disk'], options: { duration: 8, quality: 'medium' } });
    cb(null, { id: 'cap1' } as never);
    await new Promise((res) => setTimeout(res, 20));
    expect(r.evs).toHaveLength(1);
    expect(r.evs[0]).toMatchObject({ src: '1', name: 'captured', data: { rid: 'rc', entry: { id: 'cap1' } } });
  });

  it('capture applies image defaults, honours panel.targets and reports failures as events', async () => {
    const r = await rig({ cfg: { panel: { targets: ['disk', 'reports'] } } });
    await r.panel.handle('1', 'capture', 'x', { player: 5, kind: 'image' });
    expect(r.requests[0]!.p.targets).toEqual(['disk', 'reports']);
    expect((r.requests[0]!.p.options as any).encoding).toBeDefined();
    r.requests[0]!.cb('player_dropped');
    await new Promise((res) => setTimeout(res, 20));
    expect(r.evs[0]).toMatchObject({ name: 'failed', data: { rid: 'x', player: 5, kind: 'image', error: 'player_dropped' } });
    await r.panel.handle('1', 'capture', 'y', { player: 5, kind: 'gif' });
    expect(r.res[r.res.length - 1]!.result).toEqual({ ok: false, error: 'bad_request' });
    expect(r.requests).toHaveLength(1);
  });

  it('media: https s3 url short-circuits, else it starts a stream of the file', async () => {
    const cfg = { targets: { s3: { type: 's3', endpoint: 'https://s3.example.com', bucket: 'b', accessKeyId: 'k', secretAccessKey: 'sssssssss' } } };
    const r = await rig({ cfg });
    await fsp.writeFile(nodePath.join(r.root, 'v.webm'), Buffer.alloc(1234));
    await r.catalog.append(entry('v1', '2026-12-16T10:00:00.000Z', { kind: 'video', mime: 'video/webm', file: 'v.webm', codec: 'vp9' }));
    await r.catalog.append(entry('v2', '2026-12-16T10:01:00.000Z', { kind: 'video', mime: 'video/webm', file: 'v.webm', targets: { s3: { ok: true, url: 'https://cdn.example/v2.webm' } } }));
    await r.catalog.append(entry('v3', '2026-12-16T10:02:00.000Z', { targets: { s3: { ok: true, url: 'http://insecure/x' } } }));
    await r.panel.handle('1', 'media', 'm1', { id: 'v1' });
    expect(r.res[0]!.result).toEqual({ ok: true, data: { total: 1234, mime: 'video/webm', kind: 'video', codec: 'vp9' } });
    expect(r.mediaStarts[0].slice(0, 2)).toEqual(['1', 'm1']);
    expect(r.mediaStarts[0][3]).toBe(1234);
    await r.panel.handle('1', 'media', 'm2', { id: 'v2' });
    expect((r.res[1]!.result as any).data.url).toBe('https://cdn.example/v2.webm');
    expect(r.mediaStarts).toHaveLength(1);
    await r.panel.handle('1', 'media', 'm3', { id: 'v3' }); // http url, no file
    expect(r.res[2]!.result).toEqual({ ok: false, error: 'no_file' });
    await r.panel.handle('1', 'media', 'm4', { id: 'zzz' });
    expect(r.res[3]!.result).toEqual({ ok: false, error: 'not_found' });
    await r.panel.handle('1', 'mediaCancel', 'm5', {});
    expect(r.mediaCancels).toEqual(['1']);
  });

  it('media: a capture that is only on Discord plays from there', async () => {
    const r = await rig({ cfg: { targets: { reports: { type: 'discord', webhook: 'https://discord.com/api/webhooks/1/tok' }, web: { type: 'http', url: 'https://x.example/up' } } } });
    await r.catalog.append(entry('d1', '2026-12-16T10:00:00.000Z', { kind: 'replay', mime: 'video/webm', codec: 'vp8', targets: { web: { ok: true, msg: '1' }, reports: { ok: true, msg: '9' } } }));
    await r.catalog.append(entry('d2', '2026-12-16T10:01:00.000Z', { targets: { reports: { ok: true } } }));
    await r.catalog.append(entry('d3', '2026-12-16T10:02:00.000Z', { file: 'gone.png', targets: { disk: { ok: true }, reports: { ok: true, msg: '9' } } }));
    for (const id of ['d1', 'd2', 'd3']) await r.panel.handle('1', 'media', id, { id });
    const by = (id: string) => r.res.find((x) => x.rid === id)!.result as any;
    expect(by('d1')).toEqual({ ok: true, data: { url: 'https://cdn.discordapp.com/d1?hook=true', target: 'reports', mime: 'video/webm', kind: 'replay', codec: 'vp8' } });
    expect(by('d2')).toEqual({ ok: false, error: 'no_file' });
    expect(by('d3').data.url).toContain('/d3');
    expect(JSON.stringify(r.res)).not.toContain('webhooks');
    expect(r.mediaStarts).toHaveLength(0);
  });

  it('flag, unflag and delete change the catalog', async () => {
    const r = await rig({ entries: [entry('a1', '2026-12-16T10:00:00.000Z', { file: 'a.png' })] });
    await fsp.writeFile(nodePath.join(r.root, 'a.png'), 'x');
    await r.panel.handle('1', 'flag', 'f', { id: 'a1' });
    expect(r.res[0]!.result).toEqual({ ok: true, data: { id: 'a1', flagged: true } });
    expect((await r.catalog.get('a1'))!.flagged).toBe(true);
    await r.panel.handle('1', 'unflag', 'u', { id: 'a1' });
    expect((await r.catalog.get('a1'))!.flagged).toBeUndefined();
    await r.panel.handle('1', 'flag', 'n', { id: 'nope' });
    expect(r.res[2]!.result).toEqual({ ok: false, error: 'not_found' });
    await r.panel.handle('1', 'delete', 'd', { id: 'a1' });
    expect(r.res[3]!.result.ok).toBe(true);
    await expect(fsp.stat(nodePath.join(r.root, 'a.png'))).rejects.toThrow();
    expect(await r.catalog.get('a1')).toBeUndefined();
  });

  it('sendTo delivers the stored file to a named target only', async () => {
    const r = await rig();
    await fsp.writeFile(nodePath.join(r.root, 'a.png'), Buffer.alloc(77, 1));
    await r.catalog.append(entry('a1', '2026-12-16T10:00:00.000Z', { file: 'a.png', width: 10, height: 5 }));
    await r.catalog.append(entry('nofile', '2026-12-16T10:01:00.000Z'));
    await r.panel.handle('1', 'sendTo', 's1', { id: 'a1', target: 'reports' });
    expect(r.res[0]!.result).toEqual({ ok: true, data: { target: 'reports', url: 'https://cdn.example/x' } });
    expect(r.delivered[0]!.targets).toEqual(['reports']);
    expect(r.delivered[0]!.cap).toMatchObject({ id: 'a1', size: 77, temp: false, player: '5', playerName: 'Alice', mime: 'image/png', sha256: 'f'.repeat(64) });
    expect(r.delivered[0]!.cap.path).toBe(nodePath.join(r.root, 'a.png'));
    await r.panel.handle('1', 'sendTo', 's2', { id: 'a1', target: 'disk' });
    await r.panel.handle('1', 'sendTo', 's3', { id: 'a1', target: 'nonexistent' });
    expect(r.res[1]!.result).toEqual({ ok: false, error: 'bad_request' });
    expect(r.res[2]!.result).toEqual({ ok: false, error: 'bad_request' });
    await r.panel.handle('1', 'sendTo', 's4', { id: 'nofile', target: 'reports' });
    expect(r.res[3]!.result).toEqual({ ok: false, error: 'no_file' });
    await r.panel.handle('1', 'sendTo', 's5', { id: 'a1', target: 'tiny' });
    expect(r.res[4]!.result).toEqual({ ok: false, error: 'too_large' });
  });

  it('warnLimit: stored for everybody, null goes back to config.json, needs manage', async () => {
    const r = await rig();
    const call = async (op: string, args: unknown) => {
      await r.panel.handle('1', op, 'w', args);
      return r.res[r.res.length - 1]!.result as any;
    };
    expect((await call('warnLimit', { gb: 3 })).data.warnBytes).toBe(3 * 1024 ** 3);
    expect((await call('storage', {})).data).toMatchObject({ warnBytes: 3 * 1024 ** 3, defaultWarnBytes: 10 * 1024 ** 3 });
    expect((await call('warnLimit', { gb: 0 })).data.warnBytes).toBe(0);
    expect(await call('warnLimit', { gb: 'x' })).toEqual({ ok: false, error: 'bad_request' });
    expect((await call('storage', {})).data.warnBytes).toBe(0);
    expect((await call('warnLimit', { gb: null })).data.warnBytes).toBe(10 * 1024 ** 3);
    r.aces.delete('fxshot.manage');
    expect(await call('warnLimit', { gb: 1 })).toEqual({ ok: false, error: 'forbidden' });
  });

  it('settings: read, save, audit line; needs its own permission', async () => {
    const r = await rig({ aces: ['fxshot.panel', 'fxshot.manage'] });
    const call = async (op: string, args: unknown = {}) => {
      await r.panel.handle('1', op, 'w', args);
      return r.res[r.res.length - 1]!.result as any;
    };
    expect(await call('settings')).toEqual({ ok: false, error: 'forbidden' });
    expect(await call('settingsSave', { set: { 'replay.fps': 10 } })).toEqual({ ok: false, error: 'forbidden' });
    r.aces.add('fxshot.settings');
    const before = (await call('settings')).data;
    expect(before).toMatchObject({ changed: [], caps: { maxFps: 60, maxVideoHeight: 1080 } });
    expect(JSON.stringify(before)).not.toMatch(/webhook|SECRET|https/i);

    const saved = (await call('settingsSave', { set: { 'replay.enabled': false, 'maxClipSeconds': 60 } })).data;
    expect(saved).toMatchObject({ changed: ['replay.enabled', 'maxClipSeconds'], file: { 'replay.enabled': true, maxClipSeconds: 30 }, info: { features: { replay: false }, limits: { maxClipSeconds: 60 }, perms: { settings: true } } });
    expect(r.config.replay.enabled).toBe(false);
    expect(r.lines[r.lines.length - 1]).toBe('I panel: Admin (1) changed replay.enabled true -> false, maxClipSeconds 30 -> 60');
    for (const set of [{}, null, { 'targets.reports.webhook': 'x' }, { 'saveDir': 'x' }, { 'replay.fps': 10, 'panel.command': 'x' }, { __proto__x: 1 }]) expect(await call('settingsSave', { set })).toEqual({ ok: false, error: 'bad_request' });
    expect(r.config.replay.fps).toBe(20);
  });

  it('settings: a dry run counts what the automatic deletion would take and changes nothing', async () => {
    const at = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
    const r = await rig({ aces: ['fxshot.panel', 'fxshot.settings'], entries: [entry('older', at(40), { file: 'o' }), entry('old', at(10), { file: 'a' }), entry('star', at(10), { file: 's', flagged: true }), entry('new', at(1), { file: 'b' })] });
    await r.panel.handle('1', 'settingsSave', 'd', { set: { 'retention.days': 7 }, dryRun: true });
    expect(r.res[0]!.result).toEqual({ ok: true, data: { count: 1, bytes: 10 } }); // "older" goes anyway
    expect(r.config.retention.days).toBe(30);
    expect(r.kvp()).toBeNull();
  });

  it('storage and cleanup: preview, then exactly that, files included', async () => {
    const r = await rig({ entries: [entry('a', '2026-12-01T00:00:00Z', { file: 'a.png' }), entry('b', '2026-12-02T00:00:00Z', { file: 'b.png', flagged: true }), entry('c', '2026-12-03T00:00:00Z', { file: 'c.png' }), entry('d', '2026-12-04T00:00:00Z')] });
    for (const f of ['a', 'b', 'c']) await fsp.writeFile(nodePath.join(r.root, `${f}.png`), 'x');
    await r.panel.handle('1', 'storage', 's', {});
    expect(r.res[0]!.result).toEqual({ ok: true, data: { count: 4, bytes: 30, warnBytes: 10 * 1024 ** 3, defaultWarnBytes: 10 * 1024 ** 3, maxBytes: 20 * 1024 ** 3, days: 30 } });
    const f = { keepFlagged: true, oldest: 2 };
    await r.panel.handle('1', 'cleanup', 'c1', { ...f, dryRun: true });
    const pre = (r.res[1]!.result as { data: any }).data;
    expect(pre).toMatchObject({ count: 2, bytes: 20, players: ['Alice'], playerCount: 1, kept: 1, newest: '2026-12-03T00:00:00Z' });
    expect((await r.catalog.all()).length).toBe(4);
    const go = { ...f, dryRun: false, until: pre.until, through: pre.newest };
    await Promise.all([r.panel.handle('1', 'cleanup', 'c2', go), r.panel.handle('1', 'cleanup', 'c3', go)]);
    const [c2, c3] = ['c2', 'c3'].map((id) => r.res.find((x) => x.rid === id)!.result);
    expect([c2, c3]).toContainEqual({ ok: true, data: { deleted: 2, bytes: 20 } });
    expect([c2, c3]).toContainEqual({ ok: false, error: 'busy' });
    expect((await r.catalog.all()).map((x) => x.id)).toEqual(['b', 'd']);
    expect((await fsp.readdir(r.root)).filter((x) => x.endsWith('.png'))).toEqual(['b.png']);
    await r.panel.handle('1', 'cleanup', 'c4', { keepFlagged: true });
    expect(r.res.find((x) => x.rid === 'c4')!.result).toEqual({ ok: false, error: 'bad_request' });
    r.aces.delete('fxshot.manage');
    await r.panel.handle('1', 'cleanup', 'c5', go);
    expect(r.res.find((x) => x.rid === 'c5')!.result).toEqual({ ok: false, error: 'forbidden' });
  });

  it('opens at a tab for the exports; the live tab needs the live permission', async () => {
    const r = await rig();
    expect(r.panel.openAt('1', { tab: 'live', player: 5 })).toBeNull();
    expect(r.opens[0]!.payload.start).toEqual({ tab: 'live', player: 5 });
    expect(r.panel.open('1')).toBe(true);
    expect('start' in r.opens[1]!.payload).toBe(false);
    r.aces.delete('fxshot.live');
    expect(r.panel.openAt('1', { tab: 'live' })).toBe('forbidden');
    expect(r.panel.openAt('1', { tab: 'gallery' })).toBeNull();
    expect(r.panel.openAt('99', { tab: 'gallery' })).toBe('forbidden');
    const off = await rig({ cfg: { live: { enabled: false } } });
    expect(off.panel.openAt('1', { tab: 'live' })).toBe('live_off');
  });

  it('verify and live ops', async () => {
    const r = await rig();
    await r.panel.handle('1', 'verify', 'v', { id: 'abc' });
    expect(r.res[0]!.result).toEqual({ ok: true, data: { ok: true, reason: 'ok', id: 'abc', sha256: 'x' } });
    await r.panel.handle('1', 'liveStart', 'l1', { player: 5 });
    expect(r.res[1]!.result).toEqual({ ok: true, data: { sid: 'abcd', player: 5, name: '', transport: 'relay', params: { fps: 15, height: 480, bitrate: 900000, minBitrate: 150000 }, locale: 'en', rtcTimeoutSeconds: 6 } });
    await r.panel.handle('1', 'liveStart', 'l2', { player: 6 });
    expect(r.res[2]!.result).toEqual({ ok: false, error: 'player_dropped' });
    await r.panel.handle('1', 'liveStop', 'l3', { player: 5 });
    expect(r.liveCalls).toEqual([['start', '1', '5'], ['start', '1', '6'], ['stop', '1', '5']]);
    await r.panel.handle('1', 'liveStart', 'l4', { player: 'x' });
    expect(r.res[4]!.result).toEqual({ ok: false, error: 'bad_request' });
  });

  it('admin drop cancels the media transfer', async () => {
    const r = await rig();
    r.panel.adminDropped('1');
    expect(r.mediaCancels).toEqual(['1']);
  });

  it('toPanelEntry hides paths and signature', () => {
    const e = toPanelEntry(entry('x', '2026-01-01T00:00:00Z', { file: 'secret/path.png', thumb: 'secret/t.jpg' }), 'data:x');
    expect(JSON.stringify(e)).not.toContain('secret');
    expect(JSON.stringify(e)).not.toContain('"sig"');
    expect(e).toMatchObject({ hasFile: true, signed: true, thumb: 'data:x' });
  });
});

describe('live view v2 ops (9.10)', () => {
  it('maps the new ops to ACE permissions', () => {
    expect(OP_PERM.liveParams).toBe('live');
    expect(OP_PERM.liveRate).toBe('live');
    expect(OP_PERM.liveRecord).toBe('capture');
    expect(OP_PERM.captureStop).toBe('capture');
    expect(Object.keys(OP_PERM).sort()).toEqual([...PANEL_OPS].sort());
  });

  it('gates every new op on its ACE', async () => {
    const ops: [string, unknown][] = [
      ['liveParams', { player: 5, height: 360 }],
      ['liveRate', { player: 5, bitrate: 400000 }],
      ['liveRecord', { player: 5 }],
      ['captureStop', { player: 5 }],
    ];
    const plain = await rig({ aces: ['fxshot.panel'] });
    for (const [op, args] of ops) await plain.panel.handle('1', op, `r-${op}`, args);
    expect(plain.res.every((x) => !x.result.ok && x.result.error === 'forbidden')).toBe(true);
    expect(plain.liveCalls).toEqual([]);
    expect(plain.requests).toEqual([]);
    expect(plain.stops).toEqual([]);
    // live alone may tune the stream but not record
    const live = await rig({ aces: ['fxshot.panel', 'fxshot.live'] });
    for (const [op, args] of ops) await live.panel.handle('1', op, `r-${op}`, args);
    expect(live.res.map((x) => x.result.ok)).toEqual([true, true, false, false]);
    expect(live.requests).toEqual([]);
    // capture alone may record and stop, not tune
    const cap = await rig({ aces: ['fxshot.panel', 'fxshot.capture'] });
    for (const [op, args] of ops) await cap.panel.handle('1', op, `r-${op}`, args);
    expect(cap.res.map((x) => x.result.ok)).toEqual([false, false, true, true]);
  });

  it('opens with the live settings the tiles need', async () => {
    const r = await rig({ cfg: { live: { transport: 'auto', maxWatchPerAdmin: 6, rtcTimeoutSeconds: 9, maxHeight: 1080, maxFps: 60 } } });
    r.panel.open('1');
    expect(r.opens[0]!.payload.live).toEqual({ transport: 'auto', maxWatchPerAdmin: 6, maxHeight: 1080, maxFps: 60, height: 480, fps: 15, rtcTimeoutSeconds: 9 });
  });

  it('liveStart forwards the requested transport, passes ICE data through and maps the limit error', async () => {
    const r = await rig();
    await r.panel.handle('1', 'liveStart', 'a', { player: 5, transport: 'webrtc' });
    expect(r.liveCalls[0]).toEqual(['start', '1', '5', 'webrtc']);
    await r.panel.handle('1', 'liveStart', 'b', { player: 5, transport: 'carrier-pigeon' });
    expect(r.res[1]!.result).toEqual({ ok: false, error: 'bad_request' });
    await r.panel.handle('1', 'liveStart', 'c', { player: 7 });
    expect(r.res[2]!.result).toEqual({ ok: false, error: 'watch_limit' });
  });

  it('liveParams clamps to the config caps, needs a watcher session, rejects empty or typed-wrong args', async () => {
    const r = await rig({ cfg: { live: { maxHeight: 480, maxFps: 20 } } });
    await r.panel.handle('1', 'liveParams', 'a', { player: 5, height: 1080, fps: 60 });
    expect(r.liveCalls[0]).toEqual(['params', '1', '5', { height: 480, fps: 20 }]);
    expect(r.res[0]!.result).toEqual({ ok: true, data: { height: 360, fps: 10 } });
    await r.panel.handle('1', 'liveParams', 'b', { player: 6, height: 360 });
    expect(r.res[1]!.result).toEqual({ ok: false, error: 'not_found' });
    for (const bad of [{ player: 5 }, { player: 5, height: 'big' }, { height: 360 }]) await r.panel.handle('1', 'liveParams', 'c', bad);
    expect(r.res.slice(2).every((x) => !x.result.ok && x.result.error === 'bad_request')).toBe(true);
  });

  it('liveRate forwards the watcher vote and answers with the session bitrate', async () => {
    const r = await rig();
    await r.panel.handle('1', 'liveRate', 'a', { player: 5, bitrate: 600000 });
    expect(r.liveCalls[0]).toEqual(['rate', '1', '5', 600000]);
    expect(r.res[0]!.result).toEqual({ ok: true, data: { bitrate: 700000 } });
    await r.panel.handle('1', 'liveRate', 'b', { player: 6, bitrate: 600000 });
    expect(r.res[1]!.result).toEqual({ ok: false, error: 'not_found' });
    await r.panel.handle('1', 'liveRate', 'c', { player: 5, bitrate: 3 });
    expect(r.res[2]!.result).toEqual({ ok: false, error: 'bad_request' });
  });

  it('liveRecord starts a normal clip of the watched player (maxClipSeconds, panel source, default targets) and reports it', async () => {
    const r = await rig({ cfg: { maxClipSeconds: 25 }, entries: [entry('cap9', '2026-12-16T10:00:00.000Z', { kind: 'video' })] });
    await r.panel.handle('1', 'liveRecord', 'rec1', { player: 5, quality: 'max' });
    expect(r.res[0]).toMatchObject({ rid: 'rec1', result: { ok: true, data: { started: true } } });
    expect(r.requests[0]!.p).toMatchObject({
      player: '5',
      kind: 'video',
      source: 'panel',
      by: { id: 1, name: 'Admin' },
      reason: 'live recording',
      targets: ['disk'],
      options: { duration: 25, quality: 'max' },
    });
    r.requests[0]!.cb(null, { id: 'cap9' } as never);
    await new Promise((res) => setTimeout(res, 20));
    expect(r.evs[0]).toMatchObject({ src: '1', name: 'captured', data: { rid: 'rec1', entry: { id: 'cap9' } } });
  });

  it('liveRecord without a quality uses the normal clip quality; failures arrive as events', async () => {
    const r = await rig();
    await r.panel.handle('1', 'liveRecord', 'rec2', { player: 5 });
    expect(r.requests[0]!.p.options).toEqual({ duration: 30 });
    r.requests[0]!.cb('busy');
    await new Promise((res) => setTimeout(res, 20));
    expect(r.evs[0]).toMatchObject({ name: 'failed', data: { rid: 'rec2', player: 5, kind: 'video', error: 'busy' } });
  });

  it('liveRecord needs the admin to be watching that player and valid args', async () => {
    const r = await rig();
    await r.panel.handle('2', 'liveRecord', 'a', { player: 5 }); // admin 2 is not a watcher in the fake
    await r.panel.handle('1', 'liveRecord', 'b', { player: 6 });
    await r.panel.handle('1', 'liveRecord', 'c', { player: 5, quality: 'ultra' });
    await r.panel.handle('1', 'liveRecord', 'd', { player: 'x' });
    expect(r.res.map((x) => (x.result.ok ? 'ok' : x.result.error))).toEqual(['not_found', 'not_found', 'bad_request', 'bad_request']);
    expect(r.requests).toEqual([]);
  });

  it('captureStop sends fxshot:stop for the player\'s running clip only', async () => {
    const r = await rig();
    await r.panel.handle('1', 'captureStop', 'a', { player: 5 });
    expect(r.stops).toEqual([['5', 'req1']]);
    expect(r.res[0]!.result).toEqual({ ok: true, data: {} });
    await r.panel.handle('1', 'captureStop', 'b', { player: 6 }); // nothing running
    await r.panel.handle('1', 'captureStop', 'c', { player: 'x' });
    expect(r.res.slice(1).map((x) => (x.result.ok ? 'ok' : x.result.error))).toEqual(['not_found', 'bad_request']);
    const img = await rig({ current: { id: 'i1', kind: 'image', source: 'panel' } });
    await img.panel.handle('1', 'captureStop', 'a', { player: 5 });
    expect(img.stops).toEqual([]);
    expect(img.res[0]!.result).toEqual({ ok: false, error: 'not_found' });
    const none = await rig({ current: null });
    await none.panel.handle('1', 'captureStop', 'a', { player: 5 });
    expect(none.stops).toEqual([]);
  });
});
