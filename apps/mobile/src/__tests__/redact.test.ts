import { redact, scrub } from '../observability/redact';

test('drops unknown keys and scrubs tokens, emails, URLs, IDs, money and addresses', () => {
  const out = redact({
    event: 'auth_failure',
    code: 'Bearer eyJabc.def.ghi failed for owner@example.com',
    reason: 'GET https://api.example.com/api/properties/3af3363a-1828-425c-a683-b70733c755e1 cost $1,250.00 at 12 Main Street 94107',
    prompt: 'my secret question',
    fileContents: 'abc',
    count: 3,
  });
  expect(out).toEqual({
    event: 'auth_failure',
    code: 'Bearer [token] failed for [email]',
    reason: 'GET [url] cost [amount] at [address] [zip]',
    count: 3,
  });
});

test('caps long strings', () => {
  expect(scrub('a'.repeat(500)).length).toBe(201);
});

test('a correlation ID survives only in its random-UUID shape; build and OS version pass through', () => {
  expect(redact({ correlationId: 'C0FFEE00-0000-4000-8000-000000000000', build: '42', osVersion: '18.2' }))
    .toEqual({ correlationId: 'c0ffee00-0000-4000-8000-000000000000', build: '42', osVersion: '18.2' });
  expect(redact({ correlationId: 'sarah@example.com' })).toEqual({});
  expect(redact({ correlationId: null })).toEqual({});
});
