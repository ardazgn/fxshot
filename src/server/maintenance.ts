// Retention (startup + hourly) and temp cleanup (DESIGN 9.2).
import * as nodePath from 'node:path';
import { selectRetention } from '../shared/retention';
import type { RetentionPolicy } from '../shared/retention';
import type { CatalogStore } from './catalogstore';
import { cleanTmp } from './capturefile';
import type { Logger } from './targets';

export const TMP_DIR_NAME = '.tmp';

export function tmpDirOf(saveRoot: string): string {
  return nodePath.join(saveRoot, TMP_DIR_NAME);
}

export interface RetentionSummary {
  deleted: number;
  byAge: number;
  bySize: number;
  freedBytes: number;
}

export async function runRetention(
  catalog: Pick<CatalogStore, 'all' | 'delete' | 'compactIfNeeded'>,
  policy: RetentionPolicy,
  nowMs: number,
  log?: Logger,
): Promise<RetentionSummary> {
  const plan = selectRetention(await catalog.all(), policy, nowMs);
  let deleted = 0;
  for (const id of plan.ids) {
    try {
      if (await catalog.delete(id, true)) deleted++;
    } catch (e) {
      log?.warn(`retention: could not delete ${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (deleted > 0) await catalog.compactIfNeeded().catch(() => false);
  const summary = { deleted, byAge: plan.byAge, bySize: plan.bySize, freedBytes: plan.freedBytes };
  if (deleted > 0) log?.info(`retention: deleted ${deleted} capture(s) (${plan.byAge} by age, ${plan.bySize} by size), freed ${(plan.freedBytes / 1048576).toFixed(1)} MB`);
  return summary;
}

/** Startup housekeeping: leftover temp files from a crashed run. */
export async function startupCleanup(saveRoot: string, log?: Logger): Promise<number> {
  const n = await cleanTmp(tmpDirOf(saveRoot));
  if (n > 0) log?.info(`removed ${n} leftover temp file(s)`);
  return n;
}
