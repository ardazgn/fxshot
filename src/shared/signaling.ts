// WebRTC signaling messages relayed through the server (DESIGN 9.10.1). Pure. The server never forwards a message
// it did not rebuild from these whitelisted fields.

export const SIGNAL_TYPES = ['offer', 'answer', 'ice', 'bye', 'fallback'] as const;
export type SignalType = (typeof SIGNAL_TYPES)[number];
/** Who sends the message: the player (offerer) or the watching admin (answerer). */
export type SignalRole = 'player' | 'watcher';

export const SIGNAL_MAX_BYTES = 16 * 1024;
export const SIGNAL_MAX_MESSAGES = 200;
const SDP_MAX = 15 * 1024;
const CANDIDATE_MAX = 2000;

export interface SignalCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}
export interface Signal {
  t: SignalType;
  sdp?: string;
  candidate?: SignalCandidate;
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseCandidate(raw: unknown): SignalCandidate | null {
  if (!isRec(raw) || typeof raw.candidate !== 'string' || raw.candidate.length > CANDIDATE_MAX) return null;
  const out: SignalCandidate = { candidate: raw.candidate };
  if (raw.sdpMid !== undefined && raw.sdpMid !== null) {
    if (typeof raw.sdpMid !== 'string' || raw.sdpMid.length > 64) return null;
    out.sdpMid = raw.sdpMid;
  }
  if (raw.sdpMLineIndex !== undefined && raw.sdpMLineIndex !== null) {
    const n = raw.sdpMLineIndex;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 255) return null;
    out.sdpMLineIndex = n;
  }
  if (raw.usernameFragment !== undefined && raw.usernameFragment !== null) {
    if (typeof raw.usernameFragment !== 'string' || raw.usernameFragment.length > 128) return null;
    out.usernameFragment = raw.usernameFragment;
  }
  return out;
}

/** Message directions: offers come from the player, answers and fallbacks from the watcher, ice and bye from both. */
const ALLOWED: Record<SignalType, readonly SignalRole[]> = {
  offer: ['player'],
  answer: ['watcher'],
  ice: ['player', 'watcher'],
  bye: ['player', 'watcher'],
  fallback: ['watcher'],
};

/** Validates and rebuilds a signaling message sent by `from`; null when malformed, oversized or in the wrong direction. */
export function parseSignal(raw: unknown, from: SignalRole): Signal | null {
  if (!isRec(raw) || typeof raw.t !== 'string' || !(SIGNAL_TYPES as readonly string[]).includes(raw.t)) return null;
  const t = raw.t as SignalType;
  if (!ALLOWED[t].includes(from)) return null;
  let size: number;
  try {
    size = JSON.stringify(raw).length;
  } catch {
    return null;
  }
  if (size > SIGNAL_MAX_BYTES) return null;
  const out: Signal = { t };
  if (t === 'offer' || t === 'answer') {
    if (typeof raw.sdp !== 'string' || raw.sdp.length === 0 || raw.sdp.length > SDP_MAX) return null;
    out.sdp = raw.sdp;
  } else if (t === 'ice') {
    // a missing candidate is the end-of-candidates marker
    if (raw.candidate !== undefined && raw.candidate !== null) {
      const c = parseCandidate(raw.candidate);
      if (!c) return null;
      out.candidate = c;
    }
  }
  return out;
}

/** At most `max` messages per key (watcher of a session), both directions together. */
export class SignalBudget {
  private readonly used = new Map<string, number>();

  constructor(private readonly max = SIGNAL_MAX_MESSAGES) {}

  /** Counts one message; false once the budget of `key` is spent. */
  take(key: string): boolean {
    const n = (this.used.get(key) ?? 0) + 1;
    this.used.set(key, n);
    return n <= this.max;
  }

  drop(key: string): void {
    this.used.delete(key);
  }

  get size(): number {
    return this.used.size;
  }
}
