import { randomUUID } from 'expo-crypto';
import { secureCredentialStore } from './auth/credentialStore';
import { Session, type SignedOutReason } from './auth/session';
import { createEndpoints } from './api/endpoints';
import { createHttp } from './api/http';
import { API_URL } from './config';
import { record } from './observability/telemetry';

type Listener = (reason: SignedOutReason) => void;
const listeners = new Set<Listener>();

/** Subscribe to local sign-out (explicit, credential refused, or secure storage failure). */
export function onSignedOut(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The refresh-proof routes go through a separate client that never attaches the access token, so
// they bypass automatic refresh (sign-out must not trigger a rotation).
const proofHttp = createHttp(API_URL, { accessToken: async () => null, refreshAfterRejection: async () => null }, fetch, randomUUID);
const proof = createEndpoints(proofHttp);

export const session = new Session({
  store: secureCredentialStore,
  postRefreshProof: (path, token) => proof.auth.refreshProof(path, token),
  onSignedOut: reason => {
    if (reason !== 'signed-out') record('refresh_failure', { reason });
    for (const listener of listeners) listener(reason);
  },
});

export const http = createHttp(API_URL, {
  accessToken: () => session.accessToken(),
  refreshAfterRejection: (rejected, generation) => session.refreshAfterRejection(rejected, generation),
  generation: () => session.generation,
}, fetch, randomUUID);

export const api = createEndpoints(http);
