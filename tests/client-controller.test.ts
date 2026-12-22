import { describe, it, expect, beforeEach } from 'vitest';
import {
  CaptureController,
  EARLY_STOP_MS,
  HUD_FAILSAFE_MS,
  HUD_LEAD_FRAMES,
  IMAGE_TIMEOUT_MS,
  LIVE_DEFAULT_BPS,
  parseClientSettings,
  parseLiveMessage,
  parseServerRequest,
  REPLAY_EXTRA_TIMEOUT_MS,
  timeoutFor,
  wantsHudHidden,
} from '../src/client/controller';
import type { ClientResult, ControllerDeps } from '../src/client/controller';
import type { ClientSettings, LiveFrame, NuiMessage } from '../src/shared/protocol';

const TOKEN = 'a'.repeat(32);
const PATH = `/fxshot/up/${TOKEN}`;

function setup() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const log: string[] = [];
  const sent: NuiMessage[] = [];
  const failed: [string, string][] = [];
  const chunks: unknown[] = [];
  const spieces: unknown[][] = [];
  const sends: unknown[] = [];
  const frames: [LiveFrame, number | null][] = [];
  const rtcOut: [string, string, unknown, string][] = [];
  const logs: string[] = [];
  let frameCbs: (() => void)[] = [];
  const deps: ControllerDeps = {
    setTimeout: (fn, ms) => {
      const id = ++seq;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (h) => void timers.delete(h as number),
    sendNui: (m) => void sent.push(m),
    startHudHide: () => void log.push('hud+'),
    stopHudHide: () => void log.push('hud-'),
    waitFrames: (n, cb) => {
      log.push('wait' + n);
      frameCbs.push(cb);
    },
    screen: () => ({ width: 1920, height: 1080 }),
    serverEndpoint: () => '1.2.3.4:30120',
    forwardChunk: (bps, c) => void chunks.push([bps, c]),
    forwardSPiece: (bps, t, q, o, d) => void spieces.push([bps, t, q, o, d]),
    forwardLiveFrame: (f, bps) => void frames.push([f, bps]),
    forwardRtc: (sid, peer, msg, role) => void rtcOut.push([sid, peer, msg, role]),
    log: (m) => void logs.push(m),
    forwardSEnd: (t, p, sz, m, meta) => void sends.push([t, p, sz, m, meta]),
    failServer: (t, c) => void failed.push([t, c]),
    genId: () => 'id' + ++seq,
    warn: (m) => void log.push('warn:' + m),
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...timers]) {
      if (t.at <= now) {
        timers.delete(id);
        t.fn();
      }
    }
  };
  const flushFrames = () => {
    const c = frameCbs;
    frameCbs = [];
    c.forEach((f) => f());
  };
  const ctrl = new CaptureController(deps);
  return { ctrl, sent, failed, log, logs, frames, rtcOut, chunks, spieces, sends, advance, flushFrames, timers };
}

const imageReq = (over: Record<string, unknown> = {}, results: ClientResult[] = []) => ({
  kind: 'image' as const,
  opts: { encoding: 'jpg' as const, quality: 0.92, hud: true },
  deliver: { mode: 'callback' as const },
  onDone: (r: ClientResult) => void results.push(r),
  ...over,
});

