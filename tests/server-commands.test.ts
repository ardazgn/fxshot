import { describe, it, expect } from 'vitest';
import { parseCommandArgs, parseSize } from '../src/server/commands';

describe('parseSize', () => {
  it('reads mb/kb sizes', () => {
    expect(parseSize('30mb')).toBe(30 * 1024 * 1024);
    expect(parseSize('30M')).toBe(30 * 1024 * 1024);
    expect(parseSize('1.5MB')).toBe(Math.floor(1.5 * 1024 * 1024));
    expect(parseSize('800kb')).toBe(800 * 1024);
    expect(parseSize('30')).toBeNull();
    expect(parseSize('disk')).toBeNull();
    expect(parseSize('0mb')).toBeNull();
  });
});

describe('parseCommandArgs', () => {
  it('keeps the old positional forms', () => {
    expect(parseCommandArgs('image', ['1', 'disk'], 'disk')).toEqual({ ok: true, args: { player: '1', target: 'disk' } });
    expect(parseCommandArgs('video', ['1', '10', 'reports'], 'disk')).toEqual({ ok: true, args: { player: '1', target: 'reports', duration: 10 } });
    expect(parseCommandArgs('video', ['1'], 'disk')).toEqual({ ok: true, args: { player: '1', target: 'disk' } });
  });
  it('accepts quality and size in any order', () => {
    expect(parseCommandArgs('video', ['1', 'max', '30mb', '10'], 'disk')).toEqual({
      ok: true,
      args: { player: '1', target: 'disk', duration: 10, quality: 'max', maxBytes: 30 * 1024 * 1024 },
    });
    expect(parseCommandArgs('video', ['1', '20mb', 'reports', 'LOW'], 'disk')).toMatchObject({
      ok: true,
      args: { target: 'reports', quality: 'low', maxBytes: 20 * 1024 * 1024 },
    });
    expect(parseCommandArgs('image', ['3', 'medium'], 'disk')).toEqual({ ok: true, args: { player: '3', target: 'disk', quality: 'medium' } });
  });
  it('rejects bad input', () => {
    expect(parseCommandArgs('image', [], 'disk')).toMatchObject({ ok: false });
    expect(parseCommandArgs('image', ['x'], 'disk')).toMatchObject({ ok: false });
    expect(parseCommandArgs('image', ['1', '30mb'], 'disk')).toMatchObject({ ok: false });
    expect(parseCommandArgs('video', ['1', 'low', 'max'], 'disk')).toMatchObject({ ok: false });
    expect(parseCommandArgs('video', ['1', '10', '20'], 'disk')).toMatchObject({ ok: false });
    expect(parseCommandArgs('video', ['1', 'disk', 'reports'], 'disk')).toMatchObject({ ok: false });
  });
});

describe('parseCommandArgs: replay', () => {
  it('first number = before, second = after, words are targets', () => {
    expect(parseCommandArgs('replay', ['5'], 'disk')).toEqual({ ok: true, args: { player: '5', target: 'disk' } });
    expect(parseCommandArgs('replay', ['5', '20'], 'disk')).toEqual({ ok: true, args: { player: '5', target: 'disk', before: 20 } });
    expect(parseCommandArgs('replay', ['5', '20', '3'], 'disk')).toEqual({ ok: true, args: { player: '5', target: 'disk', before: 20, after: 3 } });
    expect(parseCommandArgs('replay', ['5', '20', '3', 'reports', 'archive'], 'disk')).toEqual({
      ok: true,
      args: { player: '5', target: 'reports', targets: ['reports', 'archive'], before: 20, after: 3 },
    });
  });
  it('targets may come before, between or after the numbers', () => {
    expect(parseCommandArgs('replay', ['5', 'reports', '20', 'disk', '3'], 'disk')).toEqual({
      ok: true,
      args: { player: '5', target: 'reports', targets: ['reports', 'disk'], before: 20, after: 3 },
    });
    expect(parseCommandArgs('replay', ['5', '12.5'], 'disk')).toMatchObject({ ok: true, args: { before: 12.5 } });
    expect(parseCommandArgs('replay', ['5', 'disk', 'disk'], 'disk')).toMatchObject({ ok: true, args: { targets: ['disk'] } });
  });
  it('rejects a third number, quality presets, sizes and a missing player', () => {
    expect(parseCommandArgs('replay', ['5', '1', '2', '3'], 'disk')).toMatchObject({ ok: false });
    expect(parseCommandArgs('replay', ['5', 'max'], 'disk')).toMatchObject({ ok: false });
    expect(parseCommandArgs('replay', ['5', '30mb'], 'disk')).toMatchObject({ ok: false });
    expect(parseCommandArgs('replay', [], 'disk')).toMatchObject({ ok: false });
    expect(parseCommandArgs('replay', ['x'], 'disk')).toMatchObject({ ok: false });
  });
});
