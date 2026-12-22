// 9.3 ring of encoded video chunks grouped into GOPs (a GOP starts at a keyframe). Pure.

export interface RingChunk {
  /** milliseconds on any monotonic clock (the NUI uses performance.now()) */
  ts: number;
  key: boolean;
  bytes: Uint8Array;
}

interface Gop {
  start: number;
  bytes: number;
  chunks: RingChunk[];
}

export class ReplayRing {
  private gops: Gop[] = [];
  private total = 0;
  private newest: number | null = null;

  constructor(
    /** how much history to keep (seconds) */
    private seconds: number,
    /** memory guard: oldest GOPs are dropped above this many bytes (the newest GOP always stays) */
    private maxBytes: number,
  ) {}

  setSeconds(seconds: number): void {
    this.seconds = seconds;
  }

  /** Adds a chunk. Chunks before the first keyframe are ignored. Returns false when ignored. */
  push(c: RingChunk): boolean {
    if (c.key) {
      this.gops.push({ start: c.ts, bytes: 0, chunks: [] });
    } else if (this.gops.length === 0) {
      return false;
    }
    const g = this.gops[this.gops.length - 1]!;
    g.chunks.push(c);
    g.bytes += c.bytes.length;
    this.total += c.bytes.length;
    this.newest = c.ts;
    this.trim();
    return true;
  }

  private dropOldest(): void {
    const g = this.gops.shift();
    if (g) this.total -= g.bytes;
  }

  private trim(): void {
    // An old GOP can go once the next one alone still covers `seconds` of history.
    while (this.gops.length >= 2 && this.newest! - this.gops[1]!.start >= this.seconds * 1000) this.dropOldest();
    while (this.gops.length >= 2 && this.total > this.maxBytes) this.dropOldest();
  }

  get bytes(): number {
    return this.total;
  }

  get gopCount(): number {
    return this.gops.length;
  }

  /** Timestamp of the newest chunk, null when empty. */
  get latestTs(): number | null {
    return this.newest;
  }

  clear(): void {
    this.gops = [];
    this.total = 0;
    this.newest = null;
  }

  /** Chunks from the last keyframe at or before `fromTs` (or the oldest keyframe) up to the newest chunk. */
  slice(fromTs: number): RingChunk[] {
    if (this.gops.length === 0) return [];
    let idx = 0;
    for (let i = 0; i < this.gops.length; i++) {
      if (this.gops[i]!.start <= fromTs) idx = i;
      else break;
    }
    const out: RingChunk[] = [];
    for (let i = idx; i < this.gops.length; i++) out.push(...this.gops[i]!.chunks);
    return out;
  }
}

/** Replay encoder bitrate: the configured one, else 0.12 bits per pixel per frame (at least 300 kbit/s). */
export function replayBitrate(width: number, height: number, fps: number, configured: number): number {
  if (configured > 0) return Math.round(configured);
  return Math.max(300_000, Math.round(width * height * fps * 0.12));
}
