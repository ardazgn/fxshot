export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly now: () => number, private readonly windowMs = 60_000) {}

  /** Records a hit and returns true if it is allowed; rejected hits are not recorded. */
  hit(key: string, limitPerMinute: number): boolean {
    const now = this.now();
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length >= limitPerMinute) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    return true;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  /** Drops keys with no hits inside the window. */
  prune(): void {
    const now = this.now();
    for (const [k, list] of this.hits) {
      if (!list.some((t) => now - t < this.windowMs)) this.hits.delete(k);
    }
  }
}
