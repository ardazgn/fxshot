import { describe, expect, it } from 'vitest';
import * as nodePath from 'node:path';
import { createApi } from '../src/server/api';
import { CatalogStore } from '../src/server/catalogstore';
import { CAPTURES_MAX, createControl } from '../src/server/control';
import type { CatalogEntry } from '../src/shared/catalog';
import type { PanelError } from '../src/shared/panelops';
import { flush, makeHarness, makeLog, tempDir } from './server-harness';

const entry = (id: string, time: string, over: Partial<CatalogEntry> = {}): CatalogEntry => ({
  id, time, kind: 'image', mime: 'image/png', bytes: 10, player: { id: 5, name: 'Alice' }, source: 'command', targets: {}, sha256: 'f'.repeat(64), blank: false, ...over,
});

function rig() {
  const h = makeHarness({}, { maxClipSeconds: 60 });
  const log = makeLog();
  const root = tempDir();
  const catalog = new CatalogStore({ file: nodePath.join(root, 'catalog.ndjson'), root, now: () => new Date('2026-12-22T12:00:00Z') });
  const api = createApi({ manager: h.manager, config: h.config, compatRoot: root, log: log.log });
  const stops: unknown[] = [];
  const opens: unknown[] = [];
  const kicks: unknown[] = [];
  const s = { refuse: null as PanelError | null };
  const c = createControl({
    config: h.config,
    requestClip: api.requestClip,
    currentRequest: (p) => h.manager.currentRequest(p),
    playerOfRequest: (id) => h.manager.playerOfRequest(id),
    stopRequest: (p, id) => stops.push([p, id]),
    live: { isLive: (p) => p === '2', kick: (w, p) => (kicks.push([w, p]), p === '9' ? 0 : 1) },
    openPanel: (a, start) => (opens.push([a, start]), s.refuse),
    playerOnline: (p) => p !== '99',
    catalog,
    log: log.log,
  });
  const ask = (run: (cb: (...a: any[]) => void) => void) => new Promise<any[]>((r) => run((...a) => r(a)));
  return { h, c, s, catalog, root, stops, opens, kicks, ask, lines: log.lines };
}

describe('startClip / stopClip', () => {
  it('starts with the longest duration, returns the id and stops by id or player', () => {
    const r = rig();
    const id = r.c.startClip(1, { quality: 'high' }, () => {});
    expect(typeof id).toBe('string');
    expect(r.h.sent[0]!.payload).toMatchObject({ id, kind: 'video', opts: { duration: 60 } });
    expect(r.c.stopClip(id)).toBe(true);
    expect(r.c.stopClip(1)).toBe(true);
    expect(r.stops).toEqual([['1', id], ['1', id]]);
    expect(r.c.stopClip('nope')).toBe(false);
    expect(r.c.stopClip(2)).toBe(false);
    expect(r.c.stopClip(undefined)).toBe(false);
  });

  it('returns null and tells why when it cannot start; a running capture is not mistaken for it', () => {
    const r = rig();
    const errs: unknown[] = [];
    r.c.startClip(1, { duration: 5 });
    expect(r.h.sent[0]!.payload.opts).toMatchObject({ duration: 5 });
    expect(r.c.startClip('1', (e: unknown) => errs.push(e))).toBeNull();
    expect(r.c.startClip('x', {}, (e: unknown) => errs.push(e))).toBeNull();
    expect(errs).toEqual(['busy', 'bad_request']);
  });
});

describe('panel and watching', () => {
  it('openPanel validates and reports refusals', () => {
    const r = rig();
    expect(r.c.openPanel(1)).toBe(true);
    expect(r.c.openPanel(1, [])).toBe(true); // an empty Lua table
    expect(r.c.openPanel(1, { tab: 'gallery', player: '7' })).toBe(true);
    expect(r.opens).toEqual([['1', { tab: 'players' }], ['1', { tab: 'players' }], ['1', { tab: 'gallery', player: 7 }]]);
    expect(r.c.openPanel(1, { tab: 'x' })).toBe(false);
    expect(r.c.openPanel(99)).toBe(false);
    r.s.refuse = 'forbidden';
    expect(r.c.openPanel(1)).toBe(false);
    expect(r.lines[r.lines.length - 1]).toContain('forbidden');
  });

  it('watchPlayer, stopWatching, isBeingWatched', () => {
    const r = rig();
    expect(r.c.watchPlayer(1, 2)).toBe(true);
    expect(r.opens).toEqual([['1', { tab: 'live', player: 2 }]]);
    expect(r.c.watchPlayer(1, 99)).toBe(false);
    expect(r.c.stopWatching(1, 2)).toBe(true);
    expect(r.c.stopWatching(1)).toBe(true);
    expect(r.c.stopWatching(1, 9)).toBe(false);
    expect(r.c.stopWatching(1, 'x')).toBe(false); // must not mean "all"
    expect(r.kicks).toEqual([['1', '2'], ['1', undefined], ['1', '9']]);
    expect([r.c.isBeingWatched(2), r.c.isBeingWatched('3'), r.c.isBeingWatched(null)]).toEqual([true, false, false]);
  });
});

describe('getCaptures / flagCapture', () => {
  it('pages newest first, with an absolute path instead of file names', async () => {
    const r = rig();
    for (let i = 1; i <= 3; i++) await r.catalog.append(entry(`c${i}`, `2026-12-2${i}T00:00:00Z`, { file: `2026/c${i}.png`, thumb: `t${i}.jpg` }));
    const [err, page] = await r.ask((cb) => r.c.getCaptures({ limit: 2, player: 5 }, cb));
    expect(err).toBeNull();
    expect(page.items.map((x: any) => x.id)).toEqual(['c3', 'c2']);
    expect(page.items[0].path).toBe(nodePath.join(r.root, '2026', 'c3.png'));
    expect('file' in page.items[0] || 'thumb' in page.items[0]).toBe(false);
    const [, rest] = await r.ask((cb) => r.c.getCaptures({ limit: 2, before: page.next }, cb));
    expect([rest.items.length, rest.next]).toEqual([1, undefined]);
    expect((await r.ask((cb) => r.c.getCaptures(cb)))[1].items).toHaveLength(3);
    expect(await r.ask((cb) => r.c.getCaptures({ kind: 'gif' }, cb))).toEqual(['bad_request']);
    expect(await r.ask((cb) => r.c.getCaptures({ limit: 'x' }, cb))).toEqual(['bad_request']);
    expect(CAPTURES_MAX).toBeLessThanOrEqual(500);
  });

  it('flags by id or file name and takes the flag back', async () => {
    const r = rig();
    await r.catalog.append(entry('c1', '2026-12-21T00:00:00Z', { file: '2026/c1.png' }));
    const [e1, a] = await r.ask((cb) => r.c.flagCapture('c1.png', cb));
    expect([e1, a.id, a.flagged]).toEqual([null, 'c1', true]);
    expect((await r.ask((cb) => r.c.getCaptures({ flagged: true }, cb)))[1].items).toHaveLength(1);
    expect((await r.ask((cb) => r.c.flagCapture('c1', false, cb)))[1].flagged).toBe(false);
    expect(await r.ask((cb) => r.c.flagCapture('zz', true, cb))).toEqual(['not_found']);
    expect(await r.ask((cb) => r.c.flagCapture('c1', 'yes', cb))).toEqual(['bad_request']);
    await flush();
  });
});
