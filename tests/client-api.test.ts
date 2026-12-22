import { describe, it, expect } from 'vitest';
import { createApi, shouldAliasCompat } from '../src/client/api';
import { CaptureController } from '../src/client/controller';
import type { ControllerDeps } from '../src/client/controller';
import type { NuiCaptureMessage, NuiMessage } from '../src/shared/protocol';

function setup() {
  const sent: NuiMessage[] = [];
  const warns: string[] = [];
  let n = 0;
  const deps: ControllerDeps = {
    setTimeout: () => 0,
    clearTimeout: () => {},
    sendNui: (m) => void sent.push(m),
    startHudHide: () => {},
    stopHudHide: () => {},
    waitFrames: (_n, cb) => cb(),
    screen: () => ({ width: 2560, height: 1440 }),
    serverEndpoint: () => 'h:1',
    forwardChunk: () => {},
    forwardSPiece: () => {},
    forwardLiveFrame: () => {},
    forwardRtc: () => {},
    forwardSEnd: () => {},
    failServer: () => {},
    genId: () => 'i' + ++n,
    warn: (m) => void warns.push(m),
  };
  const ctrl = new CaptureController(deps);
  ctrl.onReady(undefined);
  const api = createApi(ctrl, (m) => warns.push(m));
  const last = () => sent[sent.length - 1] as NuiCaptureMessage;
  return { api, ctrl, sent, warns, last };
}

const meta = { width: 100, height: 50, mime: 'image/png', bytes: 321, blank: false, placeholder: false, hash: 'ab' };

describe('shouldAliasCompat', () => {
  it('skips when we are screenshot-basic or it is running', () => {
    expect(shouldAliasCompat('fxshot', 'missing')).toBe(true);
    expect(shouldAliasCompat('fxshot', 'stopped')).toBe(true);
    expect(shouldAliasCompat('fxshot', 'started')).toBe(false);
    expect(shouldAliasCompat('screenshot-basic', 'missing')).toBe(false);
  });
});

describe('compat exports (screenshot-basic semantics)', () => {
  it('requestScreenshot(cb) defaults to jpg 0.92 full resolution and returns the data URI', () => {
    const s = setup();
    const got: unknown[] = [];
    s.api.requestScreenshot((d: string) => got.push(d));
    expect(s.last()).toMatchObject({ kind: 'image', opts: { encoding: 'jpg', quality: 0.92, hud: true }, deliver: { mode: 'callback' } });
    expect((s.last().opts as unknown as Record<string, unknown>).width).toBeUndefined();
    s.ctrl.onResult({ id: s.last().id, ok: true, data: 'data:image/jpeg;base64,QQ==', meta });
    expect(got).toEqual(['data:image/jpeg;base64,QQ==']);
  });

  it('requestScreenshot(options, cb) honours encoding and quality', () => {
    const s = setup();
    s.api.requestScreenshot({ encoding: 'webp', quality: 0.5 }, () => {});
    expect(s.last().opts).toMatchObject({ encoding: 'webp', quality: 0.5 });
  });

  it('busy: callback still fires with an empty string and a warning is printed', () => {
    const s = setup();
    const got: unknown[] = [];
    s.api.requestScreenshot(() => {});
    s.api.requestScreenshot((d: string) => got.push(d));
    expect(got).toEqual(['']);
    expect(s.warns.some((w) => w.includes('already running'))).toBe(true);
  });

  it('failure still calls back with an empty string', () => {
    const s = setup();
    const got: unknown[] = [];
    s.api.requestScreenshot((d: string) => got.push(d));
    s.ctrl.onResult({ id: s.last().id, ok: false, error: 'capture_unavailable' });
    expect(got).toEqual(['']);
    expect(s.warns.join()).toContain('capture_unavailable');
  });

  it('a throwing or missing callback never breaks the controller', () => {
    const s = setup();
    s.api.requestScreenshot(() => {
      throw new Error('boom');
    });
    s.ctrl.onResult({ id: s.last().id, ok: true, data: 'x' });
    expect(s.ctrl.isBusy()).toBe(false);
    s.api.requestScreenshot(undefined as never);
    s.ctrl.onResult({ id: s.last().id, ok: true, data: 'x' });
    expect(s.ctrl.isBusy()).toBe(false);
  });

  it('requestScreenshotUpload sends url/field/headers and returns response text', () => {
    const s = setup();
    const got: unknown[] = [];
    s.api.requestScreenshotUpload('https://x.test/up', 'files[]', { headers: { Authorization: 'k', Bad: 5 }, encoding: 'png' }, (t: string) => got.push(t));
    expect(s.last().deliver).toEqual({ mode: 'url', url: 'https://x.test/up', field: 'files[]', headers: { Authorization: 'k' } });
    expect(s.last().opts).toMatchObject({ encoding: 'png' });
    s.ctrl.onResult({ id: s.last().id, ok: true, response: '{"ok":1}', meta });
    expect(got).toEqual(['{"ok":1}']);
  });

  it('requestScreenshotUpload(url, field, cb) shifts the callback', () => {
    const s = setup();
    const got: unknown[] = [];
    s.api.requestScreenshotUpload('https://x.test/up', 'f', (t: string) => got.push(t));
    expect(s.last().opts).toMatchObject({ encoding: 'jpg' });
    expect(s.last().deliver).toMatchObject({ mode: 'url', headers: {} });
    s.ctrl.onResult({ id: s.last().id, ok: false, error: 'upload_failed' });
    expect(got).toEqual(['']);
  });
});

