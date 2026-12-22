// Live view transport negotiation (DESIGN 9.10.1). Pure.

export const LIVE_TRANSPORTS = ['relay', 'webrtc', 'auto'] as const;
export type LiveTransport = (typeof LIVE_TRANSPORTS)[number];

export function isLiveTransport(v: unknown): v is LiveTransport {
  return typeof v === 'string' && (LIVE_TRANSPORTS as readonly string[]).includes(v);
}

/**
 * The transport a new watcher gets. The request can only narrow what the config allows:
 * - config `relay`: always relay
 * - config `webrtc`: the request may pick `relay` or `webrtc` (anything else means webrtc)
 * - config `auto`: any value; no (or an unknown) request means `auto`
 */
export function negotiateTransport(config: LiveTransport, requested?: unknown): LiveTransport {
  const req = isLiveTransport(requested) ? requested : undefined;
  if (config === 'relay') return 'relay';
  if (config === 'webrtc') return req === 'relay' ? 'relay' : 'webrtc';
  return req ?? 'auto';
}

/** Transports a panel may offer for a config value (the first one is the default). */
export function allowedTransports(config: LiveTransport): LiveTransport[] {
  if (config === 'relay') return ['relay'];
  if (config === 'webrtc') return ['webrtc', 'relay'];
  return ['auto', 'webrtc', 'relay'];
}
