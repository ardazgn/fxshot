import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/shared/config';
import type { Config } from '../src/shared/config';
import { LiveHub } from '../src/server/livehub';
import type { LivePlayerPayload } from '../src/server/livehub';
import type { LiveFrame } from '../src/shared/protocol';
import type { Signal, SignalRole } from '../src/shared/signaling';
import { relayBitrateCap } from '../src/shared/relaylimit';
import { SIGNAL_MAX_MESSAGES } from '../src/shared/signaling';
import { makeLog } from './server-harness';

const ICE = [{ urls: 'stun:stun.example.com:3478' }, { urls: 'turn:turn.example.com:3478', username: 'u', credential: 'SECRETPASS' }];

function rig(over: Partial<Config['live']> = {}, fragmentLimit: number | null = null) {
  const live: Config['live'] = { ...DEFAULT_CONFIG.live, iceServers: ICE, ...over };
  const toPlayer: { player: string; p: LivePlayerPayload }[] = [];
  const toWatcher: { w: string; frame: LiveFrame }[] = [];
  const rtc: { dest: string; sid: string; peer: string; role: SignalRole; msg: Signal }[] = [];
  const ended: { w: string; info: any }[] = [];
  const changed: { w: string; info: any }[] = [];
  const timers: { fn: () => void; cleared: boolean }[] = [];
  const logger = makeLog();
  let clock = 1_000_000;
  let n = 0;
  const hub = new LiveHub({
    live,
    fragmentLimit,
    timers: {
      set: (fn) => {
        const t = { fn, cleared: false };
        timers.push(t);
        return t;
      },
      clear: (h) => void ((h as { cleared: boolean }).cleared = true),
    },
    now: () => clock,
    randomHex: () => `sid${++n}`.padEnd(16, '0'),
    playerOnline: (p) => ['10', '11', '12', '13', '14', '15', '20', '21', '22'].includes(p),
    toPlayer: (player, p) => void toPlayer.push({ player, p }),
    toWatcher: (w, frame) => void toWatcher.push({ w, frame }),
    toRtc: (dest, sid, peer, role, msg) => void rtc.push({ dest, sid, peer, role, msg }),
    changed: (w, info) => void changed.push({ w, info }),
    ended: (w, info) => void ended.push({ w, info }),
    log: logger.log,
  });
  const actions = (player = '10') => toPlayer.filter((x) => x.player === player).map((x) => x.p.action);
  return { hub, toPlayer, toWatcher, rtc, ended, changed, timers, logger, actions, tick: (ms: number) => void (clock += ms), live };
}

const offer: Signal = { t: 'offer', sdp: 'v=0' };
const answer: Signal = { t: 'answer', sdp: 'v=0' };
const frame = (sid: string, seq = 0): LiveFrame => ({ sid, seq, key: true, ts: 0, codec: 'vp8', width: 640, height: 360, data: 'AAAA' });

