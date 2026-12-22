import { describe, expect, it } from 'vitest';
import { AbrController } from '../src/shared/abr';
import { parseIceServers } from '../src/shared/ice';
import { chooseLayout, gridDims } from '../src/shared/livegrid';
import { FPS_CHOICES, HEIGHT_CHOICES, bitrateFor, clampLiveParams, latentRateFor, qualityChoices } from '../src/shared/liveparams';
import { allowedTransports, negotiateTransport } from '../src/shared/livetransport';
import { SIGNAL_MAX_BYTES, SIGNAL_MAX_MESSAGES, SignalBudget, parseSignal } from '../src/shared/signaling';
import { parseLiveParamsArgs, parseLiveRateArgs, parseLiveStartArgs } from '../src/shared/panelops';

describe('negotiateTransport (config x request)', () => {
  it('config relay is always relay', () => {
    for (const r of [undefined, 'relay', 'webrtc', 'auto', 'junk', 5]) expect(negotiateTransport('relay', r)).toBe('relay');
  });
  it('config webrtc: the request may ask relay or webrtc', () => {
    expect(negotiateTransport('webrtc')).toBe('webrtc');
    expect(negotiateTransport('webrtc', 'relay')).toBe('relay');
    expect(negotiateTransport('webrtc', 'webrtc')).toBe('webrtc');
    expect(negotiateTransport('webrtc', 'auto')).toBe('webrtc');
    expect(negotiateTransport('webrtc', 'junk')).toBe('webrtc');
  });
  it('config auto: any request, auto by default', () => {
    expect(negotiateTransport('auto')).toBe('auto');
    expect(negotiateTransport('auto', 'relay')).toBe('relay');
    expect(negotiateTransport('auto', 'webrtc')).toBe('webrtc');
    expect(negotiateTransport('auto', 'auto')).toBe('auto');
    expect(negotiateTransport('auto', 'junk')).toBe('auto');
    expect(negotiateTransport('auto', null)).toBe('auto');
  });
  it('lists what a panel may offer', () => {
    expect(allowedTransports('relay')).toEqual(['relay']);
    expect(allowedTransports('webrtc')).toEqual(['webrtc', 'relay']);
    expect(allowedTransports('auto')).toEqual(['auto', 'webrtc', 'relay']);
  });
});

describe('parseIceServers', () => {
  const run = (raw: unknown) => {
    const warns: string[] = [];
    return { list: parseIceServers(raw, (m) => warns.push(m)), warns };
  };
  it('accepts stun and turn entries, urls as string or list', () => {
    const r = run([{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: ['turn:t.example.com:3478', 'turns:t.example.com:5349'], username: 'u', credential: 'p' }]);
    expect(r.warns).toEqual([]);
    expect(r.list).toEqual([{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: ['turn:t.example.com:3478', 'turns:t.example.com:5349'], username: 'u', credential: 'p' }]);
  });
  it('returns null when it is not a list; an empty list is valid', () => {
    expect(run('stun:x').list).toBeNull();
    expect(run({}).list).toBeNull();
    expect(run([]).list).toEqual([]);
  });
  it('drops bad entries with a warning that never contains values', () => {
    const r = run([
      { urls: 'http://x' },
      { urls: 'stun:ok.example.com' },
      { urls: 'turn:t.example.com', username: 'u', credential: '' }, // unset convar
      { urls: 'turn:t.example.com', username: 'SECRETUSER' },
      { urls: [] },
      { urls: 5 },
      'stun:x',
      { urls: 'stun: spaced' },
    ]);
    expect(r.list).toEqual([{ urls: 'stun:ok.example.com' }]);
    expect(r.warns).toHaveLength(7);
    expect(r.warns.join('\n')).not.toContain('SECRETUSER');
    expect(r.warns[0]).toContain('[0]');
  });
  it('keeps at most 8 servers', () => {
    const r = run(Array.from({ length: 12 }, (_, i) => ({ urls: `stun:s${i}.example.com` })));
    expect(r.list).toHaveLength(8);
    expect(r.warns.some((w) => w.includes('first 8'))).toBe(true);
  });
  it('limits url count and lengths', () => {
    expect(run([{ urls: Array.from({ length: 9 }, (_, i) => `stun:s${i}.x`) }]).list).toEqual([]);
    expect(run([{ urls: 'stun:' + 'a'.repeat(300) }]).list).toEqual([]);
    expect(run([{ urls: 'turn:t.x', username: 'u'.repeat(300), credential: 'p' }]).list).toEqual([]);
  });
  it('drops credentials of a stun entry only if invalid; otherwise keeps them', () => {
    expect(run([{ urls: 'stun:a.b', username: 'u', credential: 'p' }]).list).toEqual([{ urls: 'stun:a.b', username: 'u', credential: 'p' }]);
  });
});

