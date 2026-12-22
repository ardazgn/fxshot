// Storage totals and the bulk delete of the panel: which captures a cleanup removes. Pure.
import type { CatalogEntry } from './catalog';
import type { CaptureKind } from './protocol';

export interface CleanupFilter {
  /** digits: exactly this server id; else part of the name, or the license */
  player?: string;
  kind?: CaptureKind;
  /** only captures older than this many days */
  olderThanDays?: number;
  /** of what matches, only the oldest n */
  oldest?: number;
  /** of what matches, only the oldest until this many bytes are freed */
  freeBytes?: number;
  keepFlagged: boolean;
  /** ISO time of the preview: newer captures are never touched, and `olderThanDays` counts back from here */
  until: string;
  /** ISO time of the newest capture in the preview: nothing the admin did not see is deleted */
  through?: string;
}

export interface CleanupPlan {
  /** oldest first */
  ids: string[];
  /** bytes on the server's disk */
  bytes: number;
  /** names of the players concerned, most captures first */
  players: string[];
  oldest?: string;
  newest?: string;
  /** flagged captures that match but stay */
  kept: number;
}

export interface StorageInfo {
  count: number;
  /** bytes on the server's disk */
  bytes: number;
  /** the panel warns above this: set in the panel, else `retention.warnTotalBytes`; 0 = no warning */
  warnBytes: number;
  /** `retention.warnTotalBytes` of config.json */
  defaultWarnBytes: number;
  /** automatic deletion: `retention.maxTotalBytes` and `days`, 0 = off */
  maxBytes: number;
  days: number;
}

const DAY_MS = 86_400_000;
const sizeOf = (e: CatalogEntry) => (e.file ? e.bytes : 0);

export function storageOf(entries: Iterable<CatalogEntry>, r: { warnTotalBytes: number; maxTotalBytes: number; days: number }, warnBytes: number | null = null): StorageInfo {
  let count = 0;
  let bytes = 0;
  for (const e of entries) {
    count++;
    bytes += sizeOf(e);
  }
  return { count, bytes, warnBytes: warnBytes ?? r.warnTotalBytes, defaultWarnBytes: r.warnTotalBytes, maxBytes: r.maxTotalBytes, days: r.days };
}

function isPlayer(e: CatalogEntry, p: string): boolean {
  // unlike the gallery search, digits never match inside a name: this deletes
  if (/^\d+$/.test(p)) return String(e.player.id) === p;
  return e.player.license?.toLowerCase() === p || e.player.name.toLowerCase().includes(p);
}

export function selectCleanup(entries: Iterable<CatalogEntry>, f: CleanupFilter): CleanupPlan {
  const player = f.player?.trim().toLowerCase();
  const now = Date.parse(f.until);
  const cutoff = f.olderThanDays ? now - f.olderThanDays * DAY_MS : Infinity;
  const until = f.through ? Math.min(now, Date.parse(f.through)) : now;
  let kept = 0;
  const hits: CatalogEntry[] = [];
  for (const e of entries) {
    const at = Date.parse(e.time);
    if (!(at <= until) || !(at < cutoff)) continue; // also an unreadable time
    if (f.kind && e.kind !== f.kind) continue;
    if (player && !isPlayer(e, player)) continue;
    if (f.keepFlagged && e.flagged) {
      kept++;
      continue;
    }
    if (f.freeBytes !== undefined && !e.file) continue; // frees nothing
    hits.push(e);
  }
  hits.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || (a.id < b.id ? -1 : 1));
  const out: CatalogEntry[] = [];
  let bytes = 0;
  for (const e of hits) {
    if (f.oldest !== undefined && out.length >= f.oldest) break;
    if (f.freeBytes !== undefined && bytes >= f.freeBytes) break;
    out.push(e);
    bytes += sizeOf(e);
  }
  const names = new Map<string, number>();
  for (const e of out) names.set(e.player.name, (names.get(e.player.name) ?? 0) + 1);
  return {
    ids: out.map((e) => e.id),
    bytes,
    players: [...names].sort((a, b) => b[1] - a[1]).map(([n]) => n),
    ...(out.length ? { oldest: out[0]!.time, newest: out[out.length - 1]!.time } : {}),
    kept,
  };
}

/**
 * `cleanup` args: `{ dryRun, keepFlagged, player?, kind?, olderThanDays?, oldest?, freeBytes?, until?, through? }`. Anything odd is
 * refused rather than ignored: a dropped filter would delete more. Deleting needs `until` and `through` of a preview.
 */
export function parseCleanupArgs(args: unknown, nowIso: string): { dryRun: boolean; filter: CleanupFilter } | null {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return null;
  const o = args as Record<string, unknown>;
  if (typeof o.dryRun !== 'boolean' || typeof o.keepFlagged !== 'boolean') return null;
  const known = ['dryRun', 'keepFlagged', 'player', 'kind', 'olderThanDays', 'oldest', 'freeBytes', 'until', 'through'];
  if (Object.keys(o).some((k) => !known.includes(k))) return null;
  const f: CleanupFilter = { keepFlagged: o.keepFlagged, until: nowIso };
  if (!o.dryRun) {
    if (typeof o.until !== 'string' || Number.isNaN(Date.parse(o.until))) return null;
    if (typeof o.through !== 'string' || Number.isNaN(Date.parse(o.through))) return null;
    f.until = o.until;
    f.through = o.through;
  }
  if (o.player !== undefined) {
    if (typeof o.player !== 'string' || o.player.trim() === '' || o.player.length > 64) return null;
    f.player = o.player;
  }
  if (o.kind !== undefined) {
    if (o.kind !== 'image' && o.kind !== 'video' && o.kind !== 'replay') return null;
    f.kind = o.kind;
  }
  for (const [k, max] of [['olderThanDays', 3650], ['oldest', 1e6], ['freeBytes', 1024 ** 5]] as const) {
    const v = o[k];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > max) return null;
    f[k] = v;
  }
  return { dryRun: o.dryRun, filter: f };
}

export const WARN_MAX_GB = 10240;

/** `warnLimit` args `{ gb }`: whole GB, 0 = never warn, null = back to config.json. Undefined when invalid. */
export function parseWarnLimitArgs(args: unknown): number | null | undefined {
  const gb = typeof args === 'object' && args !== null ? (args as Record<string, unknown>).gb : undefined;
  if (gb === null) return null;
  return typeof gb === 'number' && Number.isInteger(gb) && gb >= 0 && gb <= WARN_MAX_GB ? gb * 1024 ** 3 : undefined;
}

/** The stored limit (bytes as text), null when there is none or it is unreadable. */
export function parseStoredWarnLimit(v: string | null | undefined): number | null {
  if (typeof v !== 'string' || !/^\d{1,16}$/.test(v)) return null;
  const n = Number(v);
  return n <= WARN_MAX_GB * 1024 ** 3 ? n : null;
}

/** Value of the dialog's amount list (`n50`, `g5`, `all`) -> filter fields. */
export function amountFilter(v: string): Pick<CleanupFilter, 'oldest' | 'freeBytes'> {
  const n = Number(v.slice(1));
  return v[0] === 'n' ? { oldest: n } : v[0] === 'g' ? { freeBytes: n * 1024 ** 3 } : {};
}
