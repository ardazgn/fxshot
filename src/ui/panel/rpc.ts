// NUI -> client -> server request/answer plumbing of the panel. Answers come back as `res` messages.
import type { PanelResult } from '../../shared/panelops';

export type Post = (name: string, body: unknown) => Promise<void>;

interface Pending {
  resolve: (r: PanelResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

let counter = 0;
export function newRid(): string {
  counter = (counter + 1) % 1_000_000;
  return `p${counter.toString(36)}${Math.floor(Math.random() * 0xfffff).toString(36)}`;
}

export class Rpc {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly post: Post) {}

  /** Sends an op; resolves with the server's answer or `{ ok:false, error:'timeout' }`. */
  call(op: string, args?: unknown, rid: string = newRid(), timeoutMs = 25_000): Promise<PanelResult> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(rid);
        resolve({ ok: false, error: 'timeout' });
      }, timeoutMs);
      this.pending.set(rid, { resolve, timer });
      void this.post('fxshot_panel', { op, rid, args });
    });
  }

  /** Fire and forget (no answer awaited). */
  notify(op: string, args?: unknown): void {
    void this.post('fxshot_panel', { op, rid: newRid(), args });
  }

  /** `res` message from the client. */
  onRes(rid: string, result: PanelResult): void {
    const p = this.pending.get(rid);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(rid);
    p.resolve(result);
  }

  close(): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error: 'timeout' });
    }
    this.pending.clear();
  }
}