describe('parseSignal', () => {
  it('rebuilds offers, answers, ice, bye and fallback with their allowed senders', () => {
    expect(parseSignal({ t: 'offer', sdp: 'v=0', extra: 1 }, 'player')).toEqual({ t: 'offer', sdp: 'v=0' });
    expect(parseSignal({ t: 'answer', sdp: 'v=0' }, 'watcher')).toEqual({ t: 'answer', sdp: 'v=0' });
    expect(parseSignal({ t: 'bye', sdp: 'ignored' }, 'player')).toEqual({ t: 'bye' });
    expect(parseSignal({ t: 'bye' }, 'watcher')).toEqual({ t: 'bye' });
    expect(parseSignal({ t: 'fallback' }, 'watcher')).toEqual({ t: 'fallback' });
    expect(parseSignal({ t: 'ice', candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0, junk: 1 } }, 'player')).toEqual({
      t: 'ice',
      candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    });
    expect(parseSignal({ t: 'ice' }, 'watcher')).toEqual({ t: 'ice' }); // end of candidates
  });
  it('enforces the direction', () => {
    expect(parseSignal({ t: 'offer', sdp: 'v=0' }, 'watcher')).toBeNull();
    expect(parseSignal({ t: 'answer', sdp: 'v=0' }, 'player')).toBeNull();
    expect(parseSignal({ t: 'fallback' }, 'player')).toBeNull();
  });
  it('rejects malformed messages', () => {
    for (const bad of [null, 'x', [], 5, {}, { t: 'nope' }, { t: 5 }, { t: 'offer' }, { t: 'offer', sdp: '' }, { t: 'offer', sdp: 5 }]) expect(parseSignal(bad, 'player')).toBeNull();
    for (const c of [{ candidate: 5 }, { candidate: 'x'.repeat(2001) }, { candidate: 'a', sdpMid: 5 }, { candidate: 'a', sdpMLineIndex: -1 }, { candidate: 'a', sdpMLineIndex: 1.5 }, { candidate: 'a', sdpMLineIndex: 999 }, 'str']) {
      expect(parseSignal({ t: 'ice', candidate: c }, 'player'), JSON.stringify(c)).toBeNull();
    }
  });
  it('limits the size to 16 KiB of JSON', () => {
    expect(SIGNAL_MAX_BYTES).toBe(16384);
    expect(parseSignal({ t: 'offer', sdp: 'a'.repeat(15 * 1024) }, 'player')).not.toBeNull();
    expect(parseSignal({ t: 'offer', sdp: 'a'.repeat(15 * 1024 + 1) }, 'player')).toBeNull();
    expect(parseSignal({ t: 'bye', pad: 'a'.repeat(SIGNAL_MAX_BYTES) }, 'player')).toBeNull();
  });
  it('cyclic input is refused instead of throwing', () => {
    const o: Record<string, unknown> = { t: 'bye' };
    o.self = o;
    expect(parseSignal(o, 'player')).toBeNull();
  });
});

describe('SignalBudget', () => {
  it('allows 200 messages per key, then refuses; keys are independent; drop resets', () => {
    expect(SIGNAL_MAX_MESSAGES).toBe(200);
    const b = new SignalBudget();
    for (let i = 0; i < 200; i++) expect(b.take('s:1')).toBe(true);
    expect(b.take('s:1')).toBe(false);
    expect(b.take('s:2')).toBe(true);
    b.drop('s:1');
    expect(b.take('s:1')).toBe(true);
    expect(b.size).toBe(2);
  });
});

describe('grid layout', () => {
  it('count -> dims', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 9, 12].map((n) => gridDims(n))).toEqual([
      { cols: 1, rows: 1 },
      { cols: 1, rows: 1 },
      { cols: 2, rows: 1 },
      { cols: 2, rows: 2 },
      { cols: 2, rows: 2 },
      { cols: 3, rows: 3 },
      { cols: 3, rows: 3 },
      { cols: 3, rows: 3 },
      { cols: 3, rows: 3 },
    ]);
    expect(gridDims(NaN)).toEqual({ cols: 1, rows: 1 });
  });
  it('focus shows one big tile and a strip of the others (needs 2+ tiles)', () => {
    expect(chooseLayout(1, true)).toEqual({ kind: 'grid', cols: 1, rows: 1 });
    expect(chooseLayout(4, true)).toEqual({ kind: 'focus', strip: 3 });
    expect(chooseLayout(4, false)).toEqual({ kind: 'grid', cols: 2, rows: 2 });
    expect(chooseLayout(2, true)).toEqual({ kind: 'focus', strip: 1 });
  });
});

