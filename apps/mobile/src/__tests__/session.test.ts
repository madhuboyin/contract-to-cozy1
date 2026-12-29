import { ApiError } from '../api/errors';
import type { CredentialStore, StoredCredential } from '../auth/credentialStore';
import { Session, accessTokenExpiry } from '../auth/session';

const jwt = (exp: number) => 'h.' + btoa(JSON.stringify({ exp })).replace(/=+$/, '') + '.s';

function memoryStore(initial: StoredCredential = { status: 'none' }) {
  let stored = initial;
  let biometric = false;
  const writes: Array<[string, boolean]> = [];
  const store: CredentialStore & { writes: typeof writes; failWrites: boolean } = {
    writes, failWrites: false,
    async read() { return stored; },
    async write(token, bio) {
      if (store.failWrites) throw new Error('keychain');
      writes.push([token, bio]); stored = { status: 'ok', token }; biometric = bio;
    },
    async clear() { stored = { status: 'none' }; biometric = false; },
    async biometricEnabled() { return biometric; },
  };
  return store;
}

function harness(store = memoryStore(), now = 1_000_000_000_000) {
  const calls: Array<[string, string]> = [];
  const signedOut: string[] = [];
  let next = 0;
  let respond: (path: string, token: string) => Promise<unknown> = async () => {
    next += 1;
    return { accessToken: jwt(now / 1000 + 900), refreshToken: 'r' + next };
  };
  const session = new Session({
    store,
    postRefreshProof: (path, token) => { calls.push([path, token]); return respond(path, token); },
    onSignedOut: reason => signedOut.push(reason),
    now: () => now,
    signOutWaitMs: 50,
  });
  return { session, store, calls, signedOut, setRespond: (fn: typeof respond) => { respond = fn; } };
}

test('decodes JWT expiry', () => {
  expect(accessTokenExpiry(jwt(123))).toBe(123);
  expect(accessTokenExpiry('garbage')).toBeNull();
});

test('establish persists before reporting a session; a fresh token is used without refreshing', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(1_000_000_000 + 900), refreshToken: 'r0' }, true);
  expect(h.store.writes).toEqual([['r0', true]]);
  expect(await h.session.accessToken()).toBe(jwt(1_000_000_000 + 900));
  expect(h.calls).toHaveLength(0);
});

test('a failed secure write at sign-in reports no session', async () => {
  const h = harness();
  h.store.failWrites = true;
  await expect(h.session.establish({ accessToken: 'a', refreshToken: 'r0' }, false)).rejects.toThrow('keychain');
  expect(h.session.signedIn).toBe(false);
});

test('concurrent callers share one rotation, released only after the new credential is stored', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(1_000_000_000 + 30), refreshToken: 'r0' }, false); // expiring
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  h.setRespond(async () => { await gate; return { accessToken: jwt(1_000_000_000 + 900), refreshToken: 'r1' }; });
  const waiters = [h.session.accessToken(), h.session.accessToken(), h.session.refreshAfterRejection(jwt(1_000_000_000 + 30))];
  release();
  const tokens = await Promise.all(waiters);
  expect(new Set(tokens).size).toBe(1);
  expect(h.calls).toEqual([['/api/auth/mobile/refresh', 'r0']]);
  expect(h.store.writes.at(-1)).toEqual(['r1', false]);
});

test('a lost refresh response is retried once with the same credential', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(0), refreshToken: 'r0' }, false);
  let attempt = 0;
  h.setRespond(async () => {
    attempt += 1;
    if (attempt === 1) throw new ApiError('net', 'NETWORK');
    return { accessToken: jwt(1_000_000_000 + 900), refreshToken: 'r1' };
  });
  expect(await h.session.accessToken()).toBe(jwt(1_000_000_000 + 900));
  expect(h.calls.map(c => c[1])).toEqual(['r0', 'r0']);
});

test('a transient failure keeps the session; a refused credential signs out locally', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(0), refreshToken: 'r0' }, false);
  h.setRespond(async () => { throw new ApiError('down', 503, 'MOBILE_AUTH_UNAVAILABLE'); });
  expect(await h.session.accessToken()).toBeNull();
  expect(h.session.signedIn).toBe(true);
  expect(h.signedOut).toEqual([]);
  h.setRespond(async () => { throw new ApiError('replay', 401, 'TOKEN_REPLAY_DETECTED'); });
  expect(await h.session.accessToken()).toBeNull();
  expect(h.session.signedIn).toBe(false);
  expect(h.signedOut).toEqual(['expired']);
  expect(await h.store.read()).toEqual({ status: 'none' });
});

