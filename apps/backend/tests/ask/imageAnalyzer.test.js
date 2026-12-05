// BICC-MM-009/MM-013: provider output enters Ask only through the closed observation validator and deterministic renderer.
require('ts-node/register/transpile-only');
const test = require('node:test'); const assert = require('node:assert/strict'); const { createHash } = require('node:crypto');
const { analyzeAuthorizedImage, configuredImageObservationProvider } = require('../../src/services/ask/attachments/imageAnalyzer.ts');

const bytes = Buffer.from('fake-image-bytes');
const source = { id: 'img-1', version: 'v1', mimeType: 'image/jpeg', bytes };
const hash = createHash('sha256').update(bytes).digest('hex');
const observation = (over = {}) => ({ imageId: source.id, version: source.version, contentHash: hash, region: { x: 0.1, y: 0.2, width: 0.4, height: 0.3 }, observation: 'STAIN', urgency: 'ROUTINE', confidence: 0.9, limitations: [], ...over });

test('verified provider candidates render fixed visible-observation copy', async () => {
  const result = await analyzeAuthorizedImage(source, async () => [observation()]);
  assert.equal(result.verification.accepted.length, 1);
  assert.deepEqual(result.blocks.map((block) => block.id), ['image-observations', 'image-limits']);
  assert.match(JSON.stringify(result.blocks), /Possibly a stain/);
});

test('identity tampering and free-form diagnosis fields fail closed and render nothing', async () => {
  for (const raw of [[observation({ imageId: 'other' })], [observation({ diagnosis: 'roof leak' })], { answer: 'replace the roof' }]) {
    const result = await analyzeAuthorizedImage(source, async () => raw);
    assert.equal(result.verification.accepted.length, 0);
    assert.deepEqual(result.blocks, []);
  }
});

test('provider configuration is fail closed when no Gemini credential exists', () => {
  const previous = process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY;
  try { assert.equal(configuredImageObservationProvider(), null); } finally { if (previous === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = previous; }
});

test('provider configuration fails closed until provider terms and homeowner-image approval flags are explicitly enabled', () => {
  const keys = ['ASK_VISION_ANALYSIS_ENABLED', 'ASK_VISION_ANALYSIS_KILL_SWITCH', 'ASK_VISION_PROVIDER_TERMS_RECORDED', 'ASK_VISION_HOMEOWNER_IMAGE_APPROVED', 'GEMINI_API_KEY'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    process.env.ASK_VISION_ANALYSIS_ENABLED = 'true';
    process.env.ASK_VISION_ANALYSIS_KILL_SWITCH = 'false';
    process.env.GEMINI_API_KEY = 'test-key';
    delete process.env.ASK_VISION_PROVIDER_TERMS_RECORDED;
    delete process.env.ASK_VISION_HOMEOWNER_IMAGE_APPROVED;
    assert.equal(configuredImageObservationProvider(), null);
    process.env.ASK_VISION_PROVIDER_TERMS_RECORDED = 'true';
    assert.equal(configuredImageObservationProvider(), null);
    process.env.ASK_VISION_HOMEOWNER_IMAGE_APPROVED = 'true';
    assert.equal(typeof configuredImageObservationProvider(), 'function');
    process.env.ASK_VISION_ANALYSIS_KILL_SWITCH = 'true';
    assert.equal(configuredImageObservationProvider(), null);
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});
