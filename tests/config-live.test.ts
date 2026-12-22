import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, mergeConfig } from '../src/shared/config';

const merge = (live: Record<string, unknown>, convars: Record<string, string> = {}) =>
  mergeConfig({ targets: {}, live }, (n) => convars[n] ?? '');

describe('live view v2 config (9.10)', () => {
  it('defaults', () => {
    const c = merge({}).config.live;
    expect(c).toMatchObject({
      transport: 'relay',
      iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
      iceTransportPolicy: 'all',
      rtcTimeoutSeconds: 6,
      maxHeight: 1080,
      maxBitrate: 6000000,
      maxFps: 60,
      minBitrate: 150000,
      maxWatchPerAdmin: 4,
    });
    expect(DEFAULT_CONFIG.live.iceServers[0]).toEqual({ urls: 'stun:stun.cloudflare.com:3478' });
  });

  it('the defaults are copies (a merged config cannot change DEFAULT_CONFIG)', () => {
    const c = merge({}).config.live;
    c.iceServers.push({ urls: 'stun:x.y' });
    expect(DEFAULT_CONFIG.live.iceServers).toHaveLength(1);
    expect(merge({}).config.live.iceServers).toHaveLength(1);
  });

  it('transport: relay, webrtc or auto; anything else warns and keeps relay', () => {
    for (const t of ['relay', 'webrtc', 'auto']) expect(merge({ transport: t }).config.live.transport).toBe(t);
    const bad = merge({ transport: 'quic' });
    expect(bad.config.live.transport).toBe('relay');
    expect(bad.warnings.some((w) => w.startsWith('live.transport'))).toBe(true);
  });

  it('clamps rtcTimeoutSeconds 2..30, maxHeight 144..1080, maxFps 1..60, maxWatchPerAdmin 1..9', () => {
    expect(merge({ rtcTimeoutSeconds: 0, maxHeight: 1, maxFps: 0, maxWatchPerAdmin: 0 }).config.live).toMatchObject({ rtcTimeoutSeconds: 2, maxHeight: 144, maxFps: 1, maxWatchPerAdmin: 1 });
    expect(merge({ rtcTimeoutSeconds: 99, maxHeight: 9999, maxFps: 999, maxWatchPerAdmin: 99 }).config.live).toMatchObject({ rtcTimeoutSeconds: 30, maxHeight: 1080, maxFps: 60, maxWatchPerAdmin: 9 });
  });

  it('maxBitrate is bitrate..8M', () => {
    expect(merge({ bitrate: 2_000_000, maxBitrate: 1_000_000 }).config.live.maxBitrate).toBe(2_000_000);
    expect(merge({ maxBitrate: 9e9 }).config.live.maxBitrate).toBe(8_000_000);
  });

  it('minBitrate is 50k..bitrate', () => {
    expect(merge({ minBitrate: 1 }).config.live.minBitrate).toBe(50_000);
    expect(merge({ bitrate: 500_000, minBitrate: 900_000 }).config.live.minBitrate).toBe(500_000);
  });

  it('height and fps follow the new caps (a 1080p / 60 fps live view is possible)', () => {
    expect(merge({ maxHeight: 1080, maxFps: 60, height: 1080, fps: 60 }).config.live).toMatchObject({ height: 1080, fps: 60 });
    expect(merge({ maxHeight: 480, height: 720 }).config.live.height).toBe(480);
  });

  it('iceServers: credentials may be convar: references, resolved from the server convars', () => {
    const r = merge(
      { iceServers: [{ urls: ['turn:t.example.com:3478?transport=udp'], username: 'convar:turn_user', credential: 'convar:turn_pass' }] },
      { turn_user: 'alice', turn_pass: 'S3CRET' },
    );
    expect(r.warnings).toEqual([]);
    expect(r.config.live.iceServers).toEqual([{ urls: ['turn:t.example.com:3478?transport=udp'], username: 'alice', credential: 'S3CRET' }]);
  });

  it('iceServers: an unset credential convar drops the turn entry without leaking anything', () => {
    const r = merge({ iceServers: [{ urls: 'stun:a.example.com' }, { urls: 'turn:t.example.com', username: 'u', credential: 'convar:nope' }] });
    expect(r.config.live.iceServers).toEqual([{ urls: 'stun:a.example.com' }]);
    expect(r.warnings.some((w) => w.includes('live.iceServers[1]'))).toBe(true);
  });

  it('iceServers: invalid entries are dropped, a non-list keeps the default, at most 8', () => {
    const r = merge({ iceServers: [{ urls: 'http://nope' }, 5] });
    expect(r.config.live.iceServers).toEqual([]);
    expect(r.warnings).toHaveLength(2);
    const nl = merge({ iceServers: 'stun:x' });
    expect(nl.config.live.iceServers).toEqual(DEFAULT_CONFIG.live.iceServers);
    expect(nl.warnings.some((w) => w.includes('live.iceServers'))).toBe(true);
    expect(merge({ iceServers: Array.from({ length: 10 }, (_, i) => ({ urls: `stun:s${i}.example.com` })) }).config.live.iceServers).toHaveLength(8);
  });

  it('iceTransportPolicy: all or relay; relay without a turn server warns that WebRTC cannot connect', () => {
    expect(merge({ iceTransportPolicy: 'bogus' }).config.live.iceTransportPolicy).toBe('all');
    const noTurn = merge({ iceTransportPolicy: 'relay' });
    expect(noTurn.config.live.iceTransportPolicy).toBe('relay');
    expect(noTurn.warnings.some((w) => w.includes('no turn server'))).toBe(true);
    const ok = merge({ iceTransportPolicy: 'relay', iceServers: [{ urls: 'turn:t.example.com', username: 'u', credential: 'c' }] });
    expect(ok.warnings).toEqual([]);
  });
});
