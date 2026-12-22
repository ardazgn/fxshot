// Streams a stored capture to one admin over latent events (DESIGN 9.6). One transfer per admin; a new one
// cancels the old. Pieces are read with a file handle (never the whole file in memory) and paced by timers so the
// latent queue holds at most AHEAD_BYTES that the configured rate has not drained yet.
import { promises as fsp } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';

export const MEDIA_PIECE_BYTES = 262144;
export const MEDIA_AHEAD_BYTES = 4 * 1024 * 1024;

export interface MediaPiece {
  rid: string;
  seq: number;
  offset: number;
  total: number;
  mime: string;
  /** base64 */
  data: string;
}

export interface MediaStreamerDeps {
  /** `TriggerLatentClientEvent('fxshot:panel:media', admin, bps, ...)` */
  send: (admin: string, piece: MediaPiece, bytesPerSecond: number) => void;
  bytesPerSecond: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** the transfer ended (done = every piece was handed to the latent queue) or failed */
  onEnd?: (admin: string, rid: string, outcome: { done: boolean; error?: string }) => void;
  pieceBytes?: number;
  aheadBytes?: number;
}

interface Transfer {
  rid: string;
  cancelled: boolean;
}

export class MediaStreamer {
  private readonly active = new Map<string, Transfer>();

  constructor(private readonly deps: MediaStreamerDeps) {}

  /** Starts streaming `path`; resolves when the last piece was queued (or the transfer ended early). */
  start(admin: string, rid: string, path: string, total: number, mime: string): Promise<void> {
    this.cancel(admin);
    const t: Transfer = { rid, cancelled: false };
    this.active.set(admin, t);
    return this.run(admin, t, path, total, mime).finally(() => {
      if (this.active.get(admin) === t) this.active.delete(admin);
    });
  }

  /** Cancels the admin's transfer (new request, mediaCancel, drop). Returns whether one was running. */
  cancel(admin: string, rid?: string): boolean {
    const t = this.active.get(admin);
    if (!t || (rid !== undefined && t.rid !== rid)) return false;
    t.cancelled = true;
    this.active.delete(admin);
    return true;
  }

  isActive(admin: string): boolean {
    return this.active.has(admin);
  }

  cancelAll(): void {
    for (const t of this.active.values()) t.cancelled = true;
    this.active.clear();
  }

  private async run(admin: string, t: Transfer, path: string, total: number, mime: string): Promise<void> {
    const d = this.deps;
    const pieceBytes = d.pieceBytes ?? MEDIA_PIECE_BYTES;
    const ahead = d.aheadBytes ?? MEDIA_AHEAD_BYTES;
    let fh: FileHandle | undefined;
    const startedAt = d.now();
    let wire = 0;
    let seq = 0;
    let offset = 0;
    let outcome: { done: boolean; error?: string } = { done: false };
    try {
      fh = await fsp.open(path, 'r');
      const buf = Buffer.allocUnsafe(pieceBytes);
      while (offset < total && !t.cancelled) {
        // Pacing: bytes handed to the queue minus what the rate has drained so far.
        const queued = wire - (d.bytesPerSecond * (d.now() - startedAt)) / 1000;
        if (queued > ahead) {
          await d.sleep(Math.ceil(((queued - ahead) / d.bytesPerSecond) * 1000));
          continue;
        }
        const want = Math.min(pieceBytes, total - offset);
        const r = await fh.read(buf, 0, want, offset);
        if (t.cancelled) break;
        if (r.bytesRead <= 0) throw new Error('file ended early');
        const data = buf.toString('base64', 0, r.bytesRead);
        d.send(admin, { rid: t.rid, seq, offset, total, mime, data }, d.bytesPerSecond);
        wire += data.length;
        seq++;
        offset += r.bytesRead;
      }
      outcome = { done: offset >= total && !t.cancelled };
    } catch (e) {
      outcome = { done: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      await fh?.close().catch(() => undefined);
    }
    if (!t.cancelled && (outcome.done || outcome.error)) d.onEnd?.(admin, t.rid, outcome);
  }
}
