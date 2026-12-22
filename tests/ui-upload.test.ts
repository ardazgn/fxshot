import { describe, it, expect } from 'vitest';
import {
  effectiveUploadMode,
  isMixedContentBlocked,
  HTTP_THUMB_MAX, buildChunkUrl, latentChunkBytes, parseChunkReply, planChunks, runServerUpload, toBase64,
} from '../src/ui/upload';
import type { LatentChunk, UploadDeps } from '../src/ui/upload';

describe('planChunks', () => {
  it('slices exactly', () => {
    expect(planChunks(10, 4)).toEqual([
      { index: 0, start: 0, end: 4 },
      { index: 1, start: 4, end: 8 },
      { index: 2, start: 8, end: 10 },
    ]);
    expect(planChunks(8, 4)).toHaveLength(2);
    expect(planChunks(1, 4)).toEqual([{ index: 0, start: 0, end: 1 }]);
  });
  it('rejects empty/invalid', () => {
    expect(planChunks(0, 4)).toEqual([]);
    expect(planChunks(5, 0)).toEqual([]);
  });
});

describe('helpers', () => {
  it('latent chunk size is capped at 256 KiB', () => {
    expect(latentChunkBytes(819200)).toBe(262144);
    expect(latentChunkBytes(1000)).toBe(1000);
    expect(latentChunkBytes(NaN)).toBe(262144);
  });
  it('builds the chunk url', () => {
    expect(buildChunkUrl('http://1.2.3.4:30120/fxshot/up/abc', 2, 5, 999, 'video/webm;codecs=vp9')).toBe(
      'http://1.2.3.4:30120/fxshot/up/abc?i=2&n=5&size=999&mime=video%2Fwebm%3Bcodecs%3Dvp9',
    );
    expect(buildChunkUrl('http://x/y?a=1', 0, 1, 1, 'image/png')).toContain('?a=1&i=0');
  });
  it('base64 matches Buffer for big input', () => {
    const b = new Uint8Array(100_000).map((_, i) => (i * 31) & 255);
    expect(toBase64(b)).toBe(Buffer.from(b).toString('base64'));
  });
  it('parses replies', () => {
    expect(parseChunkReply('{"ok":true,"done":false}')).toEqual({ kind: 'more' });
    expect(parseChunkReply('{"ok":true,"done":true,"result":{"a":1}}')).toEqual({ kind: 'done', result: { a: 1 } });
    expect(parseChunkReply('{"ok":false,"error":"too_large"}')).toEqual({ kind: 'error', error: 'too_large' });
    expect(parseChunkReply('{"ok":false,"error":"weird"}')).toEqual({ kind: 'error', error: 'upload_failed' });
    expect(parseChunkReply('<html>')).toEqual({ kind: 'invalid' });
    expect(parseChunkReply('null')).toEqual({ kind: 'invalid' });
    expect(parseChunkReply('{}')).toEqual({ kind: 'invalid' });
  });
});

function fakeDeps(payload: Uint8Array, post: UploadDeps['post']) {
  const latent: LatentChunk[] = [];
  const reads: [number, number][] = [];
  const deps: UploadDeps = {
    read: async (s, e) => {
      reads.push([s, e]);
      return payload.subarray(s, e);
    },
    post,
    latent: async (c) => {
      latent.push(c);
    },
  };
  return { deps, latent, reads };
}

const payload = new Uint8Array(10).map((_, i) => i);
const P = { endpoint: 'http://h/f/up/t', size: 10, mime: 'image/png', chunkBytes: 4, uploadMode: 'auto' as const };

