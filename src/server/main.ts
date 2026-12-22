// FXServer entry: wires FiveM globals to the testable modules in this folder.
import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import { exactResourceState, listResourceNames } from '../shared/compat';
import { mergeConfig } from '../shared/config';
import { t } from '../shared/messages';
import { LATENT_SUGGESTED, latentFragmentLimit, limitedUploadRate, relayBudget } from '../shared/relaylimit';
import { resolveSignSecret } from '../shared/signing';
import { buildClientSettings } from '../shared/watermark';
import { createApi, describeResult } from './api';
import { createControl } from './control';
import { CatalogStore } from './catalogstore';
import { parseCommandArgs } from './commands';
import { LiveHub } from './livehub';
import { MediaStreamer } from './mediastream';
import { createDiscordLinks } from './discordlink';
import { createPanel } from './panel';
import { createHttpHandler, handleLatentChunk, handleStreamEnd, handleStreamPiece } from './http';
import type { HttpRequestLike, HttpResponseLike } from './http';
import { runRetention, startupCleanup, tmpDirOf } from './maintenance';
import { nodeHttpSender, nodePutSender } from './nodeio';
import { resolveStorageDir } from './paths';
import { createRecorder } from './record';
import { createReporter } from './report';
import { RequestManager } from './requests';
import { createSettings } from './settings';
import { deliverTargets, makeRedactor } from './targets';
import type { Logger, TargetDeps } from './targets';
import { verifyCapture } from './verify';

const resourceName = GetCurrentResourceName();

function loadConfig() {
  let raw: unknown;
  const text = LoadResourceFile(resourceName, 'config.json');
  const early: string[] = [];
  if (typeof text === 'string' && text.trim() !== '') {
    try {
      raw = JSON.parse(text.replace(/^﻿/, ''));
    } catch (e) {
      early.push(`config.json is not valid JSON (${e instanceof Error ? e.message : String(e)}); using defaults`);
    }
  } else {
    early.push('config.json not found; using defaults');
  }
  const merged = mergeConfig(raw, (name, def) => GetConvar(name, def ?? ''));
  return { raw, config: merged.config, warnings: [...early, ...merged.warnings] };
}

const { raw, config, warnings } = loadConfig();
const redact = makeRedactor(config);
const log: Logger = {
  info: (m) => console.log(`[fxshot] ${redact(m)}`),
  warn: (m) => console.warn(`[fxshot] ${redact(m)}`),
  error: (m) => console.error(`[fxshot] ${redact(m)}`),
};
for (const w of new Set(warnings)) log.warn(w);

// Values changed in the panel lie over config.json. Up to 0.2.0 only the storage warning could be changed, in its own key.
const oldWarnLimit = GetResourceKvpString('warnTotalBytes');
if (oldWarnLimit) {
  if (!GetResourceKvpString('settings')) SetResourceKvp('settings', JSON.stringify({ 'retention.warnTotalBytes': Number(oldWarnLimit) }));
  DeleteResourceKvp('warnTotalBytes');
}
const settings = createSettings({
  config,
  raw,
  getConvar: (name, def) => GetConvar(name, def ?? ''),
  kvp: {
    get: () => GetResourceKvpString('settings'),
    set: (v) => (v === null ? DeleteResourceKvp('settings') : SetResourceKvp('settings', v)),
  },
  onChange: (changes) => {
    const touched = (section: string) => changes.some((c) => c.path.startsWith(`${section}.`));
    if (touched('replay') || touched('watermark')) pushSettingsToAll();
    if (touched('live') && !config.live.enabled) liveHub.stopAll('stopped');
    if (config.report.enabled) registerReportCommand();
  },
});
if (settings.info().changed.length > 0) log.info(`changed in the panel, instead of config.json: ${settings.info().changed.join(', ')}`);