describe('liveStart transport answers', () => {
  it('config relay: always relay, no ICE data, nothing for the player to connect', () => {
    const r = rig({ transport: 'relay' });
    const a = r.hub.start('20', '10', 'webrtc');
    expect(a).toMatchObject({ ok: true, transport: 'relay', params: { fps: 15, height: 480, bitrate: 900000, minBitrate: 150000 } });
    expect(a.ok && a.iceServers).toBeUndefined();
    expect(r.actions()).toEqual(['start']);
  });

  it('config webrtc: the request may narrow to relay; the answer carries resolved ICE servers and the policy', () => {
    const r = rig({ transport: 'webrtc', iceTransportPolicy: 'relay' });
    const a = r.hub.start('20', '10');
    expect(a).toMatchObject({ ok: true, transport: 'webrtc', iceTransportPolicy: 'relay', iceServers: ICE });
    const b = r.hub.start('21', '10', 'relay');
    expect(b).toMatchObject({ ok: true, transport: 'relay' });
    expect(b.ok && b.iceServers).toBeUndefined();
  });

  it('config auto: auto by default, any narrowing allowed', () => {
    const r = rig({ transport: 'auto' });
    expect(r.hub.start('20', '10')).toMatchObject({ transport: 'auto' });
    expect(r.hub.start('21', '10', 'webrtc')).toMatchObject({ transport: 'webrtc' });
    expect(r.hub.start('22', '10', 'relay')).toMatchObject({ transport: 'relay' });
  });

  it('an RTC watcher: the player is told to connect and the encoder stays off at session start', () => {
    const r = rig({ transport: 'auto' });
    r.hub.start('20', '10');
    expect(r.toPlayer[0]!.p).toMatchObject({ action: 'start', relay: false });
    expect(r.toPlayer[1]!.p).toEqual({ action: 'rtcWatch', sid: expect.any(String), watcher: '20', iceServers: ICE, policy: 'all' });
  });

  it('answers a repeated start of the same watcher with the same session (no second slot, keyframe only for relay)', () => {
    const r = rig({ transport: 'auto' });
    const a = r.hub.start('20', '10', 'relay');
    const b = r.hub.start('20', '10', 'relay');
    expect(a.ok && b.ok && a.sid === b.sid).toBe(true);
    expect(r.hub.watchCount('20')).toBe(1);
    expect(r.actions()).toEqual(['start', 'key']);
    const c = r.hub.start('21', '10', 'webrtc');
    expect(c.ok && c.transport).toBe('webrtc');
    r.hub.start('21', '10', 'webrtc');
    expect(r.actions().filter((x) => x === 'rtcWatch')).toHaveLength(1);
  });
});

describe('relay set and the WebCodecs encoder', () => {
  it('frames go only to relay watchers', () => {
    const r = rig({ transport: 'auto' });
    const a = r.hub.start('20', '10', 'relay');
    r.hub.start('21', '10', 'webrtc');
    if (!a.ok) throw new Error();
    r.hub.frame('10', frame(a.sid));
    expect(r.toWatcher.map((x) => x.w)).toEqual(['20']);
  });

  it('a relay watcher joining an RTC-only session switches the encoder on and asks for a keyframe', () => {
    const r = rig({ transport: 'auto' });
    r.hub.start('20', '10', 'webrtc');
    r.hub.start('21', '10', 'relay');
    expect(r.toPlayer.slice(2).map((x) => x.p)).toEqual([{ action: 'encoder', sid: expect.any(String), on: true }, { action: 'key', sid: expect.any(String) }]);
  });

  it('the encoder stops when the last relay watcher leaves, the session lives on for RTC watchers', () => {
    const r = rig({ transport: 'auto' });
    r.hub.start('20', '10', 'relay');
    r.hub.start('21', '10', 'webrtc');
    r.toPlayer.length = 0;
    r.hub.stopWatch('20', '10');
    expect(r.toPlayer.map((x) => x.p.action)).toEqual(['encoder']);
    expect(r.toPlayer[0]!.p.on).toBe(false);
    expect(r.hub.isLive('10')).toBe(true);
    // and back on with the next relay watcher
    r.hub.start('22', '10', 'relay');
    expect(r.toPlayer.slice(1).map((x) => x.p.action)).toEqual(['encoder', 'key']);
  });

  it('no encoder signal when the relay set stays non-empty or does not change', () => {
    const r = rig({ transport: 'auto' });
    r.hub.start('20', '10', 'relay');
    r.hub.start('21', '10', 'relay');
    r.hub.stopWatch('20', '10');
    expect(r.actions()).toEqual(['start', 'key']);
  });

  it('a fallback moves the watcher into the relay set: bye to the player, encoder on, keyframe', () => {
    const r = rig({ transport: 'auto' });
    const a = r.hub.start('20', '10');
    if (!a.ok) throw new Error();
    r.toPlayer.length = 0;
    expect(r.hub.rtc('20', a.sid, '10', { t: 'fallback' })).toBe(true);
    expect(r.rtc).toEqual([{ dest: '10', sid: a.sid, peer: '20', role: 'player', msg: { t: 'bye' } }]);
    expect(r.toPlayer.map((x) => x.p.action)).toEqual(['encoder', 'key']);
    expect(r.hub.relayWatchersOf('10')).toEqual(['20']);
    r.hub.frame('10', frame(a.sid));
    expect(r.toWatcher.map((x) => x.w)).toEqual(['20']);
    // the answer for a repeated start now says relay
    expect(r.hub.start('20', '10')).toMatchObject({ transport: 'relay' });
    // and it can no longer signal as an RTC peer
    expect(r.hub.rtc('20', a.sid, '10', { t: 'ice' })).toBe(false);
  });

  it('forced webrtc does not fall back', () => {
    const r = rig({ transport: 'webrtc' });
    const a = r.hub.start('20', '10');
    if (!a.ok) throw new Error();
    expect(r.hub.rtc('20', a.sid, '10', { t: 'fallback' })).toBe(false);
    expect(r.hub.relayWatchersOf('10')).toEqual([]);
  });
});