describe('runServerUpload', () => {
  it('sends sequential chunks and returns the final result', async () => {
    const urls: string[] = [];
    const sizes: number[] = [];
    const { deps } = fakeDeps(payload, async (url, body) => {
      urls.push(url);
      sizes.push(body.length);
      return urls.length < 3 ? '{"ok":true,"done":false}' : '{"ok":true,"done":true,"result":{"bytes":10}}';
    });
    const r = await runServerUpload(deps, P);
    expect(r).toEqual({ ok: true, via: 'http', response: '{"bytes":10}' });
    expect(sizes).toEqual([4, 4, 2]);
    expect(urls[1]).toContain('i=1&n=3&size=10');
  });
  it('stops on server error', async () => {
    let n = 0;
    const { deps } = fakeDeps(payload, async () => (++n === 2 ? '{"ok":false,"error":"too_large"}' : '{"ok":true,"done":false}'));
    expect(await runServerUpload(deps, P)).toEqual({ ok: false, error: 'too_large' });
    expect(n).toBe(2);
  });
  it('fails when the server never says done', async () => {
    const { deps } = fakeDeps(payload, async () => '{"ok":true,"done":false}');
    expect(await runServerUpload(deps, P)).toEqual({ ok: false, error: 'upload_failed' });
  });
  it('fails on garbage replies', async () => {
    const { deps } = fakeDeps(payload, async () => 'nope');
    expect(await runServerUpload(deps, P)).toEqual({ ok: false, error: 'upload_failed' });
  });
  it('auto: network error on the first chunk falls back to latent', async () => {
    const { deps, latent } = fakeDeps(payload, async () => {
      throw new TypeError('Failed to fetch');
    });
    const r = await runServerUpload(deps, { ...P, chunkBytes: 1_000_000 });
    expect(r).toEqual({ ok: true, via: 'latent', response: '' });
    expect(latent).toHaveLength(1);
    expect(latent[0]).toMatchObject({ index: 0, total: 1, size: 10, mime: 'image/png' });
    expect(Buffer.from(latent[0]!.data, 'base64')).toEqual(Buffer.from(payload));
  });
  it('auto: network error on a later chunk is a failure', async () => {
    let n = 0;
    const { deps, latent } = fakeDeps(payload, async () => {
      if (++n === 2) throw new Error('net');
      return '{"ok":true,"done":false}';
    });
    expect(await runServerUpload(deps, P)).toEqual({ ok: false, error: 'upload_failed' });
    expect(latent).toHaveLength(0);
  });
  it('http mode never falls back', async () => {
    const { deps, latent } = fakeDeps(payload, async () => {
      throw new Error('net');
    });
    expect(await runServerUpload(deps, { ...P, uploadMode: 'http' })).toEqual({ ok: false, error: 'upload_failed' });
    expect(latent).toHaveLength(0);
  });
  it('latent mode skips HTTP and splits into <=256 KiB chunks', async () => {
    const big = new Uint8Array(600_000);
    let posts = 0;
    const { deps, latent } = fakeDeps(big, async () => {
      posts++;
      return '';
    });
    const r = await runServerUpload(deps, { endpoint: 'e', size: big.length, mime: 'video/webm', chunkBytes: 819200, uploadMode: 'latent' });
    expect(r.ok).toBe(true);
    expect(posts).toBe(0);
    expect(latent.map((c) => c.index)).toEqual([0, 1, 2]);
    expect(latent.every((c) => c.total === 3 && c.size === 600_000)).toBe(true);
  });
  it('rejects an empty payload and reader errors', async () => {
    const { deps } = fakeDeps(payload, async () => '');
    expect(await runServerUpload(deps, { ...P, size: 0 })).toEqual({ ok: false, error: 'capture_failed' });
    const bad: UploadDeps = { ...deps, read: async () => { throw new Error('x'); } };
    expect(await runServerUpload(bad, P)).toEqual({ ok: false, error: 'upload_failed' });
  });
});