describe('CaptureController', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });

  it('waits for NUI ready, then sends once with the screen size', () => {
    const results: ClientResult[] = [];
    const out = s.ctrl.start(imageReq({}, results));
    expect(out.ok).toBe(true);
    expect(s.sent).toHaveLength(0);
    s.ctrl.onReady({ webgl2: true, bindPath: null, imageMimes: [], videoMimes: [], cef: 'x', webcodecs: true, liveCodecs: ['vp8'] });
    s.ctrl.onReady(undefined);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]).toMatchObject({ type: 'capture', kind: 'image', screen: { width: 1920, height: 1080 } });
    expect(s.ctrl.caps?.webgl2).toBe(true);
  });

  it('correlates results by id and ignores strangers', () => {
    const results: ClientResult[] = [];
    s.ctrl.onReady(undefined);
    const out = s.ctrl.start(imageReq({}, results));
    if (!out.ok) throw new Error();
    s.ctrl.onResult({ id: 'nope', ok: true, data: 'x' });
    expect(results).toHaveLength(0);
    s.ctrl.onResult({ id: out.id, ok: true, data: 'data:image/jpeg;base64,AA', meta: { width: 1, height: 1, mime: 'image/jpeg', bytes: 1, blank: false, placeholder: false, hash: 'h' } });
    expect(results).toEqual([expect.objectContaining({ ok: true, data: 'data:image/jpeg;base64,AA' })]);
    expect(s.ctrl.isBusy()).toBe(false);
    s.ctrl.onResult({ id: out.id, ok: true }); // late duplicate
    expect(results).toHaveLength(1);
  });

  it('reports busy for a second request without calling onDone', () => {
    const results: ClientResult[] = [];
    s.ctrl.onReady(undefined);
    s.ctrl.start(imageReq());
    const out = s.ctrl.start(imageReq({}, results));
    expect(out).toEqual({ ok: false, error: 'busy' });
    expect(results).toHaveLength(0);
  });

  it('times out images after 15 s and frees the slot', () => {
    const results: ClientResult[] = [];
    s.ctrl.onReady(undefined);
    s.ctrl.start(imageReq({}, results));
    s.advance(IMAGE_TIMEOUT_MS - 1);
    expect(results).toHaveLength(0);
    s.advance(1);
    expect(results).toEqual([{ ok: false, error: 'timeout' }]);
    expect(s.ctrl.isBusy()).toBe(false);
    expect(s.sent[s.sent.length - 1]).toMatchObject({ type: 'stop' });
  });

  it('video timeout is duration + 60 s (recording plus upload)', () => {
    expect(timeoutFor('video', { duration: 10, fps: 30, height: 720, quality: 0.75, hud: true })).toBe(70_000);
    expect(timeoutFor('image', { encoding: 'png', quality: 1, hud: true })).toBe(15_000);
  });

  it('unknown NUI error codes become capture_failed', () => {
    const results: ClientResult[] = [];
    s.ctrl.onReady(undefined);
    const out = s.ctrl.start(imageReq({}, results));
    if (!out.ok) throw new Error();
    s.ctrl.onResult({ id: out.id, ok: false, error: 'weird' as never });
    expect(results[0]).toMatchObject({ ok: false, error: 'capture_failed' });
  });

  describe('HUD hiding', () => {
    const hudOff = { opts: { encoding: 'jpg' as const, quality: 0.9, hud: false } };

    it('hides first, waits 3 frames, sends, stops on grabbed', () => {
      s.ctrl.onReady(undefined);
      const out = s.ctrl.start(imageReq(hudOff));
      if (!out.ok) throw new Error();
      expect(s.log).toEqual(['hud+', 'wait' + HUD_LEAD_FRAMES]);
      expect(s.sent).toHaveLength(0);
      s.flushFrames();
      expect(s.sent).toHaveLength(1);
      s.ctrl.onGrabbed({ id: 'other' });
      expect(s.log).not.toContain('hud-');
      s.ctrl.onGrabbed({ id: out.id });
      expect(s.log.filter((l) => l === 'hud-')).toHaveLength(1);
      s.ctrl.onResult({ id: out.id, ok: true });
      expect(s.log.filter((l) => l === 'hud-')).toHaveLength(1); // not released twice
    });

    it('1 s failsafe releases the HUD if grabbed never arrives', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.start(imageReq(hudOff));
      s.flushFrames();
      s.advance(HUD_FAILSAFE_MS);
      expect(s.log).toContain('hud-');
    });

    it('releases on timeout/failure too, and does not send if finished during lead frames', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.start(imageReq(hudOff));
      s.advance(IMAGE_TIMEOUT_MS);
      expect(s.log).toContain('hud-');
      s.flushFrames();
      expect(s.sent.filter((m) => m.type === 'capture')).toHaveLength(0);
    });

    it('keeps the HUD hidden during video until the result', () => {
      s.ctrl.onReady(undefined);
      const out = s.ctrl.start({
        kind: 'video',
        opts: { duration: 5, fps: 30, height: 720, quality: 0.75, hud: false },
        deliver: { mode: 'callback' },
        onDone: () => {},
      });
      if (!out.ok) throw new Error();
      s.flushFrames();
      s.ctrl.onGrabbed({ id: out.id });
      s.advance(HUD_FAILSAFE_MS * 3);
      expect(s.log).not.toContain('hud-');
      s.ctrl.onResult({ id: out.id, ok: true });
      expect(s.log).toContain('hud-');
    });
  });

  it('stop() only works for an in-flight recording', () => {
    s.ctrl.onReady(undefined);
    expect(s.ctrl.stop()).toBe(false);
    const out = s.ctrl.start({
      kind: 'video',
      opts: { duration: 30, fps: 30, height: 720, quality: 0.75, hud: true },
      deliver: { mode: 'callback' },
      recording: true,
      onDone: () => {},
    });
    if (!out.ok) throw new Error();
    expect(s.ctrl.isRecording()).toBe(true);
    expect(s.ctrl.stop()).toBe(true);
    expect(s.sent[s.sent.length - 1]).toEqual({ type: 'stop', id: out.id });
  });

  describe('server requests', () => {
    const raw = (over: Record<string, unknown> = {}) => ({
      id: 'srv1',
      kind: 'image',
      opts: { encoding: 'png', quality: 1, hud: true },
      upload: { mode: 'auto', path: PATH, token: TOKEN, chunkBytes: 819200, latentBps: 1048576, maxBytes: 15728640 },
      ...over,
    });

    it('builds a server delivery with the live endpoint', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(raw());
      expect(s.sent[0]).toMatchObject({
        type: 'capture',
        kind: 'image',
        deliver: { mode: 'server', endpoint: `http://1.2.3.4:30120${PATH}`, token: TOKEN, chunkBytes: 819200, uploadMode: 'auto' },
      });
    });

    it('answers busy via fxshot:fail', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(raw());
      s.ctrl.handleServerRequest(raw());
      expect(s.failed).toEqual([[TOKEN, 'busy']]);
    });

    it('reports bad_request for malformed payloads that carry a token, ignores the rest', () => {
      s.ctrl.handleServerRequest(raw({ kind: 'audio' }));
      expect(s.failed).toEqual([[TOKEN, 'bad_request']]);
      s.ctrl.handleServerRequest(null);
      s.ctrl.handleServerRequest({ upload: { token: 'short' } });
      expect(s.failed).toHaveLength(1);
      expect(s.ctrl.isBusy()).toBe(false);
    });

    it('rejects a path that is not an upload path (no exfiltration target)', () => {
      expect(parseServerRequest(raw({ upload: { ...raw().upload, path: '//evil.com/up/' + TOKEN } }))).toEqual({ ok: false, token: TOKEN });
      expect(parseServerRequest(raw({ upload: { ...raw().upload, path: '/fxshot/up/' + 'b'.repeat(31) } }))).toEqual({ ok: false, token: TOKEN });
      expect(parseServerRequest(raw({ upload: { ...raw().upload, mode: 'ftp' } }))).toEqual({ ok: false, token: TOKEN });
    });

    it('clamps chunk size and latent rate, re-normalises video opts', () => {
      const p = parseServerRequest(
        raw({ kind: 'video', opts: { duration: 9999, fps: 31, height: 99999, hud: false }, upload: { ...raw().upload, chunkBytes: 1e12, latentBps: 1 } }),
      );
      if (!p.ok) throw new Error();
      expect(p.req.chunkBytes).toBe(1_048_576);
      expect(p.req.latentBps).toBe(8192);
      expect(p.req.opts).toMatchObject({ duration: 600, fps: 30, height: 2160, hud: false });
    });

    it('forwards latent chunks with the configured rate only for our token', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(raw({ upload: { ...raw().upload, latentBps: 50_000 } }));
      const id = (s.sent[0] as { id: string }).id;
      const body = { id, token: TOKEN, index: 0, total: 1, size: 3, mime: 'image/png', data: 'AAAA' };
      s.ctrl.onChunk({ ...body, token: 'b'.repeat(32) });
      s.ctrl.onChunk({ ...body, id: 'zzz' });
      expect(s.chunks).toHaveLength(0);
      s.ctrl.onChunk(body);
      expect(s.chunks).toEqual([[50_000, body]]);
    });

    it('keeps upload.stream, passes stream + latentBps into the deliver', () => {
      const p = parseServerRequest(raw({ kind: 'video', upload: { ...raw().upload, stream: true } }));
      if (!p.ok) throw new Error();
      expect(p.req.stream).toBe(true);
      const q = parseServerRequest(raw({ kind: 'video' }));
      if (!q.ok) throw new Error();
      expect(q.req.stream).toBe(false);
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(raw({ kind: 'video', opts: { duration: 300 }, upload: { ...raw().upload, stream: true, latentBps: 2_000_000 } }));
      expect(s.sent[0]).toMatchObject({ kind: 'video', opts: { duration: 300 }, deliver: { mode: 'server', stream: true, latentBps: 2_000_000 } });
    });

    it('onSPiece/onSEnd forward only for the current id and token', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(raw({ kind: 'video', upload: { ...raw().upload, stream: true, latentBps: 50_000 } }));
      const id = (s.sent[0] as { id: string }).id;
      const piece = { id, token: TOKEN, seq: 3, offset: 786432, data: 'AAAA' };
      s.ctrl.onSPiece({ ...piece, token: 'b'.repeat(32) });
      s.ctrl.onSPiece({ ...piece, id: 'zzz' });
      s.ctrl.onSPiece({ ...piece, seq: 1.5 });
      s.ctrl.onSPiece({ ...piece, data: 5 as unknown as string });
      s.ctrl.onSPiece({ ...piece, offset: -1 });
      s.ctrl.onSPiece({ ...piece, offset: 1.5 });
      s.ctrl.onSPiece({ ...piece, offset: undefined as unknown as number });
      expect(s.spieces).toHaveLength(0);
      s.ctrl.onSPiece(piece);
      expect(s.spieces).toEqual([[50_000, TOKEN, 3, 786432, 'AAAA']]);

      const meta = { width: 1, height: 2, durationMs: 3, blank: false, placeholder: false, hash: 'ab' };
      const end = { id, token: TOKEN, pieces: 4, size: 100, mime: 'video/webm', meta };
      s.ctrl.onSEnd({ ...end, token: 'b'.repeat(32) });
      s.ctrl.onSEnd({ ...end, id: 'zzz' });
      s.ctrl.onSEnd({ ...end, pieces: 'x' as unknown as number });
      s.ctrl.onSEnd({ ...end, mime: 1 as unknown as string });
      expect(s.sends).toHaveLength(0);
      s.ctrl.onSEnd(end);
      expect(s.sends).toEqual([[TOKEN, 4, 100, 'video/webm', meta]]);
      s.ctrl.onResult({ id, ok: true, response: '' });
      s.ctrl.onSPiece(piece);
      expect(s.spieces).toHaveLength(1);
    });

    it('ignores pieces for callback-delivered captures', () => {
      s.ctrl.onReady(undefined);
      const out = s.ctrl.start({ kind: 'image', opts: { encoding: 'png', quality: 1, hud: true }, deliver: { mode: 'callback' }, onDone: () => {} });
      if (!out.ok) throw new Error();
      s.ctrl.onSPiece({ id: out.id, token: TOKEN, seq: 0, offset: 0, data: 'AAAA' });
      expect(s.spieces).toHaveLength(0);
    });

    it('tells the server when the NUI fails or times out', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(raw());
      const id = (s.sent[0] as { id: string }).id;
      s.ctrl.onResult({ id, ok: false, error: 'capture_unavailable' });
      expect(s.failed).toEqual([[TOKEN, 'capture_unavailable']]);
      s.ctrl.handleServerRequest(raw());
      s.advance(IMAGE_TIMEOUT_MS);
      expect(s.failed[s.failed.length - 1]).toEqual([TOKEN, 'timeout']);
    });

    it('does not tell the server on success', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(raw());
      const id = (s.sent[0] as { id: string }).id;
      s.ctrl.onResult({ id, ok: true, response: '{}' });
      expect(s.failed).toHaveLength(0);
    });
  });

  describe('replay requests (9.3)', () => {
    const rraw = (over: Record<string, unknown> = {}) => ({
      id: 'r1',
      kind: 'replay',
      opts: { before: 20, after: 5 },
      upload: { mode: 'auto', path: PATH, token: TOKEN, chunkBytes: 819200, latentBps: 2_000_000, maxBytes: 52428800, stream: true },
      ...over,
    });

    it('accepts kind replay, re-normalises with the generous bounds 120/30', () => {
      const p = parseServerRequest(rraw({ opts: { before: 9999, after: 9999 } }));
      if (!p.ok) throw new Error();
      expect(p.req.kind).toBe('replay');
      expect(p.req.opts).toEqual({ before: 120, after: 30 });
      const q = parseServerRequest(rraw({ opts: { before: 0, after: -4 } }));
      if (!q.ok) throw new Error();
      expect(q.req.opts).toEqual({ before: 1, after: 0 });
    });

    it('sends a stream delivery to the NUI', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(rraw());
      expect(s.sent[0]).toMatchObject({
        type: 'capture',
        kind: 'replay',
        opts: { before: 20, after: 5 },
        deliver: { mode: 'server', stream: true, latentBps: 2_000_000, token: TOKEN },
      });
    });

    it('never hides the HUD, even if the options say hud:false', () => {
      expect(wantsHudHidden('replay', { before: 5, after: 0, hud: false } as never)).toBe(false);
      expect(wantsHudHidden('video', { duration: 5, fps: 30, height: 720, quality: 1, hud: false })).toBe(true);
      expect(wantsHudHidden('image', { encoding: 'png', quality: 1, hud: true })).toBe(false);
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(rraw({ opts: { before: 5, after: 0, hud: false } }));
      expect(s.log).toEqual([]); // no hud+, no frame wait
      expect(s.sent).toHaveLength(1);
    });

    it('timeout covers before + after + the upload allowance', () => {
      expect(timeoutFor('replay', { before: 20, after: 5 })).toBe(25_000 + REPLAY_EXTRA_TIMEOUT_MS);
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(rraw());
      s.advance(25_000 + REPLAY_EXTRA_TIMEOUT_MS - 1);
      expect(s.failed).toEqual([]);
      s.advance(1);
      expect(s.failed).toEqual([[TOKEN, 'timeout']]);
    });

    it('forwards pieces with offsets for a replay and reports replay_off from the NUI to the server', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(rraw());
      const id = (s.sent[0] as { id: string }).id;
      s.ctrl.onSPiece({ id, token: TOKEN, seq: 1, offset: 262144, data: 'AAAA' });
      expect(s.spieces).toEqual([[2_000_000, TOKEN, 1, 262144, 'AAAA']]);
      s.ctrl.onResult({ id, ok: false, error: 'replay_off' });
      expect(s.failed).toEqual([[TOKEN, 'replay_off']]);
      expect(s.ctrl.isBusy()).toBe(false);
    });

    it('a second request while a replay waits is busy', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(rraw());
      s.ctrl.handleServerRequest(rraw());
      expect(s.failed).toEqual([[TOKEN, 'busy']]);
    });
  });

  describe('fxshot:cfg (9.3)', () => {
    const settings: ClientSettings = {
      replay: { seconds: 30, fps: 20, height: 540, bitrate: 0, keyframeSeconds: 1, maxAfterSeconds: 10, hud: true },
      watermark: { text: 'srv | {date} {time} | #3 Bob', position: 'bottom-right', opacity: 0.7, size: 0.022 },
      locale: 'tr',
    };

    it('forwards to the NUI at once when ready, and again on every ready', () => {
      s.ctrl.onReady(undefined);
      s.sent.length = 0;
      s.ctrl.handleConfig(settings);
      expect(s.sent).toEqual([{ type: 'config', settings }]);
      s.ctrl.onReady(undefined);
      expect(s.sent[1]).toEqual({ type: 'config', settings });
    });

    it('holds the settings until the NUI is ready', () => {
      s.ctrl.handleConfig(settings);
      expect(s.sent).toHaveLength(0);
      s.ctrl.onReady(undefined);
      expect(s.sent).toEqual([{ type: 'config', settings }]);
    });

    it('a null replay turns it off; garbage is ignored with a warning', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleConfig({ replay: null, watermark: null, locale: 'en' });
      expect(s.sent[0]).toEqual({ type: 'config', settings: { replay: null, watermark: null, locale: 'en' } });
      s.sent.length = 0;
      s.ctrl.handleConfig('nope');
      s.ctrl.handleConfig({ replay: 5 });
      s.ctrl.handleConfig({ replay: null, watermark: { text: '', position: 'x' } });
      expect(s.sent).toHaveLength(0);
      expect(s.log.filter((l) => l.startsWith('warn:'))).toHaveLength(3);
    });

    it('clamps replay numbers', () => {
      const p = parseClientSettings({ replay: { seconds: 9999, fps: 1, height: 99999, bitrate: -5, keyframeSeconds: 0, maxAfterSeconds: 500, hud: false }, watermark: null, locale: 'en' })!;
      expect(p.replay).toEqual({ seconds: 120, fps: 5, height: 1080, bitrate: 0, keyframeSeconds: 1, maxAfterSeconds: 30, hud: false });
    });

    it('logs the NUI user agent once', () => {
      const caps = { webgl2: true, bindPath: null, imageMimes: [], videoMimes: [], cef: 'Chrome/144', webcodecs: true, liveCodecs: ['vp8', 'vp9'] };
      s.ctrl.onReady(caps);
      s.ctrl.onReady(caps);
      expect(s.logs).toEqual(['NUI user agent: Chrome/144']);
    });
  });

  describe('live view (9.4)', () => {
    const start = { action: 'start', sid: 'abcdef0123456789', params: { fps: 15, height: 480, bitrate: 900_000, keyframeSeconds: 2, bytesPerSecond: 100_000 } };
    const frame = (over: Partial<LiveFrame> = {}): LiveFrame => ({ sid: 'abcdef0123456789', seq: 0, key: true, ts: 0, codec: 'vp8', width: 854, height: 480, data: 'AAAA', ...over });

    it('forwards start/stop/key to the NUI with clamped params', () => {
      s.ctrl.handleLive({ ...start, params: { fps: 99, height: 1, bitrate: 1, keyframeSeconds: 99 } });
      expect(s.sent[0]).toEqual({
        type: 'live',
        action: 'start',
        sid: 'abcdef0123456789',
        params: { fps: 60, height: 144, bitrate: 100_000, keyframeSeconds: 10, bytesPerSecond: LIVE_DEFAULT_BPS },
      });
      s.ctrl.handleLive({ action: 'key', sid: 'abcdef0123456789' });
      s.ctrl.handleLive({ action: 'stop', sid: 'abcdef0123456789' });
      expect(s.sent.slice(1)).toEqual([
        { type: 'live', action: 'key', sid: 'abcdef0123456789' },
        { type: 'live', action: 'stop', sid: 'abcdef0123456789' },
      ]);
    });

    it('rejects malformed live messages and key for an unknown session', () => {
      s.ctrl.handleLive(null);
      s.ctrl.handleLive({ action: 'explode', sid: 'abc' });
      s.ctrl.handleLive({ action: 'start', sid: 'bad sid!', params: {} });
      s.ctrl.handleLive({ action: 'start', sid: 'abc' }); // no params
      s.ctrl.handleLive({ action: 'key', sid: 'unknown' });
      expect(s.sent).toHaveLength(0);
      expect(parseLiveMessage({ action: 'stop', sid: 'abc' })).toEqual({ msg: { type: 'live', action: 'stop', sid: 'abc' }, bps: null });
    });

    it('small frames go through a plain event, bigger ones latent with the session rate', () => {
      s.ctrl.handleLive(start);
      s.ctrl.onLive(frame({ data: 'A'.repeat(12_000) }));
      s.ctrl.onLive(frame({ seq: 1, key: false, data: 'A'.repeat(12_001) }));
      expect(s.frames.map(([f, bps]) => [f.seq, bps])).toEqual([[0, 100_000], [1, 100_000]]); // never a normal event
    });

    it('a quality change with new rates moves the latent rate and reaches the NUI; without rates it stays', () => {
      s.ctrl.handleLive(start);
      const big = (seq: number) => s.ctrl.onLive(frame({ seq, data: 'A'.repeat(20_000) }));
      s.ctrl.handleLive({ action: 'params', sid: start.sid, params: { fps: 30 } });
      big(0);
      s.ctrl.handleLive({ action: 'params', sid: start.sid, params: { height: 1080, fps: 30, bitrate: 4_000_000, bytesPerSecond: 1_165_084 } });
      big(1);
      expect(s.frames.map((f) => f[1])).toEqual([100_000, 1_165_084]);
      expect((s.sent[s.sent.length - 1] as unknown as { patch: unknown }).patch).toEqual({ height: 1080, fps: 30, bitrate: 4_000_000 });
    });

    it('uses 262144 when the start params carry no rate', () => {
      s.ctrl.handleLive({ ...start, params: { fps: 15, height: 480, bitrate: 900_000, keyframeSeconds: 2 } });
      s.ctrl.onLive(frame({ data: 'A'.repeat(20_000) }));
      expect(s.frames[0]![1]).toBe(262_144);
    });

    it('drops frames of other sessions, before start, after stop, and malformed ones', () => {
      s.ctrl.onLive(frame());
      s.ctrl.handleLive(start);
      s.ctrl.onLive(frame({ sid: 'other' }));
      s.ctrl.onLive(frame({ data: '' }));
      s.ctrl.onLive(frame({ seq: -1 }));
      s.ctrl.onLive(frame({ seq: 1.5 }));
      s.ctrl.onLive(frame({ key: 'yes' as never }));
      s.ctrl.onLive(null as never);
      expect(s.frames).toHaveLength(0);
      s.ctrl.onLive(frame());
      expect(s.frames).toHaveLength(1);
      s.ctrl.handleLive({ action: 'stop', sid: 'abcdef0123456789' });
      s.ctrl.onLive(frame({ seq: 2 }));
      expect(s.frames).toHaveLength(1);
    });

    it('only the live fields are forwarded', () => {
      s.ctrl.handleLive(start);
      s.ctrl.onLive({ ...frame(), evil: 'x' } as LiveFrame);
      expect(Object.keys(s.frames[0]![0]).sort()).toEqual(['codec', 'data', 'height', 'key', 'seq', 'sid', 'ts', 'width']);
    });
  });

  describe('live view v2 (9.10)', () => {
    const SID = 'abcdef0123456789';
    const startMsg = { action: 'start', sid: SID, params: { fps: 15, height: 480, bitrate: 900_000, keyframeSeconds: 2, bytesPerSecond: 100_000 } };
    const offer = { t: 'offer', sdp: 'v=0' };

    it('start keeps relay:false (RTC-only session) and clamps to the larger live caps', () => {
      s.ctrl.handleLive({ ...startMsg, relay: false, params: { ...startMsg.params, fps: 60, height: 1080 } });
      expect(s.sent[0]).toMatchObject({ type: 'live', action: 'start', relay: false, params: { fps: 60, height: 1080 } });
      s.ctrl.handleLive(startMsg);
      expect((s.sent[1] as { relay?: boolean }).relay).toBeUndefined();
    });

    it('params: forwards a clamped patch for the active session', () => {
      s.ctrl.handleLive(startMsg);
      s.ctrl.handleLive({ action: 'params', sid: SID, params: { height: 5000, fps: 0 } });
      s.ctrl.handleLive({ action: 'params', sid: SID, params: { height: 360 } });
      expect(s.sent.slice(1)).toEqual([
        { type: 'live', action: 'params', sid: SID, patch: { height: 1080, fps: 1 } },
        { type: 'live', action: 'params', sid: SID, patch: { height: 360 } },
      ]);
    });

    it('params: rejects empty or mistyped patches and unknown sessions', () => {
      s.ctrl.handleLive(startMsg);
      for (const bad of [{}, { height: 'tall' }, { fps: NaN }, null, 'x']) s.ctrl.handleLive({ action: 'params', sid: SID, params: bad });
      s.ctrl.handleLive({ action: 'params', sid: 'otheroo', params: { height: 360 } });
      expect(s.sent).toHaveLength(1);
    });

    it('bitrate: clamped and only for the active session', () => {
      s.ctrl.handleLive(startMsg);
      s.ctrl.handleLive({ action: 'bitrate', sid: SID, bitrate: 450_000 });
      s.ctrl.handleLive({ action: 'bitrate', sid: SID, bitrate: 5 });
      s.ctrl.handleLive({ action: 'bitrate', sid: SID, bitrate: 1e12 });
      s.ctrl.handleLive({ action: 'bitrate', sid: SID, bitrate: 'fast' });
      s.ctrl.handleLive({ action: 'bitrate', sid: 'otheroo', bitrate: 450_000 });
      expect(s.sent.slice(1).map((m) => (m as { bitrate: number }).bitrate)).toEqual([450_000, 20_000, 8_000_000]);
    });

    it('encoder on/off needs a boolean', () => {
      s.ctrl.handleLive(startMsg);
      s.ctrl.handleLive({ action: 'encoder', sid: SID, on: false });
      s.ctrl.handleLive({ action: 'encoder', sid: SID, on: 'yes' });
      s.ctrl.handleLive({ action: 'encoder', sid: SID });
      expect(s.sent.slice(1)).toEqual([{ type: 'live', action: 'encoder', sid: SID, on: false }]);
    });

    it('rtcWatch: validated watcher id, ICE servers and policy', () => {
      s.ctrl.handleLive(startMsg);
      s.ctrl.handleLive({
        action: 'rtcWatch',
        sid: SID,
        watcher: 20,
        iceServers: [{ urls: 'stun:a.example.com' }, { urls: 'http://evil' }, { urls: 'turn:t.example.com', username: 'u' }],
        policy: 'relay',
      });
      s.ctrl.handleLive({ action: 'rtcWatch', sid: SID, watcher: '21', policy: 'weird' });
      s.ctrl.handleLive({ action: 'rtcWatch', sid: SID, watcher: 'x1' });
      s.ctrl.handleLive({ action: 'rtcWatch', sid: SID });
      s.ctrl.handleLive({ action: 'rtcWatch', sid: 'otheroo', watcher: '22' });
      expect(s.sent.slice(1)).toEqual([
        { type: 'live', action: 'rtcWatch', sid: SID, watcher: '20', iceServers: [{ urls: 'stun:a.example.com' }], policy: 'relay' },
        { type: 'live', action: 'rtcWatch', sid: SID, watcher: '21', iceServers: [], policy: 'all' },
      ]);
    });

    it('stop still goes through once and the new actions are refused afterwards', () => {
      s.ctrl.handleLive(startMsg);
      s.ctrl.handleLive({ action: 'stop', sid: SID });
      s.ctrl.handleLive({ action: 'params', sid: SID, params: { height: 360 } });
      expect(s.sent.map((m) => (m as { action: string }).action)).toEqual(['start', 'stop']);
    });

    it('handleRtc: signaling from a watching admin reaches the NUI for the active session only', () => {
      s.ctrl.handleRtc(SID, '20', { t: 'answer', sdp: 'v=0' });
      expect(s.sent).toHaveLength(0); // no session yet
      s.ctrl.handleLive(startMsg);
      s.ctrl.handleRtc(SID, '20', { t: 'answer', sdp: 'v=0', evil: 1 });
      s.ctrl.handleRtc(SID, 20, { t: 'ice', candidate: { candidate: 'c' } });
      s.ctrl.handleRtc(SID, '20', { t: 'bye' });
      expect(s.sent.slice(1)).toEqual([
        { type: 'rtc', sid: SID, peer: '20', msg: { t: 'answer', sdp: 'v=0' } },
        { type: 'rtc', sid: SID, peer: '20', msg: { t: 'ice', candidate: { candidate: 'c' } } },
        { type: 'rtc', sid: SID, peer: '20', msg: { t: 'bye' } },
      ]);
    });

    it('handleRtc drops other sessions, bad peers and messages a watcher may not send', () => {
      s.ctrl.handleLive(startMsg);
      s.ctrl.handleRtc('otheroo', '20', { t: 'bye' });
      s.ctrl.handleRtc(SID, 'twenty', { t: 'bye' });
      s.ctrl.handleRtc(SID, '20', offer); // only the player makes offers
      s.ctrl.handleRtc(SID, '20', { t: 'nope' });
      s.ctrl.handleRtc(SID, '20', null);
      s.ctrl.handleRtc(5, '20', { t: 'bye' });
      expect(s.sent).toHaveLength(1);
    });

    it('onRtcOut: forwards a rebuilt message to the server, from the player and the panel alike', () => {
      s.ctrl.onRtcOut({ sid: SID, peer: '20', msg: { ...offer, evil: 1 }, role: 'player' });
      s.ctrl.onRtcOut({ sid: 'panelsid', peer: 10, msg: { t: 'answer', sdp: 'v=0' }, role: 'watcher' });
      s.ctrl.onRtcOut({ sid: 'panelsid', peer: '10', msg: { t: 'fallback' }, role: 'watcher' });
      expect(s.rtcOut).toEqual([
        [SID, '20', { t: 'offer', sdp: 'v=0' }, 'player'],
        ['panelsid', '10', { t: 'answer', sdp: 'v=0' }, 'watcher'],
        ['panelsid', '10', { t: 'fallback' }, 'watcher'],
      ]);
    });

    it('onRtcOut drops malformed input', () => {
      for (const bad of [null, 'x', {}, { sid: 'bad sid!', peer: '1', msg: { t: 'bye' } }, { sid: SID, peer: 'x', msg: { t: 'bye' } }, { sid: SID, peer: '1', msg: { t: 'nope' } }, { sid: SID, peer: '1', msg: { t: 'offer' } }, { sid: SID, peer: '1' }]) {
        s.ctrl.onRtcOut(bad && typeof bad === 'object' ? { role: 'player', ...bad } : bad);
      }
      s.ctrl.onRtcOut({ sid: SID, peer: '1', msg: { t: 'bye' } }); // no role
      s.ctrl.onRtcOut({ sid: SID, peer: '1', msg: { t: 'answer', sdp: 'v=0' }, role: 'player' }); // wrong direction
      expect(s.rtcOut).toEqual([]);
    });
  });

  describe('fxshot:stop (9.10.4)', () => {
    const raw = (kind: string, id = 'srv9') => ({
      id,
      kind,
      opts: kind === 'video' ? { duration: 30 } : { encoding: 'png', quality: 1, hud: true },
      upload: { mode: 'auto', path: PATH, token: TOKEN, chunkBytes: 819200, latentBps: 1048576, maxBytes: 15728640, stream: kind === 'video' },
    });

    it('ends the named server clip early through the NUI stop path', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(raw('video'));
      const id = (s.sent[0] as { id: string }).id;
      s.ctrl.onGrabbed({ id });
      expect(s.ctrl.handleStop({ id: 'srv9' })).toBe(true);
      expect(s.sent[1]).toEqual({ type: 'stop', id });
      // the capture is still running: the NUI finishes the recording and reports the result as usual
      expect(s.ctrl.isBusy()).toBe(true);
    });

    it('a stop before the recording runs is kept until just after the first frame', () => {
      s.ctrl.handleServerRequest(raw('video'));
      expect(s.ctrl.handleStop({ id: 'srv9' })).toBe(true); // the NUI is not even ready
      s.ctrl.onReady(undefined);
      const id = (s.sent[0] as { id: string }).id;
      expect(s.sent).toHaveLength(1);
      s.ctrl.onGrabbed({ id });
      expect(s.sent).toHaveLength(1);
      s.advance(EARLY_STOP_MS);
      expect(s.sent[1]).toEqual({ type: 'stop', id });
    });

    it('ignores another request id, an image request and garbage', () => {
      s.ctrl.onReady(undefined);
      s.ctrl.handleServerRequest(raw('video'));
      expect(s.ctrl.handleStop({ id: 'other' })).toBe(false);
      expect(s.ctrl.handleStop({})).toBe(false);
      expect(s.ctrl.handleStop(null)).toBe(false);
      expect(s.ctrl.handleStop({ id: 5 })).toBe(false);
      expect(s.sent).toHaveLength(1);
      const t = setup();
      t.ctrl.onReady(undefined);
      t.ctrl.handleServerRequest(raw('image'));
      expect(t.ctrl.handleStop({ id: 'srv9' })).toBe(false);
    });

    it('parseServerRequest keeps a usable request id only', () => {
      expect(parseServerRequest(raw('image', 'abc123'))).toMatchObject({ ok: true, req: { id: 'abc123' } });
      const bad = parseServerRequest(raw('image', 'not valid!'));
      expect(bad.ok && bad.req.id).toBeUndefined();
    });

    it('does nothing without a running capture', () => {
      expect(s.ctrl.handleStop({ id: 'srv9' })).toBe(false);
    });
  });
});

