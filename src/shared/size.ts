// Size strings for commands and config: `30mb`, `1.5MB`, `800kb`, `20gb`.
const UNITS: Record<string, number> = {
  k: 1024,
  kb: 1024,
  kib: 1024,
  m: 1024 ** 2,
  mb: 1024 ** 2,
  mib: 1024 ** 2,
  g: 1024 ** 3,
  gb: 1024 ** 3,
  gib: 1024 ** 3,
  t: 1024 ** 4,
  tb: 1024 ** 4,
  tib: 1024 ** 4,
};

/** `30mb`, `30m`, `1.5MB`, `800kb`, `20gb` -> bytes; null if it is not a size. */
export function parseSize(s: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*(kib|kb|k|mib|mb|m|gib|gb|g|tib|tb|t)$/i.exec(String(s).trim());
  if (!m) return null;
  const bytes = Math.floor(Number(m[1]) * UNITS[m[2]!.toLowerCase()]!);
  return bytes > 0 ? bytes : null;
}

/** Config value: a number of bytes, a size string, or a plain digit string. 0 stays 0. Null when invalid. */
export function parseSizeValue(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (/^\d+$/.test(t)) return Number(t);
  return parseSize(t);
}
