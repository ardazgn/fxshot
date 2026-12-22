// 9.2 thumbnails: JPEG q0.7 fitting 320x180, base64. GLUE CODE (2D canvas); the sizing math is src/shared/thumb.ts.
import { THUMB_MAX_B64 } from '../shared/protocol';
import { fitInside } from '../shared/thumb';
import { toBase64 } from './upload';

/** Synchronously copies `src` (current pixels) into a small canvas; later changes to `src` do not matter. */
export function thumbCanvas(src: HTMLCanvasElement | OffscreenCanvas, w: number, h: number): HTMLCanvasElement | null {
  try {
    const size = fitInside(w, h, 320, 180);
    const c = document.createElement('canvas');
    c.width = size.width;
    c.height = size.height;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#000'; // JPEG has no alpha
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c;
  } catch {
    return null;
  }
}

/** Base64 JPEG of a thumbnail canvas, or undefined when it failed or is longer than THUMB_MAX_B64. */
export async function thumbBase64(c: HTMLCanvasElement | null): Promise<string | undefined> {
  if (!c) return undefined;
  try {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.7));
    if (!blob || blob.size === 0) return undefined;
    const b64 = toBase64(new Uint8Array(await blob.arrayBuffer()));
    return b64.length <= THUMB_MAX_B64 ? b64 : undefined;
  } catch {
    return undefined;
  }
}
