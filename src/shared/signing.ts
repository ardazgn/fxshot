// Evidence signing (DESIGN 9.2): sha256 of the final file and an HMAC over sha256|id|time. Pure (node:crypto).
import { createHmac, timingSafeEqual } from 'node:crypto';

export function signCapture(secret: string, sha256: string, id: string, time: string): string {
  return createHmac('sha256', secret).update(`${sha256}|${id}|${time}`).digest('hex');
}

export function verifySignature(secret: string, sig: string, sha256: string, id: string, time: string): boolean {
  const want = Buffer.from(signCapture(secret, sha256, id, time), 'hex');
  let got: Buffer;
  try {
    got = Buffer.from(String(sig), 'hex');
  } catch {
    return false;
  }
  return got.length === want.length && timingSafeEqual(got, want);
}

export interface SecretSource {
  getConvar(name: string): string;
  kvpGet(key: string): string | null | undefined;
  kvpSet(key: string, value: string): void;
  /** 32 random bytes as 64 hex chars */
  randomHex(): string;
}

/** convar `fxshot_sign_secret`, else a random secret kept once in the server KVP `fxshot:sign_secret`. */
export function resolveSignSecret(src: SecretSource): string {
  const fromConvar = src.getConvar('fxshot_sign_secret').trim();
  if (fromConvar !== '') return fromConvar;
  const stored = src.kvpGet('fxshot:sign_secret');
  if (typeof stored === 'string' && stored.trim() !== '') return stored.trim();
  const fresh = src.randomHex();
  src.kvpSet('fxshot:sign_secret', fresh);
  return fresh;
}

/** `sha256:<first 16>` for Discord footers. */
export function shortHash(sha256: string): string {
  return `sha256:${sha256.slice(0, 16)}`;
}
