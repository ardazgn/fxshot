// Live view hub (DESIGN 9.4 relay + 9.10 v2, server side): one session per watched player, a set of watching admins,
// frames relayed only from that player, WebRTC signaling forwarded only between the paired peers.
// No FiveM globals; everything is injected.
import { aggregateBitrate } from '../shared/abr';
import type { RateVote } from '../shared/abr';
import type { Config } from '../shared/config';
import type { IceServer, IceTransportPolicy } from '../shared/ice';
import { negotiateTransport } from '../shared/livetransport';
import type { LiveTransport } from '../shared/livetransport';
import { relayBitrateCap, relayBudget } from '../shared/relaylimit';
import { bitrateFor, latentRateFor } from '../shared/liveparams';
import type { LiveParamsPatch } from '../shared/liveparams';
import type { LiveFrame, LiveParams } from '../shared/protocol';
import { SignalBudget, parseSignal } from '../shared/signaling';
import type { Signal, SignalRole } from '../shared/signaling';
import type { Timers } from './requests';
import type { Logger } from './targets';

/** Frames above this many base64 characters are dropped (9.4: 512 KiB). */
export const LIVE_MAX_FRAME = 512 * 1024;
/** Frames up to this many base64 characters travel as normal net events, larger ones as latent events. */
export const LIVE_SMALL_FRAME = 12000;

export type LiveEndReason = 'stopped' | 'player_dropped' | 'timeout' | 'resource_stop' | 'closed';
/** One admin started or stopped watching one player. */
export interface WatchInfo {
  player: number;
  watcher: number;
}
export type WatchStopReason = LiveEndReason | 'watcher_dropped';

/** What the server tells the watched player (`fxshot:live`). */
export interface LivePlayerPayload {
  action: 'start' | 'stop' | 'key' | 'params' | 'bitrate' | 'encoder' | 'rtcWatch';
  sid: string;
  /** start: encoder parameters; params: the new size / frame rate (and rates, when the ceiling changed) */
  params?: LiveParams | (LiveParamsPatch & { bitrate?: number; bytesPerSecond?: number });
  /** start: false while only WebRTC watchers exist (the WebCodecs encoder stays off) */
  relay?: boolean;
  /** bitrate */
  bitrate?: number;
  /** encoder: on while at least one relay watcher exists */
  on?: boolean;
  /** rtcWatch: the admin to open a peer connection to */
  watcher?: string;
  iceServers?: IceServer[];
  policy?: IceTransportPolicy;
}

export interface LiveHubDeps {
  live: Config['live'];
  /** latent fragments per second a player may send (relaylimit.ts); null = unlimited */
  fragmentLimit?: number | null;
  timers: Timers;
  now: () => number;
  randomHex: () => string;
  playerOnline: (player: string) => boolean;
  /** `emitNet('fxshot:live', player, payload)` */
  toPlayer: (player: string, payload: LivePlayerPayload) => void;
  /** emitNet when `latentBps` is null, TriggerLatentClientEvent otherwise */
  toWatcher: (watcher: string, frame: LiveFrame, latentBps: number | null) => void;
  /** `emitNet('fxshot:rtc', dest, sid, peer, msg, role)`: `role` is the role `dest` plays, `peer` the other side */
  toRtc: (dest: string, sid: string, peer: string, role: SignalRole, msg: Signal) => void;
  /** `fxshot:panel:ev` 'liveParams': another watcher of the same player changed the quality */
  changed: (watcher: string, info: { player: number; height: number; fps: number; bitrate: number }) => void;
  /** `fxshot:panel:ev` 'liveEnded' */
  /** `live.notifyPlayer`: somebody started to watch this player (once per session, not per admin) */
  notify?: (player: string) => void;
  ended: (watcher: string, info: { player: number; reason: LiveEndReason }) => void;
  /** local events for other resources; must not throw */
  watchStarted?: (info: WatchInfo) => void;
  watchStopped?: (info: WatchInfo & { reason: WatchStopReason; seconds: number }) => void;
  log: Logger;
}

type WatcherPath = 'relay' | 'rtc';

interface WatcherState {
  path: WatcherPath;
  /** negotiated transport; `webrtc` (forced) may not fall back to the relay */
  mode: LiveTransport;
  since: number;
}

interface Session {
  sid: string;
  player: string;
  watchers: Map<string, WatcherState>;
  votes: Map<string, RateVote>;
  height: number;
  fps: number;
  /** bitrate ceiling at the current height */
  ceiling: number;
  bitrate: number;
  /** the relay bitrate the player was told last */
  told: number;
  encoderOn: boolean;
  timer: unknown;
}