describe('signaling forwarding', () => {
  function pair() {
    const r = rig({ transport: 'auto' });
    const a = r.hub.start('20', '10');
    const b = r.hub.start('21', '10');
    r.hub.start('22', '11'); // an unrelated session
    if (!a.ok || !b.ok) throw new Error();
    r.rtc.length = 0;
    return { r, sid: a.sid };
  }

  it('the player reaches its RTC watcher and the watcher reaches the player', () => {
    const { r, sid } = pair();
    expect(r.hub.rtc('10', sid, '20', offer)).toBe(true);
    expect(r.hub.rtc('20', sid, '10', answer)).toBe(true);
    expect(r.hub.rtc('20', sid, 10, { t: 'ice', candidate: { candidate: 'c' } })).toBe(true);
    expect(r.rtc).toEqual([
      { dest: '20', sid, peer: '10', role: 'watcher', msg: offer },
      { dest: '10', sid, peer: '20', role: 'player', msg: answer },
      { dest: '10', sid, peer: '20', role: 'player', msg: { t: 'ice', candidate: { candidate: 'c' } } },
    ]);
  });

  it('never forwards to a third party or between watchers', () => {
    const { r, sid } = pair();
    expect(r.hub.rtc('20', sid, '21', answer)).toBe(false); // watcher to watcher
    expect(r.hub.rtc('21', sid, '20', answer)).toBe(false);
    expect(r.hub.rtc('10', sid, '22', offer)).toBe(false); // 22 does not watch player 10
    expect(r.hub.rtc('22', sid, '10', answer)).toBe(false); // 22 is not a watcher of this session
    expect(r.hub.rtc('11', sid, '20', offer)).toBe(false); // somebody else's player
    expect(r.hub.rtc('20', sid, '11', answer)).toBe(false); // right session, wrong peer
    expect(r.hub.rtc('10', sid, '10', offer)).toBe(false);
    expect(r.rtc).toEqual([]);
  });

  it('refuses a wrong or unknown sid and non-RTC watchers', () => {
    const { r, sid } = pair();
    expect(r.hub.rtc('10', 'nope', '20', offer)).toBe(false);
    expect(r.hub.rtc('10', 5, '20', offer)).toBe(false);
    expect(r.hub.rtc('10', sid, {}, offer)).toBe(false);
    r.hub.start('12', '10', 'relay');
    expect(r.hub.rtc('10', sid, '12', offer)).toBe(false); // a relay watcher has no peer connection
    expect(r.hub.rtc('12', sid, '10', answer)).toBe(false);
    expect(r.rtc).toEqual([]);
  });

  it('validates messages: direction, shape, size; forwards only whitelisted fields', () => {
    const { r, sid } = pair();
    expect(r.hub.rtc('20', sid, '10', offer)).toBe(false); // a watcher cannot send offers
    expect(r.hub.rtc('10', sid, '20', answer)).toBe(false); // nor the player answers
    expect(r.hub.rtc('10', sid, '20', { t: 'fallback' })).toBe(false);
    for (const bad of [null, 'x', {}, { t: 'nope' }, { t: 'offer' }, { t: 'offer', sdp: 'a'.repeat(20000) }]) expect(r.hub.rtc('10', sid, '20', bad)).toBe(false);
    expect(r.rtc).toEqual([]);
    expect(r.hub.rtc('10', sid, '20', { t: 'offer', sdp: 'v=0', evil: 'x', __proto__: { x: 1 } })).toBe(true);
    expect(r.rtc[0]!.msg).toEqual({ t: 'offer', sdp: 'v=0' });
  });

  it('bye is forwarded to the peer', () => {
    const { r, sid } = pair();
    expect(r.hub.rtc('10', sid, '20', { t: 'bye' })).toBe(true);
    expect(r.rtc).toEqual([{ dest: '20', sid, peer: '10', role: 'watcher', msg: { t: 'bye' } }]);
  });

  it('message budget: 200 per watcher per session, then the watcher falls back to the relay', () => {
    const { r, sid } = pair();
    for (let i = 0; i < SIGNAL_MAX_MESSAGES; i++) expect(r.hub.rtc('20', sid, '10', { t: 'ice' })).toBe(true);
    // the other watcher has its own budget
    expect(r.hub.rtc('21', sid, '10', { t: 'ice' })).toBe(true);
    r.rtc.length = 0;
    r.toPlayer.length = 0;
    expect(r.hub.rtc('20', sid, '10', { t: 'ice' })).toBe(false);
    expect(r.rtc).toEqual([
      { dest: '10', sid, peer: '20', role: 'player', msg: { t: 'bye' } },
      { dest: '20', sid, peer: '10', role: 'watcher', msg: { t: 'fallback' } },
    ]);
    expect(r.hub.relayWatchersOf('10')).toEqual(['20']);
    expect(r.toPlayer.map((x) => x.p.action)).toEqual(['encoder', 'key']);
    expect(r.hub.rtc('20', sid, '10', { t: 'ice' })).toBe(false); // no longer an RTC peer
    expect(r.logger.lines.some((l) => l.startsWith('W ') && l.includes('budget'))).toBe(true);
    expect(r.logger.lines.join('\n')).not.toContain('SECRETPASS');
  });

  it('messages sent for an ended session are refused', () => {
    const { r, sid } = pair();
    r.hub.stopAll();
    r.rtc.length = 0;
    expect(r.hub.rtc('10', sid, '20', offer)).toBe(false);
    expect(r.rtc).toEqual([]);
  });
});

