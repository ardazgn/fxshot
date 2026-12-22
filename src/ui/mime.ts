// Pure helpers for choosing image/video MIME types from what the browser really supports.

export const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const VIDEO_MIME_CANDIDATES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'] as const;

export function baseMime(m: string): string {
  return String(m).split(';')[0]!.trim().toLowerCase();
}

/** `canvas.toBlob(requested)` silently falls back to PNG for unknown types; compare what came back. */
export function blobHonoursMime(requested: string, actual: string): boolean {
  return baseMime(actual) === baseMime(requested);
}

/** The requested image mime if honoured, else PNG (always honoured), else the first honoured one. */
export function resolveImageMime(requested: string, honoured: readonly string[]): string {
  if (honoured.includes(requested)) return requested;
  if (honoured.includes('image/png') || honoured.length === 0) return 'image/png';
  return honoured[0]!;
}

export function supportedVideoMimes(isSupported: (mime: string) => boolean): string[] {
  const out: string[] = [];
  for (const m of VIDEO_MIME_CANDIDATES) {
    try {
      if (isSupported(m)) out.push(m);
    } catch {
      /* treat as unsupported */
    }
  }
  return out;
}

/** First supported of vp9, vp8, plain webm; null if none. */
export function pickVideoMime(isSupported: (mime: string) => boolean): string | null {
  return supportedVideoMimes(isSupported)[0] ?? null;
}