// FXServer's Node runtime only lets a resource write inside resource folders, so relative folders resolve
// against fxshot's own folder (see paths.ts). `@other-res/dir` targets another resource.
const ownPath = GetResourcePath(resourceName) || process.cwd();
function storageDir(key: string, dir: string, fallback: string): string {
  const r = resolveStorageDir(dir, ownPath, (n) => GetResourcePath(n));
  if (r.ok) return r.path;
  log.warn(`${key} "${dir}": ${r.error}; using "${fallback}" instead`);
  return nodePath.resolve(ownPath, fallback);
}
const saveRoot = storageDir('saveDir', config.saveDir, 'captures');
const compatRoot = storageDir('compatFileNameRoot', config.compatFileNameRoot, 'captures');

const targetDeps: TargetDeps = {
  config,
  saveRoot,
  fs: fsp,
  send: nodeHttpSender,
  put: nodePutSender,
  now: () => new Date(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  log,
  randomId: () => randomBytes(3).toString('hex'),
};

// HMAC secret (9.2): convar fxshot_sign_secret, else a random one kept in the server KVP. Resolved once, lazily.
let signSecret: string | undefined;
function getSecret(): string | undefined {
  if (!config.signing.enabled) return undefined;
  signSecret ??= resolveSignSecret({
    getConvar: (n) => GetConvar(n, ''),
    kvpGet: (k) => GetResourceKvpString(k),
    kvpSet: (k, v) => SetResourceKvp(k, v),
    randomHex: () => randomBytes(32).toString('hex'),
  });
  return signSecret;
}

// Catalog of every finished capture (9.2). Seam for the panel step: list / get / flag / unflag / delete.
export const catalog = new CatalogStore({ file: nodePath.join(saveRoot, 'catalog.ndjson'), root: saveRoot, log });
const record = createRecorder({ config, saveRoot, catalog, secret: getSecret, now: () => new Date(), log });

const serverName = (): string => GetConvar('sv_projectName', '') || GetConvar('sv_hostname', '');

// Newer FXServer builds drop players that send many latent events; everything players upload stays below that limit.
const fragmentLimit = latentFragmentLimit(
  GetConvar('version', ''),
  GetConvar('rateLimiter_latentEventFlood_rate', ''),
  GetConvar('rateLimiter_latentEventFlood_burst', ''),
);
if (fragmentLimit !== null && relayBudget(fragmentLimit).bytesPerSecond < config.upload.latentBytesPerSecond) {
  log.warn(
    `this FXServer build limits latent events (${fragmentLimit}/s per player), so clips and photos upload at about ` +
      `${Math.round(limitedUploadRate(fragmentLimit, config.upload.latentBytesPerSecond) / 1024)} KiB/s and long clips get a lower bitrate. ` +
      `For full speed add to server.cfg: set rateLimiter_latentEventFlood_rate ${LATENT_SUGGESTED} and set rateLimiter_latentEventFlood_burst ${LATENT_SUGGESTED}`,
  );
}

const manager = new RequestManager({
  fragmentLimit,
  config,
  resourceName,
  now: () => Date.now(),
  random: (n) => randomBytes(n),
  timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as CitizenTimer) },
  sendRequest: (player, payload) => emitNet('fxshot:req', player, payload),
  playerName: (player) => {
    const n = GetPlayerName(player);
    return typeof n === 'string' && n !== '' ? n : undefined;
  },
  tmpDir: tmpDirOf(saveRoot),
  serverName,
  playerLicense: (player) => {
    const l = GetPlayerIdentifierByType(player, 'license');
    return typeof l === 'string' && l !== '' ? l : undefined;
  },
  deliver: (cap, targets) => deliverTargets(cap, targets, targetDeps),
  record,
  emitCaptured: (info) => emit('fxshot:captured', info),
  log,
});