describe('liveParams', () => {
  it('only a watcher of the session may change it; the last request wins; clamped to the config caps', () => {
    const r = rig({ maxHeight: 720, maxFps: 30 });
    r.hub.start('20', '10');
    r.hub.start('21', '10');
    expect(r.hub.params('22', '10', { height: 360 })).toBeNull();
    expect(r.hub.params('20', '11', { height: 360 })).toBeNull();
    expect(r.hub.params('20', '10', { height: 360, fps: 10 })).toEqual({ height: 360, fps: 10, bitrate: 585_000 });
    expect(r.hub.params('21', '10', { height: 5000 })).toEqual({ height: 720, fps: 10, bitrate: 2_500_000 });
    expect(r.toPlayer.slice(-2).map((x) => x.p)).toEqual([
      { action: 'params', sid: expect.any(String), params: { height: 360, fps: 10, bitrate: 585_000, bytesPerSecond: 262_144 } },
      { action: 'params', sid: expect.any(String), params: { height: 720, fps: 10, bitrate: 2_500_000, bytesPerSecond: 728_178 } },
    ]);
    // a later watcher is told the running values
    const c = r.hub.start('22', '10');
    expect(c).toMatchObject({ params: { height: 720, fps: 10, bitrate: 2_500_000 } });
    // the other watchers hear about a change, the one who asked has the answer
    expect(r.changed.map((x) => [x.w, x.info.height, x.info.bitrate])).toEqual([
      ['21', 360, 585_000],
      ['20', 720, 2_500_000],
    ]);
  });

  it('1080p runs at 4 Mbit/s and its relay frames get a faster latent rate; a fps change leaves the rates alone', () => {
    const r = rig({ maxHeight: 1080 });
    r.hub.start('20', '10');
    expect(r.hub.params('20', '10', { height: 1080 })).toEqual({ height: 1080, fps: 15, bitrate: 4_000_000 });
    r.hub.params('20', '10', { fps: 30 });
    expect(r.toPlayer[r.toPlayer.length - 1]!.p.params).toEqual({ height: 1080, fps: 30 });
    expect(r.hub.rate('20', '10', 9_000_000)).toBe(4_000_000);
  });

  it('a congested watcher keeps its low vote through a change, a vote at the old ceiling does not hold it back', () => {
    const r = rig({ maxHeight: 1080 });
    r.hub.start('20', '10');
    r.hub.start('21', '10');
    r.hub.rate('20', '10', 900_000);
    r.hub.params('20', '10', { height: 720 });
    expect(r.hub.rate('20', '10', 2_500_000)).toBe(2_500_000);
    r.hub.rate('21', '10', 300_000);
    r.hub.params('20', '10', { height: 1080 });
    expect(r.toPlayer[r.toPlayer.length - 1]!.p).toMatchObject({ action: 'bitrate', bitrate: 300_000 });
  });
});

