export type SniffedMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'video/webm' | 'video/mp4';

function startsWith(b: Uint8Array, sig: number[], offset = 0): boolean {
  if (b.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (b[offset + i] !== sig[i]) return false;
  return true;
}

export function sniffMime(bytes: Uint8Array): SniffedMime | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return 'video/webm';
  if (startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4)) return 'video/mp4';
  return null;
}

function baseType(mime: string): string {
  const b = mime.split(';')[0]!.trim().toLowerCase();
  return b === 'image/jpg' ? 'image/jpeg' : b;
}

/** True when the claimed MIME type (parameters ignored) matches what the bytes look like. */
export function mimeMatches(claimed: string, sniffed: string | null): boolean {
  if (typeof claimed !== 'string' || sniffed === null) return false;
  return baseType(claimed) === baseType(sniffed);
}
