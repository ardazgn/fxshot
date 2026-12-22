import { describe, expect, it } from 'vitest';
import { compact, cursorOf, fold, isOp, needsCompaction, parseCatalog, queryCatalog } from '../src/shared/catalog';
import type { CatalogEntry, CatalogLine } from '../src/shared/catalog';
import { selectRetention } from '../src/shared/retention';

function entry(id: string, time: string, over: Partial<CatalogEntry> = {}): CatalogEntry {
  return {
    id, time, kind: 'image', mime: 'image/png', bytes: 100, file: `${id}.png`,
    player: { id: 1, name: 'Arda' }, source: 'command', targets: { disk: { ok: true } }, sha256: 'a'.repeat(64), blank: false, ...over,
  };
}
const ndjson = (lines: CatalogLine[]) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';

describe('catalog parse and fold', () => {
  it('folds entries and ops in order', () => {
    const lines: CatalogLine[] = [
      entry('a', '2026-12-01T10:00:00.000Z'),
      entry('b', '2026-12-01T11:00:00.000Z'),
      { id: 'a', op: 'flag', time: '2026-12-01T12:00:00.000Z' },
      { id: 'b', op: 'delete', time: '2026-12-01T12:01:00.000Z' },
      { id: 'zzz', op: 'flag', time: '2026-12-01T12:02:00.000Z' },
      { id: 'a', op: 'unflag', time: '2026-12-01T12:03:00.000Z' },
      { id: 'a', op: 'flag', time: '2026-12-01T12:04:00.000Z' },
    ];
    const f = fold(lines);
    expect([...f.entries.keys()]).toEqual(['a']);
    expect(f.entries.get('a')!.flagged).toBe(true);
    expect(f.totalLines).toBe(7);
    expect(f.opLines).toBe(5);
    expect(isOp(lines[2]!)).toBe(true);
    expect(isOp(lines[0]!)).toBe(false);
  });
  it('an unflag removes the flag; a re-appended id replaces the old entry', () => {
    const f = fold([entry('a', 't1', { flagged: true }), { id: 'a', op: 'unflag', time: 't2' }, entry('a', 't3', { bytes: 5 })]);
    expect(f.entries.get('a')).toMatchObject({ bytes: 5 });
    expect(f.entries.get('a')!.flagged).toBeUndefined();
  });
  it('parseCatalog skips damaged lines (torn write) and counts them', () => {
    const text = ndjson([entry('a', '2026-12-01T10:00:00.000Z')]) + '{"id":"b","time":"x"}\nnot json\n{"id":"c","op":"explode","time":"t"}\n{"id":"d","time":"t","kind":"image","sha256":"s","player":{"id":1,"name":"x"}';
    const r = parseCatalog(text);
    expect(r.lines).toHaveLength(1);
    expect(r.skipped).toBe(4);
    expect(parseCatalog('').lines).toEqual([]);
  });
  it('compaction trigger: more than 30 % of the lines are waste', () => {
    const e = [1, 2, 3, 4, 5, 6, 7].map((i) => entry('e' + i, `2026-12-0${i}T00:00:00.000Z`));
    expect(needsCompaction(fold(e))).toBe(false);
    expect(needsCompaction(fold([...e, { id: 'e1', op: 'flag', time: 't' }, { id: 'e2', op: 'flag', time: 't' }]))).toBe(false); // 2/9
    expect(needsCompaction(fold([...e, { id: 'e1', op: 'flag', time: 't' }, { id: 'e2', op: 'flag', time: 't' }, { id: 'e3', op: 'flag', time: 't' }]))).toBe(false); // 3/10 is exactly 30 %
    expect(needsCompaction(fold([...e, { id: 'e1', op: 'flag', time: 't' }, { id: 'e2', op: 'flag', time: 't' }, { id: 'e3', op: 'flag', time: 't' }, { id: 'e4', op: 'flag', time: 't' }]))).toBe(true); // 4/11
    expect(needsCompaction(fold([]))).toBe(false);
    expect(needsCompaction(fold([entry('x', 't'), { id: 'x', op: 'delete', time: 't2' }]))).toBe(true);
  });
  it('compact writes one line per live entry, oldest first, with flags baked in', () => {
    const f = fold([entry('b', '2026-12-02T00:00:00.000Z'), entry('a', '2026-12-01T00:00:00.000Z'), { id: 'b', op: 'flag', time: 't' }, entry('c', '2026-12-03T00:00:00.000Z'), { id: 'c', op: 'delete', time: 't' }]);
    const text = compact(f.entries.values());
    const lines = text.trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.id)).toEqual(['a', 'b']);
    expect(lines[1].flagged).toBe(true);
    expect(compact([])).toBe('');
    // round trip
    expect(fold(parseCatalog(text).lines).entries.size).toBe(2);
  });
});

