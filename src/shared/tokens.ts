export interface TokenStoreDeps {
  now: () => number;
  /** Returns `n` random bytes (the server passes crypto.randomBytes). */
  random: (n: number) => Uint8Array;
}

interface Entry<T> {
  data: T;
  expires: number;
}

export class TokenStore<T> {
  private readonly map = new Map<string, Entry<T>>();

  constructor(private readonly deps: TokenStoreDeps) {}

  create(data: T, ttlMs: number): string {
    let token: string;
    do {
      const bytes = this.deps.random(16);
      token = '';
      for (let i = 0; i < 16; i++) token += (bytes[i]! & 0xff).toString(16).padStart(2, '0');
    } while (this.map.has(token));
    this.map.set(token, { data, expires: this.deps.now() + ttlMs });
    return token;
  }

  get(token: string): T | undefined {
    const e = this.map.get(token);
    if (!e) return undefined;
    if (e.expires <= this.deps.now()) {
      this.map.delete(token);
      return undefined;
    }
    return e.data;
  }

  /** One-time retrieval: returns the data and removes it. */
  take(token: string): T | undefined {
    const data = this.get(token);
    if (data !== undefined) this.map.delete(token);
    return data;
  }

  delete(token: string): boolean {
    return this.map.delete(token);
  }

  get size(): number {
    return this.map.size;
  }

  /** Live (non-expired) entries. */
  entries(): [string, T][] {
    const now = this.deps.now();
    const out: [string, T][] = [];
    for (const [k, e] of this.map) if (e.expires > now) out.push([k, e.data]);
    return out;
  }

  /** Removes and returns expired entries. */
  sweep(): { token: string; data: T }[] {
    const now = this.deps.now();
    const expired: { token: string; data: T }[] = [];
    for (const [token, e] of this.map) {
      if (e.expires <= now) {
        expired.push({ token, data: e.data });
        this.map.delete(token);
      }
    }
    return expired;
  }
}
