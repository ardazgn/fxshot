// Image and video capture pipelines. GLUE CODE (WebGL, MediaRecorder): thin on purpose, logic lives in
// src/shared and the pure ui helpers.
import { chooseVideoBitrate, defaultBitrate } from '../shared/bitrate';
import { analyzeSample } from '../shared/frame';
import { computeOutput } from '../shared/geometry';
import { DEFAULT_VIDEO_QUALITY, encodingToMime, MAX_BITRATE, videoQualityFactor } from '../shared/options';
import type { ImageOptions, ReplayOptions, VideoOptions } from '../shared/options';
import type { CaptureMeta, NuiCaptureMessage, NuiResultBody, NuiSendBody, NuiSPieceBody } from '../shared/protocol';
import { alphaBounds, cropUv } from '../shared/alpha';
import { muxWebm } from '../shared/webmmux';
import { deliverBlob } from './deliver';
import type { DeliverContext } from './deliver';
import type { DrawFx, GameView } from './gameview';
import { pickVideoMime, resolveImageMime } from './mime';
import type { ReplayRecorder } from './replay';
import { thumbBase64, thumbCanvas } from './thumb';
import { frameIntervalMs, nextFrame } from './timing';
import { patchWebmDuration } from '../shared/webm';
import { LATENT_MAX_CHUNK, latentChunkBytes, planChunks, toBase64 } from './upload';

export interface CaptureEnv {
  view(): GameView | null;
  imageMimes(): string[];
  /** called as soon as the first frame has been drawn */
  grabbed(id: string): void;
  cx(id: string): DeliverContext;
  /** lets the message handler end a recording early */
  setStopper(fn: (() => void) | null): void;
  /** the 9.3 replay buffer */
  replay(): ReplayRecorder;
}

const fail = (id: string, error: NuiResultBody['error'], meta?: CaptureMeta): NuiResultBody => ({ id, ok: false, error, meta });

function toBlob(canvas: HTMLCanvasElement, mime: string, quality: number | undefined): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), mime, quality));
}

let warnedSize = false;
/** The game-view texture size when the GPU reports it, else the screen size the client sent. */
function sourceSize(view: GameView, msg: NuiCaptureMessage): { w: number; h: number } {
  const t = view.textureSize();
  if (!t) return { w: msg.screen.width, h: msg.screen.height };
  if (!warnedSize && (t.width !== msg.screen.width || t.height !== msg.screen.height)) {
    warnedSize = true;
    console.warn(`[fxshot] game view is ${t.width}x${t.height}, screen reports ${msg.screen.width}x${msg.screen.height}; using the game view size`);
  }
  return { w: t.width, h: t.height };
}

export async function captureImage(msg: NuiCaptureMessage, env: CaptureEnv): Promise<NuiResultBody> {
  const opts = msg.opts as ImageOptions;
  const view = env.view();
  if (!view) return fail(msg.id, 'capture_unavailable');
  if (!(await view.prepare())) return fail(msg.id, 'capture_unavailable');

  const g = computeOutput(sourceSize(view, msg), opts);
  view.resize(g.width, g.height);
  const a = analyzeSample(view.sample(g.uv));
  const base = { width: g.width, height: g.height, mime: '', bytes: 0, blank: a.blank, placeholder: a.placeholder, hash: a.hash };
  if (a.placeholder) return fail(msg.id, 'capture_unavailable', base);

  // 9.5: with a chroma key and `trim`, find the opaque bounding box first and redraw only that part of the view.
  let uv = g.uv;
  let w = g.width;
  let h = g.height;
  if (opts.chromaKey && opts.trim) {
    view.draw(uv, g.taps, { key: opts.chromaKey });
    const b = alphaBounds(view.readRgba(), w, h);
    if (b && (b.w < w || b.h < h)) {
      uv = cropUv(uv, b, w, h);
      w = b.w;
      h = b.h;
      view.resize(w, h);
    }
  }
  const fx: DrawFx = { key: opts.chromaKey, watermark: opts.watermark };
  view.draw(uv, g.taps, fx);
  env.grabbed(msg.id);
  const mime = resolveImageMime(encodingToMime(opts.encoding), env.imageMimes());
  const thumbSrc = msg.deliver.mode === 'server' ? thumbCanvas(view.canvas, w, h) : null;
  const blob = await toBlob(view.canvas, mime, mime === 'image/png' ? undefined : opts.quality);
  if (!blob || blob.size === 0) return fail(msg.id, 'capture_failed', { ...base, width: w, height: h });
  const meta: CaptureMeta = { ...base, width: w, height: h, mime: blob.type || mime, bytes: blob.size };
  const thumb = await thumbBase64(thumbSrc);
  if (thumb) meta.thumb = thumb;
  return deliverBlob(blob, meta, msg.deliver, env.cx(msg.id));
}

const WEBM_HEAD_BYTES = 16384;

