// Admin panel server side (DESIGN 9.6): ACE-gated ops from `fxshot:panel`, answered on `fxshot:panel:res`.
// No FiveM globals: everything is injected (see PanelDeps) so the op logic runs under test with fakes.
import { promises as fsp } from 'node:fs';
import type { CatalogEntry, CatalogPage, CatalogQuery } from '../shared/catalog';
import { parseCleanupArgs, parseWarnLimitArgs, selectCleanup, storageOf } from '../shared/cleanup';
import type { DiscordLinks } from './discordlink';
import type { Config } from '../shared/config';
import { applyImageDefaults } from '../shared/options';
import {
  OP_PERM,
  PERM_ACE,
  isPanelOp,
  isRid,
  parseCaptureArgs,
  parseIdArgs,
  parseLiveParamsArgs,
  parseLiveRateArgs,
  parseLiveStartArgs,
  parseListArgs,
  parsePlayerArgs,
  parseSendToArgs,
} from '../shared/panelops';
import { selectRetention } from '../shared/retention';
import { parseSettingsSave } from '../shared/settings';
import type { SettingValues } from '../shared/settings';
import type { PanelEntry, PanelError, PanelInfo, PanelOp, PanelPerm, PanelPerms, PanelResult, PanelStart } from '../shared/panelops';
import type { CaptureKind } from '../shared/protocol';
import type { LiveHub } from './livehub';
import type { MediaStreamer } from './mediastream';
import type { CaptureResult, RequestCallback, RequestParams } from './requests';
import type { Settings } from './settings';
import type { Capture, Logger, TargetResult } from './targets';
import type { VerifyResult } from './verify';

/** JSON answers longer than this many characters go out as latent events. */
export const PANEL_SMALL_RESPONSE = 12000;

export function toPanelEntry(e: CatalogEntry, thumb?: string): PanelEntry {
  return {
    id: e.id,
    time: e.time,
    kind: e.kind,
    mime: e.mime,
    bytes: e.bytes,
    ...(e.width !== undefined ? { width: e.width } : {}),
    ...(e.height !== undefined ? { height: e.height } : {}),
    ...(e.durationMs !== undefined ? { durationMs: e.durationMs } : {}),
    hasFile: !!e.file,
    ...(thumb ? { thumb } : {}),
    player: { id: e.player.id, name: e.player.name },
    source: e.source,
    ...(e.by ? { by: e.by } : {}),
    ...(e.reason ? { reason: e.reason } : {}),
    targets: e.targets,
    sha256: e.sha256,
    signed: !!e.sig,
    flagged: e.flagged === true,
    blank: e.blank,
    ...(e.codec ? { codec: e.codec } : {}),
  };
}

export interface PanelCatalog {
  list(q: CatalogQuery): Promise<CatalogPage>;
  get(id: string): Promise<CatalogEntry | undefined>;
  flag(id: string): Promise<boolean>;
  unflag(id: string): Promise<boolean>;
  delete(id: string, removeFiles?: boolean): Promise<boolean>;
  all(): Promise<CatalogEntry[]>;
  compactIfNeeded(): Promise<boolean>;
  filePath(id: string): Promise<string | null>;
  thumbPath(id: string): Promise<string | null>;
}

export interface PanelDeps {
  config: Config;
  catalog: PanelCatalog;
  /** `IsPlayerAceAllowed(src, ace)` */
  allowed: (src: string, ace: string) => boolean;
  playerName: (src: string) => string | undefined;
  /** resource version shown in the sidebar */
  version?: string;
  /** online players */
  players: () => { id: number; name: string; ping: number }[];
  request: (p: RequestParams, cb: RequestCallback) => void;
  verify: (id: string) => Promise<VerifyResult>;
  deliver: (cap: Capture, targets: string[]) => Promise<TargetResult[]>;
  media: Pick<MediaStreamer, 'start' | 'cancel'>;
  /** Working link of a capture that a discord target stored, or null */
  discordLink: DiscordLinks;
  live: Pick<LiveHub, 'start' | 'stopWatch' | 'isLive' | 'isWatching' | 'params' | 'rate'>;
  /** The request pending for a player (`RequestManager.currentRequest`). */
  currentRequest: (player: string) => { id: string; kind: CaptureKind; source: string } | undefined;
  /** `emitNet('fxshot:stop', player, { id })`: end that clip early */
  stopRequest: (player: string, id: string) => void;
  /** `emitNet('fxshot:panel:res', ...)` or the latent variant */
  emitRes: (src: string, rid: string, result: PanelResult, latent: boolean) => void;
  /** `emitNet('fxshot:panel:ev', src, name, data)` */
  emitEv: (src: string, name: string, data: unknown) => void;
  /** `emitNet('fxshot:panel:open', ...)` */
  emitOpen: (src: string, payload: unknown) => void;
  /** config.json values changed in the panel */
  settings: Settings;
  log: Logger;
}