test('a failed write of the rotated credential requires sign-in', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(0), refreshToken: 'r0' }, false);
  h.store.failWrites = true;
  expect(await h.session.accessToken()).toBeNull();
  expect(h.signedOut).toEqual(['storage']);
});

test('restore: cancelled biometrics stay locked, invalidated keys clear, offline keeps the credential', async () => {
  expect(await harness(memoryStore({ status: 'cancelled' })).session.restore()).toBe('locked');
  const invalid = memoryStore({ status: 'invalidated' });
  const cleared = jest.spyOn(invalid, 'clear');
  expect(await harness(invalid).session.restore()).toBe('none');
  expect(cleared).toHaveBeenCalled();
  const offline = harness(memoryStore({ status: 'ok', token: 'r0' }));
  offline.setRespond(async () => { throw new ApiError('net', 'NETWORK'); });
  expect(await offline.session.restore()).toBe('offline');
  const ok = harness(memoryStore({ status: 'ok', token: 'r0' }));
  expect(await ok.session.restore()).toBe('signed-in');
});

test('sign-out waits for rotation, revokes with the latest credential and always clears', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(0), refreshToken: 'r0' }, false);
  h.setRespond(async (path, token) => {
    if (path.endsWith('/logout')) return { signedOut: true };
    return { accessToken: jwt(1_000_000_000 + 900), refreshToken: 'r1' };
  });
  void h.session.accessToken();
  const result = await h.session.signOut();
  expect(result.remoteConfirmed).toBe(true);
  expect(h.calls.at(-1)?.[0]).toBe('/api/auth/mobile/logout');
  expect(h.session.signedIn).toBe(false);
  expect(h.signedOut).toEqual(['signed-out']);
  expect(await h.session.accessToken()).toBeNull();
});

test('sign-out offline still clears and reports the revocation as unconfirmed', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(1_000_000_000 + 900), refreshToken: 'r0' }, false);
  h.setRespond(async () => { throw new ApiError('net', 'NETWORK'); });
  expect(await h.session.signOut()).toEqual({ remoteConfirmed: false, localCleared: true });
  expect(await h.store.read()).toEqual({ status: 'none' });
});

test('a rotation response arriving after sign-out is ignored', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(0), refreshToken: 'r0' }, false);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  h.setRespond(async path => {
    if (path.endsWith('/logout')) return {};
    await gate;
    return { accessToken: 'late', refreshToken: 'late' };
  });
  const pending = h.session.accessToken();
  const out = h.session.signOut();
  release();
  await out;
  expect(await pending).toBeNull();
  expect(await h.store.read()).toEqual({ status: 'none' });
});

test('a failed biometric toggle puts the credential back under its old protection', async () => {
  const h = harness();
  await h.session.establish({ accessToken: 'a', refreshToken: 'r0' }, false);
  const write = h.store.write.bind(h.store);
  let calls = 0;
  // Like the real store: changing protection deletes the item first, then the new write fails.
  h.store.write = async (token, bio) => {
    calls += 1;
    if (calls === 1) { await h.store.clear(); throw new Error('keychain'); }
    return write(token, bio);
  };
  await expect(h.session.setBiometric(true)).rejects.toThrow('keychain');
  expect(h.session.biometricEnabled).toBe(false);
  expect(h.session.signedIn).toBe(true);
  expect(await h.store.read()).toEqual({ status: 'ok', token: 'r0' });
});

test('if the credential cannot be put back either, the app signs out instead of pretending', async () => {
  const h = harness();
  await h.session.establish({ accessToken: 'a', refreshToken: 'r0' }, false);
  h.store.failWrites = true;
  await expect(h.session.setBiometric(true)).rejects.toThrow('keychain');
  expect(h.session.signedIn).toBe(false);
  expect(h.signedOut).toEqual(['storage']);
});

test('revoke sends logout for a credential that is never stored', async () => {
  const h = harness();
  h.setRespond(async () => ({ signedOut: true }));
  await h.session.revoke('provider-token');
  expect(h.calls).toEqual([['/api/auth/mobile/logout', 'provider-token']]);
  expect(h.store.writes).toEqual([]);
});

// ---- Phase 1 review: session generations and credential cleanup ----

test('a 401 retry from an earlier session is refused, never answered with the next account\'s token', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(1_000_000_000 + 900), refreshToken: 'a0' }, false);
  const sentUnder = h.session.generation;
  h.setRespond(async () => ({}));
  await h.session.signOut();
  await h.session.establish({ accessToken: 'account-b', refreshToken: 'b0' }, false);
  expect(await h.session.refreshAfterRejection('account-a-token', sentUnder)).toBeNull();
  expect(await h.session.refreshAfterRejection('account-a-token', h.session.generation)).toBe('account-b');
});

