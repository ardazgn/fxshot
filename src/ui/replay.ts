// 9.3 replay buffer recorder: draws the game view at the replay size, encodes it with WebCodecs and keeps a ring
// of GOPs. GLUE CODE (WebGL + VideoEncoder + timers): the ring, the muxer and the timing math are pure and tested.
import { computeOutput } from '../shared/geometry';
import type { UvRect } from './gameview';
import type { GameView } from './gameview';
import type { ReplaySettings, WatermarkSpec } from '../shared/protocol';
import { ReplayRing, replayBitrate } from '../shared/replayring';
import type { RingChunk } from '../shared/replayring';
import { createEncoder } from './encoder';
import type { EncoderHandle } from './encoder';
import { startFrameLoop } from './frameloop';
import { thumbCanvas } from './thumb';

export const REPLAY_MAX_BYTES = 64 * 1024 * 1024;
const PREPARE_RETRIES = 5;
const PREPARE_RETRY_MS = 10_000;
const SIZE_CHECK_MS = 5000;

export interface ReplayDeps {
  /** A GameView with its own WebGL context, or null when a second context cannot be made. */
  createView(): GameView | null;
  /** The main view, shared when no own view exists. */
  sharedView(): GameView | null;
  /** A normal capture is using the main view right now. */
  busy(): boolean;
}

