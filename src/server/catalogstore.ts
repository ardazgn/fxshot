// File side of the capture catalog (DESIGN 9.2). Seam for the panel step: `list`, `get`, `flag`, `unflag`,
// `delete`. All appends are serialised; a torn last line is skipped when loading.
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import { compact, fold, needsCompaction, parseCatalog, queryCatalog } from '../shared/catalog';
import type { CatalogEntry, CatalogOp, CatalogOpName, CatalogPage, CatalogQuery } from '../shared/catalog';
import type { Logger } from './targets';

export interface CatalogStoreOptions {
  /** catalog.ndjson */
  file: string;
  /** saveDir: entries' `file` and `thumb` are relative to it */
  root: string;
  now?: () => Date;
  log?: Logger;
}

export class CatalogStore {
  private readonly entriesById = new Map<string, CatalogEntry>();
  private queue: Promise<void> = Promise.resolve();
  private loaded: Promise<void> | undefined;
  private lines = 0;

  constructor(private readonly o: CatalogStoreOptions) {}

  private now(): string {
    return (this.o.now?.() ?? new Date()).toISOString();
  }

  /** Reads and folds the file, compacting it when more than 30 % of the lines are updates. Idempotent. */
  load(): Promise<void> {
    this.loaded ??= this.doLoad();
    return this.loaded;
  }

  private async doLoad(): Promise<void> {
    let text = '';
    try {
      text = await fsp.readFile(this.o.file, 'utf8');
    } catch (e) {
      if ((e as { code?: string } | null)?.code !== 'ENOENT') this.o.log?.warn(`catalog could not be read: ${e instanceof Error ? e.message : String(e)}`);
    }
    const { lines, skipped } = parseCatalog(text);
    if (skipped > 0) this.o.log?.warn(`catalog: ${skipped} damaged line(s) skipped`);
    const f = fold(lines);
    for (const [id, e] of f.entries) this.entriesById.set(id, e);
    this.lines = f.totalLines;
    if (needsCompaction(f) || skipped > 0) await this.compactNow();
  }

  /** Rewrites the file with one line per live entry. */
  compactNow(): Promise<void> {
    const run = async () => {
      const tmp = this.o.file + '.tmp';
      await fsp.mkdir(nodePath.dirname(this.o.file), { recursive: true });
      await fsp.writeFile(tmp, compact(this.entriesById.values()), 'utf8');
      await fsp.rename(tmp, this.o.file);
      this.lines = this.entriesById.size;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch((e) => this.o.log?.warn(`catalog compaction failed: ${e instanceof Error ? e.message : String(e)}`));
    return p;
  }

  /** Compacts when more than 30 % of the lines are updates (used after retention). */
  async compactIfNeeded(): Promise<boolean> {
    await this.load();
    if (this.lines === 0 || (this.lines - this.entriesById.size) / this.lines <= 0.3) return false;
    await this.compactNow();
    return true;
  }

  private write(line: CatalogEntry | CatalogOp): Promise<void> {
    const text = JSON.stringify(line) + '\n';
    const run = async () => {
      await fsp.mkdir(nodePath.dirname(this.o.file), { recursive: true });
      await fsp.appendFile(this.o.file, text, 'utf8');
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch((e) => this.o.log?.warn(`catalog write failed: ${e instanceof Error ? e.message : String(e)}`));
    return p;
  }

  async append(entry: CatalogEntry): Promise<void> {
    await this.load();
    this.entriesById.set(entry.id, { ...entry });
    this.lines++;
    await this.write(entry);
  }

  async get(id: string): Promise<CatalogEntry | undefined> {
    await this.load();
    const e = this.entriesById.get(id);
    return e ? { ...e } : undefined;
  }

  /** Looks an entry up by id, then by file name or relative path. */
  async find(idOrFile: string): Promise<CatalogEntry | undefined> {
    await this.load();
    const key = String(idOrFile).trim().replace(/\\/g, '/');
    const byId = this.entriesById.get(key);
    if (byId) return { ...byId };
    const base = key.split('/').pop()!;
    for (const e of this.entriesById.values()) {
      if (e.file && (e.file === key || e.file.split('/').pop() === base)) return { ...e };
    }
    return undefined;
  }

  async list(q: CatalogQuery): Promise<CatalogPage> {
    await this.load();
    return queryCatalog(this.entriesById.values(), q);
  }

  /** Snapshot of all live entries (retention). */
  async all(): Promise<CatalogEntry[]> {
    await this.load();
    return [...this.entriesById.values()].map((e) => ({ ...e }));
  }

  async flag(id: string): Promise<boolean> {
    return this.setFlag(id, 'flag');
  }

  async unflag(id: string): Promise<boolean> {
    return this.setFlag(id, 'unflag');
  }

  private async setFlag(id: string, op: 'flag' | 'unflag'): Promise<boolean> {
    await this.load();
    const e = this.entriesById.get(id);
    if (!e) return false;
    if (op === 'flag') e.flagged = true;
    else delete e.flagged;
    this.lines++;
    await this.write({ id, op, time: this.now() });
    return true;
  }

  /** Resolves an entry's relative path inside the root; null when it would escape. */
  private abs(rel: string): string | null {
    const root = nodePath.resolve(this.o.root);
    const p = nodePath.resolve(root, rel);
    return p === root || !p.startsWith(root + nodePath.sep) ? null : p;
  }

  /** Absolute path of the entry's file, or null. */
  async filePath(id: string): Promise<string | null> {
    const e = await this.get(id);
    return e?.file ? this.abs(e.file) : null;
  }

  /** Absolute path of the entry's thumbnail, or null. */
  async thumbPath(id: string): Promise<string | null> {
    const e = await this.get(id);
    return e?.thumb ? this.abs(e.thumb) : null;
  }

  /** Deletes the entry; with `removeFiles` also its file and thumbnail. */
  async delete(id: string, removeFiles = true): Promise<boolean> {
    await this.load();
    const e = this.entriesById.get(id);
    if (!e) return false;
    if (removeFiles) {
      for (const rel of [e.file, e.thumb]) {
        const p = rel ? this.abs(rel) : null;
        if (p) await fsp.unlink(p).catch((err: { code?: string }) => (err?.code === 'ENOENT' ? undefined : this.o.log?.warn(`could not delete ${rel}: ${err?.code ?? 'error'}`)));
      }
    }
    this.entriesById.delete(id);
    this.lines++;
    await this.write({ id, op: 'delete' as CatalogOpName, time: this.now() });
    return true;
  }
}
