import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/shared/config';
import type { Config } from '../src/shared/config';
import { LIVE_MAX_FRAME, LIVE_SMALL_FRAME, LiveHub } from '../src/server/livehub';
import type { LiveFrame } from '../src/shared/protocol';
import { makeLog } from './server-harness';

function rig(over: Partial<Config['live']> = {}, online: string[] = ['10', '11', '12', '20', '21']) {
  const live = { ...DEFAULT_CONFIG.live, ...over };
  const toPlayer: { player: string; payload: any }[] = [];
  const toWatcher: { w: string; frame: LiveFrame; bps: number | null }[] = [];
  const watch: unknown[][] = [];
  const notified: string[] = [];
  const ended: { w: string; info: any }[] = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  let n = 0;
  const hub = new LiveHub({
    live,
    timers: {
      set: (fn, ms) => {
        const t = { fn, ms, cleared: false };
        timers.push(t);
        return t;
      },
      clear: (h) => {
        (h as { cleared: boolean }).cleared = true;
      },
    },
    now: () => 1_000,
    randomHex: () => `sid${++n}`.padEnd(16, '0'),
    playerOnline: (p) => online.includes(p),
    toPlayer: (player, payload) => toPlayer.push({ player, payload }),
    toWatcher: (w, frame, bps) => toWatcher.push({ w, frame, bps }),
    toRtc: () => undefined,
    changed: () => undefined,
    notify: (p) => notified.push(p),
    ended: (w, info) => ended.push({ w, info }),
    watchStarted: (i) => watch.push(['start', i.watcher, i.player]),
    watchStopped: (i) => watch.push(['stop', i.watcher, i.player, i.reason]),
    log: makeLog().log,
  });
  return { hub, toPlayer, toWatcher, ended, timers, online, watch, notified };
}

const frame = (sid: string, over: Partial<LiveFrame> = {}): LiveFrame => ({ sid, seq: 0, key: true, ts: 0, codec: 'vp8', width: 640, height: 360, data: 'AAAA', ...over });

