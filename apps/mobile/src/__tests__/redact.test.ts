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
