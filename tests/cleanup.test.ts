import { describe, expect, it } from 'vitest';
import type { CatalogEntry } from '../src/shared/catalog';
import { amountFilter, parseCleanupArgs, parseStoredWarnLimit, parseWarnLimitArgs, selectCleanup, storageOf } from '../src/shared/cleanup';
import type { CleanupFilter } from '../src/shared/cleanup';

const NOW = '2026-12-22T12:00:00.000Z';
const day = (n: number) => new Date(Date.parse(NOW) - n * 86_400_000).toISOString();
const e = (id: string, days: number, over: Partial<CatalogEntry> = {}): CatalogEntry => ({
  id, time: day(days), kind: 'video', mime: 'video/webm', bytes: 100, file: `${id}.webm`, player: { id: 2, name: 'Bob' }, source: 'panel', targets: {}, sha256: 'x', blank: false, ...over,
});
const ALL = [
  e('new', 0.5),
  e('old', 40, { bytes: 300 }),
  e('star', 50, { flagged: true }),
  e('shot', 10, { kind: 'image', bytes: 10, player: { id: 5, name: 'Alice2' } }),
  e('sent', 20, { file: undefined, bytes: 999 }), // only on Discord
];
const pick = (f: Partial<CleanupFilter>) => selectCleanup(ALL, { keepFlagged: true, until: NOW, ...f });

describe('selectCleanup', () => {
  it('oldest first, starred ones stay unless asked', () => {
    expect(pick({})).toMatchObject({ ids: ['old', 'sent', 'shot', 'new'], bytes: 410, kept: 1, players: ['Bob', 'Alice2'], oldest: day(40), newest: day(0.5) });
    expect(pick({ keepFlagged: false })).toMatchObject({ ids: ['star', 'old', 'sent', 'shot', 'new'], kept: 0 });
  });
  it('filters by kind, age, count and space', () => {
    expect(pick({ kind: 'image' }).ids).toEqual(['shot']);
    expect(pick({ olderThanDays: 15 }).ids).toEqual(['old', 'sent']);
    expect(pick({ oldest: 2 }).ids).toEqual(['old', 'sent']);
    expect(pick({ freeBytes: 301 })).toMatchObject({ ids: ['old', 'shot'], bytes: 310 }); // "sent" frees nothing
    expect(pick({ kind: 'replay' })).toEqual({ ids: [], bytes: 0, players: [], kept: 0 });
  });
  it('digits are an id, never part of a name', () => {
    expect(pick({ player: '2' }).ids).toEqual(['old', 'sent', 'new']);
    expect(pick({ player: ' alice ' }).ids).toEqual(['shot']);
  });
  it('never deletes what the preview did not show', () => {
    expect(pick({ through: day(20) }).ids).toEqual(['old', 'sent']);
    expect(pick({ until: day(1) }).ids).toEqual(['old', 'sent', 'shot']);
    // the 2 oldest were already deleted by somebody else: not the next 2 instead
    expect(selectCleanup(ALL.filter((x) => x.id !== 'old'), { keepFlagged: true, until: NOW, oldest: 2, through: day(20) }).ids).toEqual(['sent']);
    expect(selectCleanup([e('bad', 1, { time: 'nope' })], { keepFlagged: true, until: NOW }).ids).toEqual([]);
  });
});

describe('parseCleanupArgs', () => {
  const p = (o: unknown) => parseCleanupArgs(o, NOW);
  it('preview and real run', () => {
    expect(p({ dryRun: true, keepFlagged: true, oldest: 10, until: '2020-01-01' })).toEqual({ dryRun: true, filter: { keepFlagged: true, until: NOW, oldest: 10 } });
    expect(p({ dryRun: false, keepFlagged: false, kind: 'video', until: day(1), through: day(2) })).toEqual({ dryRun: false, filter: { keepFlagged: false, kind: 'video', until: day(1), through: day(2) } });
  });
  it('refuses anything odd instead of dropping a filter', () => {
    const base = { dryRun: true, keepFlagged: true };
    for (const bad of [null, [], {}, { dryRun: true }, { keepFlagged: true }, { ...base, player: 5 }, { ...base, player: ' ' }, { ...base, kind: 'gif' }, { ...base, oldest: 0 }, { ...base, oldest: '10' }, { ...base, freeBytes: 1.5 }, { ...base, olderThanDays: -1 }, { ...base, olderThan: 5 }])
      expect(p(bad)).toBeNull();
    expect(p({ dryRun: false, keepFlagged: true })).toBeNull();
    expect(p({ dryRun: false, keepFlagged: true, until: NOW })).toBeNull();
    expect(p({ dryRun: false, keepFlagged: true, until: 'x', through: NOW })).toBeNull();
  });
});

it('storageOf counts files on disk only', () => {
  expect(storageOf(ALL, { warnTotalBytes: 5, maxTotalBytes: 9, days: 30 })).toEqual({ count: 5, bytes: 510, warnBytes: 5, defaultWarnBytes: 5, maxBytes: 9, days: 30 });
  expect(storageOf([], { warnTotalBytes: 5, maxTotalBytes: 9, days: 30 }, 0)).toMatchObject({ warnBytes: 0, defaultWarnBytes: 5 });
});

it('warning limit: whole GB, 0 = off, null = config.json', () => {
  expect([0, 1, 25, null].map((gb) => parseWarnLimitArgs({ gb }))).toEqual([0, 1024 ** 3, 25 * 1024 ** 3, null]);
  for (const bad of [undefined, null, {}, { gb: -1 }, { gb: 1.5 }, { gb: '5' }, { gb: 1e9 }, { gb: NaN }]) expect(parseWarnLimitArgs(bad)).toBeUndefined();
  expect(['0', '1073741824', null, undefined, '', 'x', '-1', '9999999999999999'].map(parseStoredWarnLimit)).toEqual([0, 1024 ** 3, null, null, null, null, null, null]);
});

it('amount choices', () => {
  expect([amountFilter('n50'), amountFilter('g5'), amountFilter('all')]).toEqual([{ oldest: 50 }, { freeBytes: 5 * 1024 ** 3 }, {}]);
});