export interface LiveStartAnswer {
  ok: true;
  sid: string;
  /** the watcher's transport: `relay`, `webrtc` (forced) or `auto` (try WebRTC, fall back) */
  transport: LiveTransport;
  /** `bitrate` is the relay's ceiling, `minBitrate` the floor of the adaptive controller */
  params: { fps: number; height: number; bitrate: number; minBitrate: number };
  iceServers?: IceServer[];
  iceTransportPolicy?: IceTransportPolicy;
}
export type LiveStartResult = LiveStartAnswer | { ok: false; error: 'live_off' | 'busy' | 'player_dropped' | 'watch_limit' };

export class LiveHub {
  private readonly byPlayer = new Map<string, Session>();
  private readonly budget = new SignalBudget();
  readonly stats = { relayed: 0, dropped: 0 };

  constructor(private readonly d: LiveHubDeps) {}

  get sessionCount(): number {
    return this.byPlayer.size;
  }

  watchersOf(player: string): string[] {
    return [...(this.byPlayer.get(player)?.watchers.keys() ?? [])];
  }

  /** Watchers that currently receive relayed frames. */
  relayWatchersOf(player: string): string[] {
    const s = this.byPlayer.get(player);
    return s ? [...s.watchers].filter(([, w]) => w.path === 'relay').map(([id]) => id) : [];
  }

  isLive(player: string): boolean {
    return this.byPlayer.has(player);
  }

  isWatching(watcher: string, player: string): boolean {
    return this.byPlayer.get(player)?.watchers.has(watcher) === true;
  }

  /** Number of players `watcher` watches right now. */
  watchCount(watcher: string): number {
    let n = 0;
    for (const s of this.byPlayer.values()) if (s.watchers.has(watcher)) n++;
    return n;
  }

  private ceilingFor(height: number, fps: number): number {
    const c = this.d.live;
    return bitrateFor(height, fps, { base: c.bitrate, min: c.minBitrate, max: c.maxBitrate });
  }

  /** The relay's ceiling: the session's, held below what the server lets one player upload. */
  private relayCeiling(s: Session): number {
    return Math.max(this.d.live.minBitrate, Math.min(s.ceiling, relayBitrateCap(this.d.fragmentLimit ?? null, s.fps)));
  }

  /** How the player sends relay frames: the latent rate and, on servers that limit it, the fragment budget. */
  private playerRates(ceiling: number): { bytesPerSecond: number; fragmentsPerSecond?: number } {
    const rate = latentRateFor(ceiling, this.d.live.bitrate, this.d.live.bytesPerSecond);
    const limit = this.d.fragmentLimit ?? null;
    if (limit === null) return { bytesPerSecond: rate };
    const b = relayBudget(limit);
    return { bytesPerSecond: Math.min(rate, b.bytesPerSecond), fragmentsPerSecond: b.fragmentsPerSecond };
  }

  private answer(s: Session, w: WatcherState): LiveStartAnswer {
    const cfg = this.d.live;
    const out: LiveStartAnswer = {
      ok: true,
      sid: s.sid,
      transport: w.path === 'relay' && w.mode !== 'relay' ? 'relay' : w.mode,
      params: { fps: s.fps, height: s.height, bitrate: this.relayCeiling(s), minBitrate: cfg.minBitrate },
    };
    if (out.transport !== 'relay') {
      out.iceServers = cfg.iceServers.map((x) => ({ ...x }));
      out.iceTransportPolicy = cfg.iceTransportPolicy;
    }
    return out;
  }

