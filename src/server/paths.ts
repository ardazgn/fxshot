// Where the disk target and screenshot-basic's `fileName` write.
//
// FXServer's Node runtime sandboxes fs: a resource may only write inside its own folder, or inside another
// resource's folder after `add_filesystem_permission <self> write <other>` in server.cfg. Paths outside any
// resource are denied ("no device found"). So relative folders resolve against fxshot's own folder.
import * as nodePath from 'node:path';

export type StorageDir = { ok: true; path: string } | { ok: false; error: string };

/**
 * - `captures`             -> `<fxshot folder>/captures`
 * - `@other-res/shots`     -> `<other-res folder>/shots` (needs add_filesystem_permission)
 * - `C:/abs/dir`, `/abs`   -> as is (only works where the runtime allows it)
 */
export function resolveStorageDir(
  dir: string,
  ownResourcePath: string,
  resourcePathOf: (name: string) => string | null | undefined,
): StorageDir {
  const d = dir.trim();
  if (d === '') return { ok: false, error: 'empty path' };
  if (d.startsWith('@')) {
    const m = /^@([^/\\]+)(?:[/\\](.*))?$/.exec(d);
    if (!m) return { ok: false, error: `bad resource path "${d}"` };
    const base = resourcePathOf(m[1]!);
    if (!base) return { ok: false, error: `resource "${m[1]}" not found` };
    return { ok: true, path: nodePath.resolve(base, m[2] ?? '') };
  }
  if (nodePath.isAbsolute(d)) return { ok: true, path: nodePath.resolve(d) };
  return { ok: true, path: nodePath.resolve(ownResourcePath, d) };
}

/** A friendlier message for the Node runtime's fs sandbox error. */
export function fsAccessHint(message: string): string | null {
  if (!/ERR_ACCESS_DENIED/.test(message)) return null;
  return 'FXServer only lets a resource write inside its own folder (or another resource\'s after add_filesystem_permission). Use a relative saveDir such as "captures", or "@other-resource/dir".';
}
