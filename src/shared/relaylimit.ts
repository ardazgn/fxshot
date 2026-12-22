// How much one player may send over latent events (live relay, clips, photos) before FXServer's own rate limits drop
// that player. Pure.
//
// Frames travel as latent events. FXServer builds after 27092 count every latent fragment (2047 bytes) a client sends
// and disconnect it above `rateLimiter_latentEventFlood_rate` per second (150, burst 175). Older builds have no such
// limit. Normal net events are no way around it: 50 per second and 128 KiB/s, on every build.

/** The last build seen without the latent fragment limit. */
export const LAST_UNLIMITED_BUILD = 27092;
export const LATENT_FLOOD_DEFAULT = 150;
export const LATENT_BURST_DEFAULT = 175;
/** Enough for the default upload rate and a 1080p 60 fps relay. */
export const LATENT_SUGGESTED = 1000;
export const LATENT_FRAGMENT_BYTES = 2047;
/** Share of the limit the live view may use; other resources send latent events as well. */
const SHARE = 0.75;
/** Share the sender's hard budget may use (the encoder overshoots its bitrate on busy scenes). */
const BUDGET_SHARE = 0.8;

/**
 * Fragments per second a client may send, or null when this server has no limit. `version` is the `version` convar
 * ("FXServer-master SERVER v1.0.0.17000 win32"); an unknown version counts as limited. The convars are
 * `rateLimiter_latentEventFlood_rate` and `_burst`, empty when not set. The smaller one counts: a high rate with the
 * default burst would still drop a player after one slow game frame.
 */
export function latentFragmentLimit(version: string, rateConvar: string, burstConvar = ''): number | null {
  const m = /v\d+\.\d+\.\d+\.(\d+)/.exec(version);
  if (m && Number(m[1]) <= LAST_UNLIMITED_BUILD) return null;
  const num = (v: string, dflt: number): number => (v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : dflt);
  return Math.min(num(rateConvar, LATENT_FLOOD_DEFAULT), num(burstConvar, LATENT_BURST_DEFAULT));
}

/** The highest relay video bitrate (bits/s) that stays inside the limit; Infinity without one. */
export function relayBitrateCap(limit: number | null, fps: number): number {
  return limit === null ? Infinity : bitrateFrom(limit * SHARE, fps);
}

/** The same for a sender's own budget (`fragmentsPerSecond`), which an upload may halve. */
export function bitrateForBudgetRate(fragmentsPerSecond: number, fps: number): number {
  return bitrateFrom((fragmentsPerSecond / BUDGET_SHARE) * SHARE, fps);
}

function bitrateFrom(perSecond: number, fps: number): number {
  // every frame ends in a partly filled fragment: half a fragment per frame is lost
  const fragments = Math.max(10, perSecond - fps * 0.5);
  return Math.floor(fragments * LATENT_FRAGMENT_BYTES * (3 / 4) * 8); // base64
}

/** Fragments of one event with `chars` of base64; the other fields and the event name take about 250 bytes. */
export function fragmentsOf(chars: number): number {
  return Math.ceil((chars + 250) / LATENT_FRAGMENT_BYTES);
}

/** Fragments per second the sender's budget gets, and the latent rate (bytes/s) that paces one frame inside it. */
export function relayBudget(limit: number): { fragmentsPerSecond: number; bytesPerSecond: number } {
  const fragmentsPerSecond = Math.max(10, Math.floor(limit * BUDGET_SHARE));
  return { fragmentsPerSecond, bytesPerSecond: fragmentsPerSecond * LATENT_FRAGMENT_BYTES };
}

/**
 * The sender's hard limit. A frame may only be encoded while `ready`; what it then costs is charged in full, so a
 * large keyframe leaves a debt that pauses the stream until it is repaid. Nothing encoded is ever dropped.
 */
export class FragmentBudget {
  private tokens: number;
  private at: number | null = null;
  private burst: number;

  constructor(private perSecond: number) {
    this.burst = perSecond * 0.25;
    this.tokens = this.burst;
  }

  /** A new rate; a debt stays. */
  setRate(perSecond: number): void {
    this.perSecond = perSecond;
    this.burst = perSecond * 0.25;
    this.tokens = Math.min(this.tokens, this.burst);
  }

  ready(nowMs: number): boolean {
    if (this.at !== null) this.tokens = Math.min(this.burst, this.tokens + (Math.max(0, nowMs - this.at) / 1000) * this.perSecond);
    this.at = nowMs;
    return this.tokens > 0;
  }

  /** `chars`: the base64 length of the frame. */
  charge(chars: number): void {
    this.tokens -= fragmentsOf(chars);
  }
}

/** Piece size of an upload on a limited server: small pieces keep the overlap of two events small. */
export const LIMITED_CHUNK_BYTES = 65_536;
/** Longest extra time a slow upload gets. */
const MAX_EXTRA_MS = 600_000;

/** Raw file bytes per second an upload gets on a limited server while it has the budget for itself. */
export function limitedUploadRate(limit: number, latentBps: number): number {
  return Math.min(relayBudget(limit).bytesPerSecond, latentBps) * (3 / 4); // base64
}

/** Extra time (ms) for `bytes` on a limited server; twice the plain upload time, as a live view may take half the budget. */
export function slowUploadMs(limit: number, latentBps: number, bytes: number): number {
  return Math.min(MAX_EXTRA_MS, Math.ceil((bytes / limitedUploadRate(limit, latentBps)) * 2000));
}
