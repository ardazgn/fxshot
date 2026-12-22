// After delivery: thumbnail file, signature and the catalog entry (DESIGN 9.2).
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import type { CatalogEntry, CatalogSource } from '../shared/catalog';
import type { Config } from '../shared/config';
import { sniffMime } from '../shared/magic';
import { THUMB_MAX_B64 } from '../shared/protocol';
import { signCapture } from '../shared/signing';
import type { CatalogStore } from './catalogstore';
import type { Capture, Logger, TargetResult } from './targets';

export interface RecordInput {
  cap: Capture;
  results: TargetResult[];
  source: CatalogSource;
  by?: CatalogEntry['by'];
  flagged?: boolean;
  codec?: string;
  hud?: boolean;
  license?: string;
}

export type Recorder = (input: RecordInput) => Promise<CatalogEntry>;

export interface RecorderDeps {
  config: Config;
  saveRoot: string;
  catalog: Pick<CatalogStore, 'append'>;
  /** HMAC secret, resolved lazily; undefined disables signing */
  secret: () => string | undefined;
  now: () => Date;
  log: Logger;
}

/** Decodes `meta.thumb` (base64 JPEG); undefined when it is missing, too large or not a JPEG. */
export function decodeThumb(b64: unknown): Uint8Array | undefined {
  if (typeof b64 !== 'string' || b64.length === 0 || b64.length > THUMB_MAX_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return undefined;
  const bytes = new Uint8Array(Buffer.from(b64, 'base64'));
  return sniffMime(bytes) === 'image/jpeg' ? bytes : undefined;
}

/** Path relative to `root` with forward slashes, or undefined when `abs` is not inside it. */
export function relativeInside(root: string, abs: string): string | undefined {
  const r = nodePath.relative(nodePath.resolve(root), nodePath.resolve(abs));
  if (r === '' || r.startsWith('..') || nodePath.isAbsolute(r)) return undefined;
  return r.split(nodePath.sep).join('/');
}

export function createRecorder(deps: RecorderDeps): Recorder {
  return async (input) => {
    const { cap, results } = input;
    const time = deps.now().toISOString();
    const diskPath = results.find((r) => r.ok && r.target === 'disk' && r.path)?.path;
    const file = diskPath ? relativeInside(deps.saveRoot, diskPath) : undefined;

    let thumb: string | undefined;
    if (deps.config.thumbnails && cap.thumb && input.source !== 'compat') {
      try {
        const abs = file ? `${nodePath.resolve(deps.saveRoot, file)}.thumb.jpg` : nodePath.join(deps.saveRoot, '.thumbs', `${cap.id}.jpg`);
        await fsp.mkdir(nodePath.dirname(abs), { recursive: true });
        await fsp.writeFile(abs, cap.thumb);
        thumb = relativeInside(deps.saveRoot, abs);
      } catch (e) {
        deps.log.warn(`thumbnail not written: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    const secret = deps.config.signing.enabled ? deps.secret() : undefined;
    const targets: CatalogEntry['targets'] = {};
    for (const r of results) {
      if (r.target === 'callback') continue;
      targets[r.target] = { ok: r.ok, ...(r.url ? { url: r.url } : {}), ...(r.msg ? { msg: r.msg } : {}), ...(r.error ? { error: r.error } : {}) };
    }
    const entry: CatalogEntry = {
      id: cap.id,
      time,
      kind: cap.kind,
      mime: cap.mime,
      bytes: cap.size,
      ...(cap.width !== undefined ? { width: cap.width } : {}),
      ...(cap.height !== undefined ? { height: cap.height } : {}),
      ...(cap.durationMs !== undefined ? { durationMs: cap.durationMs } : {}),
      ...(file ? { file } : {}),
      ...(thumb ? { thumb } : {}),
      player: { id: Number(cap.player), name: cap.playerName ?? '', ...(input.license ? { license: input.license } : {}) },
      source: input.source,
      ...(input.by ? { by: input.by } : {}),
      ...(cap.reason ? { reason: cap.reason } : {}),
      targets,
      sha256: cap.sha256,
      ...(secret ? { sig: signCapture(secret, cap.sha256, cap.id, time) } : {}),
      ...(input.flagged ? { flagged: true } : {}),
      blank: cap.blank,
      ...(input.codec ? { codec: input.codec } : {}),
      ...(input.hud !== undefined ? { hud: input.hud } : {}),
    };
    await deps.catalog.append(entry);
    return entry;
  };
}
