import { describe, it, expect } from 'vitest';
import { buildMultipart } from '../src/shared/multipart';

const dec = (u: Uint8Array) => Buffer.from(u).toString('latin1');

describe('buildMultipart', () => {
  it('exact bytes with a fixed boundary', () => {
    const r = buildMultipart(
      [
        { name: 'payload_json', value: '{"a":1}' },
        { name: 'files[0]', filename: 'a.png', contentType: 'image/png', data: new Uint8Array([0x89, 0x50, 0x00, 0xff]) },
      ],
      'BOUND',
    );
    expect(r.contentType).toBe('multipart/form-data; boundary=BOUND');
    const expected =
      '--BOUND\r\nContent-Disposition: form-data; name="payload_json"\r\n\r\n{"a":1}\r\n' +
      '--BOUND\r\nContent-Disposition: form-data; name="files[0]"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n\x89P\x00\xff\r\n' +
      '--BOUND--\r\n';
    expect(dec(r.body)).toBe(expected);
  });
  it('empty parts', () => {
    expect(dec(buildMultipart([], 'B').body)).toBe('--B--\r\n');
  });
  it('utf-8 values', () => {
    const r = buildMultipart([{ name: 'n', value: 'Özgün' }], 'B');
    expect(Buffer.from(r.body).toString('utf8')).toContain('\r\n\r\nÖzgün\r\n');
  });
  it('escapes quotes and newlines in names', () => {
    const r = buildMultipart([{ name: 'a"b\r\nc', value: 'v' }], 'B');
    expect(dec(r.body)).toContain('name="a%22b%0D%0Ac"');
  });
  it('random boundary by default and unique', () => {
    const a = buildMultipart([{ name: 'x', value: 'y' }]);
    const b = buildMultipart([{ name: 'x', value: 'y' }]);
    const ba = /boundary=(.+)$/.exec(a.contentType)![1]!;
    const bb = /boundary=(.+)$/.exec(b.contentType)![1]!;
    expect(ba.length).toBeGreaterThan(16);
    expect(ba).not.toBe(bb);
    expect(dec(a.body).startsWith('--' + ba + '\r\n')).toBe(true);
    expect(dec(a.body).endsWith('--' + ba + '--\r\n')).toBe(true);
  });
  it('binary data preserved', () => {
    const data = new Uint8Array(256).map((_, i) => i);
    const r = buildMultipart([{ name: 'f', filename: 'x.bin', contentType: 'application/octet-stream', data }], 'B');
    const head = '--B\r\nContent-Disposition: form-data; name="f"; filename="x.bin"\r\nContent-Type: application/octet-stream\r\n\r\n';
    expect(Array.from(r.body.slice(head.length, head.length + 256))).toEqual(Array.from(data));
  });
});
