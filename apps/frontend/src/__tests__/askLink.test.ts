// The edge runtime's classes do not exist under jsdom, so the few members middleware uses are stubbed.
class MockHeaders extends Map<string, string> {
  constructor(from?: Iterable<[string, string]>) { super(from ? [...from] : []); }
}
(globalThis as Record<string, unknown>).Headers ??= MockHeaders;
jest.mock('next/server', () => ({
  NextResponse: {
    next: () => ({ headers: new Map() }),
    redirect: (url: URL) => ({ headers: new Map([['location', String(url)]]) }),
  },
}));
jest.mock('crypto', () => jest.requireActual('crypto'));
if (!globalThis.crypto?.randomUUID) Object.defineProperty(globalThis, 'crypto', { value: jest.requireActual('crypto').webcrypto });

import { middleware } from '../../middleware';
import { androidAssociation, appleAssociation, askReturnUrl, webAskDestination } from '@/lib/navigation/askLink';

const site = 'https://contracttocozy.com';
const visit = (path: string, token?: string) => {
  const url = site + path;
  const response = middleware({ url, nextUrl: new URL(url), headers: new Map(), cookies: { get: (name: string) => (token && name === 'ctc.at' ? { value: token } : undefined) } } as never);
  return { headers: { get: (key: string) => response.headers.get(key) ?? null } };
};
const jwt = (role: string) => `h.${Buffer.from(JSON.stringify({ role, exp: Date.now() / 1000 + 600 })).toString('base64')}.s`;
const target = '/dashboard/ask?propertyId=p1&sessionId=s-1&executionId=e_1';

test('signed out: every identifier survives the trip through login', () => {
  const to = new URL(visit('/app/ask?propertyId=p1&sessionId=s-1&executionId=e_1&utm=x').headers.get('location')!);
  expect(to.pathname).toBe('/login');
  expect(askReturnUrl(to.searchParams.get('returnUrl'))).toBe(target);
});

test('signed in: straight to Ask', () => {
  expect(visit('/app/ask?propertyId=p1&sessionId=s-1&executionId=e_1', jwt('HOMEOWNER')).headers.get('location')).toBe(site + target);
});

test('malformed, repeated or unknown app links open Ask with nothing selected', () => {
  for (const [path, query] of [['/app/ask', 'propertyId=a&propertyId=b'], ['/app/ask', 'sessionId=../x'], ['/app/ask/other', 'propertyId=p1']]) {
    expect(webAskDestination(path, new URLSearchParams(query))).toBe('/dashboard/ask');
  }
});

test('the return address is only ever the Ask page of this site', () => {
  for (const bad of [null, '', 'https://evil.test/dashboard/ask', '//evil.test/dashboard/ask', '/\\evil.test', '/dashboard', '/dashboard/ask/../admin', '/dashboard/ask/work',
    '/dashboard/ask?next=//evil.test', '/dashboard/ask?propertyId=a&question=delete', '/dashboard/ask?propertyId=a#x', '/dashboard/ask?propertyId=a?b', '/dashboard/ask?propertyId=a&propertyId=b',
    'javascript:alert(1)', '/invite/abc']) expect(askReturnUrl(bad)).toBeNull();
  expect(askReturnUrl('/dashboard/ask')).toBe('/dashboard/ask');
});

test('other routes and default redirects are as before', () => {
  expect(visit('/dashboard/ask?sessionId=s').headers.get('location')).toBe(site + '/login');
  expect(visit('/app/asking').headers.get('location')).toBe(site + '/login');
  expect(visit('/dashboard/ask', jwt('HOMEOWNER')).headers.get('location')).toBeNull();
});

test('the association files are reachable signed out and claim only /app/ask', () => {
  for (const file of ['/.well-known/apple-app-site-association', '/.well-known/assetlinks.json']) expect(visit(file).headers.get('location')).toBeNull();
  const [detail] = appleAssociation('ABCDE12345').applinks.details as Array<{ appIDs: string[]; components: Array<Record<string, string>> }>;
  expect(detail.appIDs).toContain('ABCDE12345.com.contracttocozy.app');
  expect(detail.components.map((c) => c['/'])).toEqual(['/app/ask', '/app/ask/*']);
  const print = Array(32).fill('AB').join(':');
  expect(androidAssociation(`${print}, nonsense`)[0].target.sha256_cert_fingerprints).toEqual([print]);
  expect(appleAssociation(undefined)).toEqual({ applinks: { details: [] } });
  expect(androidAssociation('')).toEqual([]);
});
