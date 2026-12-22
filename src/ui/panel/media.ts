// Receives the pieces of one media transfer (`fxshot:panel:media`), puts them in order with the reorder buffer and
// feeds either a MediaSource (video, playback starts after about 1 MiB) or collects a Blob (images, fallback).
// GLUE CODE (needs MediaSource / Blob URLs); the pure parts are in format.ts and src/shared/reorder.ts.
import { ReorderBuffer } from '../../shared/reorder';
import { detectWebmCodec, mseMime } from './format';

export interface MediaMsg {
  rid: string;
  seq: number;
  offset: number;
  total: number;
  mime: string;
  /** base64 */
  data: string;
}

export interface MediaEvents {
  progress(done: number, total: number): void;
  /** the element may use `url` now; `mse` = still filling, `blob` = complete */
  ready(url: string, mode: 'mse' | 'blob'): void;
  /** enough data is in to start playing (MSE) */
  startPlayback(): void;
  /** MSE was not usable and the clip is collected into a Blob instead */
  fallback(): void;
  complete(): void;
  fail(): void;
  currentTime(): number;
}

interface Piece {
  seq: number;
  key: boolean;
  bytes: Uint8Array;
}

export const MSE_START_BYTES = 1024 * 1024;
/** Raw pieces are kept (for the Blob fallback) only up to this size. */
export const MSE_KEEP_BYTES = 128 * 1024 * 1024;

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class MediaSession {
  // Only seq 0 counts as a "key" piece, so ordering starts at the first piece and never skips a gap.
  private readonly order = new ReorderBuffer<Piece>(Infinity, Infinity);
  private mode: 'new' | 'mse' | 'blob' = 'new';
  private parts: Uint8Array[] | null = [];
  private queue: Uint8Array[] = [];
  private received = 0;
  private appended = 0;
  private total = 0;
  private mime = '';
  private url: string | null = null;
  private ms: MediaSource | null = null;
  private sb: SourceBuffer | null = null;
  private started = false;
  private ended = false;
  private disposed = false;
  private retry: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly rid: string,
    private readonly kind: string,
    private readonly codecHint: string | undefined,
    private readonly ev: MediaEvents,
  ) {}

  push(m: MediaMsg): void {
    if (this.disposed || m.rid !== this.rid || !Number.isInteger(m.seq) || m.seq < 0) return;
    let bytes: Uint8Array;
    try {
      bytes = decode(m.data);
    } catch {
      return;
    }
    if (m.total > 0) this.total = m.total;
    if (!this.mime) this.mime = m.mime;
    this.order.push({ seq: m.seq, key: m.seq === 0, bytes }, performance.now());
    for (const p of this.order.pull(performance.now())) this.consume(p.bytes);
  }

  private consume(bytes: Uint8Array): void {
    if (this.mode === 'new') this.decide(bytes);
    this.received += bytes.length;
    this.ev.progress(this.received, this.total);
    if (this.parts) this.parts.push(bytes);
    if (this.mode === 'mse') this.queue.push(bytes);
    const done = this.total > 0 && this.received >= this.total;
    if (done) this.ended = true;
    if (this.mode === 'mse') this.pump();
    else if (done) this.finishBlob();
  }

  private decide(first: Uint8Array): void {
    const video = this.kind === 'video' || this.kind === 'replay';
    if (video && typeof MediaSource !== 'undefined') {
      const detected = detectWebmCodec(first);
      const order = [detected, this.codecHint === 'vp8' || this.codecHint === 'vp9' ? this.codecHint : null, 'vp9', 'vp8'].filter((c, i, a): c is 'vp8' | 'vp9' => !!c && a.indexOf(c) === i);
      const codec = order.find((c) => MediaSource.isTypeSupported(mseMime(c)));
      if (codec) {
        this.mode = 'mse';
        if (this.total > MSE_KEEP_BYTES) this.parts = null;
        this.openMse(mseMime(codec));
        return;
      }
    }
    this.mode = 'blob';
    if (video) this.ev.fallback();
  }

  private openMse(mime: string): void {
    const ms = new MediaSource();
    this.ms = ms;
    this.url = URL.createObjectURL(ms);
    ms.addEventListener(
      'sourceopen',
      () => {
        if (this.sb || this.disposed) return;
        try {
          const sb = ms.addSourceBuffer(mime);
          this.sb = sb;
          sb.addEventListener('updateend', () => this.pump());
          sb.addEventListener('error', () => this.mseFailed());
          this.pump();
        } catch {
          this.mseFailed();
        }
      },
      { once: true },
    );
    this.ev.ready(this.url, 'mse');
  }

  private pump(): void {
    const sb = this.sb;
    const ms = this.ms;
    if (this.disposed || this.mode !== 'mse' || !sb || !ms || sb.updating || ms.readyState !== 'open') return;
    const next = this.queue[0];
    if (next) {
      try {
        sb.appendBuffer(next as BufferSource);
        this.queue.shift();
        this.appended += next.length;
        if (!this.started && this.appended >= MSE_START_BYTES) this.startPlayback();
      } catch (e) {
        if ((e as DOMException)?.name === 'QuotaExceededError') this.evict();
        else this.mseFailed();
      }
      return;
    }
    if (this.ended) {
      try {
        ms.endOfStream();
      } catch {
        /* already ended */
      }
      this.startPlayback();
      this.ev.complete();
    }
  }

  private startPlayback(): void {
    if (this.started) return;
    this.started = true;
    this.ev.startPlayback();
  }

  /** The source buffer is full: drop what was already played, or wait for playback to catch up. */
  private evict(): void {
    const sb = this.sb;
    if (!sb) return;
    const t = this.ev.currentTime();
    if (t > 12 && !sb.updating) {
      try {
        sb.remove(0, t - 10);
        return;
      } catch {
        /* retry below */
      }
    }
    this.startPlayback();
    if (this.retry) clearTimeout(this.retry);
    this.retry = setTimeout(() => this.pump(), 500);
  }

  private mseFailed(): void {
    if (this.disposed || this.mode !== 'mse') return;
    this.teardownMse();
    if (!this.parts || this.parts.length === 0) {
      this.ev.fail();
      return;
    }
    // Everything received so far is still in `parts`; keep collecting and play the Blob when complete.
    this.mode = 'blob';
    this.queue = [];
    this.ev.fallback();
    if (this.total > 0 && this.received >= this.total) this.finishBlob();
  }

  private teardownMse(): void {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.ms = null;
    this.sb = null;
  }

  private finishBlob(): void {
    if (!this.parts || this.disposed) return;
    const blob = new Blob(this.parts as BlobPart[], { type: this.mime || 'application/octet-stream' });
    this.parts = [];
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(blob);
    this.ev.ready(this.url, 'blob');
    this.ev.complete();
  }

  /** Revokes the object URL and drops everything. */
  dispose(): void {
    this.disposed = true;
    this.teardownMse();
    this.parts = null;
    this.queue = [];
    this.order.reset();
  }
}
