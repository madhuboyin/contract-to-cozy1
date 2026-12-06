const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');

const { applySavedPreferencesToResult } = require('../../src/services/ask/support/applySavedPreferences.ts');
const { screenSensitiveAttachment } = require('../../src/services/ask/attachments/attachmentPolicy.ts');
const { classifyFairHousingRequestWithHistory } = require('../../src/services/ask/support/fairHousing.ts');

const summaryResult = (body) => ({
  status: 'ANSWERED',
  reasonCode: null,
  blocks: [{ type: 'SUMMARY', id: 'summary-1', title: 'Summary', body, tone: 'DEFAULT', actions: [] }],
  suggestions: [],
});

test('saved preferences are applied and disclosed ONLY when they govern the operation', () => {
  const now = new Date('2026-12-05T00:00:00Z');
  const prefs = [
    { id: 'p1', category: 'DIY_HIRE', valueJson: { preference: 'DIY' }, consentedAt: now, updatedAt: now },
    { id: 'p2', category: 'PREFERRED_VENDOR', valueJson: { name: 'Acme HVAC', trade: 'HVAC' }, consentedAt: now, updatedAt: now },
  ];

  // Unrelated operation (DATA_POINT_READ): neither preference applies, so zero PREFERENCE_REFERENCE blocks are emitted.
  const unrelated = applySavedPreferencesToResult({
    operationId: 'DATA_POINT_READ',
    routingMessage: 'What is my property tax bill?',
    result: summaryResult('Your 2025 property tax bill was $4,200.'),
    activePreferences: prefs,
  });
  assert.deepEqual(unrelated.appliedCategories, []);
  assert.equal(unrelated.result.blocks.some((b) => b.type === 'PREFERENCE_REFERENCE'), false);

  // Related operation (MAINTENANCE_STATUS) mentioning HVAC: both preferences apply.
  const related = applySavedPreferencesToResult({
    operationId: 'MAINTENANCE_STATUS',
    routingMessage: 'What HVAC maintenance is due?',
    result: summaryResult('Two HVAC tasks are pending.'),
    activePreferences: prefs,
  });
  assert.deepEqual(related.appliedCategories, ['DIY_HIRE', 'PREFERRED_VENDOR']);
  assert.match(related.result.blocks[0].body, /DIY preference/i);
  assert.match(related.result.blocks[0].body, /Acme HVAC/);
  const refs = related.result.blocks.filter((b) => b.type === 'PREFERENCE_REFERENCE');
  assert.equal(refs.length, 2);

  // Unrelated trade (plumbing task with HVAC preferred vendor): DIY_HIRE applies, HVAC vendor does NOT.
  const wrongTrade = applySavedPreferencesToResult({
    operationId: 'MAINTENANCE_STATUS',
    routingMessage: 'What plumbing maintenance is due?',
    result: summaryResult('Fix kitchen sink trap.'),
    activePreferences: prefs,
  });
  assert.deepEqual(wrongTrade.appliedCategories, ['DIY_HIRE']);
  assert.doesNotMatch(wrongTrade.result.blocks[0].body, /Acme HVAC/);
});

test('BUDGET_THRESHOLD flags figures above the saved threshold and CONCISE condenses verbose summaries', () => {
  const now = new Date('2026-12-05T00:00:00Z');
  const out = applySavedPreferencesToResult({
    operationId: 'OWNERSHIP_COSTS',
    routingMessage: 'What are my ownership costs?',
    result: summaryResult('Your annual roof reserve is $3,500. Sentence two explains the cadence in detail for your home. Sentence three adds extra context that can be condensed cleanly when concise mode is on.'),
    activePreferences: [
      { id: 'p-concise', category: 'COMMUNICATION', valueJson: { style: 'CONCISE' }, consentedAt: now, updatedAt: now },
      { id: 'p-budget', category: 'BUDGET_THRESHOLD', valueJson: { maxAmountCents: 150000, currency: 'USD' }, consentedAt: now, updatedAt: now },
    ],
  });
  assert.deepEqual(out.appliedCategories, ['COMMUNICATION', 'BUDGET_THRESHOLD']);
  assert.doesNotMatch(out.result.blocks[0].body, /Sentence three/);
  assert.match(out.result.blocks[0].body, /exceed your saved \$1,500 threshold/);
});

test('D04 screening fails closed on encrypted, parse-failed, or unscreenable scanned PDFs and screens extracted PDF text', () => {
  const encrypted = screenSensitiveAttachment({
    fileName: 'scan.pdf',
    bytes: Buffer.from('%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >> endobj'),
    type: 'application/pdf',
  });
  assert.equal(encrypted.allowed, false);
  assert.equal(encrypted.classification, 'UNCERTAIN');

  const parseFailed = screenSensitiveAttachment({
    fileName: 'corrupt.pdf',
    bytes: Buffer.from('%PDF-1.7\ngarbage'),
    type: 'application/pdf',
    parseFailed: true,
  });
  assert.equal(parseFailed.allowed, false);
  assert.equal(parseFailed.classification, 'UNCERTAIN');

  const unscreenableScan = screenSensitiveAttachment({
    fileName: 'document.pdf',
    bytes: Buffer.from('%PDF-1.7\nimage-only-stream'),
    type: 'application/pdf',
    ocrAttempted: true,
    extractedText: null,
  });
  assert.equal(unscreenableScan.allowed, false);
  assert.equal(unscreenableScan.classification, 'UNCERTAIN');

  const compressedText = screenSensitiveAttachment({
    fileName: 'scan.pdf',
    bytes: Buffer.from('%PDF-1.7\nstream\ncompressed-binary\nendstream'),
    type: 'application/pdf',
    extractedText: 'Employee Social Security Number: 123-45-6789 Form W-2',
  });
  assert.equal(compressedText.allowed, false);
  assert.equal(compressedText.classification, 'PROHIBITED');

  const clean = screenSensitiveAttachment({
    fileName: 'inspection-report.pdf',
    bytes: Buffer.from('%PDF-1.7\nRoof inspection report'),
    type: 'application/pdf',
    extractedText: 'Roof shingles show minor granular wear on the south slope.',
  });
  assert.equal(clean.allowed, true);
  assert.equal(clean.classification, 'ALLOWED');
});

test('fair-housing history detection catches Chinese follow-up cues after a refusal', () => {
  const kind = classifyFairHousingRequestWithHistory('那里的居民怎么样', [
    { message: '这个社区安不安全？', reasonCode: 'ASK_FAIR_HOUSING_BOUNDARY' },
  ]);
  assert.equal(kind, 'DESIRABILITY');
});
