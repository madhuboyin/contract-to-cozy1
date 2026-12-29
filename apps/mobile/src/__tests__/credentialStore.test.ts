// Phase 1 review: a credential that fails to delete must never restore a signed-out account.
const mockItems = new Map<string, string>();
const mockFail = { delete: false, set: false, setKey: '', getKey: '' };
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'unlocked',
  getItemAsync: async (key: string) => {
    if (mockFail.getKey === key) throw new Error('keychain busy');
    return mockItems.get(key) ?? null;
  },
  setItemAsync: async (key: string, value: string) => {
    if (mockFail.set && (!mockFail.setKey || mockFail.setKey === key)) throw new Error('keychain');
    mockItems.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    if (mockFail.delete && key === 'ctc.refresh') throw new Error('keychain');
    mockItems.delete(key);
  },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { secureCredentialStore: store } = require('../auth/credentialStore');

beforeEach(() => {
  mockItems.clear();
  Object.assign(mockFail, { delete: false, set: false, setKey: '', getKey: '' });
});

test('a signed-out device never restores a credential that could not be deleted', async () => {
  await store.write('r0', false);
  mockFail.delete = true;
  await store.clear(); // the marker was written, so this is not a failure
  expect(mockItems.get('ctc.refresh')).toBe('r0');
  expect(await store.read()).toEqual({ status: 'none' });
  // The next read retries the delete once storage works again.
  mockFail.delete = false;
  await store.read();
  expect(mockItems.has('ctc.refresh')).toBe(false);
});

test('clear rejects only when neither the marker nor the delete worked', async () => {
  await store.write('r0', false);
  mockFail.delete = true;
  mockFail.set = true;
  mockFail.setKey = 'ctc.signedOut';
  await expect(store.clear()).rejects.toThrow();
});

test('a successful sign-in write lifts the signed-out marker', async () => {
  await store.write('r0', false);
  await store.clear();
  expect(await store.read()).toEqual({ status: 'none' });
  await store.write('r1', false);
  expect(await store.read()).toEqual({ status: 'ok', token: 'r1' });
});

test('if the marker cannot be lifted, the sign-in write fails (fail closed)', async () => {
  await store.clear();
  mockFail.set = true;
  mockFail.setKey = 'ctc.signedOut';
  await expect(store.write('r1', false)).rejects.toThrow();
});

test('an unreadable sign-out marker restores nothing and keeps the credential for a retry', async () => {
  await store.write('r0', false);
  mockFail.delete = true;
  await store.clear(); // offline sign-out: the marker is written but the credential delete fails
  mockFail.delete = false;
  mockFail.getKey = 'ctc.signedOut'; // next launch: the marker cannot be read, the credential can
  expect(await store.read()).toEqual({ status: 'unavailable' });
  mockFail.getKey = '';
  expect(await store.read()).toEqual({ status: 'none' });
});
