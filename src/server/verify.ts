// `/fxverify` and the `verify` export (DESIGN 9.2): re-hash the stored file and check catalog entry and HMAC.
import type { CatalogStore } from './catalogstore';
import { hashFile } from './capturefile';
import { verifySignature } from '../shared/signing';

export type VerifyReason = 'ok' | 'not_found' | 'no_file' | 'file_missing' | 'hash_mismatch' | 'unsigned' | 'bad_signature' | 'no_secret';

export interface VerifyResult {
  ok: boolean;
  reason: VerifyReason;
  id?: string;
  sha256?: string;
}

export interface VerifyDeps {
  catalog: Pick<CatalogStore, 'find' | 'filePath'>;
  /** undefined when signing is off / no secret */
  secret: () => string | undefined;
}

export async function verifyCapture(deps: VerifyDeps, idOrFile: unknown): Promise<VerifyResult> {
  if (typeof idOrFile !== 'string' || idOrFile.trim() === '' || idOrFile.length > 300) return { ok: false, reason: 'not_found' };
  const entry = await deps.catalog.find(idOrFile);
  if (!entry) return { ok: false, reason: 'not_found' };
  if (!entry.file) return { ok: false, reason: 'no_file', id: entry.id };
  const abs = await deps.catalog.filePath(entry.id);
  if (!abs) return { ok: false, reason: 'no_file', id: entry.id };
  let sha: string;
  try {
    sha = (await hashFile(abs)).sha256;
  } catch {
    return { ok: false, reason: 'file_missing', id: entry.id };
  }
  if (sha !== entry.sha256) return { ok: false, reason: 'hash_mismatch', id: entry.id, sha256: sha };
  if (!entry.sig) return { ok: false, reason: 'unsigned', id: entry.id, sha256: sha };
  const secret = deps.secret();
  if (!secret) return { ok: false, reason: 'no_secret', id: entry.id, sha256: sha };
  if (!verifySignature(secret, entry.sig, entry.sha256, entry.id, entry.time)) return { ok: false, reason: 'bad_signature', id: entry.id, sha256: sha };
  return { ok: true, reason: 'ok', id: entry.id, sha256: sha };
}
