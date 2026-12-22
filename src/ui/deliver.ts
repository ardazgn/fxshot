// Delivery of a finished Blob: data URI to the client, FormData to a URL, or chunks to the server.
// GLUE CODE around fetch/FileReader; the chunk state machine itself is in upload.ts (tested).
import type { CaptureMeta, Deliver, NuiChunkBody, NuiResultBody } from '../shared/protocol';
import { mimeToExt } from '../shared/options';
import { effectiveUploadMode, runServerUpload } from './upload';

export interface DeliverContext {
  id: string;
  /** NUI -> client callback. */
  post(name: string, body: unknown): Promise<void>;
}

export function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error ?? new Error('FileReader failed'));
    fr.readAsDataURL(blob);
  });
}

async function fetchText(url: string, init: RequestInit, timeoutMs: number): Promise<string> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function deliverBlob(blob: Blob, meta: CaptureMeta, d: Deliver, cx: DeliverContext): Promise<NuiResultBody> {
  const id = cx.id;
  if (d.mode === 'callback') {
    return { id, ok: true, data: await blobToDataUri(blob), meta };
  }
  if (d.mode === 'url') {
    const fd = new FormData();
    fd.append(d.field, blob, 'screenshot.' + mimeToExt(meta.mime));
    try {
      const text = await fetchText(d.url, { method: 'POST', headers: d.headers, body: fd }, 60_000);
      return { id, ok: true, response: text, meta };
    } catch {
      return { id, ok: false, error: 'upload_failed', meta };
    }
  }
  // server
  const out = await runServerUpload(
    {
      read: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()),
      // No headers and an ArrayBuffer body keep this a CORS "simple request" (no preflight).
      post: (url, body) =>
        fetchText(url, { method: 'POST', body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer, credentials: 'omit' }, 30_000),
      latent: (c) => {
        const chunk: NuiChunkBody = { id, token: d.token, index: c.index, total: c.total, size: c.size, mime: c.mime, data: c.data, meta: c.meta };
        return cx.post('fxshot_chunk', chunk);
      },
    },
    { endpoint: d.endpoint, size: blob.size, mime: meta.mime, chunkBytes: d.chunkBytes,
      // NUI is https and FXServer is http: skip a request the browser would block (and log as mixed content).
      uploadMode: effectiveUploadMode(d.uploadMode, location.href, d.endpoint),
      meta: { width: meta.width, height: meta.height, durationMs: meta.durationMs, blank: meta.blank, placeholder: meta.placeholder, hash: meta.hash, thumb: meta.thumb } },
  );
  return out.ok ? { id, ok: true, response: out.response, meta } : { id, ok: false, error: out.error, meta };
}
