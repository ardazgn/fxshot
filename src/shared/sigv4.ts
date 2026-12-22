// AWS Signature Version 4 for S3 style APIs (DESIGN 9.7), written with node:crypto only. Pure.
import { createHash, createHmac } from 'node:crypto';

const ALGORITHM = 'AWS4-HMAC-SHA256';
/** Payload hash value for presigned URLs. */
export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Uint8Array | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

/** RFC 3986 percent-encoding as AWS wants it (A-Z a-z 0-9 - _ . ~ stay). */
export function uriEncode(s: string, encodeSlash = true): string {
  let out = '';
  for (const byte of Buffer.from(s, 'utf8')) {
    const c = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-_.~]/.test(c) || (c === '/' && !encodeSlash)) out += c;
    else out += '%' + byte.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

/** `20130524T000000Z` */
export function amzDateOf(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  /** default 's3' */
  service?: string;
}

export interface SigV4Request {
  method: string;
  /** host header value (with port when it is not the default one) */
  host: string;
  /** raw (not yet percent-encoded) absolute path, e.g. `/bucket/some key.png` */
  path: string;
  query?: Record<string, string>;
  /** headers to sign besides `host` (names are lower-cased); callers add them to the request as well */
  headers?: Record<string, string>;
  /** hex sha256 of the body, or UNSIGNED_PAYLOAD */
  payloadHash: string;
  /** `20130524T000000Z` */
  amzDate: string;
}

function canonicalQuery(q: Record<string, string> | undefined): string {
  if (!q) return '';
  return Object.keys(q)
    .map((k) => [uriEncode(k), uriEncode(q[k]!)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

export interface Canonical {
  canonicalRequest: string;
  signedHeaders: string;
}

export function canonicalRequestOf(r: SigV4Request): Canonical {
  const headers: Record<string, string> = { host: r.host };
  for (const k of Object.keys(r.headers ?? {})) headers[k.toLowerCase()] = String(r.headers![k]).trim().replace(/\s+/g, ' ');
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((n) => `${n}:${headers[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [r.method.toUpperCase(), uriEncode(r.path, false), canonicalQuery(r.query), canonicalHeaders, signedHeaders, r.payloadHash].join('\n');
  return { canonicalRequest, signedHeaders };
}

function scopeOf(c: SigV4Credentials, amzDate: string): string {
  return `${amzDate.slice(0, 8)}/${c.region}/${c.service ?? 's3'}/aws4_request`;
}

export function signingKey(c: SigV4Credentials, amzDate: string): Buffer {
  const kDate = hmac('AWS4' + c.secretAccessKey, amzDate.slice(0, 8));
  const kRegion = hmac(kDate, c.region);
  const kService = hmac(kRegion, c.service ?? 's3');
  return hmac(kService, 'aws4_request');
}

export interface SignedRequest {
  signature: string;
  signedHeaders: string;
  credential: string;
  /** value for the `Authorization` header */
  authorization: string;
  canonicalRequest: string;
  stringToSign: string;
}

/** Signs a request for the `Authorization` header. */
export function signRequest(r: SigV4Request, c: SigV4Credentials): SignedRequest {
  const { canonicalRequest, signedHeaders } = canonicalRequestOf(r);
  const scope = scopeOf(c, r.amzDate);
  const stringToSign = [ALGORITHM, r.amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = createHmac('sha256', signingKey(c, r.amzDate)).update(stringToSign, 'utf8').digest('hex');
  const credential = `${c.accessKeyId}/${scope}`;
  return {
    signature,
    signedHeaders,
    credential,
    authorization: `${ALGORITHM} Credential=${credential}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    canonicalRequest,
    stringToSign,
  };
}

export interface PresignParams {
  method: string;
  host: string;
  path: string;
  /** extra query parameters that are signed too */
  query?: Record<string, string>;
  expiresSeconds: number;
  amzDate: string;
}

/** Query-string signing (presigned URL). Returns the full encoded query string, signature last. */
export function presignQuery(p: PresignParams, c: SigV4Credentials): { query: string; signature: string } {
  const q: Record<string, string> = {
    ...(p.query ?? {}),
    'X-Amz-Algorithm': ALGORITHM,
    'X-Amz-Credential': `${c.accessKeyId}/${scopeOf(c, p.amzDate)}`,
    'X-Amz-Date': p.amzDate,
    'X-Amz-Expires': String(Math.min(604800, Math.max(1, Math.floor(p.expiresSeconds)))),
    'X-Amz-SignedHeaders': 'host',
  };
  const signed = signRequest({ method: p.method, host: p.host, path: p.path, query: q, payloadHash: UNSIGNED_PAYLOAD, amzDate: p.amzDate }, c);
  return { query: `${canonicalQuery(q)}&X-Amz-Signature=${signed.signature}`, signature: signed.signature };
}
