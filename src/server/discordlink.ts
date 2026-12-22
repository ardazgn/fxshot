// Fresh links to captures that are only on Discord. Attachment links expire after about a day; the webhook that posted a
// message can read it again (`GET <webhook>/messages/<id>`), which returns new ones. Nothing is downloaded here.
import type { CatalogTargetResult } from '../shared/catalog';
import type { HttpSender, Logger } from './targets';

const CDN_HOSTS = ['cdn.discordapp.com', 'media.discordapp.net'];
/** a link is replaced this long before it expires */
const MARGIN_MS = 10 * 60_000;
const MAX_CACHED = 500;

interface MessageLike {
  id?: unknown;
  attachments?: { url?: unknown; filename?: unknown }[];
  embeds?: { image?: { url?: unknown } }[];
}

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);

/** Message id and link of the captured file in a webhook answer. An image that the embed shows is not in `attachments`. */
export function parseDiscordMessage(body: string, kind: 'image' | 'video' | 'replay'): { msg?: string; url?: string } {
  let j: MessageLike | null;
  try {
    j = JSON.parse(body) as MessageLike | null;
  } catch {
    return {}; // the response body is optional
  }
  if (typeof j !== 'object' || j === null) return {};
  const files = Array.isArray(j.attachments) ? j.attachments : [];
  const file = files.find((a) => a?.filename !== 'thumb.jpg');
  // the embed image of a clip is only its thumbnail
  const url = str(file?.url) ?? (kind === 'image' && Array.isArray(j.embeds) ? str(j.embeds[0]?.image?.url) : undefined);
  const id = str(j.id);
  return { ...(id && /^\d{1,25}$/.test(id) ? { msg: id } : {}), ...(url ? { url } : {}) };
}

/** When a Discord CDN link stops working (ms), 0 when unknown; null when `url` is not such a link. */
export function discordExpiry(url: string): number | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !CDN_HOSTS.includes(u.hostname)) return null;
  const ex = u.searchParams.get('ex');
  return ex && /^[0-9a-f]{1,12}$/i.test(ex) ? parseInt(ex, 16) * 1000 : 0;
}

/** `<webhook>/messages/<id>`; keeps a query such as `?thread_id=`. */
export function messageUrl(webhook: string, msg: string): string {
  const u = new URL(webhook);
  u.pathname = `${u.pathname.replace(/\/+$/, '')}/messages/${msg}`;
  return u.toString();
}

export type DiscordLinks = (webhook: string, id: string, kind: 'image' | 'video' | 'replay', r: CatalogTargetResult) => Promise<string | null>;

export function createDiscordLinks(deps: { send: HttpSender; now: () => number; log: Logger }): DiscordLinks {
  const cache = new Map<string, string>();
  const usable = (url: string | undefined) => {
    const ex = url ? discordExpiry(url) : null;
    return ex !== null && ex - MARGIN_MS > deps.now();
  };
  return async (webhook, id, kind, r) => {
    if (!r.ok) return null;
    // an overflow link points to the s3 target instead
    if (r.url && r.url.startsWith('https://') && discordExpiry(r.url) === null) return r.url;
    if (usable(r.url)) return r.url!;
    const key = `${id}:${r.msg ?? ''}`;
    const known = cache.get(key);
    if (usable(known)) return known!;
    cache.delete(key);
    if (!r.msg) return null;
    try {
      const res = await deps.send({ url: messageUrl(webhook, r.msg), method: 'GET', headers: {}, body: new Uint8Array(0), timeoutMs: 10_000 });
      if (res.status !== 200) {
        // 404: the message was deleted, or another webhook posted it
        if (res.status !== 404) deps.log.warn(`discord answered HTTP ${res.status} for the message of capture ${id}`);
        return null;
      }
      const { url } = parseDiscordMessage(res.body, kind);
      if (!url || discordExpiry(url) === null) return null;
      if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
      cache.set(key, url);
      return url;
    } catch {
      deps.log.warn(`discord could not be reached for the message of capture ${id}`); // no details: they may carry the webhook
      return null;
    }
  };
}
