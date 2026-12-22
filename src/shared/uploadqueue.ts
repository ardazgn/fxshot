// Client-side queue for uploads over latent events, used when the server limits latent fragments (relaylimit.ts).
//
// FiveM paces every latent event on its own, so pieces handed over at once add up to a multiple of the rate. Here the
// next piece goes out only when the time the previous one needs has passed. Pure; the timer is injected.
import { LATENT_FRAGMENT_BYTES, fragmentsOf } from './relaylimit';

interface Item {
  chars: number;
  send: (bytesPerSecond: number) => void;
}

export class UploadQueue {
  private items: Item[] = [];
  private waiting = false;

  constructor(
    private readonly setTimeout: (fn: () => void, ms: number) => unknown,
    /** fragments per second right now */
    private readonly rate: () => number,
    /** the last piece had its time */
    private readonly onIdle: () => void,
  ) {}

  get busy(): boolean {
    return this.waiting;
  }

  push(chars: number, send: (bytesPerSecond: number) => void): void {
    this.items.push({ chars, send });
    if (!this.waiting) this.next();
  }

  /** Drops what was not sent yet (the request failed). */
  clear(): void {
    this.items = [];
  }

  private next(): void {
    const it = this.items.shift();
    if (!it) {
      this.waiting = false;
      this.onIdle();
      return;
    }
    this.waiting = true;
    const perSecond = Math.max(1, this.rate());
    this.setTimeout(() => this.next(), Math.ceil((fragmentsOf(it.chars) / perSecond) * 1000));
    it.send(Math.floor(perSecond * LATENT_FRAGMENT_BYTES));
  }
}