describe('capture meta passthrough', () => {
  const meta = { width: 1280, height: 720, durationMs: 4999.6, blank: true, placeholder: false, hash: 'ab12cd34' };
  it('adds w/h/d/blank/ph/hash to the chunk url', () => {
    const u = buildChunkUrl('http://h/up/t', 0, 1, 5, 'image/png', meta);
    expect(u).toContain('&w=1280&h=720&d=5000&blank=1&hash=ab12cd34');
    expect(u).not.toContain('ph=1');
    expect(buildChunkUrl('http://h/up/t', 0, 1, 5, 'image/png', { ...meta, placeholder: true, blank: false, durationMs: undefined })).toContain('&ph=1');
  });
  it('sends meta on every http chunk and on latent chunks', async () => {
    const urls: string[] = [];
    const a = fakeDeps(payload, async (url) => {
      urls.push(url);
      return urls.length < 3 ? '{"ok":true,"done":false}' : '{"ok":true,"done":true,"result":{}}';
    });
    await runServerUpload(a.deps, { ...P, meta });
    expect(urls.every((u) => u.includes('&w=1280&h=720'))).toBe(true);
    const b = fakeDeps(payload, async () => '');
    await runServerUpload(b.deps, { ...P, uploadMode: 'latent', meta });
    expect(b.latent[0]!.meta).toEqual(meta);
  });
});

describe('thumbnail meta (9.2)', () => {
  const meta = { width: 8, height: 8, blank: false, placeholder: false, hash: 'ab', thumb: 'QUJD+/==' };
  it('adds a short thumbnail to the chunk url, skips one that is too long', () => {
    expect(buildChunkUrl('http://h/up/t', 0, 1, 5, 'image/png', meta)).toContain('&th=' + encodeURIComponent('QUJD+/=='));
    expect(buildChunkUrl('http://h/up/t', 0, 1, 5, 'image/png', { ...meta, thumb: 'A'.repeat(HTTP_THUMB_MAX + 1) })).not.toContain('th=');
    expect(buildChunkUrl('http://h/up/t', 0, 1, 5, 'image/png', { ...meta, thumb: undefined })).not.toContain('th=');
  });
  it('http: the thumbnail rides on the last chunk only; latent the same', async () => {
    const big = new Uint8Array(3000);
    const urls: string[] = [];
    const a = fakeDeps(big, async (url) => {
      urls.push(url);
      return urls.length < 3 ? '{"ok":true,"done":false}' : '{"ok":true,"done":true,"result":{}}';
    });
    await runServerUpload(a.deps, { endpoint: 'http://h/up/t', size: 3000, mime: 'image/png', chunkBytes: 1000, uploadMode: 'http', meta });
    expect(urls.map((u) => u.includes('th='))).toEqual([false, false, true]);
    const b = fakeDeps(big, async () => '');
    await runServerUpload(b.deps, { endpoint: 'http://h/up/t', size: 3000, mime: 'image/png', chunkBytes: 1000, uploadMode: 'latent', meta });
    expect(b.latent.map((c) => c.meta?.thumb)).toEqual([undefined, undefined, 'QUJD+/==']);
    expect(b.latent.every((c) => c.meta?.hash === 'ab')).toBe(true);
  });
});

describe('isMixedContentBlocked / effectiveUploadMode', () => {
  const page = 'https://cfx-nui-fxshot/dist/ui.html';
  it('blocks http to a LAN or public host from the https NUI page', () => {
    expect(isMixedContentBlocked(page, 'http://192.168.1.4:30120/fxshot/up/x')).toBe(true);
    expect(isMixedContentBlocked(page, 'http://203.0.113.5:30120/fxshot/up/x')).toBe(true);
  });
  it('allows loopback, https targets and non-https pages', () => {
    expect(isMixedContentBlocked(page, 'http://127.0.0.1:30120/fxshot/up/x')).toBe(false);
    expect(isMixedContentBlocked(page, 'http://localhost:30120/x')).toBe(false);
    expect(isMixedContentBlocked(page, 'http://[::1]:30120/x')).toBe(false);
    expect(isMixedContentBlocked(page, 'https://example.com/x')).toBe(false);
    expect(isMixedContentBlocked('nui://fxshot/ui.html', 'http://192.168.1.4:30120/x')).toBe(false);
    expect(isMixedContentBlocked(page, 'not a url')).toBe(false);
  });
  it('only rewrites auto', () => {
    const lan = 'http://192.168.1.4:30120/fxshot/up/x';
    expect(effectiveUploadMode('auto', page, lan)).toBe('latent');
    expect(effectiveUploadMode('http', page, lan)).toBe('http');
    expect(effectiveUploadMode('auto', page, 'http://127.0.0.1:30120/x')).toBe('auto');
  });
});
