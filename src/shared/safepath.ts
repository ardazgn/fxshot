import * as nodePath from 'node:path';

export type SafePathResult =
  | { ok: true; path: string }
  | { ok: false; reason: 'invalid' | 'nul' | 'absolute' | 'traversal' | 'reserved' | 'illegal_chars' | 'extension' | 'escape' };

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Resolves `name` (relative, forward or back slashes) inside `root`.
 * `pathImpl` is injectable so both win32 and posix rules can be tested on any OS.
 */
export function resolveInside(
  root: string,
  name: unknown,
  allowedExts: readonly string[],
  pathImpl: Pick<typeof nodePath, 'resolve' | 'relative' | 'isAbsolute' | 'sep'> = nodePath,
): SafePathResult {
  if (typeof name !== 'string' || name.length === 0 || name.length > 255) return { ok: false, reason: 'invalid' };
  if (name.includes('\0')) return { ok: false, reason: 'nul' };
  if (/^[\\/]/.test(name) || /^[a-zA-Z]:/.test(name) || pathImpl.isAbsolute(name)) return { ok: false, reason: 'absolute' };
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f<>:"|?*]/.test(name)) return { ok: false, reason: 'illegal_chars' };

  const segments = name.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
  if (segments.length === 0) return { ok: false, reason: 'invalid' };
  for (const seg of segments) {
    if (seg === '..') return { ok: false, reason: 'traversal' };
    if (/[. ]$/.test(seg)) return { ok: false, reason: 'illegal_chars' };
    if (RESERVED.test(seg.split('.')[0]!.trim())) return { ok: false, reason: 'reserved' };
  }

  const last = segments[segments.length - 1]!;
  const dot = last.lastIndexOf('.');
  const ext = dot > 0 ? last.slice(dot + 1).toLowerCase() : '';
  if (!ext || !allowedExts.some((e) => e.replace(/^\./, '').toLowerCase() === ext)) return { ok: false, reason: 'extension' };

  const base = pathImpl.resolve(root);
  const full = pathImpl.resolve(base, ...segments);
  const rel = pathImpl.relative(base, full);
  if (rel === '' || rel === '..' || rel.startsWith('..' + pathImpl.sep) || pathImpl.isAbsolute(rel)) return { ok: false, reason: 'escape' };
  return { ok: true, path: full };
}
