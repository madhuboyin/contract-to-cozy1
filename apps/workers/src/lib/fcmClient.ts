// apps/workers/src/lib/fcmClient.ts
//
// Minimal, dependency-free Firebase Cloud Messaging (HTTP v1) client for the Expo app's Android registrations (mobile
// app Phase 0B). Mirrors apnsClient.ts: no-op unless FCM_DELIVERY_ENABLED=true, worker outbound notifications are on,
// and the service account is configured. Keep FCM_DELIVERY_ENABLED=false until the Expo app registers Android tokens.
//
// FCM_SERVICE_ACCOUNT_JSON holds the Firebase service-account key JSON (project_id, client_email, private_key), from
// the workers' k8s secret. The OAuth access token is minted with an RS256 JWT grant and cached until shortly before
// it expires.

import { createPrivateKey, sign as cryptoSign } from 'node:crypto';
import { areWorkerOutboundNotificationsEnabled } from '@worker-shared/config/workerExecutionPolicy';

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKeyPem: string;
}

export interface FcmMessagePayload {
  title: string;
  body: string;
  /** The versioned Expo destination; sent as a JSON string in the data map (FCM data values must be strings). */
  destination?: Record<string, unknown>;
}

export type FcmSendResult =
  | { ok: true; messageId: string | null }
  | { ok: false; status: number; reason: string; unregister: boolean };

export function readFcmConfig(env: NodeJS.ProcessEnv = process.env): FcmConfig | null {
  const raw = env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const projectId = String(parsed.project_id ?? '').trim();
    const clientEmail = String(parsed.client_email ?? '').trim();
    const key = String(parsed.private_key ?? '').trim();
    if (!projectId || !clientEmail || !key) return null;
    return { projectId, clientEmail, privateKeyPem: key.includes('\\n') ? key.replace(/\\n/g, '\n') : key };
  } catch {
    return null;
  }
}

export function isFcmDeliveryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FCM_DELIVERY_ENABLED === 'true' && areWorkerOutboundNotificationsEnabled(env) && readFcmConfig(env) !== null;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

/** The signed RS256 assertion exchanged for an OAuth access token. */
export function buildFcmAssertion(config: FcmConfig, nowSeconds: number): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({ iss: config.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: nowSeconds, exp: nowSeconds + 3600 }));
  const signingInput = `${header}.${claims}`;
  const signature = cryptoSign('sha256', Buffer.from(signingInput), createPrivateKey(config.privateKeyPem));
  return `${signingInput}.${base64url(signature)}`;
}

let cachedToken: { value: string; expiresAtSeconds: number } | null = null;

export function resetFcmAccessTokenCache(): void {
  cachedToken = null;
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

async function accessToken(config: FcmConfig, fetchImpl: FetchLike): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.expiresAtSeconds > now) return cachedToken.value;
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: buildFcmAssertion(config, now) }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status !== 200) return null;
  const parsed = JSON.parse(await response.text());
  if (!parsed?.access_token) return null;
  cachedToken = { value: String(parsed.access_token), expiresAtSeconds: now + Math.max(60, Number(parsed.expires_in ?? 3600) - 300) };
  return cachedToken.value;
}

/** FCM error codes that mean the registration token will never work again. */
const TERMINAL_ERRORS = new Set(['UNREGISTERED', 'SENDER_ID_MISMATCH']);

/**
 * Send one notification to one registration token. Never throws. `unregister` is true only for a token FCM reports as
 * permanently invalid (404 UNREGISTERED, a sender mismatch, or an INVALID_ARGUMENT about the token itself).
 */
export async function sendFcmNotification(
  registrationToken: string,
  payload: FcmMessagePayload,
  config: FcmConfig,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<FcmSendResult> {
  try {
    const token = await accessToken(config, fetchImpl);
    if (!token) return { ok: false, status: 0, reason: 'auth_failed', unregister: false };
    const response = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: registrationToken,
          notification: { title: payload.title, body: payload.body },
          ...(payload.destination ? { data: { destination: JSON.stringify(payload.destination) } } : {}),
          android: { priority: 'HIGH' },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    if (response.status === 200) {
      let messageId: string | null = null;
      try { messageId = JSON.parse(text)?.name ?? null; } catch { /* non-JSON body */ }
      return { ok: true, messageId };
    }
    if (response.status === 401) resetFcmAccessTokenCache();
    let reason = `http_${response.status}`;
    let message = '';
    try {
      const error = JSON.parse(text)?.error;
      const detail = Array.isArray(error?.details) ? error.details.find((d: any) => d?.errorCode)?.errorCode : null;
      reason = String(detail ?? error?.status ?? reason);
      message = String(error?.message ?? '');
    } catch { /* non-JSON body */ }
    const invalidToken = reason === 'INVALID_ARGUMENT' && /registration token/i.test(message);
    return { ok: false, status: response.status, reason, unregister: response.status === 404 || TERMINAL_ERRORS.has(reason) || invalidToken };
  } catch (error) {
    const timedOut = (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError';
    return { ok: false, status: 0, reason: timedOut ? 'timeout' : 'request_error', unregister: false };
  }
}
