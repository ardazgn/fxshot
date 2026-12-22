// Server exports for other resources: start/stop clips, watching, panel, catalog. No FiveM globals (injected).
// Exports are called by server code, which is trusted; what opens on an admin's screen still needs the admin's ACEs.
import type { CatalogEntry, CatalogPage, CatalogQuery } from '../shared/catalog';
import type { Config } from '../shared/config';
import type { ErrorCode } from '../shared/errors';
import { parseListArgs, parsePanelStart, parsePlayerArgs } from '../shared/panelops';
import type { PanelError, PanelStart } from '../shared/panelops';
import type { CaptureKind } from '../shared/protocol';
import type { LiveHub } from './livehub';
import { safeCall } from './requests';
import type { Logger } from './targets';

export interface ControlDeps {
  config: Config;
  /** `createApi().requestClip` */
  requestClip: (player: unknown, options: unknown, cb: unknown) => void;
  currentRequest: (player: string) => { id: string; kind: CaptureKind } | undefined;
  /** the player a running request belongs to */
  playerOfRequest: (id: string) => string | undefined;
  /** `emitNet('fxshot:stop', player, { id })` */
  stopRequest: (player: string, id: string) => void;
  live: Pick<LiveHub, 'isLive' | 'kick'>;
  /** opens the panel of an online admin; the error says why not */
  openPanel: (admin: string, start?: PanelStart) => PanelError | null;
  playerOnline: (player: string) => boolean;
  catalog: {
    list(q: CatalogQuery): Promise<CatalogPage>;
    find(idOrFile: string): Promise<CatalogEntry | undefined>;
    flag(id: string): Promise<boolean>;
    unflag(id: string): Promise<boolean>;
    filePath(id: string): Promise<string | null>;
  };
  log: Logger;
}

/** Entries per `getCaptures` call. */
export const CAPTURES_DEFAULT = 50;
export const CAPTURES_MAX = 200;

