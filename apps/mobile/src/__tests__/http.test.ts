import { ApiError } from '../api/errors';
import { createHttp, type AccessProvider } from '../api/http';

const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body } as Response);

test('protected call retries once after INVALID_TOKEN with the refreshed token, and never sends cookies', async () => {
  const seen: Array<{ auth?: string; credentials?: string }> = [];
  const responses = [json(401, { success: false, error: { code: 'INVALID_TOKEN' } }), json(200, { success: true, data: { ok: 1 } })];
  const access: AccessProvider = { accessToken: async () => 'old', refreshAfterRejection: jest.fn(async () => 'new') };
  const http = createHttp('https://api', access, async (_url, init) => {
    seen.push({ auth: (init?.headers as Record<string, string>).Authorization, credentials: init?.credentials });
    return responses.shift()!;
  });
  expect((await http.request('/x')).data).toEqual({ ok: 1 });
  expect(seen).toEqual([{ auth: 'Bearer old', credentials: 'omit' }, { auth: 'Bearer new', credentials: 'omit' }]);
  expect(access.refreshAfterRejection).toHaveBeenCalledWith('old', undefined);
});

test('other 401s, explicit bearers and unauthenticated calls are not retried', async () => {
  const access: AccessProvider = { accessToken: async () => 'a', refreshAfterRejection: jest.fn(async () => 'b') };
  const http = createHttp('https://api', access, async () => json(401, { success: false, error: { code: 'TOKEN_REVOKED', message: 'no' } }));
  await expect(http.request('/x')).rejects.toMatchObject({ status: 401, code: 'TOKEN_REVOKED' });
  await expect(http.request('/x', { auth: { bearer: 'r' } })).rejects.toMatchObject({ status: 401 });
  await expect(http.request('/x', { auth: 'none' })).rejects.toBeInstanceOf(ApiError);
  expect(access.refreshAfterRejection).not.toHaveBeenCalled();
});

test('a fetch failure becomes a NETWORK error', async () => {
  const http = createHttp('https://api', { accessToken: async () => null, refreshAfterRejection: async () => null }, async () => { throw new TypeError('Network request failed'); });
  await expect(http.request('/x')).rejects.toMatchObject({ status: 'NETWORK' });
});

test('each request carries its own correlation ID, which failures keep (also with no response)', async () => {
  const sent: string[] = [];
  let n = 0;
  const access: AccessProvider = { accessToken: async () => null, refreshAfterRejection: async () => null };
  const responses: Array<() => Response> = [
    () => json(503, { success: false, message: 'down' }),
    () => { throw new TypeError('Network request failed'); },
  ];
  const http = createHttp('https://api', access, async (_url, init) => {
    sent.push((init?.headers as Record<string, string>)['X-Request-Id']);
    return responses.shift()!();
  }, () => `11111111-1111-4111-8111-00000000000${++n}`);
  await expect(http.request('/a')).rejects.toMatchObject({ status: 503, correlationId: '11111111-1111-4111-8111-000000000001' });
  await expect(http.request('/b')).rejects.toMatchObject({ status: 'NETWORK', correlationId: '11111111-1111-4111-8111-000000000002' });
  expect(sent).toEqual(['11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000002']);
});

test('a refreshed resend reuses the same correlation ID', async () => {
  const sent: string[] = [];
  const responses = [json(401, { success: false, error: { code: 'INVALID_TOKEN' } }), json(200, { success: true, data: 1 })];
  const access: AccessProvider = { accessToken: async () => 'old', refreshAfterRejection: async () => 'new' };
  const http = createHttp('https://api', access, async (_url, init) => {
    sent.push((init?.headers as Record<string, string>)['X-Request-Id']);
    return responses.shift()!;
  }, () => 'c0ffee00-0000-4000-8000-000000000000');
  await http.request('/x');
  expect(sent).toEqual(['c0ffee00-0000-4000-8000-000000000000', 'c0ffee00-0000-4000-8000-000000000000']);
});

// ---- Phase 1 review: automatic retry is for safe reads only, and never crosses a session ----

test('a write that gets 401 INVALID_TOKEN is returned to its caller, not resent', async () => {
  let sends = 0;
  const access: AccessProvider = { accessToken: async () => 'old', refreshAfterRejection: jest.fn(async () => 'new') };
  const http = createHttp('https://api', access, async () => { sends += 1; return json(401, { success: false, error: { code: 'INVALID_TOKEN' } }); });
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
    await expect(http.request('/x', { method, body: {} })).rejects.toMatchObject({ status: 401, code: 'INVALID_TOKEN' });
  }
  expect(sends).toBe(4);
  expect(access.refreshAfterRejection).not.toHaveBeenCalled();
});

test('a response that arrives after the session changed is discarded and never retried', async () => {
  let generation = 1;
  let release!: (r: Response) => void;
  const access: AccessProvider = { accessToken: async () => 'a-token', refreshAfterRejection: jest.fn(async () => 'b-token'), generation: () => generation };
  const http = createHttp('https://api', access, () => new Promise<Response>(resolve => { release = resolve; }));
  const pending = http.request('/x');
  await Promise.resolve();
  await Promise.resolve();
  generation = 2; // signed out, and someone else signed in
  release(json(401, { success: false, error: { code: 'INVALID_TOKEN' } }));
  await expect(pending).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(access.refreshAfterRejection).not.toHaveBeenCalled();
});

test('a request whose session changes while its token is read is never sent', async () => {
  let generation = 1;
  let sends = 0;
  const access: AccessProvider = {
    accessToken: async () => { generation = 2; return 'b-token'; },
    refreshAfterRejection: async () => null,
    generation: () => generation,
  };
  const http = createHttp('https://api', access, async () => { sends += 1; return json(200, { success: true, data: 1 }); });
  await expect(http.request('/x', { method: 'POST', body: {} })).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(sends).toBe(0);
});