describe('new API', () => {
  it('screenshot(options, cb(err, result))', () => {
    const s = setup();
    const got: unknown[][] = [];
    s.api.screenshot({ maxWidth: 800, hud: false, encoding: 'png' }, (...a: unknown[]) => got.push(a));
    expect(s.last().opts).toMatchObject({ maxWidth: 800, hud: false, encoding: 'png' });
    s.ctrl.onResult({ id: s.last().id, ok: true, data: 'D', meta });
    expect(got[0]![0]).toBeNull();
    expect(got[0]![1]).toMatchObject({ data: 'D', bytes: 321, width: 100, height: 50, mime: 'image/png' });
  });

  it('screenshot(cb) and busy error code', () => {
    const s = setup();
    const got: unknown[][] = [];
    s.api.screenshot((...a: unknown[]) => got.push(a));
    s.api.screenshot({}, (...a: unknown[]) => got.push(a));
    expect(got).toEqual([['busy', null]]);
  });

  it('screenshot with options.url uploads', () => {
    const s = setup();
    s.api.screenshot({ url: 'https://u.test', field: 'img' }, () => {});
    expect(s.last().deliver).toMatchObject({ mode: 'url', url: 'https://u.test', field: 'img' });
  });

  it('clip normalises with client limits', () => {
    const s = setup();
    s.api.clip({ duration: 500, fps: 60, height: 4000 }, () => {});
    expect(s.last()).toMatchObject({ kind: 'video', opts: { duration: 30, fps: 60, height: 1080 } });
  });

  it('start/stop recording delivers to both callbacks', () => {
    const s = setup();
    const a: unknown[][] = [];
    const b: unknown[][] = [];
    const id = s.api.startRecording({ duration: 20 }, (...x: unknown[]) => a.push(x));
    expect(id).toBe(s.last().id);
    expect(s.api.startRecording({})).toBe(false);
    expect(s.api.stopRecording((...x: unknown[]) => b.push(x))).toBe(true);
    expect(s.sent[s.sent.length - 1]).toEqual({ type: 'stop', id });
    s.ctrl.onResult({ id: id as string, ok: true, data: 'V', meta: { ...meta, mime: 'video/webm', durationMs: 4000, truncated: true } });
    expect(a[0]![0]).toBeNull();
    expect(b[0]![1]).toMatchObject({ mime: 'video/webm', durationMs: 4000, truncated: true });
  });

  it('stopRecording without a recording', () => {
    const s = setup();
    const got: unknown[][] = [];
    expect(s.api.stopRecording((...x: unknown[]) => got.push(x))).toBe(false);
    expect(got).toEqual([['bad_request', null]]);
  });

  it('getCapabilities is null until ready arrives', () => {
    const s = setup();
    expect(s.api.getCapabilities()).toBeNull();
    s.ctrl.onReady({ webgl2: true, bindPath: 'new', imageMimes: ['image/png'], videoMimes: [], cef: 'c', webcodecs: true, liveCodecs: [] });
    expect(s.api.getCapabilities()?.bindPath).toBe('new');
  });
});
