// Links the Ask Cozy app opens (`/app/ask`, mobile plan Phase 3). In a browser they lead to the web Ask page. Only the
// three identifiers below ever travel, and only in this shape: the page re-checks access to all of them.
// Used by middleware (edge), the login page and the association files, so it has no imports.

export const APP_ASK_PATH = '/app/ask';
export const WEB_ASK_PATH = '/dashboard/ask';
const PARAMS = ['propertyId', 'sessionId', 'executionId'] as const;
const ID = /^[A-Za-z0-9_-]{1,160}$/;

export const isAppAskPath = (pathname: string) => pathname === APP_ASK_PATH || pathname.startsWith(`${APP_ASK_PATH}/`);

/** The allowlisted identifiers as a query string, or null when one is malformed or repeated. Anything else is dropped. */
function askQuery(params: URLSearchParams): string | null {
  const out = new URLSearchParams();
  for (const key of PARAMS) {
    const values = params.getAll(key);
    if (!values.length) continue;
    if (values.length > 1 || !ID.test(values[0])) return null;
    out.set(key, values[0]);
  }
  const text = out.toString();
  return text ? `?${text}` : '';
}

/** Where an app link leads on the web. A link this version does not understand opens Ask with nothing selected. */
export function webAskDestination(pathname: string, params: URLSearchParams): string {
  const known = pathname === APP_ASK_PATH || pathname === `${APP_ASK_PATH}/`;
  return WEB_ASK_PATH + ((known ? askQuery(params) : null) ?? '');
}

/**
 * The page to open after signing in, or null for the usual one. Accepts only the exact Ask path on this site with the
 * allowlisted identifiers: no scheme, host, fragment, other path or other parameter.
 */
export function askReturnUrl(value: string | null | undefined): string | null {
  if (!value || value.length > 700) return null;
  const [path, query, ...rest] = value.split('?');
  if (path !== WEB_ASK_PATH || rest.length || value.includes('#')) return null;
  const params = new URLSearchParams(query ?? '');
  for (const key of params.keys()) if (!(PARAMS as readonly string[]).includes(key)) return null;
  const safe = askQuery(params);
  return safe === null ? null : WEB_ASK_PATH + safe;
}

// ---- Association files. The identifiers are public values, set per deployment; a missing or malformed one claims nothing. ----

const APP_IDS = ['com.contracttocozy.app', 'com.contracttocozy.app.preview'];

export function appleAssociation(teamId: string | undefined) {
  const team = teamId?.trim() ?? '';
  if (!/^[A-Z0-9]{10}$/.test(team)) return { applinks: { details: [] } };
  return { applinks: { details: [{
    appIDs: APP_IDS.map((id) => `${team}.${id}`),
    components: [{ '/': APP_ASK_PATH }, { '/': `${APP_ASK_PATH}/*` }],
  }] } };
}

/** `fingerprints`: comma-separated SHA-256 signing certificate fingerprints (AA:BB:…). */
export function androidAssociation(fingerprints: string | undefined) {
  const valid = (fingerprints ?? '').split(',').map((f) => f.trim().toUpperCase()).filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));
  if (!valid.length) return [];
  return APP_IDS.map((id) => ({
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: id, sha256_cert_fingerprints: valid },
  }));
}