export async function captureVideo(msg: NuiCaptureMessage, env: CaptureEnv): Promise<NuiResultBody> {
  const opts = msg.opts as VideoOptions;
  const view = env.view();
  if (!view) return fail(msg.id, 'capture_unavailable');
  if (typeof MediaRecorder === 'undefined') return fail(msg.id, 'unsupported');
  const mime = pickVideoMime((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) return fail(msg.id, 'unsupported');
  if (!(await view.prepare())) return fail(msg.id, 'capture_unavailable');

  const g = computeOutput(sourceSize(view, msg), { width: opts.width, height: opts.height, evenDims: true });
  view.resize(g.width, g.height);
  const a = analyzeSample(view.sample(g.uv));
  const meta0 = { width: g.width, height: g.height, mime: 'video/webm', bytes: 0, blank: a.blank, placeholder: a.placeholder, hash: a.hash };
  if (a.placeholder) return fail(msg.id, 'capture_unavailable', meta0);

  const fps = Math.max(1, opts.fps);
  // Explicit bitrate wins; otherwise a sensible quality bitrate, lowered if the size budget needs it.
  // quality 'high' (0.75) = 0.3 bpp; 'max' may go up to MAX_BITRATE. maxBytes still caps it below.
  const quality = defaultBitrate(g.width, g.height, fps, { max: MAX_BITRATE }, videoQualityFactor(opts.quality ?? DEFAULT_VIDEO_QUALITY));
  // DESIGN 4.6: server-delivered clips stream piece by piece while recording instead of being buffered.
  const streaming = msg.deliver.mode === 'server' && msg.deliver.stream === true;
  const bitrate = chooseVideoBitrate({
    explicit: opts.bitrate,
    quality,
    maxBytes: opts.maxBytes,
    durationSec: opts.duration,
    latentBps: streaming && msg.deliver.mode === 'server' ? (msg.deliver.latentBps ?? 1_048_576) : undefined,
  });
  const cx = env.cx(msg.id);
  const token = msg.deliver.mode === 'server' ? msg.deliver.token : '';
  const pieceBytes = msg.deliver.mode === 'server' ? latentChunkBytes(msg.deliver.chunkBytes) : LATENT_MAX_CHUNK;
  let seq = 0;
  let streamOffset = 0;
  let sendChain: Promise<void> = Promise.resolve();
  // A lost piece can never complete on the server, so the first failed post fails the whole clip.
  let streamFailed = false;
  const sendPieces = async (blob: Blob) => {
    for (const r of planChunks(blob.size, pieceBytes)) {
      const bytes = new Uint8Array(await blob.slice(r.start, r.end).arrayBuffer());
      // strictly one after another: the NUI->client callback is awaited before the next piece
      await cx.post('fxshot_spiece', { id: msg.id, token, seq: seq++, offset: streamOffset, data: toBase64(bytes) } satisfies NuiSPieceBody);
      streamOffset += bytes.length;
    }
  };
  const canvas = view.canvas;
  let stream: MediaStream | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | null = null;
  const parts: Blob[] = [];
  let bytes = 0;
  let truncated = false;
  let thumbSrc: HTMLCanvasElement | null = null;
  try {
    stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
    let stopping = false;
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => resolve();
    });
    const stopNow = () => {
      if (stopping) return;
      stopping = true;
      if (timer) clearTimeout(timer);
      if (stopTimer) clearTimeout(stopTimer);
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        /* already stopped */
      }
    };
    recorder.ondataavailable = (e: BlobEvent) => {
      // After truncation every later chunk is dropped: WebM chunks are one continuous stream, so keeping a
      // chunk after a dropped one would corrupt the file.
      if (truncated || !e.data || e.data.size === 0) return;
      if (opts.maxBytes && bytes + e.data.size > opts.maxBytes) {
        truncated = true;
        stopNow();
        return;
      }
      bytes += e.data.size;
      if (streaming) {
        const blob = e.data;
        sendChain = sendChain
          .then(() => (streamFailed ? undefined : sendPieces(blob)))
          .catch((err) => {
            if (!streamFailed) console.warn('[fxshot] stream piece failed', err);
            streamFailed = true;
            stopNow();
          });
      } else {
        parts.push(e.data);
      }
    };
    env.setStopper(stopNow);

    const t0 = performance.now();
    recorder.start(1000);
    const fx: DrawFx = { watermark: opts.watermark };
    const drawFrame = () => {
      view.draw(g.uv, g.taps, fx);
      track?.requestFrame?.();
    };
    drawFrame();
    if (msg.deliver.mode === 'server') thumbSrc = thumbCanvas(view.canvas, g.width, g.height); // first recorded frame
    env.grabbed(msg.id);
    let last = 0;
    const loop = () => {
      if (stopping) return;
      const nf = nextFrame(t0, performance.now(), fps, last);
      timer = setTimeout(() => {
        if (stopping) return;
        drawFrame();
        last = nf.index;
        loop();
      }, nf.delayMs);
    };
    loop();
    stopTimer = setTimeout(stopNow, Math.round(opts.duration * 1000));
    await stopped;
    const durationMs = Math.max(frameIntervalMs(fps), performance.now() - t0);

    if (streaming) {
      await sendChain;
      if (streamFailed) return fail(msg.id, 'upload_failed', meta0);
      if (bytes === 0) return fail(msg.id, 'capture_failed', meta0);
      const meta: CaptureMeta = { ...meta0, bytes, durationMs: Math.round(durationMs), truncated: truncated || undefined };
      const thumb = await thumbBase64(thumbSrc);
      if (thumb) meta.thumb = thumb;
      await cx.post('fxshot_send', {
        id: msg.id,
        token,
        pieces: seq,
        size: bytes,
        mime: 'video/webm',
        meta: { width: meta.width, height: meta.height, durationMs: meta.durationMs!, blank: meta.blank, placeholder: meta.placeholder, hash: meta.hash, truncated: meta.truncated, thumb, codec: /vp8/i.test(mime) ? 'vp8' : /vp9|vp09/i.test(mime) ? 'vp9' : undefined },
      } satisfies NuiSendBody);
      return { id: msg.id, ok: true, response: '', meta };
    }
    let blob = new Blob(parts, { type: 'video/webm' });
    if (blob.size === 0) return fail(msg.id, 'capture_failed', meta0);
    try {
      const head = new Uint8Array(await blob.slice(0, WEBM_HEAD_BYTES).arrayBuffer());
      const patch = patchWebmDuration(head, durationMs);
      if (patch) blob = new Blob([patch.bytes, blob.slice(patch.replaced)], { type: 'video/webm' });
    } catch {
      /* keep the unpatched file */
    }
    const meta: CaptureMeta = { ...meta0, bytes: blob.size, durationMs: Math.round(durationMs), truncated: truncated || undefined };
    const thumb = await thumbBase64(thumbSrc);
    if (thumb) meta.thumb = thumb;
    return await deliverBlob(blob, meta, msg.deliver, cx);
  } catch (e) {
    console.warn('[fxshot] video capture failed', e);
    return fail(msg.id, 'capture_failed', meta0);
  } finally {
    if (timer) clearTimeout(timer);
    if (stopTimer) clearTimeout(stopTimer);
    env.setStopper(null);
    if (stream) for (const t of stream.getTracks()) t.stop();
  }
}

