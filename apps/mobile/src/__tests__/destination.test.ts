import { ApiError } from '../api/errors';
import { destinationOf, parseAskLink, parsePushDestination } from '../links/destination';
import { openDestination } from '../links/openDestination';
import { pendingDestination } from '../links/pendingDestination';

const SITE = 'https://contracttocozy.com';
const home = { v: 1, kind: 'ASK_HOME', propertyId: 'A', notificationId: 'n1' };

test('the destination is found where each platform puts it', () => {
  const expected = { kind: 'notification', propertyId: 'A', notificationId: 'n1' };
  // APNs sent directly: an object at the top of the payload, and no content.data.
  expect(destinationOf({ content: { data: null }, trigger: { type: 'push', payload: { aps: {}, destination: home } } })).toEqual(expected);
  // FCM: JSON text in the data map.
  expect(destinationOf({ content: { data: { destination: JSON.stringify(home) } }, trigger: null })).toEqual(expected);
  expect(destinationOf({ content: {}, trigger: { type: 'push', remoteMessage: { data: { destination: JSON.stringify(home) } } } })).toEqual(expected);
});

test('another version, kind or a malformed identifier is unsupported', () => {
  for (const bad of [{ ...home, v: 2 }, { ...home, kind: 'OTHER' }, { ...home, notificationId: '../x' }, { ...home, propertyId: 5 }, '{', null, undefined,
    { v: 1, kind: 'REFINANCE_WORKSPACE', propertyId: null, sourceRef: 's' }]) expect(parsePushDestination(bad)).toEqual({ kind: 'unsupported' });
  expect(destinationOf({ content: null, trigger: null })).toEqual({ kind: 'unsupported' });
  expect(parsePushDestination({ v: 1, kind: 'REFINANCE_WORKSPACE', propertyId: 'A', sourceRef: 's' })).toEqual({ kind: 'refinance', propertyId: 'A' });
});

test('only this site’s /app/ask is an Ask link; anything else is left to the router', () => {
  const full = { kind: 'link', propertyId: 'A', sessionId: 's', executionId: 'e' };
  for (const url of [`${SITE}/app/ask?propertyId=A&sessionId=s&executionId=e&utm=1`, 'https://www.contracttocozy.com/app/ask/?propertyId=A&sessionId=s&executionId=e',
    'contracttocozy://app/ask?propertyId=A&sessionId=s&executionId=e', '/app/ask?propertyId=A&sessionId=s&executionId=e']) expect(parseAskLink(url, SITE)).toEqual(full);
  for (const url of [`${SITE}/dashboard/ask?propertyId=A`, `${SITE}/app/asking`, 'https://evil.test/app/ask?propertyId=A', `https://evil.test/${SITE}/app/ask`, 'https://contracttocozy.com.evil.test/app/ask',
    'http://contracttocozy.com/app/ask', 'exp+contract-to-cozy://expo-development-client/?url=x', '/settings']) expect(parseAskLink(url, SITE)).toBeNull();
  for (const url of [`${SITE}/app/ask/other`, `${SITE}/app/ask?propertyId=A&propertyId=B`, `${SITE}/app/ask?sessionId=a%2Fb`]) expect(parseAskLink(url, SITE)).toEqual({ kind: 'unsupported' });
});

test('one tap reported twice waits once; a repeated link later is a new one', () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
  const link = { kind: 'link' as const, propertyId: 'A', sessionId: null, executionId: null };
  pendingDestination.tap('t1', { kind: 'unsupported' });
  pendingDestination.finish(pendingDestination.current()!.id);
  pendingDestination.tap('t1', { kind: 'unsupported' });
  expect(pendingDestination.current()).toBeNull();
  pendingDestination.link(link);
  const first = pendingDestination.current()!.id;
  pendingDestination.link(link);
  expect(pendingDestination.current()!.id).toBe(first);
  now.mockReturnValue(9_000);
  pendingDestination.link(link);
  expect(pendingDestination.current()!.id).not.toBe(first);
  // A late finish of an older one never drops the newer.
  pendingDestination.finish(first);
  expect(pendingDestination.current()).not.toBeNull();
  pendingDestination.clear();
  now.mockRestore();
});

const api = (over: Record<string, unknown>) => ({ ask: { execution: jest.fn(), session: jest.fn(), openNotification: jest.fn(), ...over } }) as never;
const opened = (destination: unknown, over = {}) => jest.fn(async () => ({ outcome: 'AVAILABLE', propertyId: 'A', destination, message: 'secret', legacy: false, ...over }));
const tap = { kind: 'notification' as const, propertyId: 'A', notificationId: 'n' };

test('each kind of notification opens inside Ask, never on the website', async () => {
  const question = (message: string, operationId?: string) => ({ kind: 'question', propertyId: 'A', request: { message, ...(operationId ? { launchContext: { surface: 'MOBILE_ASK', operationId } } : {}) } });
  for (const [to, expected] of [
    [{ kind: 'QUESTION', question: 'Show me my warranties.' }, question('Show me my warranties.')],
    [{ kind: 'WORK', workKey: 'claim:1' }, question('What needs me?', 'WORK_OVERVIEW')],
    [{ kind: 'SAVED', artifactKey: 'x:1' }, question('Show my saved results', 'SAVED_RESULTS')],
    [{ kind: 'LEGACY_LINK', path: '/dashboard/profile' }, question("What's new?")],
  ]) expect(await openDestination(api({ openNotification: opened(to) }), tap)).toEqual(expected);
});

test('missing, inaccessible and mismatched targets all read the same', async () => {
  const none = { kind: 'unavailable' };
  const refuse = (status: number) => jest.fn(async () => { throw new ApiError('private detail', status); });
  expect(await openDestination(api({ openNotification: opened(null, { outcome: 'ACCESS_LOST' }) }), tap)).toEqual(none);
  expect(await openDestination(api({ openNotification: opened({ kind: 'QUESTION', question: 'q' }, { propertyId: 'B' }) }), tap)).toEqual(none);
  for (const status of [400, 403, 404]) expect(await openDestination(api({ openNotification: refuse(status) }), tap)).toEqual(none);
  const link = { kind: 'link' as const, propertyId: 'A', sessionId: 's', executionId: 'e' };
  const execution = (sessionId: string, propertyId: string) => jest.fn(async () => ({ sessionId, property: { id: propertyId, label: 'x' } }));
  expect(await openDestination(api({ execution: execution('other', 'A') }), link)).toEqual(none);
  expect(await openDestination(api({ execution: execution('s', 'B') }), link)).toEqual(none);
  expect(await openDestination(api({ execution: execution('s', 'A') }), link)).toEqual({ kind: 'conversation', propertyId: 'A', sessionId: 's', executionId: 'e' });
  // Another person's conversation comes back empty.
  expect(await openDestination(api({ session: jest.fn(async () => ({ executions: [] })) }), { ...link, executionId: null })).toEqual(none);
  await expect(openDestination(api({ openNotification: refuse(503) }), tap)).rejects.toThrow();
});
