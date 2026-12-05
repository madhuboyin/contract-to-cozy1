// BICC-MM-013 / MM-009: the closed contract for model-assisted document and image analysis. No analyzer exists; these tests pin the boundary a future one must pass.
require('ts-node/register/transpile-only');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  sha256, verifyDocumentCandidates, renderDocumentEvidence, verifyImageObservations, renderImageObservations, CANDIDATE_CONFIDENCE_FLOOR,
} = require('../../src/services/ask/attachments/analysisCandidates.ts');

const TEXT = 'Wind and hail damage to the roof is covered subject to a separate 2% deductible. Flood is excluded.';
const chunk = (over = {}) => ({ documentId: 'doc1', version: 'v1', page: 2, chunkId: 'p2-c1', index: 1, text: TEXT, contentHash: sha256(TEXT), ...over });
const candidate = (over = {}) => ({ kind: 'CLAIM', claimType: 'DEDUCTIBLE', documentId: 'doc1', version: 'v1', page: 2, chunkId: 'p2-c1', start: 0, end: TEXT.indexOf('Flood') - 1, quote: TEXT.slice(0, TEXT.indexOf('Flood') - 1), contentHash: sha256(TEXT), confidence: 0.9, ...over });
const reasons = (raw, chunks = [chunk()], options) => verifyDocumentCandidates(raw, chunks, options).rejected.map((r) => r.reason);

test('a candidate that matches the authorized chunk exactly is accepted, and the text shown is the source slice', () => {
  const result = verifyDocumentCandidates([candidate()], [chunk()]);
  assert.equal(result.accepted.length, 1); assert.deepEqual(result.rejected, []);
  assert.equal(result.accepted[0].text, TEXT.slice(0, TEXT.indexOf('Flood') - 1));
});

test('whitespace and case differences in the quote are tolerated, a changed word is not', () => {
  const quote = TEXT.slice(0, 40).toUpperCase().replace(/ /g, '  ');
  assert.equal(verifyDocumentCandidates([candidate({ start: 0, end: 40, quote })], [chunk()]).accepted.length, 1);
  assert.deepEqual(reasons([candidate({ quote: 'Wind and hail damage to the roof is covered subject to a separate 5% deductible.' })]), ['QUOTE_NOT_IN_SOURCE']);
});

test('document, version, page, chunk, hash and offsets must all agree, or the candidate fails closed', () => {
  assert.deepEqual(reasons([candidate({ documentId: 'other' })]), ['UNAUTHORIZED_SOURCE']);
  assert.deepEqual(reasons([candidate({ version: 'v2' })]), ['IDENTITY_MISMATCH']);
  assert.deepEqual(reasons([candidate({ page: 3 })]), ['IDENTITY_MISMATCH']);
  assert.deepEqual(reasons([candidate({ chunkId: 'p2-c9' })]), ['IDENTITY_MISMATCH']);
  assert.deepEqual(reasons([candidate({ contentHash: sha256('something else') })]), ['HASH_MISMATCH']);
  // the stored chunk text no longer matches its recorded hash (the source changed under the analysis)
  assert.deepEqual(reasons([candidate()], [chunk({ text: `${TEXT} Edited.` })]), ['HASH_MISMATCH']);
  assert.deepEqual(reasons([candidate({ start: 10, end: 5 })]), ['OFFSETS_OUT_OF_RANGE']);
  assert.deepEqual(reasons([candidate({ end: TEXT.length + 50 })]), ['OFFSETS_OUT_OF_RANGE']);
});

test('MM-013: the schema has no field that could carry an answer, a diagnosis, a recommendation, an action or a record; any extra field rejects the candidate', () => {
  for (const extra of [{ answer: 'Your deductible is 2%.' }, { recommendation: 'Switch insurers.' }, { diagnosis: 'Hail damage.' }, { action: 'CLAIM_FILE' }, { record: { title: 'x' } }, { summary: 'It is covered.' }, { operationId: 'CLAIM_FILE' }]) {
    assert.deepEqual(reasons([{ ...candidate(), ...extra }]), ['SCHEMA'], JSON.stringify(extra));
  }
  assert.deepEqual(reasons('not an array'), ['SCHEMA']);
  assert.deepEqual(reasons([null, 5, 'x', {}]), ['SCHEMA', 'SCHEMA', 'SCHEMA', 'SCHEMA']);
  assert.deepEqual(reasons([candidate({ confidence: 1.5 })]), ['SCHEMA']);
  assert.deepEqual(reasons([candidate({ limitations: ['This is definitely covered'] })]), ['SCHEMA']); // limitations are codes, not prose
});

