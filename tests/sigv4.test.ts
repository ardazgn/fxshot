import { describe, expect, it } from 'vitest';
import { UNSIGNED_PAYLOAD, amzDateOf, presignQuery, sha256Hex, signRequest, uriEncode } from '../src/shared/sigv4';

// AWS documentation examples (Signature Calculations for the Authorization Header / Query Parameters).
const creds = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1' };
const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('sigv4', () => {
  it('empty payload hash', () => {
    expect(sha256Hex('')).toBe(EMPTY_SHA);
  });

  it('AWS "GET Object" example (Range header)', () => {
    const r = signRequest(
      {
        method: 'GET',
        host: 'examplebucket.s3.amazonaws.com',
        path: '/test.txt',
        headers: { Range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY_SHA, 'x-amz-date': '20130524T000000Z' },
        payloadHash: EMPTY_SHA,
        amzDate: '20130524T000000Z',
      },
      creds,
    );
    expect(r.signedHeaders).toBe('host;range;x-amz-content-sha256;x-amz-date');
    expect(r.signature).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    expect(r.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('AWS presigned URL example', () => {
    const p = presignQuery({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', expiresSeconds: 86400, amzDate: '20130524T000000Z' }, creds);
    expect(p.signature).toBe('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
    expect(p.query).toBe(
      'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('presign caps the lifetime at 7 days', () => {
    const p = presignQuery({ method: 'GET', host: 'h', path: '/b/k', expiresSeconds: 99999999, amzDate: '20130524T000000Z' }, creds);
    expect(p.query).toContain('X-Amz-Expires=604800');
  });

  it('uriEncode keeps unreserved characters and slashes only when asked', () => {
    expect(uriEncode('a b/c~d_e-f.g')).toBe('a%20b%2Fc~d_e-f.g');
    expect(uriEncode('a b/c', false)).toBe('a%20b/c');
    expect(uriEncode('ü')).toBe('%C3%BC');
  });

  it('amzDateOf', () => {
    expect(amzDateOf(new Date('2013-05-24T00:00:00.000Z'))).toBe('20130524T000000Z');
  });

  it('UNSIGNED_PAYLOAD constant', () => {
    expect(UNSIGNED_PAYLOAD).toBe('UNSIGNED-PAYLOAD');
  });
});
