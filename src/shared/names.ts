const KIND_TAG: Record<string, string> = { shot: 'shot', clip: 'clip', image: 'shot', video: 'clip' };

/** Keep a path segment to [A-Za-z0-9._-]; never empty, never starts with a dot, max 64 chars. */
export function sanitizeSegment(s: unknown): string {
  let out = String(s ?? '')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 64);
  if (out === '') out = '_';
  return out;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** `2026-12-15_21-04-05_p12_shot_ab12cd.png` (the server's local time). */
export function autoFileName(date: Date, playerId: string | number, kind: string, ext: string, id: string): string {
  const d = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const t = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  const tag = KIND_TAG[kind] ?? sanitizeSegment(kind);
  const cleanExt = String(ext).replace(/^\./, '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  return `${d}_${t}_p${sanitizeSegment(playerId)}_${tag}_${sanitizeSegment(id)}.${cleanExt}`;
}
