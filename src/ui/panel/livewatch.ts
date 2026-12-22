// Admin side of the live view (DESIGN 9.4): relayed frames -> reorder buffer -> VideoDecoder -> canvas.
// GLUE CODE (WebCodecs, canvas); ordering is src/shared/reorder.ts and the numbers come from livestats.ts.
import { ReorderBuffer } from '../../shared/reorder';
import type { LiveFrame } from '../../shared/protocol';
import { LiveStats } from './livestats';

export interface LiveWatchEvents {
  /** called about 4 times a second and after the first frame */
  stats(s: { fps: number; kbps: number; latencyMs: number; drops: number; width: number; height: number; codec: string }): void;
  /** the stream is stuck without a keyframe: ask the player for one */
  needKey(): void;
  firstFrame(): void;
}

export function liveSupported(): boolean {
  return typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined';
}

function b64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class LiveWatcher {
  private readonly order = new ReorderBuffer<LiveFrame>(300, 24);
  private readonly stats = new LiveStats();
  private decoder: VideoDecoder | null = null;
  private cfg = '';
  private ctx: CanvasRenderingContext2D | null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastStats = 0;
  private stuckSince = 0;
  private lastKeyAsk = 0;
  private first = true;
  private width = 0;
  private height = 0;
  private codec = '';
  private active = true;
  private seen = 0;
  /** measurements since the last `takeAbrSample()` (feeds the adaptive bitrate controller) */
  private abrFrames = 0;
  private abrDrifts: number[] = [];
  private abrSkipBase = 0;

  constructor(
    readonly sid: string,
    private readonly canvas: HTMLCanvasElement,
    private readonly ev: LiveWatchEvents,
  ) {
    this.ctx = canvas.getContext('2d');
    this.timer = setInterval(() => this.tick(), 100);
  }

  push(f: LiveFrame): void {
    if (!this.active || f.sid !== this.sid) return;
    const now = performance.now();
    this.stats.onArrive(now, f.ts, Math.floor((f.data.length * 3) / 4));
    this.abrFrames++;
    this.abrDrifts.push(now - f.ts / 1000);
    this.order.push(f, now);
    this.drain(now);
    this.seen++;
  }

  /** Frames, reorder skips and arrival drifts (ms) since the last call: one second of input for `AbrController.step`. */
  takeAbrSample(): { frames: number; skips: number; drifts: number[] } {
    const skips = this.order.stats.skips - this.abrSkipBase;
    this.abrSkipBase = this.order.stats.skips;
    const out = { frames: this.abrFrames, skips, drifts: this.abrDrifts };
    this.abrFrames = 0;
    this.abrDrifts = [];
    return out;
  }

  private tick(): void {
    const now = performance.now();
    this.drain(now);
    if (this.order.needsKey && this.seen > 0) {
      if (this.stuckSince === 0) this.stuckSince = now;
      if (now - this.stuckSince > 1500 && now - this.lastKeyAsk > 2500) {
        this.lastKeyAsk = now;
        this.ev.needKey();
      }
    } else this.stuckSince = 0;
    if (now - this.lastStats > 250) {
      this.lastStats = now;
      this.emitStats(now);
    }
  }

  private emitStats(now: number): void {
    this.stats.drops = this.order.stats.dropped + this.order.stats.late;
    this.ev.stats({ fps: this.stats.fps(now), kbps: this.stats.kbps(now), latencyMs: this.stats.latencyMs(), drops: this.stats.drops + this.decodeErrors, width: this.width, height: this.height, codec: this.codec });
  }

  private decodeErrors = 0;

  private drain(now: number): void {
    for (const f of this.order.pull(now)) this.decode(f);
  }

  private decode(f: LiveFrame): void {
    if (!this.active) return;
    const cfg = `${f.codec}|${f.width}x${f.height}`;
    if (!this.decoder || this.decoder.state === 'closed' || (f.key && cfg !== this.cfg)) {
      if (!f.key) return; // cannot start on a delta frame
      this.openDecoder(f, cfg);
    }
    const d = this.decoder;
    if (!d || d.state !== 'configured') return;
    try {
      d.decode(new EncodedVideoChunk({ type: f.key ? 'key' : 'delta', timestamp: f.ts, data: b64(f.data) }));
    } catch {
      this.decodeErrors++;
      this.order.reset();
    }
  }

  private openDecoder(f: LiveFrame, cfg: string): void {
    try {
      this.decoder?.close();
    } catch {
      /* already closed */
    }
    this.cfg = cfg;
    this.width = f.width;
    this.height = f.height;
    this.codec = f.codec;
    if (this.canvas.width !== f.width) this.canvas.width = f.width;
    if (this.canvas.height !== f.height) this.canvas.height = f.height;
    const d = new VideoDecoder({
      output: (frame) => {
        try {
          if (this.active && this.ctx) {
            this.ctx.drawImage(frame, 0, 0, this.canvas.width, this.canvas.height);
            this.stats.onDraw(performance.now());
            if (this.first) {
              this.first = false;
              this.ev.firstFrame();
            }
          }
        } finally {
          frame.close();
        }
      },
      error: () => {
        // The decoder is unusable after an error: wait for the next keyframe and start a new one.
        this.decodeErrors++;
        this.cfg = '';
        this.decoder = null;
        this.order.reset();
      },
    });
    d.configure({ codec: f.codec, codedWidth: f.width, codedHeight: f.height });
    this.decoder = d;
  }

  stop(): void {
    this.active = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try {
      this.decoder?.close();
    } catch {
      /* already closed */
    }
    this.decoder = null;
    this.order.reset();
  }
}