describe('catalog query', () => {
  const all = [
    entry('a1', '2026-12-01T10:00:00.000Z', { player: { id: 1, name: 'Arda', license: 'license:abc' }, reason: 'speed hack' }),
    entry('a2', '2026-12-01T11:00:00.000Z', { kind: 'video', player: { id: 2, name: 'Mehmet' }, source: 'panel', by: { id: 9, name: 'Admin' } }),
    entry('a3', '2026-12-01T12:00:00.000Z', { kind: 'replay', player: { id: 1, name: 'Arda' }, source: 'report', flagged: true, reason: 'cheater?' }),
    entry('a4', '2026-12-01T12:00:00.000Z', { player: { id: 3, name: 'Zeynep' }, file: undefined }),
    entry('a5', '2026-12-02T09:00:00.000Z', { player: { id: 12, name: 'Ali' }, source: 'compat' }),
  ];
  const ids = (q: Parameters<typeof queryCatalog>[1]) => queryCatalog(all, q).items.map((e) => e.id);

  it('newest first, ties by id descending', () => {
    expect(ids({ limit: 10 })).toEqual(['a5', 'a4', 'a3', 'a2', 'a1']);
  });
  it('filters: player (id, license, name part), kind, source, flagged, text', () => {
    expect(ids({ limit: 10, player: 1 })).toEqual(['a3', 'a1']); // id 1 only, not 12
    expect(ids({ limit: 10, player: 'license:ABC' })).toEqual(['a1']);
    expect(ids({ limit: 10, player: 'meh' })).toEqual(['a2']);
    expect(ids({ limit: 10, kind: 'video' })).toEqual(['a2']);
    expect(ids({ limit: 10, source: 'report' })).toEqual(['a3']);
    expect(ids({ limit: 10, flagged: true })).toEqual(['a3']);
    expect(ids({ limit: 10, flagged: false })).toEqual(['a5', 'a4', 'a2', 'a1']);
    expect(ids({ limit: 10, text: 'SPEED' })).toEqual(['a1']);
    expect(ids({ limit: 10, text: 'admin' })).toEqual(['a2']); // by.name
    expect(ids({ limit: 10, text: 'a3.png' })).toEqual(['a3']); // file
    expect(ids({ limit: 10, player: 1, kind: 'replay' })).toEqual(['a3']);
    expect(ids({ limit: 10, text: 'nothing like this' })).toEqual([]);
  });
  it('paginates with a time|id cursor without skipping or repeating', () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const page = queryCatalog(all, { limit: 2, before: cursor });
      seen.push(...page.items.map((e) => e.id));
      if (!page.next) break;
      expect(page.next).toBe(cursorOf(page.items[1]!));
      cursor = page.next;
    }
    expect(seen).toEqual(['a5', 'a4', 'a3', 'a2', 'a1']);
    expect(queryCatalog(all, { limit: 5 }).next).toBeUndefined();
    expect(queryCatalog(all, { limit: 4 }).next).toBeDefined();
  });
  it('limit is clamped to 1..500', () => {
    expect(queryCatalog(all, { limit: 0 }).items).toHaveLength(1);
    expect(queryCatalog(all, { limit: -3 }).items).toHaveLength(1);
    expect(queryCatalog(all, { limit: 100000 }).items).toHaveLength(5);
  });
});

describe('selectRetention', () => {
  const DAY = 86_400_000;
  const now = Date.parse('2026-12-31T00:00:00.000Z');
  const daysAgo = (d: number) => new Date(now - d * DAY).toISOString();
  const policy = { days: 30, maxTotalBytes: 0, keepFlagged: true };

  it('deletes entries older than `days`, keeps younger ones', () => {
    const plan = selectRetention([entry('old', daysAgo(40)), entry('new', daysAgo(5)), entry('edge', daysAgo(29.9))], policy, now);
    expect(plan.ids).toEqual(['old']);
    expect(plan).toMatchObject({ byAge: 1, bySize: 0, freedBytes: 100 });
  });
  it('days 0 keeps forever', () => {
    expect(selectRetention([entry('old', daysAgo(4000))], { ...policy, days: 0 }, now).ids).toEqual([]);
  });
  it('flagged entries are skipped when keepFlagged, deleted when not', () => {
    const e = [entry('f', daysAgo(90), { flagged: true }), entry('u', daysAgo(90))];
    expect(selectRetention(e, policy, now).ids).toEqual(['u']);
    expect(selectRetention(e, { ...policy, keepFlagged: false }, now).ids).toEqual(['f', 'u']);
  });
  it('size cap: oldest first until the total fits; only entries with files count', () => {
    const e = [
      entry('a', daysAgo(4), { bytes: 400 }),
      entry('b', daysAgo(3), { bytes: 400 }),
      entry('c', daysAgo(2), { bytes: 400 }),
      entry('remote', daysAgo(10), { bytes: 9999, file: undefined }),
      entry('d', daysAgo(1), { bytes: 400 }),
    ];
    const plan = selectRetention(e, { days: 0, maxTotalBytes: 1000, keepFlagged: true }, now);
    expect(plan.ids).toEqual(['a', 'b']); // 1600 -> 800
    expect(plan).toMatchObject({ bySize: 2, byAge: 0, freedBytes: 800 });
    expect(selectRetention(e, { days: 0, maxTotalBytes: 1600, keepFlagged: true }, now).ids).toEqual([]);
    expect(selectRetention(e, { days: 0, maxTotalBytes: 0, keepFlagged: true }, now).ids).toEqual([]); // 0 = unlimited
  });
  it('size cap skips flagged entries and does not double count age deletions', () => {
    const e = [entry('old', daysAgo(60), { bytes: 500 }), entry('flag', daysAgo(50), { bytes: 500, flagged: true }), entry('x', daysAgo(2), { bytes: 500 }), entry('y', daysAgo(1), { bytes: 500 })];
    const plan = selectRetention(e, { days: 30, maxTotalBytes: 1000, keepFlagged: true }, now);
    // age removes "old"; remaining 1500 > 1000, flagged is protected, so "x" goes
    expect(plan.ids).toEqual(['old', 'x']);
    expect(plan).toMatchObject({ byAge: 1, bySize: 1 });
  });
  it('invalid timestamps are never deleted by age', () => {
    expect(selectRetention([entry('x', 'garbage')], policy, now).ids).toEqual([]);
  });
});