export function permsOf(allowed: (ace: string) => boolean): PanelPerms {
  return { panel: allowed(PERM_ACE.panel), capture: allowed(PERM_ACE.capture), live: allowed(PERM_ACE.live), manage: allowed(PERM_ACE.manage), settings: allowed(PERM_ACE.settings) };
}

const ok = <T>(data: T): PanelResult<T> => ({ ok: true, data });
const fail = (error: PanelError): PanelResult => ({ ok: false, error });

export function createPanel(deps: PanelDeps) {
  const { config, catalog } = deps;

  const perms = (src: string) => permsOf((ace) => deps.allowed(src, ace));

  function infoFor(src: string): PanelInfo {
    return {
      perms: perms(src),
      locale: config.locale,
      pageSize: config.panel.pageSize,
      accent: config.panel.accent,
      version: deps.version ?? '',
      admin: { id: Number(src) || 0, name: deps.playerName(src) ?? '' },
      targets: Object.keys(config.targets),
      features: { replay: config.replay.enabled, live: config.live.enabled && config.live.maxSessions > 0 },
      live: {
        transport: config.live.transport,
        maxWatchPerAdmin: config.live.maxWatchPerAdmin,
        maxHeight: config.live.maxHeight,
        maxFps: config.live.maxFps,
        height: config.live.height,
        fps: config.live.fps,
        rtcTimeoutSeconds: config.live.rtcTimeoutSeconds,
      },
      limits: { maxClipSeconds: config.maxClipSeconds, replaySeconds: config.replay.seconds, replayMaxAfter: config.replay.maxAfterSeconds },
    };
  }

  /** `/fxpanel`: opens the panel for admins with `fxshot.panel`. Returns false when refused. */
  function open(src: string, start?: PanelStart): boolean {
    return openAt(src, start) === null;
  }

  /** The same for the exports: null when it opened, else the reason. */
  function openAt(src: string, start?: PanelStart): PanelError | null {
    if (!config.panel.enabled) return 'forbidden';
    const p = perms(src);
    if (!p.panel || (start?.tab === 'live' && !p.live)) return 'forbidden';
    if (start?.tab === 'live' && (!config.live.enabled || config.live.maxSessions <= 0)) return 'live_off';
    deps.emitOpen(src, { ...infoFor(src), ...(start ? { start } : {}) });
    return null;
  }

  async function readThumb(id: string): Promise<string | undefined> {
    try {
      const p = await catalog.thumbPath(id);
      if (!p) return undefined;
      return `data:image/jpeg;base64,${(await fsp.readFile(p)).toString('base64')}`;
    } catch {
      return undefined;
    }
  }

  async function present(e: CatalogEntry): Promise<PanelEntry> {
    return toPanelEntry(e, e.thumb ? await readThumb(e.id) : undefined);
  }

  const named = (name: string) => Object.prototype.hasOwnProperty.call(config.targets, name);

  async function doList(args: unknown): Promise<PanelResult> {
    const q = parseListArgs(args, config.panel.pageSize);
    if (!q) return fail('bad_request');
    const page = await catalog.list(q);
    const items = await Promise.all(page.items.map(present));
    return ok({ items, ...(page.next ? { next: page.next } : {}) });
  }

  function doPlayers(): PanelResult {
    const list = deps.players().map((p) => ({
      id: p.id,
      name: p.name,
      ping: p.ping,
      replay: config.replay.enabled,
      live: config.live.enabled && config.live.maxSessions > 0,
      watched: deps.live.isLive(String(p.id)),
    }));
    return ok({ players: list });
  }

  function doCapture(src: string, rid: string, args: unknown): PanelResult {
    const a = parseCaptureArgs(args, { maxClipSeconds: config.maxClipSeconds, replaySeconds: config.replay.seconds, replayMaxAfter: config.replay.maxAfterSeconds });
    if (!a) return fail('bad_request');
    const adminName = deps.playerName(src) ?? '';
    const targets = a.targets ?? config.panel.targets;
    const options = a.kind === 'image' ? applyImageDefaults(a.options, config.defaultImage) : a.options;
    deps.request(
      {
        player: a.player,
        kind: a.kind,
        options,
        targets,
        reason: a.reason,
        source: 'panel',
        by: { id: Number(src), name: adminName },
      },
      (err, result) => {
        void announce(src, rid, a.player, a.kind, err, result);
      },
    );
    return ok({ started: true });
  }

  /** `liveRecord`: a normal clip of the watched player, independent of the live stream (own GameView, own quality). */
  function doLiveRecord(src: string, rid: string, args: unknown): PanelResult {
    const o = typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : null;
    const player = parsePlayerArgs(o);
    if (!o || !player) return fail('bad_request');
    const QUALITIES = ['low', 'medium', 'high', 'max'];
    if (o.quality !== undefined && o.quality !== null && (typeof o.quality !== 'string' || !QUALITIES.includes(o.quality))) return fail('bad_request');
    if (!deps.live.isWatching(src, player)) return fail('not_found');
    const options: Record<string, unknown> = { duration: config.maxClipSeconds };
    if (typeof o.quality === 'string') options.quality = o.quality;
    deps.request(
      {
        player,
        kind: 'video',
        options,
        targets: config.panel.targets,
        reason: 'live recording',
        source: 'panel',
        by: { id: Number(src), name: deps.playerName(src) ?? '' },
      },
      (err, result) => {
        void announce(src, rid, player, 'video', err, result);
      },
    );
    return ok({ started: true });
  }

  /** `captureStop`: ends the player's running clip early (the clip is still delivered). */
  function doCaptureStop(args: unknown): PanelResult {
    const player = parsePlayerArgs(args);
    if (!player) return fail('bad_request');
    const cur = deps.currentRequest(player);
    if (!cur || cur.kind !== 'video') return fail('not_found');
    deps.stopRequest(player, cur.id);
    return ok({});
  }

  async function announce(src: string, rid: string, player: string, kind: CaptureKind, err: string | null, result?: CaptureResult): Promise<void> {
    try {
      if (err === null && result) {
        const entry = await catalog.get(result.id);
        if (entry) return deps.emitEv(src, 'captured', { rid, entry: await present(entry) });
        err = 'target_failed';
      }
      deps.emitEv(src, 'failed', { rid, player: Number(player), kind, error: err ?? 'capture_failed' });
    } catch (e) {
      deps.log.warn(`panel: could not report a capture: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** https URL of an s3 target that stored this entry; the panel loads it directly. */
  function s3Url(e: CatalogEntry): string | undefined {
    for (const [name, r] of Object.entries(e.targets)) {
      const t = named(name) ? config.targets[name] : undefined;
      if (t?.type === 's3' && r.ok && typeof r.url === 'string' && r.url.startsWith('https://')) return r.url;
    }
    return undefined;
  }

  /** Not on the disk: the panel plays it from Discord. `target` tells the page which link was renewed. */
  async function fromDiscord(e: CatalogEntry): Promise<PanelResult> {
    for (const [name, r] of Object.entries(e.targets)) {
      const t = named(name) ? config.targets[name] : undefined;
      if (t?.type !== 'discord') continue;
      const url = await deps.discordLink(t.webhook, e.id, e.kind, r);
      if (url) return ok({ url, target: name, mime: e.mime, kind: e.kind, codec: e.codec });
    }
    return fail('no_file');
  }

  async function doMedia(src: string, rid: string, args: unknown): Promise<PanelResult> {
    const id = parseIdArgs(args);
    if (!id) return fail('bad_request');
    const e = await catalog.get(id);
    if (!e) return fail('not_found');
    const url = s3Url(e);
    if (url) return ok({ url, mime: e.mime, kind: e.kind, codec: e.codec });
    const path = await catalog.filePath(id);
    if (!path) return fromDiscord(e);
    let size: number;
    try {
      size = (await fsp.stat(path)).size;
    } catch {
      return fromDiscord(e);
    }
    if (size <= 0) return fail('no_file');
    // Pieces follow on `fxshot:panel:media`; the answer only says that the transfer started.
    void deps.media.start(src, rid, path, size, e.mime).catch((err) => deps.log.warn(`panel: media transfer failed: ${err instanceof Error ? err.message : String(err)}`));
    return ok({ total: size, mime: e.mime, kind: e.kind, codec: e.codec });
  }

  async function doSendTo(args: unknown): Promise<PanelResult> {
    const a = parseSendToArgs(args);
    if (!a) return fail('bad_request');
    if (!named(a.target)) return fail('bad_request');
    const e = await catalog.get(a.id);
    if (!e) return fail('not_found');
    const path = await catalog.filePath(a.id);
    if (!path) return fail('no_file');
    let size: number;
    try {
      size = (await fsp.stat(path)).size;
    } catch {
      return fail('no_file');
    }
    let thumb: Uint8Array | undefined;
    try {
      const tp = e.thumb ? await catalog.thumbPath(a.id) : null;
      if (tp) thumb = new Uint8Array(await fsp.readFile(tp));
    } catch {
      /* no thumbnail */
    }
    const cap: Capture = {
      id: e.id,
      player: String(e.player.id),
      playerName: e.player.name,
      kind: e.kind,
      path,
      temp: false,
      size,
      sha256: e.sha256,
      ...(thumb ? { thumb } : {}),
      mime: e.mime,
      width: e.width,
      height: e.height,
      durationMs: e.durationMs,
      blank: e.blank,
      placeholder: false,
      reason: e.reason,
    };
    const [r] = await deps.deliver(cap, [a.target]);
    if (!r || !r.ok) return fail(r?.error ?? 'target_failed');
    return ok({ target: a.target, ...(r.url ? { url: r.url } : {}) });
  }

  const storage = async () => ok(storageOf(await catalog.all(), config.retention, Number(deps.settings.file['retention.warnTotalBytes'])));

  /** Stores settings and writes who changed what to the server console. */
  function saveSettings(src: string, set: SettingValues): void {
    const changes = deps.settings.save(set);
    if (changes.length === 0) return;
    const show = (v: unknown) => JSON.stringify(v);
    deps.log.info(`panel: ${deps.playerName(src) ?? '?'} (${src}) changed ${changes.map((c) => `${c.path} ${show(c.from)} -> ${show(c.to)}`).join(', ')}`);
  }

  /** `settingsSave`: `dryRun` tells how many more captures the automatic deletion would take with these values. */
  async function doSettingsSave(src: string, args: unknown): Promise<PanelResult> {
    const a = parseSettingsSave(args);
    if (!a) return fail('bad_request');
    if (a.dryRun) {
      const all = await catalog.all();
      const now = selectRetention(all, config.retention, Date.now());
      const then = selectRetention(all, deps.settings.preview(a.set).retention, Date.now());
      return ok({ count: Math.max(0, then.ids.length - now.ids.length), bytes: Math.max(0, then.freedBytes - now.freedBytes) });
    }
    saveSettings(src, a.set);
    return ok({ ...deps.settings.info(), info: infoFor(src) });
  }

  let cleaning = false;
  /** `cleanup`: bulk delete. `dryRun` only counts; the real run repeats the filter with `until` / `through` of that answer. */
  async function doCleanup(src: string, args: unknown): Promise<PanelResult> {
    const a = parseCleanupArgs(args, new Date().toISOString());
    if (!a) return fail('bad_request');
    const { ids, players, ...plan } = selectCleanup(await catalog.all(), a.filter);
    if (a.dryRun) return ok({ ...plan, count: ids.length, players: players.slice(0, 3), playerCount: players.length, until: a.filter.until });
    if (cleaning) return fail('busy');
    cleaning = true;
    let deleted = 0;
    try {
      for (const id of ids) if (await catalog.delete(id, true)) deleted++;
      if (deleted > 0) await catalog.compactIfNeeded().catch(() => false);
    } finally {
      cleaning = false;
      if (deleted > 0) deps.log.info(`panel: ${deps.playerName(src) ?? '?'} (${src}) deleted ${deleted} capture(s), ${(plan.bytes / 1048576).toFixed(1)} MB`);
    }
    return ok({ deleted, bytes: plan.bytes });
  }

  /** Entry of a flag/unflag op for the NUI to merge (no thumb: the NUI already has it). */
  async function flagOp(id: string, flag: boolean): Promise<PanelResult> {
    const done = flag ? await catalog.flag(id) : await catalog.unflag(id);
    if (!done) return fail('not_found');
    return ok({ id, flagged: flag });
  }

  async function dispatch(op: PanelOp, src: string, rid: string, args: unknown): Promise<PanelResult> {
    switch (op) {
      case 'players':
        return doPlayers();
      case 'list':
        return doList(args);
      case 'capture':
        return doCapture(src, rid, args);
      case 'media':
        return doMedia(src, rid, args);
      case 'mediaCancel': {
        deps.media.cancel(src);
        return ok({});
      }
      case 'flag':
      case 'unflag': {
        const id = parseIdArgs(args);
        return id ? flagOp(id, op === 'flag') : fail('bad_request');
      }
      case 'delete': {
        const id = parseIdArgs(args);
        if (!id) return fail('bad_request');
        return (await catalog.delete(id, true)) ? ok({ id }) : fail('not_found');
      }
      case 'storage':
        return storage();
      case 'warnLimit': {
        const bytes = parseWarnLimitArgs(args);
        if (bytes === undefined) return fail('bad_request');
        saveSettings(src, { 'retention.warnTotalBytes': bytes ?? deps.settings.file['retention.warnTotalBytes']! });
        return storage();
      }
      case 'settings':
        return ok(deps.settings.info());
      case 'settingsSave':
        return doSettingsSave(src, args);
      case 'cleanup':
        return doCleanup(src, args);
      case 'verify': {
        const id = parseIdArgs(args);
        if (!id) return fail('bad_request');
        return ok(await deps.verify(id));
      }
      case 'liveStart': {
        const a = parseLiveStartArgs(args);
        if (!a) return fail('bad_request');
        const r = deps.live.start(src, a.player, a.transport);
        if (!r.ok) return fail(r.error);
        return ok({
          sid: r.sid,
          player: Number(a.player),
          name: deps.playerName(a.player) ?? '',
          params: r.params,
          transport: r.transport,
          // the embedded view has no panel info to read these from
          locale: config.locale,
          rtcTimeoutSeconds: config.live.rtcTimeoutSeconds,
          ...(r.iceServers ? { iceServers: r.iceServers, iceTransportPolicy: r.iceTransportPolicy } : {}),
        });
      }
      case 'liveParams': {
        const a = parseLiveParamsArgs(args, { maxHeight: config.live.maxHeight, maxFps: config.live.maxFps });
        if (!a) return fail('bad_request');
        const r = deps.live.params(src, a.player, a.patch);
        return r ? ok(r) : fail('not_found');
      }
      case 'liveRate': {
        const a = parseLiveRateArgs(args);
        if (!a) return fail('bad_request');
        const r = deps.live.rate(src, a.player, a.bitrate);
        return r === null ? fail('not_found') : ok({ bitrate: r });
      }
      case 'liveRecord':
        return doLiveRecord(src, rid, args);
      case 'captureStop':
        return doCaptureStop(args);
      case 'liveStop': {
        const player = parsePlayerArgs(args);
        if (!player) return fail('bad_request');
        deps.live.stopWatch(src, player);
        return ok({});
      }
      case 'sendTo':
        return doSendTo(args);
    }
  }

  /** Entry point of `fxshot:panel` (op, rid, args). Never throws; always answers when `rid` is usable. */
  async function handle(src: string, op: unknown, rid: unknown, args: unknown): Promise<void> {
    if (!isRid(rid)) return; // cannot answer without a usable request id
    const respond = (r: PanelResult) => {
      let latent = false;
      try {
        latent = JSON.stringify(r).length > PANEL_SMALL_RESPONSE;
      } catch {
        /* keep small */
      }
      deps.emitRes(src, rid, r, latent);
    };
    if (!config.panel.enabled) return respond(fail('forbidden'));
    if (!isPanelOp(op)) return respond(fail('bad_request'));
    const perm: PanelPerm = OP_PERM[op];
    if (!deps.allowed(src, PERM_ACE.panel) || !deps.allowed(src, PERM_ACE[perm])) return respond(fail('forbidden'));
    try {
      respond(await dispatch(op, src, rid, args));
    } catch (e) {
      deps.log.error(`panel op ${op} failed: ${e instanceof Error ? e.message : String(e)}`);
      respond(fail('capture_failed'));
    }
  }

  /** Admin left: abort what runs for them (live watching is handled by the hub's playerDropped). */
  function adminDropped(src: string): void {
    deps.media.cancel(src);
  }

  return { open, openAt, handle, adminDropped, perms };
}

export type Panel = ReturnType<typeof createPanel>;
