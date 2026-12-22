// Capture catalog (DESIGN 9.2): an append-only NDJSON log folded into the current state. Pure logic; the file
// access lives in src/server/catalogstore.ts.
import type { CaptureKind } from './protocol';

export type CatalogSource = 'command' | 'export' | 'compat' | 'panel' | 'replay' | 'report';
export const CATALOG_SOURCES: readonly CatalogSource[] = ['command', 'export', 'compat', 'panel', 'replay', 'report'];

export interface CatalogTargetResult {
  ok: boolean;
  url?: string;
  /** discord: id of the message, used to renew the link */
  msg?: string;
  error?: string;
}

export interface CatalogEntry {
  id: string;
  /** ISO 8601 */
  time: string;
  kind: CaptureKind;
  mime: string;
  bytes: number;
  width?: number;
  height?: number;
  durationMs?: number;
  /** relative to saveDir, forward slashes; absent when no disk target ran */
  file?: string;
  /** relative to saveDir */
  thumb?: string;
  player: { id: number; name: string; license?: string };
  source: CatalogSource;
  by?: { id?: number | string; name?: string; resource?: string };
  reason?: string;
  targets: Record<string, CatalogTargetResult>;
  sha256: string;
  sig?: string;
  flagged?: boolean;
  blank: boolean;
  /** 'vp8' | 'vp9' for videos and replays */
  codec?: string;
  /** whether the HUD was visible in the capture */
  hud?: boolean;
}

export type CatalogOpName = 'flag' | 'unflag' | 'delete';
export interface CatalogOp {
  id: string;
  op: CatalogOpName;
  time: string;
}
export type CatalogLine = CatalogEntry | CatalogOp;

export function isOp(l: CatalogLine): l is CatalogOp {
  return typeof (l as CatalogOp).op === 'string';
}

function isLine(v: unknown): v is CatalogLine {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== 'string' || o.id === '' || typeof o.time !== 'string') return false;
  if (typeof o.op === 'string') return o.op === 'flag' || o.op === 'unflag' || o.op === 'delete';
  return typeof o.kind === 'string' && typeof o.sha256 === 'string' && typeof o.player === 'object' && o.player !== null;
}

/** Reads NDJSON text; damaged lines (e.g. a torn last write) are skipped and counted. */
export function parseCatalog(text: string): { lines: CatalogLine[]; skipped: number } {
  const lines: CatalogLine[] = [];
  let skipped = 0;
  for (const raw of text.split('\n')) {
    const t = raw.trim();
    if (t === '') continue;
    try {
      const v: unknown = JSON.parse(t);
      if (isLine(v)) lines.push(v);
      else skipped++;
    } catch {
      skipped++;
    }
  }
  return { lines, skipped };
}

export interface FoldResult {
  entries: Map<string, CatalogEntry>;
  /** entry lines plus op lines read */
  totalLines: number;
  opLines: number;
}

/** Applies the ops in order; deleted entries disappear. Ops for unknown ids are ignored. */
export function fold(lines: CatalogLine[]): FoldResult {
  const entries = new Map<string, CatalogEntry>();
  let opLines = 0;
  for (const l of lines) {
    if (isOp(l)) {
      opLines++;
      const e = entries.get(l.id);
      if (!e) continue;
      if (l.op === 'delete') entries.delete(l.id);
      else if (l.op === 'flag') e.flagged = true;
      else delete e.flagged;
    } else {
      entries.set(l.id, { ...l });
    }
  }
  return { entries, totalLines: lines.length, opLines };
}

/** More than 30 % of the lines are updates (ops or entries they superseded). */
export function needsCompaction(f: FoldResult): boolean {
  if (f.totalLines === 0) return false;
  const waste = f.totalLines - f.entries.size;
  return waste > 0 && waste / f.totalLines > 0.3;
}

/** Text of a compacted file: one line per live entry, oldest first. */
export function compact(entries: Iterable<CatalogEntry>): string {
  const list = [...entries].sort(compareAsc);
  return list.map((e) => JSON.stringify(e)).join('\n') + (list.length ? '\n' : '');
}

function compareAsc(a: CatalogEntry, b: CatalogEntry): number {
  return a.time < b.time ? -1 : a.time > b.time ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface CatalogQuery {
  /** player id (number or digits), license, or part of the name */
  player?: string | number;
  kind?: CaptureKind;
  source?: CatalogSource;
  flagged?: boolean;
  /** case-insensitive substring over player name, reason, id, file, by.name */
  text?: string;
  /** cursor from a previous page: only older entries are returned */
  before?: string;
  limit: number;
}

export interface CatalogPage {
  items: CatalogEntry[];
  /** pass as `before` for the next page; absent on the last page */
  next?: string;
}

export function cursorOf(e: Pick<CatalogEntry, 'time' | 'id'>): string {
  return `${e.time}|${e.id}`;
}

function matchPlayer(e: CatalogEntry, p: string | number): boolean {
  const s = String(p).trim().toLowerCase();
  if (s === '') return true;
  if (/^\d+$/.test(s) && String(e.player.id) === s) return true;
  if (e.player.license && e.player.license.toLowerCase() === s) return true;
  return e.player.name.toLowerCase().includes(s);
}

/** Newest first; filters are ANDed; cursor = `time|id` of the last item of the previous page. */
export function queryCatalog(entries: Iterable<CatalogEntry>, q: CatalogQuery): CatalogPage {
  const limit = Math.max(1, Math.min(500, Math.floor(q.limit) || 1));
  const text = q.text?.trim().toLowerCase();
  const matches: CatalogEntry[] = [];
  for (const e of entries) {
    if (q.kind && e.kind !== q.kind) continue;
    if (q.source && e.source !== q.source) continue;
    if (q.flagged !== undefined && (e.flagged === true) !== q.flagged) continue;
    if (q.player !== undefined && !matchPlayer(e, q.player)) continue;
    if (text) {
      const hay = [e.player.name, e.reason, e.id, e.file, e.by?.name].filter((x): x is string => typeof x === 'string').join('\n').toLowerCase();
      if (!hay.includes(text)) continue;
    }
    if (q.before && cursorOf(e) >= q.before) continue;
    matches.push(e);
  }
  matches.sort((a, b) => -compareAsc(a, b));
  const items = matches.slice(0, limit);
  const page: CatalogPage = { items };
  if (matches.length > limit) page.next = cursorOf(items[items.length - 1]!);
  return page;
}
