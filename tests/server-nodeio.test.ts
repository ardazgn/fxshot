import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { nodeHttpSender } from '../src/server/nodeio';

let server: http.Server;
let base = '';
let seen: { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: Buffer }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(parts) });
      if (req.url?.startsWith('/slow')) return; // never answers
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe('nodeHttpSender', () => {
  it('posts the body with headers and returns status/body', async () => {
    seen = [];
    const r = await nodeHttpSender({ url: base + '/a?x=1', method: 'POST', headers: { 'X-Test': 'y' }, body: new Uint8Array([1, 2, 3]), timeoutMs: 5000 });
    expect(r.status).toBe(201);
    expect(r.body).toBe('{"ok":true}');
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/a?x=1' });
    expect(seen[0]!.headers['x-test']).toBe('y');
    expect(seen[0]!.headers['content-length']).toBe('3');
    expect(Array.from(seen[0]!.body)).toEqual([1, 2, 3]);
  });

  it('times out', async () => {
    await expect(nodeHttpSender({ url: base + '/slow', method: 'POST', headers: {}, body: new Uint8Array(1), timeoutMs: 150 })).rejects.toThrow();
  });

  it('rejects invalid URLs', async () => {
    expect((await nodeHttpSender({ url: base + '/a?x=1', method: 'GET', headers: {}, body: new Uint8Array(0), timeoutMs: 5000 })).status).toBeGreaterThan(0);
    await expect(nodeHttpSender({ url: 'not a url', method: 'POST', headers: {}, body: new Uint8Array(1), timeoutMs: 100 })).rejects.toThrow('invalid');
  });
});