  start(watcher: string, player: string, requested?: unknown): LiveStartResult {
    const cfg = this.d.live;
    if (!cfg.enabled || cfg.maxSessions <= 0) return { ok: false, error: 'live_off' };
    if (!this.d.playerOnline(player)) return { ok: false, error: 'player_dropped' };
    const existing = this.byPlayer.get(player);
    const known = existing?.watchers.get(watcher);
    if (existing && known) {
      // The same admin asks again (the relay watcher lost the stream): same session, new keyframe. A watcher that asks
      // for the relay while still listed as WebRTC lost its `fallback` message: move it now.
      if (known.path === 'rtc' && known.mode !== 'webrtc' && requested === 'relay') {
        this.moveToRelay(existing, watcher, false);
        return this.answer(existing, known);
      }
      if (known.path === 'relay') this.d.toPlayer(player, { action: 'key', sid: existing.sid });
      return this.answer(existing, known);
    }
    if (this.watchCount(watcher) >= cfg.maxWatchPerAdmin) return { ok: false, error: 'watch_limit' };
    if (!existing && this.byPlayer.size >= cfg.maxSessions) return { ok: false, error: 'busy' };

    const mode = negotiateTransport(cfg.transport, requested);
    const w: WatcherState = { path: mode === 'relay' ? 'relay' : 'rtc', mode, since: this.d.now() };
    let s = existing;
    if (!s) {
      const sid = this.d.randomHex();
      const ceiling = this.ceilingFor(cfg.height, cfg.fps);
      s = { sid, player, watchers: new Map(), votes: new Map(), height: cfg.height, fps: cfg.fps, ceiling, bitrate: ceiling, told: ceiling, encoderOn: w.path === 'relay', timer: undefined };
      const made = s;
      s.timer = this.d.timers.set(() => this.end(made, 'timeout'), cfg.maxMinutes * 60_000);
      this.byPlayer.set(player, s);
      s.watchers.set(watcher, w);
      this.d.toPlayer(player, {
        action: 'start',
        sid,
        relay: s.encoderOn,
        params: { fps: cfg.fps, height: cfg.height, bitrate: ceiling, keyframeSeconds: cfg.keyframeSeconds, ...this.playerRates(ceiling) },
      });
      this.recompute(s);
      if (cfg.notifyPlayer) this.d.notify?.(player);
      this.d.log.info(`live: player ${player} is being watched (${this.byPlayer.size}/${cfg.maxSessions} sessions)`);
    } else {
      s.watchers.set(watcher, w);
      if (w.path === 'relay') {
        this.syncEncoder(s);
        this.d.toPlayer(player, { action: 'key', sid: s.sid });
      }
    }
    if (w.path === 'rtc') this.offerRtc(s, watcher);
    this.d.watchStarted?.({ player: Number(player), watcher: Number(watcher) });
    return this.answer(s, w);
  }

  private offerRtc(s: Session, watcher: string): void {
    const cfg = this.d.live;
    this.d.toPlayer(s.player, {
      action: 'rtcWatch',
      sid: s.sid,
      watcher,
      iceServers: cfg.iceServers.map((x) => ({ ...x })),
      policy: cfg.iceTransportPolicy,
    });
  }

  /** The WebCodecs encoder runs only while a relay watcher exists. */
  private syncEncoder(s: Session): void {
    const want = [...s.watchers.values()].some((w) => w.path === 'relay');
    if (want === s.encoderOn) return;
    s.encoderOn = want;
    // changes made while the encoder was off were not sent; before `encoder`, so it starts at the right rate
    if (want) this.tellBitrate(s);
    this.d.toPlayer(s.player, { action: 'encoder', sid: s.sid, on: want });
  }

  /** Removes a watcher from its session (no end handling). Tells the player to close that peer connection. */
  private removeWatcher(s: Session, watcher: string, reason: WatchStopReason): void {
    const w = s.watchers.get(watcher);
    if (!w) return;
    s.watchers.delete(watcher);
    s.votes.delete(watcher);
    this.budget.drop(`${s.sid}:${watcher}`);
    if (w.path === 'rtc') this.d.toRtc(s.player, s.sid, watcher, 'player', { t: 'bye' });
    else {
      this.syncEncoder(s);
      this.recompute(s);
    }
    this.tellStopped(s, watcher, w, reason);
  }

  private tellStopped(s: Session, watcher: string, w: WatcherState, reason: WatchStopReason): void {
    this.d.watchStopped?.({ player: Number(s.player), watcher: Number(watcher), reason, seconds: Math.round((this.d.now() - w.since) / 1000) });
  }

  /** The admin stops watching; the session ends when nobody is left. */
  stopWatch(watcher: string, player: string): boolean {
    const s = this.byPlayer.get(player);
    if (!s || !s.watchers.has(watcher)) return false;
    this.removeWatcher(s, watcher, 'stopped');
    if (s.watchers.size === 0) this.end(s, 'stopped');
    return true;
  }

  /** The server ends what `watcher` watches (one player or all) and tells the watcher's page. Returns how many. */
  kick(watcher: string, player?: string): number {
    let n = 0;
    for (const s of [...this.byPlayer.values()]) {
      if (!s.watchers.has(watcher) || (player !== undefined && s.player !== player)) continue;
      this.removeWatcher(s, watcher, 'closed');
      this.d.ended(watcher, { player: Number(s.player), reason: 'closed' });
      if (s.watchers.size === 0) this.end(s, 'stopped');
      n++;
    }
    return n;
  }

