import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import { resolveInside } from '../src/shared/safepath';

const exts = ['png', 'jpg', 'jpeg', 'webp'];

function suite(label: string, impl: typeof path.win32, root: string, join: (...p: string[]) => string) {
  describe('resolveInside ' + label, () => {
    const ok = (n: unknown) => resolveInside(root, n, exts, impl);
    const reason = (n: unknown) => {
      const r = ok(n);
      return r.ok ? 'OK' : r.reason;
    };

    it('accepts plain names and subfolders', () => {
      expect(ok('a.png')).toEqual({ ok: true, path: join(root, 'a.png') });
      expect(ok('sub/dir/b.JPG')).toEqual({ ok: true, path: join(root, 'sub', 'dir', 'b.JPG') });
      expect(ok('sub\\c.webp')).toEqual({ ok: true, path: join(root, 'sub', 'c.webp') });
      expect(ok('./d.jpeg')).toEqual({ ok: true, path: join(root, 'd.jpeg') });
      expect(ok('my.shot.png').ok).toBe(true);
      expect(ok('..a.png').ok).toBe(true);
    });
    it('rejects traversal', () => {
      expect(reason('../a.png')).toBe('traversal');
      expect(reason('a/../../b.png')).toBe('traversal');
      expect(reason('a\\..\\..\\b.png')).toBe('traversal');
      expect(reason('..')).toBe('traversal');
    });
    it('rejects absolute paths', () => {
      expect(reason('/etc/a.png')).toBe('absolute');
      expect(reason('\\a.png')).toBe('absolute');
      expect(reason('C:\\a.png')).toBe('absolute');
      expect(reason('C:/a.png')).toBe('absolute');
      expect(reason('c:a.png')).toBe('absolute');
      expect(reason('\\\\server\\share\\a.png')).toBe('absolute');
      expect(reason('//server/share/a.png')).toBe('absolute');
    });
    it('rejects NUL and control chars', () => {
      expect(reason('a\0.png')).toBe('nul');
      expect(reason('a\n.png')).toBe('illegal_chars');
    });
    it('rejects reserved windows names', () => {
      for (const n of ['CON.png', 'nul.png', 'Aux.png', 'prn.jpg', 'COM1.png', 'lpt9.png', 'sub/con.png', 'CON.txt.png']) {
        expect(reason(n)).toBe('reserved');
      }
      expect(reason('console.png')).toBe('OK');
      expect(reason('com10.png')).toBe('OK');
    });
    it('rejects bad extensions', () => {
      expect(reason('a.exe')).toBe('extension');
      expect(reason('a')).toBe('extension');
      expect(reason('.png')).toBe('extension');
      expect(reason('a.png.exe')).toBe('extension');
      expect(reason('a.PNG')).toBe('OK');
    });
    it('rejects ADS, wildcards, trailing dots/spaces', () => {
      expect(reason('a.png:evil.exe')).toBe('illegal_chars');
      expect(reason('a*.png')).toBe('illegal_chars');
      expect(reason('a?.png')).toBe('illegal_chars');
      expect(reason('a.')).toBe('illegal_chars');
      expect(reason('dir./a.png')).toBe('illegal_chars');
      expect(reason('dir /a.png')).toBe('illegal_chars');
    });
    it('rejects invalid input', () => {
      expect(reason('')).toBe('invalid');
      expect(reason(undefined)).toBe('invalid');
      expect(reason(5)).toBe('invalid');
      expect(reason('.')).toBe('invalid');
      expect(reason('a'.repeat(300) + '.png')).toBe('invalid');
    });
    it('allowed ext list is case-insensitive and tolerates dots', () => {
      expect(resolveInside(root, 'a.PNG', ['.Png'], impl).ok).toBe(true);
      expect(resolveInside(root, 'a.png', [], impl).ok).toBe(false);
    });
  });
}

suite('(win32)', path.win32, 'C:\\srv\\data\\caps', (...p) => path.win32.join(...p));
suite('(posix)', path.posix, '/srv/data/caps', (...p) => path.posix.join(...p));

describe('resolveInside default impl', () => {
  it('works with the host path module', () => {
    const r = resolveInside('some-root', 'x.png', exts);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.path).toBe(path.resolve('some-root', 'x.png'));
  });
});