describe('liveRate aggregation', () => {
  it('the session runs at the minimum of the fresh relay votes; only changes are sent to the player', () => {
    const r = rig();
    r.hub.start('20', '10');
    r.hub.start('21', '10');
    r.toPlayer.length = 0;
    expect(r.hub.rate('20', '10', 600_000)).toBe(600_000);
    expect(r.hub.rate('21', '10', 400_000)).toBe(400_000);
    expect(r.hub.rate('21', '10', 400_000)).toBe(400_000); // no change, nothing sent
    expect(r.toPlayer.map((x) => x.p)).toEqual([
      { action: 'bitrate', sid: expect.any(String), bitrate: 600_000 },
      { action: 'bitrate', sid: expect.any(String), bitrate: 400_000 },
    ]);
  });

  it('clamps to [minBitrate, live.bitrate]', () => {
    const r = rig({ minBitrate: 200_000, bitrate: 800_000 });
    r.hub.start('20', '10');
    expect(r.hub.rate('20', '10', 10_000)).toBe(200_000);
    expect(r.hub.rate('20', '10', 9_000_000)).toBe(800_000);
  });

  it('stale votes (older than 10 s) are ignored, a leaving watcher takes its vote with it', () => {
    const r = rig();
    r.hub.start('20', '10');
    r.hub.start('21', '10');
    r.hub.rate('20', '10', 300_000);
    r.tick(6000);
    r.hub.rate('21', '10', 700_000);
    expect(r.hub.rate('21', '10', 700_000)).toBe(300_000);
    r.tick(5000); // the vote of 20 is now 11 s old
    expect(r.hub.rate('21', '10', 700_000)).toBe(700_000);
    r.hub.rate('20', '10', 250_000);
    expect(r.hub.rate('21', '10', 700_000)).toBe(250_000);
    r.toPlayer.length = 0;
    r.hub.stopWatch('20', '10');
    expect(r.toPlayer.map((x) => x.p)).toEqual([{ action: 'bitrate', sid: expect.any(String), bitrate: 700_000 }]);
  });

  it('only watchers of the session may vote; RTC watchers do not count', () => {
    const r = rig({ transport: 'auto' });
    r.hub.start('20', '10', 'relay');
    r.hub.start('21', '10', 'webrtc');
    expect(r.hub.rate('22', '10', 200_000)).toBeNull();
    expect(r.hub.rate('20', '11', 200_000)).toBeNull();
    expect(r.hub.rate('21', '10', 200_000)).toBe(900_000); // accepted but ignored
    expect(r.toPlayer.filter((x) => x.p.action === 'bitrate')).toEqual([]);
  });
});

describe('maxWatchPerAdmin', () => {
  it('refuses a new player past the limit; re-asking for a known one is fine; stopping frees a slot', () => {
    const r = rig({ maxWatchPerAdmin: 2, maxSessions: 8 });
    expect(r.hub.start('20', '10').ok).toBe(true);
    expect(r.hub.start('20', '11').ok).toBe(true);
    expect(r.hub.start('20', '12')).toEqual({ ok: false, error: 'watch_limit' });
    expect(r.hub.start('20', '10').ok).toBe(true);
    expect(r.hub.watchCount('20')).toBe(2);
    // other admins have their own limit, and may share a session
    expect(r.hub.start('21', '10').ok).toBe(true);
    expect(r.hub.start('21', '12').ok).toBe(true);
    r.hub.stopWatch('20', '11');
    expect(r.hub.start('20', '12').ok).toBe(true);
    expect(r.hub.isWatching('20', '12')).toBe(true);
    expect(r.hub.isWatching('20', '11')).toBe(false);
  });

  it('the limit is checked before the session limit', () => {
    const r = rig({ maxWatchPerAdmin: 1, maxSessions: 1 });
    r.hub.start('20', '10');
    expect(r.hub.start('20', '11')).toEqual({ ok: false, error: 'watch_limit' });
    expect(r.hub.start('21', '11')).toEqual({ ok: false, error: 'busy' });
  });
});

