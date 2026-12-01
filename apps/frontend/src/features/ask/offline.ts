// BICC-UX-006: Ask needs a connection to read the home record and to make any change. When the browser reports it is offline, say so before the person sends, keep the question in
// the box, and send nothing. Writes are never queued offline, and no conversation is cached for offline reading (that would need a sensitive-data and sign-out clearing policy first).
export const OFFLINE_NOTICE = 'You are offline. Ask needs a connection to read your home record, so nothing can be sent or changed right now. Your question is kept here. Send it when you are back online.';

/** The browser's own signal. Only an explicit `false` counts: an unknown state is treated as online so a working connection is never blocked. */
export function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}
