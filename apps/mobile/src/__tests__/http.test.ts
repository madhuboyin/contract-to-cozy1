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
  expect(access.refreshAfterRejection).toHaveBeenCalledWith('old');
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