describe('cleanup sends bye to both sides', () => {
  const byes = (r: ReturnType<typeof rig>) => r.rtc.filter((x) => x.msg.t === 'bye').map((x) => `${x.dest}<-${x.peer}:${x.role}`).sort();

  it('stopWatch of an RTC watcher: the player closes that peer connection', () => {
    const r = rig({ transport: 'webrtc' });
    r.hub.start('20', '10');
    r.hub.start('21', '10');
    r.hub.stopWatch('20', '10');
    expect(byes(r)).toEqual(['10<-20:player']);
    expect(r.hub.isLive('10')).toBe(true);
  });

  it('session end (last watcher leaves): no extra bye after the one for that watcher; the player gets stop', () => {
    const r = rig({ transport: 'webrtc' });
    r.hub.start('20', '10');
    r.hub.stopWatch('20', '10');
    expect(byes(r)).toEqual(['10<-20:player']);
    expect(r.actions().slice(-1)).toEqual(['stop']);
  });

  it('timeout and resource stop: every RTC watcher and the player get a bye, and the watchers get liveEnded', () => {
    const r = rig({ transport: 'webrtc' });
    r.hub.start('20', '10');
    r.hub.start('21', '10');
    r.timers[0]!.fn();
    expect(byes(r)).toEqual(['10<-20:player', '10<-21:player', '20<-10:watcher', '21<-10:watcher']);
    expect(r.ended.map((e) => [e.w, e.info.reason]).sort()).toEqual([['20', 'timeout'], ['21', 'timeout']]);
    expect(r.hub.sessionCount).toBe(0);
    r.rtc.length = 0;
    r.hub.start('20', '11');
    r.hub.stopAll();
    expect(byes(r)).toEqual(['11<-20:player', '20<-11:watcher']);
  });

  it('the watched player leaves: watchers get a bye, the gone player gets nothing', () => {
    const r = rig({ transport: 'webrtc' });
    r.hub.start('20', '10');
    r.hub.playerDropped('10');
    expect(byes(r)).toEqual(['20<-10:watcher']);
    expect(r.ended).toEqual([{ w: '20', info: { player: 10, reason: 'player_dropped' } }]);
  });

  it('an RTC watcher leaves (disconnects): the player is told, the session survives with the other watcher', () => {
    const r = rig({ transport: 'webrtc' });
    r.hub.start('20', '10');
    r.hub.start('21', '10');
    r.hub.playerDropped('20');
    expect(byes(r)).toEqual(['10<-20:player']);
    expect(r.hub.isLive('10')).toBe(true);
    r.hub.playerDropped('21');
    expect(r.hub.isLive('10')).toBe(false);
  });

  it('relay-only sessions send no bye at all', () => {
    const r = rig({ transport: 'relay' });
    r.hub.start('20', '10');
    r.hub.stopAll();
    expect(r.rtc).toEqual([]);
  });

  it('forgets the signaling budget when the watcher leaves', () => {
    const r = rig({ transport: 'webrtc' });
    const a = r.hub.start('20', '10');
    if (!a.ok) throw new Error();
    for (let i = 0; i < SIGNAL_MAX_MESSAGES; i++) r.hub.rtc('20', a.sid, '10', { t: 'ice' });
    r.hub.stopWatch('20', '10');
    const b = r.hub.start('20', '10');
    if (!b.ok) throw new Error();
    expect(r.hub.rtc('20', b.sid, '10', { t: 'ice' })).toBe(true);
  });
});

