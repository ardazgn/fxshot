// Admin panel, client side (DESIGN 9.6): opens the NUI overlay, forwards NUI ops to the server and server
// answers/events/media/live frames back to the NUI. No FiveM globals here (injected), so it is unit tested.
import type { LiveFrame, NuiMessage } from '../shared/protocol';
import { parseSignal } from '../shared/signaling';

export interface PanelBridgeDeps {
  sendNui: (msg: NuiMessage) => void;
  setFocus: (on: boolean) => void;
  /** `emitNet('fxshot:panel', op, rid, args)` */
  emitServer: (op: string, rid: string, args: unknown) => void;
  /** start/stop the per-frame DisableControlAction for ESC / pause menu */
  blockControls: (on: boolean) => void;
  setTimeout: (fn: () => void, ms: number) => unknown;
}

const OP_RE = /^[A-Za-z]{1,24}$/;
const RID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
/** The pause menu opens on the key press; keep the controls disabled a moment after closing. */
export const UNBLOCK_DELAY_MS = 250;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export class PanelBridge {
  private isOpen = false;
  /** players this panel watches (or asked to watch): ended when the panel closes, whatever the page still sends */
  private readonly watched = new Set<number>();
  private stops = 0;

  constructor(private readonly d: PanelBridgeDeps) {}

  get open(): boolean {
    return this.isOpen;
  }

  private nui(ev: string, data: unknown): void {
    this.d.sendNui({ type: 'panel', ev, data });
  }

  /** `fxshot:panel:open` from the server. */
  onOpen(payload: unknown): void {
    if (!isRecord(payload)) return;
    // without `start` the page builds a new panel; with it, an open panel keeps its live views
    if (!isRecord(payload.start)) this.stopWatching();
    this.isOpen = true;
    this.d.blockControls(true);
    this.d.setFocus(true);
    this.nui('open', payload);
  }

  close(): void {
    const was = this.isOpen;
    this.isOpen = false;
    this.stopWatching();
    this.d.setFocus(false);
    this.nui('close', {});
    if (was) this.d.setTimeout(() => this.d.blockControls(false), UNBLOCK_DELAY_MS);
  }

  private stopWatching(): void {
    for (const player of this.watched) this.d.emitServer('liveStop', `c.${++this.stops}`, { player });
    this.watched.clear();
  }

  /** NUI callback `fxshot_panel` { op, rid, args }. */
  onNui(body: unknown): void {
    if (!isRecord(body) || typeof body.op !== 'string' || !OP_RE.test(body.op)) return;
    if (body.op === 'close') return this.close();
    if (!this.isOpen || typeof body.rid !== 'string' || !RID_RE.test(body.rid)) return;
    const player = isRecord(body.args) ? Number(body.args.player) : NaN;
    if (body.op === 'liveStart' && Number.isInteger(player)) this.watched.add(player);
    else if (body.op === 'liveStop') this.watched.delete(player);
    this.d.emitServer(body.op, body.rid, body.args);
  }

  onRes(rid: unknown, result: unknown): void {
    if (this.isOpen && typeof rid === 'string' && isRecord(result)) this.nui('res', { rid, result });
  }

  onEv(name: unknown, data: unknown): void {
    if (name === 'liveEnded' && isRecord(data)) this.watched.delete(Number(data.player));
    if (this.isOpen && typeof name === 'string') this.nui('event', { name, data });
  }

  onMedia(rid: unknown, seq: unknown, offset: unknown, total: unknown, mime: unknown, data: unknown): void {
    if (!this.isOpen || typeof rid !== 'string' || typeof data !== 'string' || typeof mime !== 'string') return;
    if (!Number.isInteger(seq) || !Number.isInteger(offset) || !Number.isInteger(total)) return;
    this.nui('media', { rid, seq, offset, total, mime, data });
  }

  /** `fxshot:lframe` for a watching admin. */
  onLiveFrame(frame: unknown): void {
    if (!this.isOpen || !isRecord(frame) || typeof frame.sid !== 'string' || typeof frame.data !== 'string') return;
    this.nui('lframe', frame as unknown as LiveFrame);
  }

  /**
   * `fxshot:rtc` for the watcher role: signaling from the watched player, handed to the admin's live tile. Dropped
   * while the panel is closed (nobody can answer).
   */
  onRtc(sid: unknown, peer: unknown, raw: unknown): void {
    if (!this.isOpen || typeof sid !== 'string' || sid.length > 64) return;
    const p = typeof peer === 'number' ? String(peer) : peer;
    if (typeof p !== 'string' || !/^\d{1,5}$/.test(p)) return;
    const msg = parseSignal(raw, 'player') ?? parseSignal(raw, 'watcher');
    if (msg) this.nui('rtc', { sid, peer: p, msg });
  }
}