export interface ReplayClip {
  chunks: RingChunk[];
  width: number;
  height: number;
  family: 'vp8' | 'vp9';
  thumb: HTMLCanvasElement | null;
  /** 16x16 RGBA sample of the live view when the request arrived (blank/placeholder/hash analysis) */
  sample: Uint8Array | null;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ReplayRecorder {
  private settings: ReplaySettings | null = null;
  private watermark: WatermarkSpec | null = null;
  private gen = 0;
  private ring: ReplayRing | null = null;
  private view: GameView | null = null;
  private shared = false;
  private enc: EncoderHandle | null = null;
  private stopLoop: (() => void) | null = null;
  private geo: { width: number; height: number; uv: UvRect; taps: { x: number; y: number } } | null = null;
  private src = { w: 0, h: 0 };
  private lastKey: number | null = null;
  private lastSizeCheck = 0;
  private listeners = new Set<(c: RingChunk) => void>();

  constructor(private readonly deps: ReplayDeps) {}

  /** (Re)starts the buffer for these settings, or stops it for null. Identical settings are not restarted. */
  configure(settings: ReplaySettings | null, watermark: WatermarkSpec | null): void {
    const same = JSON.stringify([this.settings, this.watermark]) === JSON.stringify([settings, watermark]);
    if (same) return;
    this.teardown();
    this.settings = settings;
    this.watermark = watermark;
    if (settings) void this.start(this.gen);
  }

  running(): boolean {
    return !!this.enc && !this.enc.failed() && !!this.ring;
  }

  get maxAfterSeconds(): number {
    return this.settings?.maxAfterSeconds ?? 0;
  }

  private teardown(): void {
    this.gen++;
    this.stopLoop?.();
    this.stopLoop = null;
    this.enc?.close();
    this.enc = null;
    this.ring?.clear();
    this.ring = null;
    if (this.view && !this.shared) this.view.dispose();
    this.view = null;
    this.geo = null;
    this.lastKey = null;
  }

  private sourceSize(view: GameView): { w: number; h: number } {
    const t = view.textureSize();
    return t ? { w: t.width, h: t.height } : { w: window.innerWidth || 1920, h: window.innerHeight || 1080 };
  }

  private async start(gen: number): Promise<void> {
    const s = this.settings;
    if (!s) return;
    let view = this.deps.createView();
    this.shared = false;
    if (!view) {
      view = this.deps.sharedView();
      this.shared = true;
      console.warn('[fxshot] replay: no second WebGL context, sharing the main view (frames are skipped while a capture runs)');
    }
    if (!view) return;
    let ok = false;
    for (let i = 0; i < PREPARE_RETRIES && gen === this.gen; i++) {
      if (await view.prepare()) {
        ok = true;
        break;
      }
      await sleep(PREPARE_RETRY_MS);
    }
    if (!ok || gen !== this.gen) {
      if (!this.shared) view.dispose();
      if (gen === this.gen) console.warn('[fxshot] replay: game view not available, replay buffer off');
      return;
    }
    this.src = this.sourceSize(view);
    const g = computeOutput({ w: this.src.w, h: this.src.h }, { height: s.height, evenDims: true });
    view.resize(g.width, g.height);
    const ring = new ReplayRing(s.seconds, REPLAY_MAX_BYTES);
    const enc = await createEncoder({
      width: g.width,
      height: g.height,
      fps: s.fps,
      bitrate: replayBitrate(g.width, g.height, s.fps, s.bitrate),
      onChunk: (c) => {
        if (gen !== this.gen) return;
        const rc: RingChunk = { ts: c.ts, key: c.key, bytes: c.bytes };
        if (ring.push(rc)) for (const l of this.listeners) l(rc);
      },
      onError: (e) => {
        if (gen === this.gen) console.warn('[fxshot] replay encoder error', e);
      },
    });
    if (!enc || gen !== this.gen) {
      enc?.close();
      if (!this.shared) view.dispose();
      if (!enc) console.warn('[fxshot] replay: no VideoEncoder for vp8/vp9, replay buffer off');
      return;
    }
    this.view = view;
    this.ring = ring;
    this.enc = enc;
    this.geo = { width: g.width, height: g.height, uv: g.uv, taps: g.taps };
    console.log(`[fxshot] replay buffer running: ${g.width}x${g.height} @${s.fps} ${enc.codec}, ${s.seconds}s`);
    this.stopLoop = startFrameLoop(s.fps, (_i, now) => this.tick(gen, now));
  }

  private tick(gen: number, now: number): void {
    const { view, enc, geo, settings: s } = this;
    if (gen !== this.gen || !view || !enc || !geo || !s) return;
    if (enc.failed() || view.lost) {
      console.warn('[fxshot] replay buffer restarting');
      const st = this.settings;
      const wm = this.watermark;
      this.teardown();
      this.settings = st;
      this.watermark = wm;
      if (st) setTimeout(() => void this.start(this.gen), 2000);
      return;
    }
    if (this.shared && this.deps.busy()) return;
    if (enc.queueSize() > 3) return; // encoder cannot keep up: drop the frame, never queue
    if (now - this.lastSizeCheck >= SIZE_CHECK_MS) {
      this.lastSizeCheck = now;
      const t = view.textureSize();
      if (t && Math.abs(t.width / t.height - this.src.w / this.src.h) > 0.01) {
        // the aspect ratio changed: a clip must not mix sizes, so start over
        const st = this.settings;
        const wm = this.watermark;
        this.teardown();
        this.settings = st;
        this.watermark = wm;
        void this.start(this.gen);
        return;
      }
    }
    if (this.shared) view.resize(geo.width, geo.height);
    view.draw(geo.uv, geo.taps, { watermark: this.watermark });
    const key = this.lastKey === null || now - this.lastKey >= s.keyframeSeconds * 1000 - 1;
    if (enc.encode(view.canvas, now, key) && key) this.lastKey = now;
  }

  /**
   * Takes the last `beforeMs` of the buffer, keeps collecting for `afterMs` (or until `stop` resolves), and
   * returns the encoded chunks. Null when the buffer is not running or restarted meanwhile.
   */
  async collect(beforeMs: number, afterMs: number, stop: Promise<void>): Promise<ReplayClip | null> {
    const { ring, view, geo, enc } = this;
    if (!ring || !view || !geo || !enc) return null;
    const gen = this.gen;
    const now = performance.now();
    const chunks = ring.slice(now - beforeMs);
    if (chunks.length === 0) return null;
    const thumb = thumbCanvas(view.canvas, geo.width, geo.height);
    let sample: Uint8Array | null = null;
    try {
      sample = view.sample(geo.uv);
    } catch {
      sample = null;
    }
    const family = enc.family;
    const extra: RingChunk[] = [];
    const listener = (c: RingChunk) => void extra.push(c);
    this.listeners.add(listener);
    try {
      if (afterMs > 0) await Promise.race([sleep(afterMs), stop]);
    } finally {
      this.listeners.delete(listener);
    }
    if (gen !== this.gen) return null;
    return { chunks: chunks.concat(extra), width: geo.width, height: geo.height, family, thumb, sample };
  }
}
