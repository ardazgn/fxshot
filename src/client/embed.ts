// Embedded live view (dist/embed.html in an iframe of another resource's NUI), client side.
//
// SendNuiMessage only reaches fxshot's own page, never an iframe inside another page. So the iframe asks: it keeps one
// `fxshot_embed_poll` callback open and gets its answer as soon as something arrives (long poll). The open poll is
// also the sign of life: an iframe that was removed stops polling and its live view ends. No FiveM globals here.
import { parseSignal } from '../shared/signaling';

export interface EmbedBridgeDeps {
  /** `emitNet('fxshot:panel', op, rid, args)`: the server checks the permissions exactly as for the panel */
  emitServer: (op: string, rid: string, args: unknown) => void;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (h: unknown) => void;
}

type Reply = (events: unknown[]) => void;

interface View {
  id: string;
  queue: unknown[];
  poll: Reply | null;
  timer: unknown;
  /** the watched player (set by liveStart, so signals that beat the answer are kept) */
  player: string | null;
  sid: string | null;
}

export const EMBED_POLL_MS = 4_000;
/** no new poll for this long: the iframe is gone */
export const EMBED_GONE_MS = 5_000;
export const EMBED_MAX_VIEWS = 16;
/** relay frames waiting for a slow iframe; the reorder buffer recovers with the next keyframe */
const MAX_WAITING = 90;
const ID_RE = /^[a-z0-9]{6,24}$/;
const RID_RE = /^[a-z0-9]{1,16}$/;
const OPS: readonly string[] = ['liveStart', 'liveStop', 'liveParams', 'liveRate'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function playerOf(v: unknown): string | null {
  const s = typeof v === 'number' ? String(v) : v;
  return typeof s === 'string' && /^\d{1,5}$/.test(s) ? s : null;
}

export class EmbedBridge {
  private readonly views = new Map<string, View>();

  constructor(private readonly d: EmbedBridgeDeps) {}

  get size(): number {
    return this.views.size;
  }

  /** NUI callback `fxshot_embed_poll` { id }: answered with the waiting events, or later. */
  onPoll(body: unknown, reply: Reply): void {
    const id = isRecord(body) ? body.id : undefined;
    if (typeof id !== 'string' || !ID_RE.test(id)) return reply([]);
    let v = this.views.get(id);
    if (!v) {
      if (this.views.size >= EMBED_MAX_VIEWS) return reply([]);
      v = { id, queue: [], poll: null, timer: null, player: null, sid: null };
      this.views.set(id, v);
      // the page starts watching on this; a second one means that this side forgot it (resource restart, frozen page)
      v.queue.push({ ev: 'hello' });
    }
    this.answer(v);
    v.poll = reply;
    this.arm(v, EMBED_POLL_MS, () => this.flush(v, true));
    if (v.queue.length > 0) this.flush(v);
  }

  /** NUI callback `fxshot_embed` { id, op, rid, args }. */
  onCall(body: unknown): void {
    if (!isRecord(body) || typeof body.id !== 'string') return;
    const v = this.views.get(body.id);
    if (!v) return;
    if (body.op === 'bye') return this.drop(v);
    if (typeof body.op !== 'string' || !OPS.includes(body.op) || typeof body.rid !== 'string' || !RID_RE.test(body.rid)) return;
    const player = isRecord(body.args) ? playerOf(body.args.player) : null;
    if (!player) return;
    if (body.op === 'liveStart') {
      // the server knows one view per admin and player: a second iframe for the same player takes over
      for (const o of this.views.values()) {
        if (o === v || o.player !== player) continue;
        this.unwatch(o);
        this.push(o, { ev: 'liveEnded', data: { reason: 'replaced' } });
      }
      if (v.player !== null && v.player !== player) this.unwatch(v);
      v.player = player;
    } else if (v.player !== player) return;
    this.d.emitServer(body.op, `e.${v.id}.${body.rid}`, body.args);
    if (body.op === 'liveStop') v.player = v.sid = null;
  }

  /** `fxshot:panel:res`; true when the answer belongs to an iframe. */
  onRes(rid: unknown, result: unknown): boolean {
    const m = typeof rid === 'string' ? /^e\.([a-z0-9]+)\.([a-z0-9]+)$/.exec(rid) : null;
    if (!m) return false;
    const v = this.views.get(m[1]!);
    if (!v || !isRecord(result)) return true;
    const data = result.data;
    if (isRecord(data) && typeof data.sid === 'string' && v.player !== null && playerOf(data.player) === v.player) v.sid = data.sid;
    this.push(v, { ev: 'res', rid: m[2], result });
    return true;
  }

  /** `fxshot:panel:ev`: quality changes and the end of a watched session. */
  onEv(name: unknown, data: unknown): void {
    if ((name !== 'liveParams' && name !== 'liveEnded') || !isRecord(data)) return;
    const v = this.byPlayer(playerOf(data.player));
    if (!v) return;
    if (name === 'liveEnded') v.player = v.sid = null;
    this.push(v, { ev: name, data });
  }

  onLiveFrame(frame: unknown): void {
    if (this.views.size === 0 || !isRecord(frame) || typeof frame.sid !== 'string') return;
    for (const v of this.views.values()) {
      // before the liveStart answer the sid is unknown: hand the frame over, the page sorts it out
      if (v.sid !== frame.sid && !(v.sid === null && v.player !== null)) continue;
      if (v.queue.length < MAX_WAITING) this.push(v, { ev: 'lframe', data: frame });
    }
  }

  /** `fxshot:rtc` for the watcher role; true when an iframe watches that player. */
  onRtc(sid: unknown, peer: unknown, raw: unknown): boolean {
    const v = this.byPlayer(playerOf(peer));
    if (!v || typeof sid !== 'string' || (v.sid !== null && v.sid !== sid)) return false;
    const msg = parseSignal(raw, 'player') ?? parseSignal(raw, 'watcher');
    if (msg) this.push(v, { ev: 'rtc', data: { sid, msg } });
    return true;
  }

  private byPlayer(player: string | null): View | undefined {
    if (player !== null) for (const v of this.views.values()) if (v.player === player) return v;
    return undefined;
  }

  private push(v: View, event: unknown): void {
    v.queue.push(event);
    if (v.poll) this.flush(v);
  }

  private arm(v: View, ms: number, fn: () => void): void {
    this.d.clearTimeout(v.timer);
    v.timer = this.d.setTimeout(fn, ms);
  }

  private answer(v: View): void {
    const p = v.poll;
    v.poll = null;
    p?.([]);
  }

  private flush(v: View, evenEmpty = false): void {
    const p = v.poll;
    if (!p || (!evenEmpty && v.queue.length === 0)) return;
    v.poll = null;
    this.arm(v, EMBED_GONE_MS, () => this.drop(v));
    p(v.queue.splice(0));
  }

  private unwatch(v: View): void {
    if (v.player !== null) this.d.emitServer('liveStop', `e.${v.id}.x`, { player: Number(v.player) });
    v.player = v.sid = null;
  }

  private drop(v: View): void {
    if (this.views.get(v.id) !== v) return;
    this.views.delete(v.id);
    this.d.clearTimeout(v.timer);
    this.unwatch(v);
    this.answer(v);
  }
}
