// Real I/O for target delivery: node:https / node:http (no global fetch on older FXServer Node).
import { createReadStream } from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import type { HttpSender, PutSender } from './targets';

const MAX_RESPONSE_BYTES = 256 * 1024;

export const nodeHttpSender: HttpSender = (req) =>
  new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      reject(new Error('invalid target URL'));
      return;
    }
    const mod = url.protocol === 'http:' ? http : https;
    const headers: Record<string, string | number> = req.method === 'GET' ? { ...req.headers } : { ...req.headers, 'Content-Length': req.body.length };
    const r = mod.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: url.pathname + url.search,
        method: req.method,
        headers,
        auth: url.username ? `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}` : undefined,
        timeout: req.timeoutMs,
      },
      (res) => {
        const parts: Buffer[] = [];
        let n = 0;
        res.on('data', (c: Buffer) => {
          if (n < MAX_RESPONSE_BYTES) {
            parts.push(c);
            n += c.length;
          }
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers as Record<string, string | string[] | undefined>, body: Buffer.concat(parts).toString('utf8') }),
        );
        res.on('error', reject);
      },
    );
    // Hard deadline for the whole exchange, not only socket idleness.
    const hard = setTimeout(() => r.destroy(new Error('timeout')), req.timeoutMs);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', (e) => {
      clearTimeout(hard);
      reject(e);
    });
    r.on('close', () => clearTimeout(hard));
    r.end(req.method === 'GET' ? undefined : Buffer.from(req.body.buffer, req.body.byteOffset, req.body.byteLength));
  });

/** Streamed PUT: the body comes from a file (or memory) without being loaded whole. */
export const nodePutSender: PutSender = (req) =>
  new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      reject(new Error('invalid target URL'));
      return;
    }
    const mod = url.protocol === 'http:' ? http : https;
    const headers: Record<string, string | number> = { ...req.headers, 'Content-Length': req.size };
    const r = mod.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: url.pathname + url.search,
        method: 'PUT',
        headers,
        timeout: req.timeoutMs,
      },
      (res) => {
        const parts: Buffer[] = [];
        let n = 0;
        res.on('data', (c: Buffer) => {
          if (n < MAX_RESPONSE_BYTES) {
            parts.push(c);
            n += c.length;
          }
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers as Record<string, string | string[] | undefined>, body: Buffer.concat(parts).toString('utf8') }),
        );
        res.on('error', reject);
      },
    );
    const hard = setTimeout(() => r.destroy(new Error('timeout')), req.timeoutMs);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', (e) => {
      clearTimeout(hard);
      reject(e);
    });
    r.on('close', () => clearTimeout(hard));
    if (req.bodyPath) {
      const s = createReadStream(req.bodyPath);
      s.on('error', (e) => r.destroy(e));
      s.pipe(r);
    } else {
      r.end(req.body ? Buffer.from(req.body.buffer, req.body.byteOffset, req.body.byteLength) : undefined);
    }
  });