describe('live params', () => {
  const caps = { maxHeight: 720, maxFps: 30 };
  it('clamps to the caps and rounds', () => {
    expect(clampLiveParams({ height: 1080, fps: 60 }, caps)).toEqual({ height: 720, fps: 30 });
    expect(clampLiveParams({ height: 10, fps: 0 }, caps)).toEqual({ height: 144, fps: 1 });
    expect(clampLiveParams({ height: 359.6 }, caps)).toEqual({ height: 360 });
    expect(clampLiveParams({ fps: 14.4 }, caps)).toEqual({ fps: 14 });
  });
  it('needs at least one valid field', () => {
    expect(clampLiveParams({}, caps)).toBeNull();
    expect(clampLiveParams({ height: null, fps: null }, caps)).toBeNull();
    expect(clampLiveParams({ height: '480' }, caps)).toBeNull();
    expect(clampLiveParams({ fps: NaN }, caps)).toBeNull();
  });
  it('quality menu: presets within the caps plus the running values', () => {
    expect(qualityChoices(caps, { height: 480, fps: 15 })).toEqual({ heights: [240, 360, 480, 720], fps: [10, 15, 30] });
    expect(qualityChoices({ maxHeight: 480, maxFps: 15 }, { height: 480, fps: 15 })).toEqual({ heights: [240, 360, 480], fps: [10, 15] });
    expect(qualityChoices({ maxHeight: 1080, maxFps: 60 }, { height: 540, fps: 20 })).toEqual({ heights: [240, 360, 480, 540, 720, 1080], fps: [10, 15, 20, 30, 60] });
    expect(HEIGHT_CHOICES).toEqual([240, 360, 480, 720, 1080]);
    expect(FPS_CHOICES).toEqual([10, 15, 30, 60]);
  });
});

describe('panel live op args', () => {
  it('liveStart transport', () => {
    expect(parseLiveStartArgs({ player: 5 })).toEqual({ player: '5' });
    expect(parseLiveStartArgs({ player: 5, transport: 'webrtc' })).toEqual({ player: '5', transport: 'webrtc' });
    expect(parseLiveStartArgs({ player: 5, transport: 'tcp' })).toBeNull();
    expect(parseLiveStartArgs({ player: 'x' })).toBeNull();
  });
  it('liveParams and liveRate', () => {
    expect(parseLiveParamsArgs({ player: 5, height: 9999, fps: 5 }, { maxHeight: 720, maxFps: 30 })).toEqual({ player: '5', patch: { height: 720, fps: 5 } });
    expect(parseLiveParamsArgs({ player: 5 }, { maxHeight: 720, maxFps: 30 })).toBeNull();
    expect(parseLiveParamsArgs(null, { maxHeight: 720, maxFps: 30 })).toBeNull();
    expect(parseLiveRateArgs({ player: 5, bitrate: 400000.4 })).toEqual({ player: '5', bitrate: 400000 });
    for (const bad of [{ player: 5 }, { player: 5, bitrate: 10 }, { player: 5, bitrate: '5000' }, { player: 5, bitrate: 1e12 }, { bitrate: 5000 }]) expect(parseLiveRateArgs(bad)).toBeNull();
  });
});

describe('bitrate per height', () => {
  const o = { base: 900_000, min: 150_000, max: 4_000_000 };
  it('480p is the base; 720p 2.5 and 1080p 4 Mbit/s; interpolated and clamped', () => {
    expect([144, 240, 360, 480, 720, 1080].map((h) => bitrateFor(h, 15, o))).toEqual([180_000, 360_000, 585_000, 900_000, 2_500_000, 4_000_000]);
    expect(bitrateFor(600, 30, o)).toBe(1_700_000);
    expect(bitrateFor(1080, 30, { ...o, max: 3_000_000 })).toBe(3_000_000);
    expect(bitrateFor(144, 30, { ...o, min: 400_000 })).toBe(400_000);
    const hi = { ...o, max: 6_000_000 };
    expect([15, 30, 45, 60].map((f) => bitrateFor(1080, f, hi))).toEqual([4_000_000, 4_000_000, 5_000_000, 6_000_000]);
  });
  it('the latent rate grows with the ceiling and never drops below the configured one', () => {
    expect(latentRateFor(3_600_000, 900_000, 100_000)).toBe(400_000);
    expect(latentRateFor(360_000, 900_000, 100_000)).toBe(100_000);
  });
});

describe('AbrController.setMax', () => {
  it('follows the ceiling when unthrottled, keeps a lowered rate otherwise, and votes again', () => {
    const a = new AbrController({ min: 100, max: 1000 });
    a.setMax(4000);
    expect(a.target).toBe(4000);
    a.step({ now: 0, frames: 1, skips: 1, drifts: [0] });
    expect(a.target).toBe(2800);
    a.markSent(10);
    a.setMax(8000);
    expect(a.target).toBe(2800);
    expect(a.refreshDue(20)).toBe(true);
    a.setMax(500);
    expect(a.target).toBe(500);
  });
});