  /**
   * `liveParams`: the last request wins and applies to every watcher of the session (the others are told). The bitrate
   * ceiling follows the height and the frame rate.
   */
  params(watcher: string, player: string, patch: LiveParamsPatch): { height: number; fps: number; bitrate: number } | null {
    const s = this.byPlayer.get(player);
    if (!s || !s.watchers.has(watcher)) return null;
    const cfg = this.d.live;
    const oldRelay = this.relayCeiling(s);
    if (patch.height !== undefined) s.height = Math.min(cfg.maxHeight, Math.max(144, Math.round(patch.height)));
    if (patch.fps !== undefined) s.fps = Math.min(cfg.maxFps, Math.max(1, Math.round(patch.fps)));
    const old = s.ceiling;
    s.ceiling = this.ceilingFor(s.height, s.fps);
    const rates = s.ceiling === old ? {} : { bitrate: s.ceiling, bytesPerSecond: this.playerRates(s.ceiling).bytesPerSecond };
    this.d.toPlayer(player, { action: 'params', sid: s.sid, params: { height: s.height, fps: s.fps, ...rates } });
    const relay = this.relayCeiling(s);
    if (s.ceiling !== old) s.bitrate = s.told = s.ceiling; // what `params` just told the player
    if (s.ceiling !== old || relay !== oldRelay) {
      // a vote at the old ceiling meant "no limit"; lower ones (congested watchers) still hold
      for (const [id, v] of s.votes) if (v.bitrate >= oldRelay) s.votes.delete(id);
      this.recompute(s);
    }
    const now = { height: s.height, fps: s.fps, bitrate: relay };
    for (const id of s.watchers.keys()) if (id !== watcher) this.d.changed(id, { player: Number(player), ...now });
    return now;
  }

  /** `liveRate`: a relay watcher's wish. The session runs at the minimum over fresh votes. Returns the session bitrate. */
  rate(watcher: string, player: string, bitrate: number): number | null {
    const s = this.byPlayer.get(player);
    const w = s?.watchers.get(watcher);
    if (!s || !w) return null;
    if (w.path === 'relay') {
      s.votes.set(watcher, { bitrate, at: this.d.now() });
      this.recompute(s);
    }
    return s.bitrate;
  }

  private recompute(s: Session): void {
    const cfg = this.d.live;
    const votes: RateVote[] = [];
    for (const [id, v] of s.votes) if (s.watchers.get(id)?.path === 'relay') votes.push(v);
    const next = aggregateBitrate(votes, this.d.now(), { min: cfg.minBitrate, max: this.relayCeiling(s) });
    if (next === s.bitrate) return;
    s.bitrate = next;
    if (s.encoderOn) this.tellBitrate(s);
  }

  private tellBitrate(s: Session): void {
    if (s.told === s.bitrate) return;
    s.told = s.bitrate;
    this.d.toPlayer(s.player, { action: 'bitrate', sid: s.sid, bitrate: s.bitrate });
  }

  /** `fxshot:lframe` from `src`: relayed to the relay watchers of src's own session only. */
  frame(src: string, raw: unknown): boolean {
    const s = this.byPlayer.get(src);
    if (!s || typeof raw !== 'object' || raw === null) return false;
    const f = raw as Record<string, unknown>;
    if (f.sid !== s.sid || typeof f.data !== 'string' || f.data.length === 0 || typeof f.key !== 'boolean') return false;
    if (!Number.isInteger(f.seq) || (f.seq as number) < 0 || typeof f.ts !== 'number' || !Number.isFinite(f.ts)) return false;
    if (typeof f.codec !== 'string' || f.codec.length > 40 || !Number.isInteger(f.width) || !Number.isInteger(f.height)) return false;
    if (f.data.length > LIVE_MAX_FRAME) {
      this.stats.dropped++;
      return false;
    }
    const frame: LiveFrame = {
      sid: s.sid,
      seq: f.seq as number,
      key: f.key,
      ts: f.ts,
      codec: f.codec,
      width: f.width as number,
      height: f.height as number,
      data: f.data,
    };
    const bps = frame.data.length <= LIVE_SMALL_FRAME ? null : latentRateFor(s.ceiling, this.d.live.bitrate, this.d.live.bytesPerSecond);
    for (const [id, w] of s.watchers) if (w.path === 'relay') this.d.toWatcher(id, frame, bps);
    this.stats.relayed++;
    return true;
  }