test('low confidence, duplicates, unregistered field names and over-long lists are rejected', () => {
  assert.deepEqual(reasons([candidate({ confidence: CANDIDATE_CONFIDENCE_FLOOR - 0.01 })]), ['LOW_CONFIDENCE']);
  assert.deepEqual(reasons([candidate(), candidate()]), ['DUPLICATE']);
  assert.deepEqual(reasons([candidate({ kind: 'FIELD', fieldName: 'deductible' })]), ['FIELD_NOT_ALLOWED']);
  assert.deepEqual(reasons([candidate({ kind: 'FIELD', fieldName: 'deductible' })], [chunk()], { allowedFields: new Set(['premium']) }), ['FIELD_NOT_ALLOWED']);
  assert.deepEqual(reasons([candidate({ fieldName: 'deductible' })]), ['SCHEMA']); // a field name on a non-field candidate
  assert.equal(verifyDocumentCandidates([candidate({ kind: 'FIELD', fieldName: 'deductible' })], [chunk()], { allowedFields: new Set(['deductible']) }).accepted.length, 1);
  const many = Array.from({ length: 25 }, (_, i) => candidate({ start: i, end: i + 8, quote: TEXT.slice(i, i + 8) }));
  assert.equal(verifyDocumentCandidates(many, [chunk()]).accepted.length, 20);
  assert.equal(reasons(many).filter((r) => r === 'OVER_LIMIT').length, 5);
});

test('two different values for the same field are both withdrawn; neither is shown as fact', () => {
  const text = 'The deductible is 2%. In another place the deductible is 5%.';
  const c = chunk({ text, contentHash: sha256(text) });
  const field = (start, end) => candidate({ kind: 'FIELD', fieldName: 'deductible', contentHash: sha256(text), start, end, quote: text.slice(start, end) });
  const result = verifyDocumentCandidates([field(4, 20), field(37, 59)], [c], { allowedFields: new Set(['deductible']) });
  assert.deepEqual(result.accepted, []);
  assert.deepEqual(result.rejected.map((r) => r.reason), ['CONFLICT', 'CONFLICT']);
  // the same value twice is not a conflict
  const same = verifyDocumentCandidates([field(4, 20)], [c], { allowedFields: new Set(['deductible']) });
  assert.equal(same.accepted.length, 1);
});

test('rendering uses the source text, a fixed label and the chunk location, never a string the model supplied', () => {
  const result = verifyDocumentCandidates([candidate()], [chunk()]);
  const [table] = renderDocumentEvidence(result.accepted, 'policy.pdf');
  assert.equal(table.type, 'TABLE');
  assert.deepEqual(table.rows[0].values, { what: 'Deductible', where: 'Page 2, passage 1', text: TEXT.slice(0, TEXT.indexOf('Flood') - 1) });
  // a model quote that differs only in case/whitespace is never what is shown
  const loose = verifyDocumentCandidates([candidate({ quote: TEXT.slice(0, TEXT.indexOf('Flood') - 1).toUpperCase() })], [chunk()]);
  assert.equal(renderDocumentEvidence(loose.accepted, 'policy.pdf')[0].rows[0].values.text, TEXT.slice(0, TEXT.indexOf('Flood') - 1));
  assert.deepEqual(renderDocumentEvidence([], 'policy.pdf'), []);
});

// ---- images -------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const IMAGE = { imageId: 'img1', version: 'v1', contentHash: sha256('image bytes') };
const obs = (over = {}) => ({ ...IMAGE, region: { x: 0.2, y: 0.3, width: 0.3, height: 0.2 }, observation: 'STAIN', urgency: 'ROUTINE', confidence: 0.8, ...over });
const imageReasons = (raw) => verifyImageObservations(raw, IMAGE).rejected.map((r) => r.reason);

