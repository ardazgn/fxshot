// ICE server list validation for `live.iceServers` (DESIGN 9.10 config). Pure. Warnings name the entry's index and
// the field only, never a value (credentials must not reach the log).

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export const MAX_ICE_SERVERS = 8;
export const MAX_ICE_URLS = 8;
export const ICE_POLICIES = ['all', 'relay'] as const;
export type IceTransportPolicy = (typeof ICE_POLICIES)[number];

export function isIcePolicy(v: unknown): v is IceTransportPolicy {
  return typeof v === 'string' && (ICE_POLICIES as readonly string[]).includes(v);
}

const URL_RE = /^(stun|stuns|turn|turns):[^\s\u0000-\u001f\u007f]{1,250}$/i;
const TURN_RE = /^turns?:/i;

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Validates the list. Returns null when `raw` is not an array (caller keeps its default). Invalid entries are
 * dropped with a warning; at most 8 entries are kept. A `turn:`/`turns:` entry needs a username and a credential
 * (an unset `convar:` credential arrives here as an empty string and drops the entry).
 */
export function parseIceServers(raw: unknown, warn: (msg: string) => void, path = 'live.iceServers'): IceServer[] | null {
  if (!Array.isArray(raw)) return null;
  const out: IceServer[] = [];
  raw.forEach((item, i) => {
    const at = `${path}[${i}]`;
    if (out.length >= MAX_ICE_SERVERS) {
      if (i === MAX_ICE_SERVERS) warn(`${path}: only the first ${MAX_ICE_SERVERS} servers are used`);
      return;
    }
    if (!isRec(item)) return warn(`${at}: expected an object, entry dropped`);
    const list = typeof item.urls === 'string' ? [item.urls] : Array.isArray(item.urls) ? item.urls : null;
    if (!list || list.length === 0 || list.length > MAX_ICE_URLS) return warn(`${at}.urls: expected a url or a list of 1..${MAX_ICE_URLS} urls, entry dropped`);
    const urls: string[] = [];
    for (const u of list) {
      if (typeof u !== 'string' || !URL_RE.test(u.trim())) return warn(`${at}.urls: every url must start with stun:, stuns:, turn: or turns:, entry dropped`);
      urls.push(u.trim());
    }
    const needsAuth = urls.some((u) => TURN_RE.test(u));
    let username: string | undefined;
    let credential: string | undefined;
    if (item.username !== undefined && item.username !== '') {
      if (typeof item.username !== 'string' || item.username.length > 256) return warn(`${at}.username: invalid, entry dropped`);
      username = item.username;
    }
    if (item.credential !== undefined && item.credential !== '') {
      if (typeof item.credential !== 'string' || item.credential.length > 512) return warn(`${at}.credential: invalid, entry dropped`);
      credential = item.credential;
    }
    if (needsAuth && (!username || !credential)) return warn(`${at}: a turn server needs a username and a credential (is the convar set?), entry dropped`);
    const entry: IceServer = { urls: typeof item.urls === 'string' ? urls[0]! : urls };
    if (username) entry.username = username;
    if (credential) entry.credential = credential;
    out.push(entry);
  });
  return out;
}