describe('LiveHub', () => {
  it('reports who starts and stops watching, once each', () => {
    const r = rig();
    r.hub.start('20', '10');
    r.hub.start('20', '10'); // asks again: not a new watch
    r.hub.start('21', '10');
    r.hub.stopWatch('20', '10');
    r.hub.playerDropped('21');
    expect(r.hub.isLive('10')).toBe(false);
    r.hub.start('20', '11');
    r.hub.playerDropped('11');
    expect(r.watch).toEqual([['start', 20, 10], ['start', 21, 10], ['stop', 20, 10, 'stopped'], ['stop', 21, 10, 'watcher_dropped'], ['start', 20, 11], ['stop', 20, 11, 'player_dropped']]);
  });

  it('live.notifyPlayer tells the player once per session', () => {
    const r = rig({ notifyPlayer: true });
    r.hub.start('20', '10');
    r.hub.start('21', '10');
    expect(r.notified).toEqual(['10']);
    const off = rig();
    off.hub.start('20', '10');
    expect(off.notified).toEqual([]);
  });

  it('kick ends one or all views of an admin and tells the page', () => {
    const r = rig();
    r.hub.start('20', '10');
    r.hub.start('20', '11');
    r.hub.start('21', '11');
    expect(r.hub.kick('20', '12')).toBe(0);
    expect(r.hub.kick('20', '10')).toBe(1);
    expect(r.hub.isLive('10')).toBe(false);
    expect(r.hub.kick('20')).toBe(1);
    expect(r.hub.watchersOf('11')).toEqual(['21']);
    expect(r.ended).toEqual([{ w: '20', info: { player: 10, reason: 'closed' } }, { w: '20', info: { player: 11, reason: 'closed' } }]);
    expect(r.watch.filter((x) => x[0] === 'stop')).toEqual([['stop', 20, 10, 'closed'], ['stop', 20, 11, 'closed']]);
  });

  it('starts a session with the configured params and tells the player', () => {
    const r = rig();
    const s = r.hub.start('20', '10');
    expect(s.ok).toBe(true);
    if (!s.ok) return;
    expect(s.sid).toHaveLength(16);
    expect(r.toPlayer).toEqual([
      { player: '10', payload: { action: 'start', sid: s.sid, relay: true, params: { fps: 15, height: 480, bitrate: 900000, keyframeSeconds: 2, bytesPerSecond: 262144 } } },
    ]);
    expect(r.hub.isLive('10')).toBe(true);
  });

  it('refuses when live is off, maxSessions is reached or the player is gone', () => {
    expect(rig({ enabled: false }).hub.start('20', '10')).toEqual({ ok: false, error: 'live_off' });
    expect(rig({ maxSessions: 0 }).hub.start('20', '10')).toEqual({ ok: false, error: 'live_off' });
    expect(rig().hub.start('20', '99')).toEqual({ ok: false, error: 'player_dropped' });
    const r = rig({ maxSessions: 2 });
    expect(r.hub.start('20', '10').ok).toBe(true);
    expect(r.hub.start('20', '11').ok).toBe(true);
    expect(r.hub.start('20', '12')).toEqual({ ok: false, error: 'busy' });
    // a second watcher of an existing session does not count against the limit
    expect(r.hub.start('21', '10').ok).toBe(true);
  });

  it('adds watchers to one session per player and asks the player for a keyframe', () => {
    const r = rig();
    const a = r.hub.start('20', '10');
    const b = r.hub.start('21', '10');
    expect(a.ok && b.ok && a.sid === b.sid).toBe(true);
    expect(r.hub.watchersOf('10').sort()).toEqual(['20', '21']);
    expect(r.toPlayer.map((x) => x.payload.action)).toEqual(['start', 'key']);
  });

  it('relays frames only from the session player and only with the right sid', () => {
    const r = rig();
    const s = r.hub.start('20', '10');
    if (!s.ok) throw new Error('start');
    r.hub.start('21', '10');
    expect(r.hub.frame('11', frame(s.sid))).toBe(false); // somebody else
    expect(r.hub.frame('10', frame('wrongsid'))).toBe(false);
    expect(r.hub.frame('20', frame(s.sid))).toBe(false); // a watcher cannot inject frames
    expect(r.toWatcher).toEqual([]);
    expect(r.hub.frame('10', frame(s.sid))).toBe(true);
    expect(r.toWatcher.map((x) => x.w).sort()).toEqual(['20', '21']);
  });

  it('rebuilds frames (no extra fields) and rejects malformed ones', () => {
    const r = rig();
    const s = r.hub.start('20', '10');
    if (!s.ok) throw new Error('start');
    expect(r.hub.frame('10', { ...frame(s.sid), evil: 'x' })).toBe(true);
    expect(Object.keys(r.toWatcher[0]!.frame).sort()).toEqual(['codec', 'data', 'height', 'key', 'seq', 'sid', 'ts', 'width']);
    for (const bad of [null, 'x', { ...frame(s.sid), data: '' }, { ...frame(s.sid), seq: -1 }, { ...frame(s.sid), key: 'yes' }, { ...frame(s.sid), width: 1.5 }, { ...frame(s.sid), ts: NaN }, { ...frame(s.sid), codec: 'x'.repeat(50) }]) {
      expect(r.hub.frame('10', bad)).toBe(false);
    }
    expect(r.toWatcher).toHaveLength(1);
  });

  it('uses emitNet for small frames and a latent event with live.bytesPerSecond for big ones; drops giant ones', () => {
    const r = rig({ bytesPerSecond: 100000 });
    const s = r.hub.start('20', '10');
    if (!s.ok) throw new Error('start');
    r.hub.frame('10', frame(s.sid, { data: 'A'.repeat(LIVE_SMALL_FRAME) }));
    r.hub.frame('10', frame(s.sid, { seq: 1, data: 'A'.repeat(LIVE_SMALL_FRAME + 1) }));
    r.hub.frame('10', frame(s.sid, { seq: 2, data: 'A'.repeat(LIVE_MAX_FRAME) }));
    expect(r.hub.frame('10', frame(s.sid, { seq: 3, data: 'A'.repeat(LIVE_MAX_FRAME + 1) }))).toBe(false);
    expect(r.toWatcher.map((x) => x.bps)).toEqual([null, 100000, 100000]);
    expect(r.hub.stats.dropped).toBe(1);
  });

  it('ends the session when the last watcher stops: player gets stop, nobody else is told', () => {
    const r = rig();
    const s = r.hub.start('20', '10');
    r.hub.start('21', '10');
    expect(r.hub.stopWatch('20', '10')).toBe(true);
    expect(r.hub.isLive('10')).toBe(true);
    expect(r.hub.stopWatch('20', '10')).toBe(false);
    expect(r.hub.stopWatch('21', '10')).toBe(true);
    expect(r.hub.isLive('10')).toBe(false);
    expect(r.toPlayer[r.toPlayer.length - 1]).toEqual({ player: '10', payload: { action: 'stop', sid: s.ok ? s.sid : '' } });
    expect(r.ended).toEqual([]);
    expect(r.timers[0]!.cleared).toBe(true);
  });

  it('cleans up when the watched player drops (watchers are told) and when a watcher drops', () => {
    const r = rig();
    r.hub.start('20', '10');
    r.hub.start('21', '10');
    r.hub.start('20', '11');
    r.hub.playerDropped('10');
    expect(r.hub.isLive('10')).toBe(false);
    expect(r.ended.map((e) => [e.w, e.info]).sort()).toEqual([
      ['20', { player: 10, reason: 'player_dropped' }],
      ['21', { player: 10, reason: 'player_dropped' }],
    ]);
    // no stop is sent to a player who is gone
    expect(r.toPlayer.filter((x) => x.player === '10' && x.payload.action === 'stop')).toEqual([]);
    // watcher 20 was the only one of player 11: its drop ends that session and stops the player
    r.hub.playerDropped('20');
    expect(r.hub.isLive('11')).toBe(false);
    expect(r.toPlayer[r.toPlayer.length - 1]!.payload.action).toBe('stop');
    expect(r.hub.sessionCount).toBe(0);
  });

  it('ends after live.maxMinutes and on resource stop', () => {
    const r = rig({ maxMinutes: 5 });
    r.hub.start('20', '10');
    expect(r.timers[0]!.ms).toBe(5 * 60_000);
    r.timers[0]!.fn();
    expect(r.hub.isLive('10')).toBe(false);
    expect(r.ended).toEqual([{ w: '20', info: { player: 10, reason: 'timeout' } }]);
    expect(r.toPlayer[r.toPlayer.length - 1]!.payload.action).toBe('stop');

    r.hub.start('21', '11');
    r.hub.start('21', '12');
    r.hub.stopAll();
    expect(r.hub.sessionCount).toBe(0);
    expect(r.ended.filter((e) => e.info.reason === 'resource_stop')).toHaveLength(2);
    expect(r.toPlayer.filter((x) => x.payload.action === 'stop')).toHaveLength(3);
  });

  it('frames after the session ended are ignored', () => {
    const r = rig();
    const s = r.hub.start('20', '10');
    if (!s.ok) throw new Error('start');
    r.hub.stopWatch('20', '10');
    expect(r.hub.frame('10', frame(s.sid))).toBe(false);
  });
});
