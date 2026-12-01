require('ts-node/register');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  ASK_PREFERENCE_CONSENT_POLICY_VERSION,
  SaveAskPreferenceSchema,
  UpdateAskPreferenceSchema,
  parseAskPreferenceValue,
} = require('../../src/services/ask/preferenceMemory.contract');

test('preference memory accepts only the seven approved categories with explicit consent', () => {
  const accepted = SaveAskPreferenceSchema.parse({
    category: 'DIY_HIRE', value: { preference: 'DIY' }, explicitConsent: true,
  });
  assert.equal(accepted.category, 'DIY_HIRE');
  assert.equal(SaveAskPreferenceSchema.safeParse({ category: 'POLITICAL_AFFILIATION', value: {}, explicitConsent: true }).success, false);
  assert.equal(SaveAskPreferenceSchema.safeParse({ category: 'DIY_HIRE', value: { preference: 'DIY' } }).success, false);
  assert.equal(ASK_PREFERENCE_CONSENT_POLICY_VERSION, 'bicc-d05-v1');
});

test('risk tolerance is property scoped and owner authorization is enforced by the service', () => {
  assert.equal(SaveAskPreferenceSchema.safeParse({ category: 'RISK_TOLERANCE', value: { level: 'LOW' }, explicitConsent: true }).success, false);
  assert.equal(SaveAskPreferenceSchema.safeParse({ category: 'RISK_TOLERANCE', value: { level: 'LOW' }, propertyId: '1c57f777-4a5a-42f4-a3f8-49a61529f404', explicitConsent: true }).success, true);
  const service = fs.readFileSync(path.join(__dirname, '../../src/services/ask/preferenceMemory.service.ts'), 'utf8');
  assert.match(service, /category === 'RISK_TOLERANCE' && role !== 'OWNER'/);
});

test('values are structured, bounded, and reject undeclared sensitive payload fields', () => {
  assert.deepEqual(parseAskPreferenceValue('ACCESSIBILITY', { need: 'SCREEN_READER' }), { need: 'SCREEN_READER' });
  assert.throws(() => parseAskPreferenceValue('ACCESSIBILITY', { need: 'SCREEN_READER', diagnosis: 'private' }));
  assert.throws(() => parseAskPreferenceValue('BUDGET_THRESHOLD', { maxAmountCents: 5000, currency: 'USD', bankBalance: 9000 }));
  assert.throws(() => parseAskPreferenceValue('PREFERRED_VENDOR', { name: '' }));
});

test('correction also requires a fresh explicit consent event', () => {
  assert.equal(UpdateAskPreferenceSchema.safeParse({ value: { preference: 'HIRE' }, explicitConsent: true }).success, true);
  assert.equal(UpdateAskPreferenceSchema.safeParse({ value: { preference: 'HIRE' } }).success, false);
});

test('disable gates the only context read and deletion removes stored rows', () => {
  const service = fs.readFileSync(path.join(__dirname, '../../src/services/ask/preferenceMemory.service.ts'), 'utf8');
  assert.match(service, /if \(!setting\?\.enabled\) return \[\]/);
  assert.match(service, /askPreferenceMemoryItem\.deleteMany\(\{ where: \{ userId \} \}\)/);
  assert.match(service, /askPreferenceMemoryItem\.deleteMany\(\{ where: \{ id: itemId, userId \} \}\)/);
});

