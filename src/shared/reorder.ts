// 9.4 reorder buffer for live frames that arrive out of order over latent events. Pure; time is injected.
// Frames are released in `seq` order. A missing frame is waited for at most `windowMs` (or until `maxFrames` later
// frames are buffered); then everything before the next keyframe is dropped and decoding resumes at that keyframe.

export interface SeqFrame {
  seq: number;
  key: boolean;
}

export interface ReorderStats {
  emitted: number;
  /** frames dropped because a gap could not be filled */
  dropped: number;
  /** frames that arrived after their turn had passed (or twice) */
  late: number;
  /** number of times the buffer gave up on a gap */
  skips: number;
}

export class ReorderBuffer<T extends SeqFrame> {
  private buf = new Map<number, { f: T; at: number }>();
  private next: number | null = null;
  readonly stats: ReorderStats = { emitted: 0, dropped: 0, late: 0, skips: 0 };

  constructor(
    private readonly windowMs = 300,
    private readonly maxFrames = 8,
  ) {}

  /** Queues a frame; call `pull` afterwards. */
  push(f: T, now: number): void {
    if ((this.next !== null && f.seq < this.next) || this.buf.has(f.seq)) {
      this.stats.late++;
      return;
    }
    this.buf.set(f.seq, { f, at: now });
  }

  /** True while decoding cannot continue without a new keyframe (ask the sender for one). */
  get needsKey(): boolean {
    return this.next === null;
  }

  get pending(): number {
    return this.buf.size;
  }

  /** Frames that are ready to decode, in order. */
  pull(now: number): T[] {
    const out: T[] = [];
    for (;;) {
      if (this.next === null) {
        // (re)start at the lowest buffered keyframe
        let key: number | null = null;
        for (const [seq, e] of this.buf) if (e.f.key && (key === null || seq < key)) key = seq;
        if (key === null) {
          // nothing decodable yet: keep a bounded backlog
          while (this.buf.size > this.maxFrames * 4) this.dropLowest();
          return out;
        }
        for (const seq of [...this.buf.keys()]) {
          if (seq < key) {
            this.buf.delete(seq);
            this.stats.dropped++;
          }
        }
        this.next = key;
      }
      const e = this.buf.get(this.next);
      if (e) {
        this.buf.delete(this.next);
        this.next++;
        this.stats.emitted++;
        out.push(e.f);
        continue;
      }
      if (this.buf.size === 0) return out;
      // gap: wait unless the window ran out or too many frames queued up behind it
      let oldest = Infinity;
      for (const x of this.buf.values()) if (x.at < oldest) oldest = x.at;
      if (this.buf.size < this.maxFrames && now - oldest < this.windowMs) return out;
      this.stats.skips++;
      let key: number | null = null;
      for (const [seq, x] of this.buf) if (x.f.key && (key === null || seq < key)) key = seq;
      if (key === null) {
        this.stats.dropped += this.buf.size;
        this.buf.clear();
        this.next = null;
        return out;
      }
      for (const seq of [...this.buf.keys()]) {
        if (seq < key) {
          this.buf.delete(seq);
          this.stats.dropped++;
        }
      }
      this.next = key;
    }
  }

  reset(): void {
    this.buf.clear();
    this.next = null;
  }

  private dropLowest(): void {
    let low: number | null = null;
    for (const seq of this.buf.keys()) if (low === null || seq < low) low = seq;
    if (low !== null) {
      this.buf.delete(low);
      this.stats.dropped++;
    }
  }
}
