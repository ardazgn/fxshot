import { describe, it, expect } from 'vitest';
import { crc32 as nodeCrc32 } from 'node:zlib';
import { crc32, createZip } from '../scripts/zip.mjs';

describe('scripts/zip', () => {
  it('crc32 known vectors', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
    const data = new Uint8Array(1000).map((_, i) => (i * 31) & 0xff);
    expect(crc32(data)).toBe(nodeCrc32(data));
  });
  it('writes a structurally valid archive', () => {
    const z = createZip([
      { name: 'fxshot/a.txt', data: Buffer.from('hello hello hello hello') },
      { name: 'fxshot/b.bin', data: Buffer.from([1, 2, 3]) },
    ]);
    expect(z.readUInt32LE(0)).toBe(0x04034b50);
    const eocd = z.length - 22;
    expect(z.readUInt32LE(eocd)).toBe(0x06054b50);
    expect(z.readUInt16LE(eocd + 10)).toBe(2);
    expect(z.readUInt32LE(z.readUInt32LE(eocd + 16))).toBe(0x02014b50);
  });
});
