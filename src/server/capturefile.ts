// Disk side of streamed clips (DESIGN 9.2): pieces are written at their offset into `<saveDir>/.tmp/<id>.part`,
// then the WebM head gets its duration patch and the file is hashed. Real fs, tested against a temp directory.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fsp } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import * as nodePath from 'node:path';
import { patchWebmDuration } from '../shared/webm';

/** Head of a WebM file that the duration patch may rewrite. */
export const WEBM_HEAD_BYTES = 16384;

/** One `.part` file; writes run strictly one after another so a failure surfaces in `settle()`. */
export class PartFile {
  private fh: FileHandle | undefined;
  private chain: Promise<void> = Promise.resolve();
  private error: unknown;
  private done = false;

  constructor(readonly path: string) {}

  /** Queues a write of `bytes` at `offset`. Never throws; errors are reported by `settle()`. */
  write(offset: number, bytes: Uint8Array): void {
    this.chain = this.chain.then(async () => {
      if (this.error !== undefined || this.done) return;
      try {
        if (!this.fh) {
          await fsp.mkdir(nodePath.dirname(this.path), { recursive: true });
          this.fh = await fsp.open(this.path, 'w');
        }
        let written = 0;
        while (written < bytes.length) {
          const r = await this.fh.write(bytes, written, bytes.length - written, offset + written);
          if (r.bytesWritten <= 0) throw new Error('short write');
          written += r.bytesWritten;
        }
      } catch (e) {
        this.error = e;
      }
    });
  }

  /** Resolves once every queued write ran; rejects with the first write error. */
  async settle(): Promise<void> {
    await this.chain;
    if (this.error !== undefined) throw this.error;
  }

  /** Waits for the queue, then closes the handle (the file stays). */
  async close(): Promise<void> {
    await this.chain;
    this.done = true;
    const fh = this.fh;
    this.fh = undefined;
    if (fh) await fh.close();
  }

  /** Abort: closes and deletes the file. Never throws. */
  async discard(): Promise<void> {
    try {
      await this.chain;
    } catch {
      /* ignore */
    }
    this.done = true;
    try {
      await this.fh?.close();
    } catch {
      /* ignore */
    }
    this.fh = undefined;
    await fsp.unlink(this.path).catch(() => undefined);
  }
}

export async function readHead(path: string, n = WEBM_HEAD_BYTES): Promise<Uint8Array> {
  const fh = await fsp.open(path, 'r');
  try {
    const buf = new Uint8Array(n);
    const r = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, r.bytesRead);
  } finally {
    await fh.close();
  }
}

/** sha256 (hex) and size of a file, streamed. */
export function hashFile(path: string): Promise<{ sha256: string; size: number }> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    let size = 0;
    const s = createReadStream(path);
    s.on('data', (c: string | Buffer) => {
      const b = typeof c === 'string' ? Buffer.from(c) : c;
      size += b.length;
      h.update(b);
    });
    s.on('error', reject);
    s.on('end', () => resolve({ sha256: h.digest('hex'), size }));
  });
}

/**
 * Applies the WebM duration patch to the head of `path`. If the patch changes the head, a new file (patched head +
 * the untouched rest, copied as a stream) replaces `path`; otherwise the file stays as it is.
 * Returns true when the file was rewritten. Never throws for an unpatchable layout.
 */
export async function patchDurationOnDisk(path: string, durationMs: number | undefined): Promise<boolean> {
  if (durationMs === undefined || !(durationMs > 0)) return false;
  let patch: ReturnType<typeof patchWebmDuration> = null;
  try {
    patch = patchWebmDuration(await readHead(path), durationMs);
  } catch {
    return false;
  }
  if (!patch) return false;
  const out = path + '.fin';
  try {
    await new Promise<void>((resolve, reject) => {
      const w = createWriteStream(out);
      w.on('error', reject);
      w.on('finish', () => resolve());
      w.write(patch!.bytes);
      const r = createReadStream(path, { start: patch!.replaced });
      r.on('error', (e) => {
        w.destroy();
        reject(e);
      });
      r.pipe(w);
    });
    await fsp.rename(out, path);
    return true;
  } catch {
    await fsp.unlink(out).catch(() => undefined);
    return false;
  }
}

/** Startup cleanup: deletes leftover `.part` / `.fin` files in the temp folder. Returns how many were removed. */
export async function cleanTmp(tmpDir: string): Promise<number> {
  let n = 0;
  let names: string[];
  try {
    names = await fsp.readdir(tmpDir);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!/\.(part|fin)$/.test(name)) continue;
    try {
      await fsp.unlink(nodePath.join(tmpDir, name));
      n++;
    } catch {
      /* ignore */
    }
  }
  return n;
}