const playerId = (v: unknown): string | null => parsePlayerArgs({ player: v });
/** An empty Lua table arrives as an array. */
const table = (v: unknown): Record<string, unknown> | null =>
  v === undefined || v === null || (Array.isArray(v) && v.length === 0) ? {} : typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function createControl(deps: ControlDeps) {
  const { config, log } = deps;

  /**
   * Starts a clip that runs until `stopClip` or `options.duration` (default: maxClipSeconds). Returns its id, or null
   * when it did not start; `cb(err, result)` gets the finished clip or the reason.
   */
  function startClip(player: unknown, options: unknown, cb?: unknown): string | null {
    if (typeof options === 'function' && cb === undefined) {
      cb = options;
      options = {};
    }
    const id = playerId(player);
    if (!id) {
      safeCall(log, cb, 'bad_request');
      return null;
    }
    const before = deps.currentRequest(id)?.id;
    const o = table(options) ?? {};
    deps.requestClip(id, { ...o, duration: o.duration ?? config.maxClipSeconds }, cb);
    const now = deps.currentRequest(id);
    return now && now.id !== before ? now.id : null;
  }

  /** Ends a clip early: the id from `startClip`, or a player id (whatever clip runs there). The clip is still delivered. */
  function stopClip(clipOrPlayer: unknown): boolean {
    const player = playerId(clipOrPlayer) ?? (typeof clipOrPlayer === 'string' ? deps.playerOfRequest(clipOrPlayer) : undefined);
    const cur = player ? deps.currentRequest(player) : undefined;
    if (!player || !cur || cur.kind !== 'video') return false;
    deps.stopRequest(player, cur.id);
    return true;
  }

  function openFor(what: string, admin: unknown, start?: PanelStart): boolean {
    const a = playerId(admin);
    const err = !a ? 'bad_request' : !deps.playerOnline(a) ? 'player_dropped' : deps.openPanel(a, start);
    if (err) log.warn(`${what}: panel not opened for player ${a ?? '?'} (${err})`);
    return !err;
  }

  /** `openPanel(admin, { tab?, player? })` */
  function openPanel(admin: unknown, options?: unknown): boolean {
    const o = table(options);
    const start = o && parsePanelStart(o);
    if (!start) {
      log.warn('openPanel: tab must be players, gallery or live, and player a server id');
      return false;
    }
    return openFor('openPanel', admin, start);
  }

  /** Opens the panel on the live view of `player`; an open panel just gets the extra tile. */
  function watchPlayer(admin: unknown, player: unknown): boolean {
    const p = playerId(player);
    if (!p || !deps.playerOnline(p)) {
      log.warn('watchPlayer: the player to watch is not online');
      return false;
    }
    return openFor('watchPlayer', admin, { tab: 'live', player: Number(p) });
  }

  /** Ends the admin's live view of `player`, or all of the admin's live views. True when one was open. */
  function stopWatching(admin: unknown, player?: unknown): boolean {
    const a = playerId(admin);
    if (!a) return false;
    if (player === undefined || player === null) return deps.live.kick(a) > 0;
    const p = playerId(player);
    return p !== null && deps.live.kick(a, p) > 0;
  }

  function isBeingWatched(player: unknown): boolean {
    const p = playerId(player);
    return p !== null && deps.live.isLive(p);
  }

  /** What other resources get: the catalog entry with an absolute `path` instead of the relative file names. */
  async function present(e: CatalogEntry): Promise<Record<string, unknown>> {
    const { file, thumb: _thumb, ...rest } = e;
    const path = file ? await deps.catalog.filePath(e.id) : null;
    return { ...rest, flagged: e.flagged === true, ...(path ? { path } : {}) };
  }

  function answer(what: string, cb: unknown, run: () => Promise<[ErrorCode | PanelError | null, unknown?]>): void {
    run().then(
      (r) => safeCall(log, cb, ...r),
      (e) => {
        log.error(`${what} failed: ${e instanceof Error ? e.message : String(e)}`);
        safeCall(log, cb, 'capture_failed');
      },
    );
  }

  /** `getCaptures(filter, cb(err, { items, next }))`: newest first; pass `next` as `before` for the next page. */
  function getCaptures(filter: unknown, cb?: unknown): void {
    if (typeof filter === 'function' && cb === undefined) {
      cb = filter;
      filter = {};
    }
    answer('getCaptures', cb, async () => {
      const f = table(filter);
      const limit = f?.limit === undefined || f.limit === null ? CAPTURES_DEFAULT : f.limit;
      if (!f || typeof limit !== 'number' || !Number.isFinite(limit)) return ['bad_request'];
      const q = parseListArgs(f, Math.min(CAPTURES_MAX, Math.max(1, Math.floor(limit))));
      if (!q) return ['bad_request'];
      const page = await deps.catalog.list(q);
      return [null, { items: await Promise.all(page.items.map(present)), ...(page.next ? { next: page.next } : {}) }];
    });
  }

  /** `flagCapture(id or file name, flagged = true, cb(err, entry))` */
  function flagCapture(idOrFile: unknown, flagged?: unknown, cb?: unknown): void {
    if (typeof flagged === 'function' && cb === undefined) {
      cb = flagged;
      flagged = true;
    }
    answer('flagCapture', cb, async () => {
      const on = flagged ?? true;
      if (typeof idOrFile !== 'string' || idOrFile.trim() === '' || typeof on !== 'boolean') return ['bad_request'];
      const e = await deps.catalog.find(idOrFile);
      if (!e || !(on ? await deps.catalog.flag(e.id) : await deps.catalog.unflag(e.id))) return ['not_found'];
      return [null, await present({ ...e, flagged: on })];
    });
  }

  return { startClip, stopClip, openPanel, watchPlayer, stopWatching, isBeingWatched, getCaptures, flagCapture };
}