  /**
   * `fxshot:rtc` (sid, peer, msg) from `src`. Forwarded only between the session's player and one of its RTC
   * watchers: the player addresses a watcher, a watcher addresses the player. Returns true when forwarded or handled.
   * `claimed` is the role the sender says it plays; it only decides when both fit, which is an admin watching
   * themselves (src, player and watcher are the same id). It can never grant a role the pairing does not.
   */
  rtc(src: string, sid: unknown, peer: unknown, raw: unknown, claimed?: unknown): boolean {
    if (typeof sid !== 'string' || (typeof peer !== 'string' && typeof peer !== 'number')) return false;
    const other = String(peer);
    let s: Session | undefined;
    for (const x of this.byPlayer.values()) if (x.sid === sid) s = x;
    if (!s) return false;
    let role: SignalRole;
    let watcher: string;
    const asPlayer = src === s.player && s.watchers.get(other)?.path === 'rtc';
    const asWatcher = other === s.player && s.watchers.get(src)?.path === 'rtc';
    if (asPlayer && !(asWatcher && claimed === 'watcher')) {
      role = 'player';
      watcher = other;
    } else if (asWatcher) {
      role = 'watcher';
      watcher = src;
    } else return false;
    const msg = parseSignal(raw, role);
    if (!msg) return false;
    const w = s.watchers.get(watcher)!;
    if (!this.budget.take(`${s.sid}:${watcher}`)) {
      this.d.log.warn(`live: watcher ${watcher} exceeded the signaling budget, using the relay`);
      this.moveToRelay(s, watcher, true);
      return false;
    }
    if (msg.t === 'fallback') {
      if (w.mode === 'webrtc') return false; // forced WebRTC does not fall back
      this.moveToRelay(s, watcher, false);
      return true;
    }
    if (role === 'player') this.d.toRtc(watcher, s.sid, s.player, 'watcher', msg);
    else this.d.toRtc(s.player, s.sid, watcher, 'player', msg);
    return true;
  }

  /** The watcher continues on the relay: the peer connection is closed and the player is asked for a keyframe. */
  private moveToRelay(s: Session, watcher: string, tellWatcher: boolean): void {
    const w = s.watchers.get(watcher);
    if (!w || w.path === 'relay') return;
    w.path = 'relay';
    this.budget.drop(`${s.sid}:${watcher}`);
    this.d.toRtc(s.player, s.sid, watcher, 'player', { t: 'bye' });
    if (tellWatcher) this.d.toRtc(watcher, s.sid, s.player, 'watcher', { t: 'fallback' });
    this.syncEncoder(s);
    this.d.toPlayer(s.player, { action: 'key', sid: s.sid });
  }

  /** `playerDropped`: ends the session of that player and removes the player as a watcher everywhere. */
  playerDropped(src: string): void {
    const own = this.byPlayer.get(src);
    if (own) this.end(own, 'player_dropped');
    for (const s of [...this.byPlayer.values()]) {
      if (!s.watchers.has(src)) continue;
      this.removeWatcher(s, src, 'watcher_dropped');
      if (s.watchers.size === 0) this.end(s, 'stopped');
    }
  }

  stopAll(reason: LiveEndReason = 'resource_stop'): void {
    for (const s of [...this.byPlayer.values()]) this.end(s, reason);
  }

  private end(s: Session, reason: LiveEndReason): void {
    if (this.byPlayer.get(s.player) !== s) return;
    this.byPlayer.delete(s.player);
    this.d.timers.clear(s.timer);
    // Both sides of every peer connection get a bye before the session goes away.
    for (const [id, w] of s.watchers) {
      this.budget.drop(`${s.sid}:${id}`);
      if (w.path !== 'rtc') continue;
      this.d.toRtc(id, s.sid, s.player, 'watcher', { t: 'bye' });
      if (reason !== 'player_dropped') this.d.toRtc(s.player, s.sid, id, 'player', { t: 'bye' });
    }
    if (reason !== 'player_dropped') this.d.toPlayer(s.player, { action: 'stop', sid: s.sid });
    // The watcher that asked for the stop already knows; everybody else (and every end that was not requested) is told.
    if (reason !== 'stopped') for (const w of s.watchers.keys()) this.d.ended(w, { player: Number(s.player), reason });
    const left = [...s.watchers];
    s.watchers.clear();
    s.votes.clear();
    for (const [id, w] of left) this.tellStopped(s, id, w, reason);
  }
}
