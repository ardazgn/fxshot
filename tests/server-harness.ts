// Shared fakes for the server tests (not a test file itself).
import { mkdtempSync, promises as fsp, rmSync } from 'node:fs';
import * as os from 'node:os';
import * as nodePath from 'node:path';
import { DEFAULT_CONFIG, mergeConfig } from '../src/shared/config';
import type { Config } from '../src/shared/config';
import type { HttpRequestLike, HttpResponseLike } from '../src/server/http';
import { RequestManager } from '../src/server/requests';
import type { CaptureInfo, RequestManagerDeps } from '../src/server/requests';
import type { Capture, Logger, TargetResult } from '../src/server/targets';
import type { ServerRequest } from '../src/shared/protocol';

const tmpRoots: string[] = [];
process.on('exit', () => {
  for (const d of tmpRoots) rmSync(d, { recursive: true, force: true });
});
/** A fresh temp folder that is removed when the test process exits. */
export function tempDir(prefix = 'fxshot-test-'): string {
  const d = mkdtempSync(nodePath.join(os.tmpdir(), prefix));
  tmpRoots.push(d);
  return d;
}

export const PNG = (extra = 16): Uint8Array => {
  const b = new Uint8Array(8 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let i = 8; i < b.length; i++) b[i] = i & 0xff;
  return b;
};
export const WEBM = (extra = 16): Uint8Array => {
  const b = new Uint8Array(4 + extra);
  b.set([0x1a, 0x45, 0xdf, 0xa3]);
  return b;
};

export function testConfig(over: Record<string, unknown> = {}): Config {
  const base = {
    targets: {
      reports: { type: 'discord', webhook: 'https://discord.com/api/webhooks/123/SECRETTOKEN', maxBytes: 20971520 },
      archive: { type: 'http', url: 'https://store.example.com/up/KEY123', field: 'file', headers: { Authorization: 'Bearer HEADERSECRET' } },
      tiny: { type: 'http', url: 'https://tiny.example.com/u', field: 'f', headers: {}, maxBytes: 65536 },
    },
    ...over,
  };
  return mergeConfig(base, () => '').config;
}

export function makeLog() {
  const lines: string[] = [];
  const log: Logger = {
    info: (m) => lines.push('I ' + m),
    warn: (m) => lines.push('W ' + m),
    error: (m) => lines.push('E ' + m),
  };
  return { log, lines };
}

export function makeHarness(over: Partial<RequestManagerDeps> = {}, cfgOver: Record<string, unknown> = {}) {
  let t = 1_000_000;
  let ctr = 1;
  const timers: { fn: () => void; at: number; id: number; cleared: boolean }[] = [];
  const sent: { player: string; payload: ServerRequest }[] = [];
  const captured: CaptureInfo[] = [];
  const delivered: { cap: Capture; targets: string[]; /** snapshot of the temp file at delivery time */ fileBytes?: Uint8Array }[] = [];
  const tmpDir = nodePath.join(tempDir(), '.tmp');
  const { log, lines } = makeLog();
  const config = testConfig(cfgOver);
  const h = {
    config,
    lines,
    sent,
    captured,
    delivered,
    tmpDir,
    deliverResults: ((cap: Capture, targets: string[]): TargetResult[] =>
      targets.map((tg) => (tg === 'disk' ? { ok: true, target: tg, path: '/saved/' + cap.id + '.png' } : tg === 'callback' ? { ok: true, target: tg, data: 'data:image/png;base64,AAAA' } : { ok: true, target: tg, url: 'https://cdn/x.png' }))) as (c: Capture, t: string[]) => TargetResult[],
    advance(ms: number) {
      t += ms;
      for (const tm of timers.filter((x) => !x.cleared && x.at <= t).sort((a, b) => a.at - b.at)) {
        tm.cleared = true;
        tm.fn();
      }
    },
    online: new Set(['1', '2', '3']),
    manager: undefined as unknown as RequestManager,
  };
  h.manager = new RequestManager({
    config,
    resourceName: 'fxshot',
    now: () => t,
    random: (n) => {
      const u = new Uint8Array(n);
      for (let i = 0; i < n; i++) u[i] = (ctr++ * 37 + i * 11) & 0xff;
      return u;
    },
    timers: {
      set: (fn, ms) => {
        const tm = { fn, at: t + ms, id: timers.length, cleared: false };
        timers.push(tm);
        return tm;
      },
      clear: (hd) => {
        if (hd) (hd as { cleared: boolean }).cleared = true;
      },
    },
    sendRequest: (player, payload) => sent.push({ player, payload }),
    playerName: (p) => (h.online.has(p) ? 'Player' + p : undefined),
    tmpDir,
    serverName: () => 'Test ^1Server',
    deliver: async (cap, targets) => {
      const fileBytes = cap.path ? new Uint8Array(await fsp.readFile(cap.path)) : undefined;
      delivered.push({ cap, targets, fileBytes });
      return h.deliverResults(cap, targets);
    },
    emitCaptured: (i) => captured.push(i),
    log,
    ...over,
  });
  return h;
}

export const flush = () => new Promise<void>((r) => setTimeout(r, 0));
/** Polls until `cond()` holds (disk work is real in the stream tests). */
export async function waitFor(cond: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

export interface FakeReq extends HttpRequestLike {
  bodyRead: boolean;
  fire(data: ArrayBuffer | ArrayBufferView | string): void;
}
export function fakeReq(path: string, o: { method?: string; headers?: Record<string, string>; body?: Uint8Array | 'manual' } = {}): FakeReq {
  let handler: ((d: ArrayBuffer | ArrayBufferView | string) => void) | undefined;
  const req: FakeReq = {
    path,
    method: o.method ?? 'POST',
    headers: o.headers ?? {},
    bodyRead: false,
    setDataHandler(cb) {
      req.bodyRead = true;
      handler = cb;
      if (o.body && o.body !== 'manual') cb(o.body.buffer.slice(o.body.byteOffset, o.body.byteOffset + o.body.byteLength) as ArrayBuffer);
    },
    fire(d) {
      handler!(d);
    },
  };
  return req;
}
export function fakeRes() {
  const r = {
    status: 0,
    headers: {} as Record<string, string>,
    body: '',
    sends: 0,
    writeHead(s: number, h?: Record<string, string>) {
      r.status = s;
      r.headers = h ?? {};
    },
    send(b?: string) {
      r.sends++;
      r.body = b ?? '';
    },
    json: () => JSON.parse(r.body),
  };
  return r as typeof r & HttpResponseLike;
}
export { DEFAULT_CONFIG };
