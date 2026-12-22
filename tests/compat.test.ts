import { describe, it, expect } from 'vitest';
import { exactResourceState, listResourceNames, shiftScreenshotArgs, shiftUploadArgs } from '../src/shared/compat';

const cb = () => {};

describe('shiftScreenshotArgs', () => {
  it('callback only', () => {
    const r = shiftScreenshotArgs(cb, undefined);
    expect(r.cb).toBe(cb);
    expect(r.options).toEqual({ encoding: 'jpg' });
  });
  it('options + cb', () => {
    const o = { encoding: 'png' };
    const r = shiftScreenshotArgs(o, cb);
    expect(r.cb).toBe(cb);
    expect(r.options).toBe(o);
  });
  it('null / non-object options with cb become {}', () => {
    expect(shiftScreenshotArgs(null, cb).options).toEqual({});
    expect(shiftScreenshotArgs('x', cb).options).toEqual({});
    expect(shiftScreenshotArgs(5, cb).options).toEqual({});
    expect(shiftScreenshotArgs(undefined, cb).options).toEqual({});
  });
  it('explicit null cb is not shifted', () => {
    const r = shiftScreenshotArgs({ a: 1 }, null);
    expect(r.cb).toBeNull();
    expect(r.options).toEqual({ a: 1 });
  });
});

describe('shiftUploadArgs', () => {
  it('shifts when cb undefined', () => {
    const r = shiftUploadArgs('http://x', 'file', cb, undefined);
    expect(r).toEqual({ url: 'http://x', field: 'file', options: { headers: {}, encoding: 'jpg' }, cb });
  });
  it('keeps options', () => {
    const o = { encoding: 'webp' };
    const r = shiftUploadArgs('u', 'f', o, cb);
    expect(r.options).toBe(o);
    expect(r.cb).toBe(cb);
  });
  it('tolerates null options', () => {
    expect(shiftUploadArgs('u', 'f', null, cb).options).toEqual({});
  });
});

describe('exactResourceState', () => {
  const states: Record<string, string> = { 'screenshot-basic': 'starting', fxshot: 'starting' };
  const get = (n: string) => states[n] ?? 'missing';
  it('reports missing when only a provider exists (GetResourceState would return the provider state)', () => {
    expect(exactResourceState('screenshot-basic', ['fxshot', 'qb-core'], get)).toBe('missing');
  });
  it('returns the real state when a resource has that exact name', () => {
    expect(exactResourceState('screenshot-basic', ['fxshot', 'screenshot-basic'], get)).toBe('starting');
  });
});

describe('listResourceNames', () => {
  it('collects names and skips empty slots', () => {
    const names = ['a', '', 'b'];
    expect(listResourceNames(3, (i) => names[i])).toEqual(['a', 'b']);
    expect(listResourceNames(0, () => 'x')).toEqual([]);
  });
});