// 9.4 live relay and 9.6 panel (server side).
const timers = { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (h: unknown) => clearTimeout(h as CitizenTimer) };
const playerOnline = (p: string): boolean => {
  const n = GetPlayerName(p);
  return typeof n === 'string' && n !== '';
};
/** Server event for other resources; a listener that throws must not break the caller. */
function emitLocal(name: string, info: unknown): void {
  try {
    emit(name, info);
  } catch (e) {
    log.error(`${name} listener failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
const liveHub = new LiveHub({
  fragmentLimit,
  live: config.live,
  timers,
  now: () => Date.now(),
  randomHex: () => randomBytes(8).toString('hex'),
  playerOnline,
  toPlayer: (p, payload) => emitNet('fxshot:live', p, payload),
  toWatcher: (w, frame, bps) => {
    if (bps === null) emitNet('fxshot:lframe', w, frame);
    else TriggerLatentClientEvent('fxshot:lframe', w, bps, frame);
  },
  toRtc: (dest, sid, peer, role, msg) => emitNet('fxshot:rtc', dest, sid, peer, msg, role),
  changed: (w, info) => emitNet('fxshot:panel:ev', w, 'liveParams', info),
  ended: (w, info) => emitNet('fxshot:panel:ev', w, 'liveEnded', info),
  notify: (p) => emitNet('chat:addMessage', p, { color: [90, 200, 120], args: ['fxshot', t(config.locale, 'live.notice')] }),
  watchStarted: (info) => emitLocal('fxshot:watchStarted', info),
  watchStopped: (info) => emitLocal('fxshot:watchStopped', info),
  log,
});
const media = new MediaStreamer({
  send: (admin, piece, bps) => TriggerLatentClientEvent('fxshot:panel:media', admin, bps, piece.rid, piece.seq, piece.offset, piece.total, piece.mime, piece.data),
  bytesPerSecond: config.panel.mediaBytesPerSecond,
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  onEnd: (admin, rid, o) => {
    if (o.error) emitNet('fxshot:panel:ev', admin, 'mediaError', { rid, error: 'capture_failed' });
  },
});
const panel = createPanel({
  config,
  catalog,
  allowed: (src, ace) => IsPlayerAceAllowed(src, ace),
  version: GetResourceMetadata(GetCurrentResourceName(), 'version', 0) || '',
  playerName: (src) => {
    const n = GetPlayerName(src);
    return typeof n === 'string' && n !== '' ? n : undefined;
  },
  players: () => {
    const out: { id: number; name: string; ping: number }[] = [];
    for (let i = 0, n = GetNumPlayerIndices(); i < n; i++) {
      const id = GetPlayerFromIndex(i);
      out.push({ id: Number(id), name: GetPlayerName(id) || '', ping: GetPlayerPing(id) });
    }
    return out;
  },
  request: (p, cb) => manager.request(p, cb),
  verify: (id) => verifyCapture({ catalog, secret: getSecret }, id),
  deliver: (cap, targets) => deliverTargets(cap, targets, targetDeps),
  media,
  discordLink: createDiscordLinks({ send: nodeHttpSender, now: () => Date.now(), log }),
  live: liveHub,
  currentRequest: (p) => manager.currentRequest(p),
  stopRequest: (p, id) => emitNet('fxshot:stop', p, { id }),
  emitRes: (src, rid, result, latent) => {
    if (latent) TriggerLatentClientEvent('fxshot:panel:res', src, config.panel.mediaBytesPerSecond, rid, result);
    else emitNet('fxshot:panel:res', src, rid, result);
  },
  emitEv: (src, name, data) => emitNet('fxshot:panel:ev', src, name, data),
  emitOpen: (src, payload) => emitNet('fxshot:panel:open', src, payload),
  settings,
  log,
});
onNet('fxshot:panel', (op: unknown, rid: unknown, args: unknown) => {
  void panel.handle(String(source), op, rid, args);
});
onNet('fxshot:lframe', (frame: unknown) => {
  liveHub.frame(String(source), frame);
});
// 9.10 WebRTC signaling: (sid, peer, msg, role); the hub forwards it to the paired peer only.
onNet('fxshot:rtc', (sid: unknown, peer: unknown, msg: unknown, role: unknown) => {
  liveHub.rtc(String(source), sid, peer, msg, role);
});
if (config.panel.enabled) {
  RegisterCommand(
    config.panel.command,
    (src: number) => {
      if (src <= 0) return log.info('the panel opens in game: run it as a player');
      if (!panel.open(String(src))) emitNet('chat:addMessage', src, { color: [220, 90, 90], args: ['fxshot', t(config.locale, 'panel.denied')] });
    },
    false,
  );
}

// Upload endpoint.
const httpHandler = createHttpHandler({ resourceName, manager, log });
SetHttpHandler((req: HttpRequestLike, res: HttpResponseLike) => httpHandler(req, res));

// Latent fallback and client-side failures.
onNet('fxshot:chunk', (...args: unknown[]) => {
  handleLatentChunk(manager, String(source), args, log);
});
onNet('fxshot:spiece', (...args: unknown[]) => {
  // (token, seq, offset, data)
  handleStreamPiece(manager, String(source), args, log);
});
onNet('fxshot:send', (...args: unknown[]) => {
  handleStreamEnd(manager, String(source), args, log);
});
onNet('fxshot:fail', (token: unknown, errorCode: unknown) => {
  manager.clientFail(String(source), token, errorCode);
});
on('playerDropped', () => {
  const src = String(source);
  manager.playerDropped(src);
  // live sessions of / watched by this player (RTC peers get a bye), and the admin's media transfer
  liveHub.playerDropped(src);
  panel.adminDropped(src);
});
on('onResourceStop', (name: string) => {
  if (name === resourceName) liveHub.stopAll('resource_stop');
});
setInterval(() => manager.pruneLimiter(), 60_000);

// 9.1: push the client settings (replay buffer, watermark, locale) to a player; the client hands them to the NUI.
function pushSettings(player: string | number): void {
  const name = GetPlayerName(String(player));
  if (typeof name !== 'string' || name === '') return;
  emitNet('fxshot:cfg', player, buildClientSettings(config, { server: serverName(), playerId: player, playerName: name }));
}
on('playerJoining', () => {
  const src = String(source);
  pushSettings(src);
  // The client script of a joining player may not be listening yet; send once more a little later.
  setTimeout(() => pushSettings(src), 10_000);
});
// A client that started after us can ask for its settings.
onNet('fxshot:cfgRequest', () => pushSettings(String(source)));
function pushSettingsToAll(): void {
  for (let i = 0, n = GetNumPlayerIndices(); i < n; i++) pushSettings(GetPlayerFromIndex(i));
}
pushSettingsToAll();

// 9.2: leftover temp files, catalog load/compaction, retention now and hourly.
void (async () => {
  try {
    await startupCleanup(saveRoot, log);
    await catalog.load();
    await runRetention(catalog, config.retention, Date.now(), log);
  } catch (e) {
    log.warn(`startup maintenance failed: ${e instanceof Error ? e.message : String(e)}`);
  }
})();
setInterval(() => {
  runRetention(catalog, config.retention, Date.now(), log).catch((e) => log.warn(`retention failed: ${e instanceof Error ? e.message : String(e)}`));
}, 3_600_000);

// Exports.
const api = createApi({ manager, config, compatRoot, log, invokingResource: () => GetInvokingResource() || undefined });
const reporter = createReporter({
  config,
  now: () => Date.now(),
  playerName: (p) => {
    const n = GetPlayerName(p);
    return typeof n === 'string' && n !== '' ? n : undefined;
  },
  request: (p, cb) => manager.request(p, cb),
  reply: (p, msg) => emitNet('chat:addMessage', p, { color: [90, 200, 120], args: ['fxshot', msg] }),
  log,
});
const verify = (idOrPath: unknown, cb?: unknown) => {
  const run = verifyCapture({ catalog, secret: getSecret }, idOrPath);
  if (typeof cb === 'function') run.then((r) => (cb as (r: unknown) => void)(r)).catch(() => (cb as (r: unknown) => void)({ ok: false, reason: 'not_found' }));
  return run;
};
// FiveM's `exports()` lives on the global object. Inside a CommonJS bundle the bare name `exports` is the
// module's own exports object, so always go through globalThis (screenshot-basic does the same).
const fxExports = (globalThis as unknown as { exports: (name: string, fn: Function) => void }).exports;
fxExports('requestClientScreenshot', api.requestClientScreenshot);
fxExports('requestScreenshot', api.requestScreenshot);
fxExports('requestClip', api.requestClip);
fxExports('requestReplay', api.requestReplay);
fxExports('verify', verify);
fxExports('report', (player: unknown, text: unknown, cb?: unknown) =>
  reporter.report(player, text, typeof cb === 'function' ? (e, o) => (cb as (e: unknown, o: unknown) => void)(e, o) : undefined),
);
const control = createControl({
  config,
  requestClip: api.requestClip,
  currentRequest: (p) => manager.currentRequest(p),
  playerOfRequest: (id) => manager.playerOfRequest(id),
  stopRequest: (p, id) => emitNet('fxshot:stop', p, { id }),
  live: liveHub,
  openPanel: (admin, start) => panel.openAt(admin, start),
  playerOnline,
  catalog,
  log,
});
for (const [name, fn] of Object.entries(control)) fxExports(name, fn);

const FOREIGN = 'screenshot-basic';
// GetResourceState follows `provide`, so without a real screenshot-basic it would report fxshot's own state.
const foreignState = exactResourceState(
  FOREIGN,
  listResourceNames(GetNumResources(), (i) => GetResourceByFindIndex(i)),
  (n) => GetResourceState(n),
);
function foreignRunning(): boolean {
  return foreignState === 'started' || foreignState === 'starting';
}
if (config.compat.aliasScreenshotBasicExports && resourceName !== FOREIGN) {
  if (foreignRunning()) {
    log.warn(
      `a resource named "${FOREIGN}" is running. The compat alias is NOT registered; stop it (fxshot provides "${FOREIGN}") or rename this folder to "${FOREIGN}".`,
    );
  } else {
    // The folder may still exist without running yet: a resource that lists `dependency 'screenshot-basic'` and
    // starts before fxshot will start (and webpack-build) the real one instead of using fxshot's `provide`.
    if (foreignState !== 'missing' && foreignState !== 'unknown') {
      log.warn(
        `a resource folder named "${FOREIGN}" exists (state: ${foreignState}). Resources that depend on it may start it instead of fxshot. Move that folder out of resources/.`,
      );
    }
    on(`__cfx_export_${FOREIGN}_requestClientScreenshot`, (setCB: (fn: unknown) => void) => setCB(api.requestClientScreenshot));
    on('onResourceStart', (name: string) => {
      if (name === FOREIGN) log.warn(`resource "${FOREIGN}" started while fxshot provides it; calls may reach the wrong one. Stop "${FOREIGN}".`);
    });
  }
}

// Commands.
let reportCommand = false;
function reply(src: number, msg: string): void {
  log.info(msg);
  if (src > 0) emitNet('chat:addMessage', src, { color: [90, 200, 120], args: ['fxshot', msg] });
}

const byObjOf = (src: number) => (src > 0 ? { id: src, name: GetPlayerName(String(src)) } : { name: 'console' });

if (config.commands.enabled) {
  const defaultTarget = config.commands.defaultTarget;
  const by = (src: number) => (src > 0 ? GetPlayerName(String(src)) : 'console');
  const shotUsage = `usage: /${config.commands.screenshot} <playerId> [target] [low|medium|high|max]`;
  const clipUsage = `usage: /${config.commands.clip} <playerId> [seconds] [target] [low|medium|high|max] [size, e.g. 30mb]`;
  RegisterCommand(
    config.commands.screenshot,
    (src: number, args: string[]) => {
      const p = parseCommandArgs('image', args, defaultTarget);
      if (!p.ok) return reply(src, `${p.error}; ${shotUsage}`);
      const a = p.args;
      api.runCommand(
        'image',
        byObjOf(src),
        a.player,
        { target: a.target, ...(a.quality ? { quality: a.quality } : {}), reason: `/${config.commands.screenshot} by ${by(src)}` },
        (err: string | null, r: any) => reply(src, describeResult(`player ${a.player}`, err as never, r)),
      );
    },
    true,
  );
  RegisterCommand(
    config.commands.clip,
    (src: number, args: string[]) => {
      const p = parseCommandArgs('video', args, defaultTarget);
      if (!p.ok) return reply(src, `${p.error}; ${clipUsage}`);
      const a = p.args;
      if (a.maxBytes !== undefined && a.maxBytes > config.maxVideoBytes) {
        reply(src, `size ${(a.maxBytes / 1048576).toFixed(1)} MB is above maxVideoBytes; using ${(config.maxVideoBytes / 1048576).toFixed(1)} MB`);
      }
      const seconds = Math.min(a.duration ?? config.defaultClip.duration, config.maxClipSeconds);
      if (a.duration !== undefined && a.duration > config.maxClipSeconds) {
        reply(src, `${a.duration} s is above maxClipSeconds (${config.maxClipSeconds}); recording ${seconds} s`);
      }
      reply(src, `player ${a.player}: recording ${seconds} s...`);
      api.runCommand(
        'video',
        byObjOf(src),
        a.player,
        {
          target: a.target,
          duration: a.duration,
          ...(a.quality ? { quality: a.quality } : {}),
          ...(a.maxBytes !== undefined ? { maxBytes: a.maxBytes } : {}),
          reason: `/${config.commands.clip} by ${by(src)}`,
        },
        (err: string | null, r: any) => reply(src, describeResult(`player ${a.player}`, err as never, r)),
      );
    },
    true,
  );
}

if (config.commands.enabled) {
  const defaultTarget = config.commands.defaultTarget;
  const replayUsage = `usage: /${config.commands.replay} <playerId> [secondsBefore] [secondsAfter] [target...]`;
  RegisterCommand(
    config.commands.replay,
    (src: number, args: string[]) => {
      const p = parseCommandArgs('replay', args, defaultTarget);
      if (!p.ok) return reply(src, `${p.error}; ${replayUsage}`);
      const a = p.args;
      const who = src > 0 ? GetPlayerName(String(src)) : 'console';
      api.runCommand(
        'replay',
        byObjOf(src),
        a.player,
        { target: a.targets ?? a.target, before: a.before, after: a.after, reason: `/${config.commands.replay} by ${who}` },
        (err: string | null, r: any) => reply(src, err === 'replay_off' ? `player ${a.player}: ${t(config.locale, 'replay.off')}` : describeResult(`player ${a.player}`, err as never, r)),
      );
    },
    true,
  );
  RegisterCommand(
    config.commands.verify,
    (src: number, args: string[]) => {
      const q = args.join(' ').trim();
      if (q === '') return reply(src, t(config.locale, 'verify.usage', { cmd: config.commands.verify }));
      verifyCapture({ catalog, secret: getSecret }, q).then((r) => {
        if (r.reason === 'not_found') return reply(src, t(config.locale, 'verify.notfound', { q }));
        reply(src, r.ok ? t(config.locale, 'verify.ok', { id: r.id ?? q, sha: (r.sha256 ?? '').slice(0, 16) }) : t(config.locale, 'verify.fail', { id: r.id ?? q, reason: r.reason }));
      });
    },
    true,
  );
}
// Registered only once reports are on, so a server without them keeps its own /report. It cannot be taken back: turned
// off later, the command answers that reports are off.
function registerReportCommand(): void {
  if (reportCommand) return;
  reportCommand = true;
  // Everybody may report; the command itself rate limits per player.
  RegisterCommand(config.report.command, (src: number, args: string[]) => {
    if (src > 0) reporter.report(src, args.join(' '));
  }, false);
}
if (config.report.enabled) registerReportCommand();

log.info(`ready (saveDir ${saveRoot}, ${Object.keys(config.targets).length} named target(s))`);
