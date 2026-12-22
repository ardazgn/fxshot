// Live view statistics of the admin panel (pure, time is passed in): fps, kbit/s, latency estimate, drops.

export class LiveStats {
  private outs: number[] = [];
  private ins: { at: number; bytes: number }[] = [];
  /** smallest (arrival - ts) seen: the path's best case; the excess over it is the queueing delay */
  private base = Infinity;
  private lastDrift = 0;
  drops = 0;

  /** A frame arrived from the server (`tsUs` is the player's session clock in microseconds). */
  onArrive(nowMs: number, tsUs: number, bytes: number): void {
    this.ins.push({ at: nowMs, bytes });
    const drift = nowMs - tsUs / 1000;
    if (drift < this.base) this.base = drift;
    this.lastDrift = drift;
    this.trim(nowMs);
  }

  /** A decoded frame was drawn. */
  onDraw(nowMs: number): void {
    this.outs.push(nowMs);
    this.trim(nowMs);
  }

  private trim(nowMs: number): void {
    while (this.outs.length && nowMs - this.outs[0]! > 1000) this.outs.shift();
    while (this.ins.length && nowMs - this.ins[0]!.at > 2000) this.ins.shift();
  }

  fps(nowMs: number): number {
    this.trim(nowMs);
    return this.outs.length;
  }

  kbps(nowMs: number): number {
    this.trim(nowMs);
    if (this.ins.length === 0) return 0;
    let bytes = 0;
    for (const f of this.ins) bytes += f.bytes;
    const span = Math.max(1000, nowMs - this.ins[0]!.at);
    return Math.round((bytes * 8) / span);
  }

  /** Estimated extra delay in ms: 0 when frames arrive as fast as they were produced. */
  latencyMs(): number {
    return Number.isFinite(this.base) ? Math.max(0, Math.round(this.lastDrift - this.base)) : 0;
  }

  reset(): void {
    this.outs = [];
    this.ins = [];
    this.base = Infinity;
    this.lastDrift = 0;
    this.drops = 0;
  }
}
