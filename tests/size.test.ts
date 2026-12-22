import { describe, expect, it } from 'vitest';
import { parseSize, parseSizeValue } from '../src/shared/size';
import * as commands from '../src/server/commands';

describe('parseSize', () => {
  it('reads kb/mb/gb/tb with every spelling', () => {
    expect(parseSize('30mb')).toBe(30 * 1024 ** 2);
    expect(parseSize('30M')).toBe(30 * 1024 ** 2);
    expect(parseSize('1.5MB')).toBe(Math.floor(1.5 * 1024 ** 2));
    expect(parseSize('800kb')).toBe(800 * 1024);
    expect(parseSize('2k')).toBe(2048);
    expect(parseSize('20gb')).toBe(20 * 1024 ** 3);
    expect(parseSize('1GiB')).toBe(1024 ** 3);
    expect(parseSize('1tb')).toBe(1024 ** 4);
    expect(parseSize(' 5 mb ')).toBe(5 * 1024 ** 2);
  });
  it('rejects non sizes', () => {
    for (const s of ['30', 'disk', '0mb', '', 'mb', '-5mb', '5 bytes', '1e3mb']) expect(parseSize(s)).toBeNull();
  });
  it('is still exported from the commands module', () => {
    expect(commands.parseSize).toBe(parseSize);
  });
});

describe('parseSizeValue', () => {
  it('numbers, digit strings and size strings', () => {
    expect(parseSizeValue(1000)).toBe(1000);
    expect(parseSizeValue(0)).toBe(0);
    expect(parseSizeValue('0')).toBe(0);
    expect(parseSizeValue('2048')).toBe(2048);
    expect(parseSizeValue('1gb')).toBe(1024 ** 3);
    expect(parseSizeValue(12.7)).toBe(12);
  });
  it('invalid values', () => {
    for (const v of [-1, NaN, Infinity, 'lots', null, undefined, {}, []]) expect(parseSizeValue(v)).toBeNull();
  });
});