test('a rotation that outlives sign-out never overwrites the next account\'s stored credential', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(0), refreshToken: 'a0' }, false);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  h.setRespond(async path => {
    if (path.endsWith('/logout')) return {};
    await gate;
    return { accessToken: 'late-a', refreshToken: 'late-a' };
  });
  const pending = h.session.accessToken();
  await h.session.signOut(); // the bounded wait (50 ms) expires with the rotation still open
  await h.session.establish({ accessToken: 'account-b', refreshToken: 'b0' }, false);
  release();
  expect(await pending).toBeNull();
  expect(await h.store.read()).toEqual({ status: 'ok', token: 'b0' });
  expect(await h.session.accessToken()).toBe('account-b');
});

test('a sign-out during sign-in wins: the queued clear runs after the write and sign-in reports failure', async () => {
  const h = harness();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const write = h.store.write.bind(h.store);
  h.store.write = async (token, bio) => { await gate; return write(token, bio); };
  h.setRespond(async () => ({}));
  const signingIn = h.session.establish({ accessToken: 'a', refreshToken: 'r0' }, false);
  const out = h.session.signOut();
  release();
  await expect(signingIn).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  await out;
  expect(h.session.signedIn).toBe(false);
  expect(await h.store.read()).toEqual({ status: 'none' });
});

test('a credential that cannot be removed is reported, not hidden', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(1_000_000_000 + 900), refreshToken: 'r0' }, false);
  h.store.clear = async () => { throw new Error('keychain'); };
  h.setRespond(async () => ({}));
  expect(await h.session.signOut()).toEqual({ remoteConfirmed: true, localCleared: false });
  expect(h.session.signedIn).toBe(false);
});

test('an unreadable sign-out marker never restores a session', async () => {
  const h = harness(memoryStore({ status: 'unavailable' }));
  expect(await h.session.restore()).toBe('unavailable');
  expect(h.session.signedIn).toBe(false);
  expect(h.calls).toHaveLength(0);
});

test('a biometric change that fails during sign-out never rolls the credential back in', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(1_000_000_000 + 900), refreshToken: 'r0' }, false);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const write = h.store.write.bind(h.store);
  // The first queued write (the biometric change) is held, then fails, as a busy keychain might.
  let calls = 0;
  h.store.write = async (token, bio) => {
    calls += 1;
    if (calls === 1) { await gate; throw new Error('keychain'); }
    return write(token, bio);
  };
  h.setRespond(async () => ({}));
  const toggling = h.session.setBiometric(true);
  for (let i = 0; i < 10 && calls === 0; i++) await Promise.resolve();
  expect(calls).toBe(1); // the biometric write is running when sign-out starts
  const out = h.session.signOut();
  release();
  await toggling.catch(() => undefined);
  await out;
  expect(calls).toBe(1); // its rollback never wrote the credential back after sign-out began
  expect(await h.store.read()).toEqual({ status: 'none' });
  expect(h.session.signedIn).toBe(false);
});

test('a biometric change queued behind a rotation rewrites the rotated credential, not the one it started with', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(0), refreshToken: 'r0' }, false);
  h.setRespond(async () => ({ accessToken: jwt(1_000_000_000 + 900), refreshToken: 'r1' }));
  // Hold the rotation's credential write so the biometric change is queued behind it.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const write = h.store.write.bind(h.store);
  let held = false;
  h.store.write = async (token, bio) => {
    if (!held) { held = true; await gate; }
    return write(token, bio);
  };
  const rotating = h.session.accessToken();
  for (let i = 0; i < 20 && !held; i++) await Promise.resolve();
  expect(held).toBe(true);
  const toggling = h.session.setBiometric(true);
  release();
  await rotating;
  await toggling;
  expect(h.store.writes.at(-1)).toEqual(['r1', true]);
  expect(await h.store.read()).toEqual({ status: 'ok', token: 'r1' });
});

test('a biometric change still queued when sign-out starts never writes at all', async () => {
  const h = harness();
  await h.session.establish({ accessToken: jwt(1_000_000_000 + 900), refreshToken: 'r0' }, false);
  h.setRespond(async () => ({}));
  const before = h.store.writes.length;
  const toggling = h.session.setBiometric(true);
  await h.session.signOut();
  await toggling;
  expect(h.store.writes.length).toBe(before);
  expect(await h.store.read()).toEqual({ status: 'none' });
});
