// Adaptive bitrate for relay watchers (DESIGN 9.10.3). Pure: time is passed in, nothing is scheduled here.
//
// Each relay watcher runs one AbrController and calls `step()` once a second. The controller proposes a target
// bitrate; the watcher sends it to the server (`liveRate`), which takes the minimum over the session's watchers
// (`aggregateBitrate`) and tells the player.

export const ABR_RULES = {
  /** queueing delay (p50 over `windowMs`) above this means the path is congested */
  highDelayMs: 700,
  /** queueing delay (p50) below this counts as a good second */
  lowDelayMs: 250,
  decreaseFactor: 0.7,
  increaseFactor: 1.15,
  /** how long the stream must stay good before it is raised */
  goodHoldMs: 8000,
  /** at most one change per this long */
  minChangeGapMs: 2000,
  windowMs: 2000,
  /** a vote is repeated this often while it is below the maximum, so it stays fresh on the server */
  refreshMs: 5000,
} as const;

/** Votes older than this are ignored by the server's aggregation. */
export const VOTE_FRESH_MS = 10_000;

export interface AbrInput {
  /** clock in ms (any monotonic origin) */
  now: number;
  /** frames received during the last second */
  frames: number;
  /** times the reorder buffer gave up on a gap during the last second */
  skips: number;
  /** `arrival - ts` in ms of every frame received during the last second; the controller subtracts the minimum it has seen */
  drifts: number[];
}

export interface AbrOptions {
  min: number;
  max: number;
  /** starting bitrate (default max) */
  initial?: number;
}

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export class AbrController {
  private cur: number;
  private minDrift = Infinity;
  private window: { at: number; delays: number[] }[] = [];
  private lastChange = -Infinity;
  private goodSince: number | null = null;
  private lastSent = -Infinity;

  private readonly o: AbrOptions;

  constructor(o: AbrOptions) {
    this.o = { ...o };
    this.cur = Math.min(o.max, Math.max(o.min, o.initial ?? o.max));
  }

  get target(): number {
    return this.cur;
  }

  /**
   * The session's ceiling changed (another resolution). A controller that ran at the old ceiling follows it; one that
   * had backed off keeps its rate and votes again at the next chance.
   */
  setMax(max: number): void {
    const atMax = this.cur >= this.o.max;
    this.o.max = Math.max(this.o.min, max);
    this.cur = atMax ? this.o.max : Math.min(this.cur, this.o.max);
    this.goodSince = null;
    this.lastSent = -Infinity;
  }

  /** Queueing delay estimate (p50 over the window) in ms, or null without samples. */
  delayP50(now: number): number | null {
    const all: number[] = [];
    for (const w of this.window) if (now - w.at < ABR_RULES.windowMs) all.push(...w.delays);
    return all.length ? median(all) : null;
  }

  /** Feeds one second of measurements. Returns the new target when it changed, else null. */
  step(inp: AbrInput): number | null {
    const { now } = inp;
    for (const d of inp.drifts) if (d < this.minDrift) this.minDrift = d;
    this.window.push({ at: now, delays: inp.drifts.map((d) => d - this.minDrift) });
    while (this.window.length && now - this.window[0]!.at >= ABR_RULES.windowMs) this.window.shift();

    const p50 = this.delayP50(now);
    const canChange = now - this.lastChange >= ABR_RULES.minChangeGapMs;
    const bad = inp.skips > 0 || (p50 !== null && p50 > ABR_RULES.highDelayMs);
    if (bad) {
      this.goodSince = null;
      if (!canChange) return null;
      return this.change(now, Math.max(this.o.min, Math.round(this.cur * ABR_RULES.decreaseFactor)));
    }
    const good = inp.frames > 0 && p50 !== null && p50 < ABR_RULES.lowDelayMs;
    if (!good) {
      this.goodSince = null;
      return null;
    }
    if (this.goodSince === null) this.goodSince = now;
    if (now - this.goodSince >= ABR_RULES.goodHoldMs && canChange) {
      this.goodSince = now;
      return this.change(now, Math.min(this.o.max, Math.round(this.cur * ABR_RULES.increaseFactor)));
    }
    return null;
  }

  private change(now: number, next: number): number | null {
    if (next === this.cur) return null;
    this.cur = next;
    this.lastChange = now;
    return next;
  }

  /** True when the current target should be sent again to keep the server's vote fresh. */
  refreshDue(now: number): boolean {
    return this.cur < this.o.max && now - this.lastSent >= ABR_RULES.refreshMs;
  }

  /** Call whenever the target was sent to the server. */
  markSent(now: number): void {
    this.lastSent = now;
  }
}

export interface RateVote {
  bitrate: number;
  /** server clock in ms when the vote arrived */
  at: number;
}

/**
 * The session bitrate: the minimum over the votes that are still fresh, clamped to [min, max]. Without a fresh vote
 * the session runs at `max` (nobody asked for less).
 */
export function aggregateBitrate(votes: Iterable<RateVote>, now: number, o: { min: number; max: number; freshMs?: number }): number {
  const fresh = o.freshMs ?? VOTE_FRESH_MS;
  let best = Infinity;
  for (const v of votes) if (now - v.at <= fresh && Number.isFinite(v.bitrate) && v.bitrate < best) best = v.bitrate;
  if (!Number.isFinite(best)) return o.max;
  return Math.min(o.max, Math.max(o.min, Math.round(best)));
}
