import { describe, it, expect } from 'vitest';
import * as nodePath from 'node:path';
import { fsAccessHint, resolveStorageDir } from '../src/server/paths';

const own = nodePath.resolve('/srv/resources/[standalone]/fxshot');
const other = nodePath.resolve('/srv/resources/archive');
const lookup = (n: string) => (n === 'archive' ? other : undefined);

describe('resolveStorageDir', () => {
  it('resolves relative folders inside the fxshot resource', () => {
    expect(resolveStorageDir('captures', own, lookup)).toEqual({ ok: true, path: nodePath.join(own, 'captures') });
    expect(resolveStorageDir('a/b', own, lookup)).toEqual({ ok: true, path: nodePath.join(own, 'a', 'b') });
  });
  it('maps @resource paths to that resource folder', () => {
    expect(resolveStorageDir('@archive/shots', own, lookup)).toEqual({ ok: true, path: nodePath.join(other, 'shots') });
    expect(resolveStorageDir('@archive', own, lookup)).toEqual({ ok: true, path: other });
    expect(resolveStorageDir('@missing/x', own, lookup)).toMatchObject({ ok: false });
    expect(resolveStorageDir('@/x', own, lookup)).toMatchObject({ ok: false });
  });
  it('keeps absolute paths and rejects empty ones', () => {
    const abs = nodePath.resolve('/data/shots');
    expect(resolveStorageDir(abs, own, lookup)).toEqual({ ok: true, path: abs });
    expect(resolveStorageDir('  ', own, lookup)).toMatchObject({ ok: false });
  });
});

describe('fsAccessHint', () => {
  it('explains the fs sandbox error only', () => {
    expect(fsAccessHint('ERR_ACCESS_DENIED: Access to this API has been restricted')).toMatch(/own folder/);
    expect(fsAccessHint('ENOENT')).toBeNull();
  });
});