describe('an admin watching themselves (same id on both sides)', () => {
  const start = () => {
    const r = rig({ transport: 'auto' });
    const a = r.hub.start('10', '10');
    if (!a.ok) throw new Error('start');
    return { ...r, sid: a.sid };
  };

  it('signaling reaches the other role in both directions', () => {
    const r = start();
    const ice: Signal = { t: 'ice', candidate: { candidate: 'c' } };
    expect(r.hub.rtc('10', r.sid, '10', offer, 'player')).toBe(true);
    expect(r.hub.rtc('10', r.sid, '10', answer, 'watcher')).toBe(true);
    expect(r.hub.rtc('10', r.sid, '10', ice, 'player')).toBe(true);
    expect(r.hub.rtc('10', r.sid, '10', ice, 'watcher')).toBe(true);
    expect(r.rtc.map((x) => [x.msg.t, x.role])).toEqual([
      ['offer', 'watcher'],
      ['answer', 'player'],
      ['ice', 'watcher'],
      ['ice', 'player'],
    ]);
  });

  it('fallback switches the encoder on and frames arrive', () => {
    const r = start();
    expect(r.hub.rtc('10', r.sid, '10', { t: 'fallback' }, 'watcher')).toBe(true);
    expect(r.toPlayer.map((x) => x.p)).toContainEqual({ action: 'encoder', sid: r.sid, on: true });
    r.hub.frame('10', frame(r.sid));
    expect(r.toWatcher).toHaveLength(1);
  });

  it('a claimed role never grants what the pairing does not', () => {
    const r = rig({ transport: 'auto' });
    const a = r.hub.start('20', '10');
    if (!a.ok) throw new Error('start');
    expect(r.hub.rtc('10', a.sid, '20', { t: 'fallback' }, 'watcher')).toBe(false);
    expect(r.hub.rtc('20', a.sid, '10', offer, 'player')).toBe(false);
    expect(r.hub.rtc('21', a.sid, '10', answer, 'watcher')).toBe(false);
    expect(r.rtc).toEqual([]);
  });
});

describe('a lost fallback message', () => {
  it('liveStart with transport relay moves an auto watcher to the relay, a forced WebRTC one stays', () => {
    const r = rig({ transport: 'auto' });
    r.hub.start('20', '10');
    r.hub.start('21', '10', 'webrtc');
    expect(r.hub.start('20', '10', 'relay')).toMatchObject({ transport: 'relay' });
    expect(r.hub.start('21', '10', 'relay')).toMatchObject({ transport: 'webrtc' });
    expect(r.hub.relayWatchersOf('10')).toEqual(['20']);
    expect(r.actions()).toContain('encoder');
  });
});

describe('FXServer builds that limit latent fragments', () => {
  it('holds the relay below the limit, while WebRTC keeps the full ceiling', () => {
    const r = rig({ transport: 'auto' }, 150);
    const a = r.hub.start('20', '10');
    if (!a.ok) throw new Error('start');
    r.hub.params('20', '10', { height: 1080, fps: 60 });
    const params = r.toPlayer.filter((x) => x.p.action === 'params');
    expect(params[params.length - 1]!.p.params).toMatchObject({ height: 1080, fps: 60, bitrate: 6_000_000 }); // the RTC sender
    r.hub.rtc('20', a.sid, '10', { t: 'fallback' }, 'watcher');
    const cap = relayBitrateCap(150, 60);
    // told before the encoder starts
    expect(r.toPlayer.map((x) => x.p).slice(-3)).toEqual([
      { action: 'bitrate', sid: a.sid, bitrate: cap },
      { action: 'encoder', sid: a.sid, on: true },
      { action: 'key', sid: a.sid },
    ]);
    expect(r.hub.rate('20', '10', 9_000_000)).toBe(cap);
    expect(r.hub.start('20', '10', 'relay')).toMatchObject({ params: { bitrate: cap } });
  });

  it('a relay session that starts above the limit is corrected right away', () => {
    const r = rig({ transport: 'relay', height: 1080, fps: 30 }, 150);
    r.hub.start('20', '10');
    expect(r.actions()).toEqual(['start', 'bitrate']);
    expect(r.toPlayer[0]!.p.params).toMatchObject({ fragmentsPerSecond: 120, bytesPerSecond: 120 * 2047 });
  });

  it('60 fps without a limit gets 1.5x', () => {
    const r = rig();
    r.hub.start('20', '10');
    expect(r.hub.params('20', '10', { height: 720, fps: 60 })).toEqual({ height: 720, fps: 60, bitrate: 3_750_000 });
  });
});
