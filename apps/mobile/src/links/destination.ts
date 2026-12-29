/**
 * Where a notification tap or an `/app/ask` link asks to go. Both carry identifiers only; nothing here is trusted
 * until the server has confirmed access (`openDestination.ts`). Anything not understood is `unsupported`, which leads
 * to a safe return to Ask.
 */
export type Destination =
  | { kind: 'notification'; propertyId: string | null; notificationId: string }
  | { kind: 'refinance'; propertyId: string }
  | { kind: 'link'; propertyId: string | null; sessionId: string | null; executionId: string | null }
  | { kind: 'unsupported' };

const ID = /^[A-Za-z0-9_-]{1,160}$/;
const id = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The backend's NativeDestination (nativePushPolicy.ts), version 1. FCM data values are strings, so it may be JSON text. */
export function parsePushDestination(raw: unknown): Destination {
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { return { kind: 'unsupported' }; }
  }
  if (!isObject(value) || value.v !== 1) return { kind: 'unsupported' };
  const { kind, propertyId, notificationId } = value;
  if (kind === 'ASK_HOME' && id(notificationId) && (propertyId === null || id(propertyId))) return { kind: 'notification', propertyId, notificationId };
  if (kind === 'REFINANCE_WORKSPACE' && id(propertyId)) return { kind: 'refinance', propertyId };
  return { kind: 'unsupported' };
}

/** What expo-notifications hands over for a remote notification. Where our `destination` key lands depends on the platform. */
interface TappedRequest {
  content?: { data?: unknown } | null;
  trigger?: unknown;
}

/**
 * Our `destination` key. iOS keeps the APNs payload under `trigger.payload` (`content.data` is only filled by Expo's own
 * push service); Android has the FCM data map under `content.data` or `trigger.remoteMessage.data`.
 */
export function destinationOf(request: TappedRequest): Destination {
  const trigger = isObject(request.trigger) ? request.trigger : {};
  const remote = isObject(trigger.remoteMessage) ? trigger.remoteMessage : {};
  for (const place of [request.content?.data, trigger.payload, remote.data]) {
    if (isObject(place) && place.destination !== undefined) return parsePushDestination(place.destination);
  }
  return { kind: 'unsupported' };
}

/**
 * An incoming URL when it is one of our Ask links, otherwise null (it is left to the router). `https://<site>/app/ask` is
 * the claimed link; `contracttocozy://app/ask` is the same thing for builds without associated domains.
 */
export function parseAskLink(url: string, webOrigin: string): Destination | null {
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^?#]*)(?:\?([^#]*))?/i.exec(url);
  const [scheme, rest, query] = match ? [match[1].toLowerCase(), match[2], match[3]] : ['', url.split(/[?#]/)[0], /\?([^#]*)/.exec(url)?.[1]];
  let path: string;
  if (scheme === 'https' || scheme === 'http') {
    const slash = rest.indexOf('/');
    const origin = `${scheme}://${(slash < 0 ? rest : rest.slice(0, slash)).toLowerCase()}`;
    const site = webOrigin.toLowerCase();
    if (origin !== site && origin !== site.replace('://', '://www.')) return null;
    path = slash < 0 ? '/' : rest.slice(slash);
  } else if (!scheme || scheme === 'contracttocozy') {
    path = '/' + rest.replace(/^\/+/, '');
  } else return null;
  if (path !== '/app/ask' && !path.startsWith('/app/ask/')) return null;
  if (path !== '/app/ask' && path !== '/app/ask/') return { kind: 'unsupported' };
  const params = new URLSearchParams(query ?? '');
  const read = (key: string): string | null | undefined => {
    const values = params.getAll(key);
    return !values.length ? null : values.length === 1 && id(values[0]) ? values[0] : undefined;
  };
  const [propertyId, sessionId, executionId] = [read('propertyId'), read('sessionId'), read('executionId')];
  if (propertyId === undefined || sessionId === undefined || executionId === undefined) return { kind: 'unsupported' };
  return { kind: 'link', propertyId, sessionId, executionId };
}