/**
 * 9.3 replay request: slice of the replay buffer (`before` s) plus `after` s of new frames, muxed to WebM and sent
 * through the 4.6 stream path. The replay buffer is separate from the main view, so no `prepare()` here.
 */
export async function captureReplay(msg: NuiCaptureMessage, env: CaptureEnv): Promise<NuiResultBody> {
  const opts = msg.opts as ReplayOptions;
  const d = msg.deliver;
  if (d.mode !== 'server') return fail(msg.id, 'unsupported');
  const replay = env.replay();
  if (!replay.running()) return fail(msg.id, 'replay_off');
  const cx = env.cx(msg.id);
  let stopNow: () => void = () => {};
  const stopped = new Promise<void>((resolve) => {
    stopNow = resolve;
  });
  env.setStopper(stopNow);
  try {
    const after = Math.max(0, Math.min(opts.after, replay.maxAfterSeconds));
    const clip = await replay.collect(opts.before * 1000, after * 1000, stopped);
    if (!clip) return fail(msg.id, 'replay_off');
    const first = clip.chunks[0]!;
    const last = clip.chunks[clip.chunks.length - 1]!;
    const webm = muxWebm({
      codec: clip.family,
      width: clip.width,
      height: clip.height,
      frames: clip.chunks.map((c) => ({ ts: c.ts, key: c.key, data: c.bytes })),
    });
    const durationMs = Math.max(1, Math.round(last.ts - first.ts + (clip.chunks.length > 1 ? (last.ts - first.ts) / (clip.chunks.length - 1) : 33)));
    const a = clip.sample ? analyzeSample(clip.sample) : null;
    if (a?.placeholder) return fail(msg.id, 'capture_unavailable');
    const meta0: CaptureMeta = {
      width: clip.width,
      height: clip.height,
      mime: 'video/webm',
      bytes: webm.length,
      durationMs,
      blank: a?.blank ?? false,
      placeholder: false,
      hash: a?.hash ?? '',
    };
    env.grabbed(msg.id);
    let seq = 0;
    for (const r of planChunks(webm.length, latentChunkBytes(d.chunkBytes))) {
      await cx.post('fxshot_spiece', { id: msg.id, token: d.token, seq: seq++, offset: r.start, data: toBase64(webm.subarray(r.start, r.end)) } satisfies NuiSPieceBody);
    }
    const thumb = await thumbBase64(clip.thumb);
    if (thumb) meta0.thumb = thumb;
    await cx.post('fxshot_send', {
      id: msg.id,
      token: d.token,
      pieces: seq,
      size: webm.length,
      mime: 'video/webm',
      meta: { width: meta0.width, height: meta0.height, durationMs, blank: meta0.blank, placeholder: false, hash: meta0.hash, thumb, codec: clip.family },
    } satisfies NuiSendBody);
    return { id: msg.id, ok: true, response: '', meta: meta0 };
  } catch (e) {
    console.warn('[fxshot] replay capture failed', e);
    return fail(msg.id, 'capture_failed');
  } finally {
    env.setStopper(null);
  }
}
