// Retention selection (DESIGN 9.2): which catalog entries to delete. Pure.
import type { CatalogEntry } from './catalog';

export interface RetentionPolicy {
  /** 0 = keep forever */
  days: number;
  /** total bytes of stored files; 0 = unlimited */
  maxTotalBytes: number;
  keepFlagged: boolean;
}

export interface RetentionPlan {
  /** ids to delete, oldest first */
  ids: string[];
  byAge: number;
  bySize: number;
  /** bytes that the deletions free */
  freedBytes: number;
}

const DAY_MS = 86_400_000;

/**
 * 1. entries older than `days` go (flagged ones stay when keepFlagged);
 * 2. then, while the files that remain exceed `maxTotalBytes`, the oldest unprotected entry with a file goes.
 */
export function selectRetention(entries: Iterable<CatalogEntry>, policy: RetentionPolicy, nowMs: number): RetentionPlan {
  const all = [...entries].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.id < b.id ? -1 : 1));
  const protectedEntry = (e: CatalogEntry) => policy.keepFlagged && e.flagged === true;
  const ids: string[] = [];
  const gone = new Set<string>();
  let freed = 0;
  let byAge = 0;
  let bySize = 0;

  if (policy.days > 0) {
    const cutoff = nowMs - policy.days * DAY_MS;
    for (const e of all) {
      const t = Date.parse(e.time);
      if (Number.isNaN(t) || t >= cutoff || protectedEntry(e)) continue;
      ids.push(e.id);
      gone.add(e.id);
      byAge++;
      if (e.file) freed += e.bytes;
    }
  }
  if (policy.maxTotalBytes > 0) {
    let total = 0;
    for (const e of all) if (e.file && !gone.has(e.id)) total += e.bytes;
    for (const e of all) {
      if (total <= policy.maxTotalBytes) break;
      if (!e.file || gone.has(e.id) || protectedEntry(e)) continue;
      ids.push(e.id);
      gone.add(e.id);
      total -= e.bytes;
      freed += e.bytes;
      bySize++;
    }
  }
  return { ids, byAge, bySize, freedBytes: freed };
}