describe('uploads on a server that limits latent events', () => {
  const SID = 'abcdef0123456789';
  const req = (over: Record<string, unknown> = {}) => ({
    id: 'srv1', kind: 'video', opts: { duration: 10 },
    upload: { mode: 'auto', path: PATH, token: TOKEN, chunkBytes: 65536, latentBps: 245640, fragmentsPerSecond: 120, maxBytes: 52428800, stream: true, ...over },
  });
  const live = { action: 'start', sid: SID, params: { fps: 15, height: 480, bitrate: 900_000, keyframeSeconds: 2, bytesPerSecond: 245640, fragmentsPerSecond: 120 } };
  const budgets = (s: ReturnType<typeof setup>) => s.sent.filter((m) => (m as { action?: string }).action === 'budget').map((m) => (m as { fragmentsPerSecond?: number }).fragmentsPerSecond);
  const piece = (id: string, seq: number) => ({ id, token: TOKEN, seq, offset: seq * 65536, data: 'A'.repeat(87_384) }); // 43 fragments

  it('sends one piece at a time and gives the live relay the other half until the queue is empty', () => {
    const s = setup();
    s.ctrl.onReady(undefined);
    s.ctrl.handleLive(live);
    s.ctrl.handleServerRequest(req());
    expect(budgets(s)).toEqual([60]);
    const cap = s.sent.find((m) => m.type === 'capture') as { id: string; deliver: { latentBps: number } };
    expect(cap.deliver.latentBps).toBe(184230); // raw bytes, for the bitrate cap
    for (let i = 0; i < 3; i++) s.ctrl.onSPiece(piece(cap.id, i));
    expect(s.spieces).toHaveLength(1);
    expect(s.spieces[0]![0]).toBe(60 * 2047);
    s.ctrl.onResult({ id: cap.id, ok: true });
    s.advance(720);
    expect(s.spieces).toHaveLength(2);
    s.advance(720);
    expect(budgets(s)).toEqual([60]); // the last piece is still on its way
    s.advance(720);
    expect(s.spieces).toHaveLength(3);
    expect(budgets(s)).toEqual([60, 120]);
  });

  it('a live view that starts during an upload gets half; without a relay nothing is shared', () => {
    const s = setup();
    s.ctrl.onReady(undefined);
    s.ctrl.handleServerRequest(req());
    s.ctrl.handleLive({ ...live, relay: false });
    expect(budgets(s)).toEqual([]);
    s.ctrl.handleLive({ action: 'encoder', sid: SID, on: true });
    expect(budgets(s)).toEqual([60]);
  });

  it('a failed request drops the pieces that were not sent', () => {
    const s = setup();
    s.ctrl.onReady(undefined);
    s.ctrl.handleServerRequest(req());
    const id = (s.sent[0] as { id: string }).id;
    for (let i = 0; i < 3; i++) s.ctrl.onSPiece(piece(id, i));
    s.ctrl.onResult({ id, ok: false, error: 'capture_failed' });
    for (let i = 0; i < 5; i++) s.advance(1000);
    expect(s.spieces).toHaveLength(1);
  });
});
