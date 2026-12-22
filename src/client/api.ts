// Export implementations (compat + new API) on top of CaptureController. Pure: no FiveM globals.
import type { AnyCallback } from '../shared/compat';
import { shiftScreenshotArgs, shiftUploadArgs } from '../shared/compat';
import type { ErrorCode } from '../shared/errors';
import { applyImageDefaults, DEFAULT_QUALITY, normalizeImageOptions, normalizeVideoOptions } from '../shared/options';
import type { ImageOptions, VideoOptions } from '../shared/options';
import type { CaptureKind, Deliver } from '../shared/protocol';
import { CLIENT_LIMITS } from './controller';
import type { CaptureController, ClientResult, StartOutcome } from './controller';

export interface CaptureResult {
  data?: string;
  response?: string;
  bytes: number;
  width: number;
  height: number;
  mime: string;
  blank: boolean;
  placeholder: boolean;
  hash: string;
  durationMs?: number;
  truncated?: boolean;
}

export type ResultCallback = (err: ErrorCode | null, result: CaptureResult | null) => void;

/** Whether to register `__cfx_export_screenshot-basic_*` handlers. */
export function shouldAliasCompat(ownName: string, screenshotBasicState: string): boolean {
  if (ownName === 'screenshot-basic') return false;
  return screenshotBasicState !== 'started';
}

function safeCall(cb: unknown, warn: (m: string) => void, ...args: unknown[]): void {
  if (typeof cb !== 'function') return;
  try {
    (cb as AnyCallback)(...args);
  } catch (e) {
    warn('callback error: ' + String(e));
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toCaptureResult(r: ClientResult): CaptureResult {
  const m = r.meta;
  return {
    data: r.data,
    response: r.response,
    bytes: m?.bytes ?? 0,
    width: m?.width ?? 0,
    height: m?.height ?? 0,
    mime: m?.mime ?? '',
    blank: m?.blank ?? false,
    placeholder: m?.placeholder ?? false,
    hash: m?.hash ?? '',
    durationMs: m?.durationMs,
    truncated: m?.truncated,
  };
}

export function createApi(ctrl: CaptureController, warn: (msg: string) => void) {
  function legacyFail(name: string, out: Extract<StartOutcome, { ok: false }>, cb: unknown): void {
    warn(`${name}: ${out.error === 'busy' ? 'another capture is already running' : out.error}`);
    safeCall(cb, warn, '');
  }

  function runLegacy(name: string, kind: CaptureKind, opts: ImageOptions, deliver: Deliver, cb: unknown): void {
    const out = ctrl.start({
      kind,
      opts,
      deliver,
      onDone: (r) => {
        if (r.ok) safeCall(cb, warn, deliver.mode === 'callback' ? r.data ?? '' : r.response ?? '');
        else {
          warn(`${name} failed: ${r.error}`);
          safeCall(cb, warn, '');
        }
      },
    });
    if (!out.ok) legacyFail(name, out, cb);
  }

  /** screenshot-basic requestScreenshot(options?, cb(dataUri)). */
  function requestScreenshot(options?: unknown, cb?: unknown): void {
    const a = shiftScreenshotArgs(options, cb);
    runLegacy('requestScreenshot', 'image', normalizeImageOptions(a.options), { mode: 'callback' }, a.cb);
  }

  /** screenshot-basic requestScreenshotUpload(url, field, options?, cb(responseText)). */
  function requestScreenshotUpload(url: string, field: string, options?: unknown, cb?: unknown): void {
    const a = shiftUploadArgs(url, field, options, cb);
    const opts = normalizeImageOptions(a.options);
    runLegacy(
      'requestScreenshotUpload',
      'image',
      opts,
      { mode: 'url', url: String(a.url), field: String(a.field), headers: opts.headers ?? {} },
      a.cb,
    );
  }

  /** Sanitised `headers` option (string values only), shared with the image options normaliser. */
  function headersOf(o: Record<string, unknown>): Record<string, string> | undefined {
    return normalizeImageOptions({ headers: o.headers }).headers;
  }

  function newDeliver(options: Record<string, unknown>, headers: Record<string, string> | undefined): Deliver {
    if (typeof options.url === 'string' && options.url !== '') {
      return {
        mode: 'url',
        url: options.url,
        field: typeof options.field === 'string' && options.field ? options.field : 'file',
        headers: headers ?? {},
      };
    }
    return { mode: 'callback' };
  }

  function runNew(kind: CaptureKind, opts: ImageOptions | VideoOptions, deliver: Deliver, cb: unknown, recording = false): StartOutcome {
    const out = ctrl.start({
      kind,
      opts,
      deliver,
      recording,
      onDone: (r) => {
        if (r.ok) safeCall(cb, warn, null, toCaptureResult(r));
        else safeCall(cb, warn, r.error ?? 'capture_failed', r.meta ? toCaptureResult(r) : null);
      },
    });
    if (!out.ok) safeCall(cb, warn, out.error, null);
    return out;
  }

  /** screenshot(options, cb(err, result)) */
  function screenshot(options?: unknown, cb?: unknown): void {
    if (typeof options === 'function') {
      cb = options;
      options = {};
    }
    const o = isRecord(options) ? options : {};
    const opts = normalizeImageOptions(applyImageDefaults(o, { encoding: 'jpg', quality: DEFAULT_QUALITY }));
    runNew('image', opts, newDeliver(o, opts.headers), cb);
  }

  /** clip(options, cb(err, result)): fixed-length recording. */
  function clip(options?: unknown, cb?: unknown): void {
    if (typeof options === 'function') {
      cb = options;
      options = {};
    }
    const o = isRecord(options) ? options : {};
    const opts = normalizeVideoOptions(o, CLIENT_LIMITS);
    runNew('video', opts, newDeliver(o, headersOf(o)), cb);
  }

  let recordingCb: unknown = null;

  /** startRecording(options, cb?) -> id | false. The result goes to `cb` and/or the `stopRecording` callback. */
  function startRecording(options?: unknown, cb?: unknown): string | false {
    const o = isRecord(options) ? options : {};
    const opts = normalizeVideoOptions(o, CLIENT_LIMITS);
    recordingCb = null;
    const out = ctrl.start({
      kind: 'video',
      opts,
      deliver: newDeliver(o, headersOf(o)),
      recording: true,
      onDone: (r) => {
        const stopCb = recordingCb;
        recordingCb = null;
        const args: unknown[] = r.ok ? [null, toCaptureResult(r)] : [r.error ?? 'capture_failed', null];
        safeCall(cb, warn, ...args);
        safeCall(stopCb, warn, ...args);
      },
    });
    if (!out.ok) {
      warn('startRecording: ' + out.error);
      return false;
    }
    return out.id;
  }

  /** stopRecording(cb?) -> boolean. */
  function stopRecording(cb?: unknown): boolean {
    if (!ctrl.isRecording()) {
      safeCall(cb, warn, 'bad_request', null);
      return false;
    }
    recordingCb = cb ?? null;
    return ctrl.stop();
  }

  function getCapabilities() {
    return ctrl.caps;
  }

  return { requestScreenshot, requestScreenshotUpload, screenshot, clip, startRecording, stopRecording, getCapabilities };
}

export type FxshotApi = ReturnType<typeof createApi>;