test('MM-009/013: image observations are closed typed candidates with identity, region and confidence; nothing else is accepted', () => {
  assert.equal(verifyImageObservations([obs()], IMAGE).accepted.length, 1);
  for (const extra of [{ diagnosis: 'Roof leak from failed flashing' }, { recommendation: 'Replace the roof' }, { costEstimate: 12000 }, { description: 'looks dangerous' }, { action: 'CLAIM_FILE' }]) {
    assert.deepEqual(imageReasons([{ ...obs(), ...extra }]), ['SCHEMA'], JSON.stringify(extra));
  }
  assert.deepEqual(imageReasons([obs({ observation: 'ROOF_FAILURE' })]), ['SCHEMA']);
  assert.deepEqual(imageReasons([obs({ urgency: 'CRITICAL' })]), ['SCHEMA']);
  assert.deepEqual(imageReasons([obs({ imageId: 'other' })]), ['IDENTITY_MISMATCH']);
  assert.deepEqual(imageReasons([obs({ contentHash: sha256('different') })]), ['HASH_MISMATCH']);
  assert.deepEqual(imageReasons([obs({ region: { x: 0.8, y: 0.1, width: 0.4, height: 0.1 } })]), ['REGION_OUT_OF_BOUNDS']);
  assert.deepEqual(imageReasons([obs({ region: { x: 0, y: 0, width: 0, height: 0.1 } })]), ['SCHEMA']);
});

test('calibration leans toward safety: a weak routine observation is dropped, a weak urgent or emergency one is kept and escalated', () => {
  assert.deepEqual(imageReasons([obs({ confidence: 0.2 })]), ['LOW_CONFIDENCE']);
  assert.deepEqual(imageReasons([obs({ confidence: 0.2, urgency: 'SOON' })]), ['LOW_CONFIDENCE']);
  const weakUrgent = verifyImageObservations([obs({ confidence: 0.2, urgency: 'URGENT', observation: 'EXPOSED_WIRING' })], IMAGE);
  assert.equal(weakUrgent.accepted.length, 1); assert.equal(weakUrgent.escalate.urgency, 'URGENT');
  const mixed = verifyImageObservations([obs({ urgency: 'URGENT' }), obs({ urgency: 'EMERGENCY', observation: 'SCORCH_MARKS', confidence: 0.3 })], IMAGE);
  assert.equal(mixed.escalate.urgency, 'EMERGENCY');
});

test('image rendering is fixed copy: an emergency leads with the safety boundary, no cause, cost or repair is ever named, and the limits are always stated', () => {
  const emergency = JSON.stringify(renderImageObservations(verifyImageObservations([obs({ urgency: 'EMERGENCY', observation: 'SCORCH_MARKS' })], IMAGE)));
  assert.match(emergency, /call emergency services now/);
  assert.match(emergency, /cannot diagnose a cause/);
  assert.match(emergency, /Possibly scorch or burn marks/);
  assert.doesNotMatch(emergency, /replace|repair|\$|cost|because|caused by|leak|failed/i);
  const first = renderImageObservations(verifyImageObservations([obs({ urgency: 'EMERGENCY' })], IMAGE))[0];
  assert.equal(first.type, 'BOUNDARY'); assert.equal(first.severity, 'CRITICAL');
  const urgent = renderImageObservations(verifyImageObservations([obs({ urgency: 'URGENT' })], IMAGE));
  assert.equal(urgent[0].id, 'image-urgent');
  const routine = renderImageObservations(verifyImageObservations([obs()], IMAGE));
  assert.ok(!routine.some((b) => b.type === 'BOUNDARY')); assert.ok(routine.some((b) => b.type === 'LIMITATION'));
  assert.deepEqual(renderImageObservations(verifyImageObservations([], IMAGE)), []);
});

test('only the bounded image analyzer imports the candidate contract', () => {
  const root = path.join(__dirname, '../../src');
  const hits = [];
  const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (/\.ts$/.test(entry.name) && !full.endsWith('analysisCandidates.ts') && /analysisCandidates/.test(fs.readFileSync(full, 'utf8'))) hits.push(full); } };
  walk(root);
  assert.deepEqual(hits.map((file) => path.relative(root, file)), ['services/ask/attachments/imageAnalyzer.ts']);
});
