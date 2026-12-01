// BICC-TRN-003: only validated, committed result blocks are delivered; raw model tokens are never streamed as an answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (relative) => fs.readFileSync(path.join(__dirname, relative), 'utf8');

test('the Ask transport has no token-streaming or event-stream response path', () => {
  const routes = read('../../src/routes/ask.routes.ts');
  const controller = read('../../src/controllers/ask.controller.ts');
  assert.doesNotMatch(`${routes}\n${controller}`, /text\/event-stream|EventSource|ReadableStream|onToken|tokenCallback/);
  assert.match(controller, /await createAskExecution[\s\S]{0,180}status\(201\)\.json/);
});

test('normal answers pass the trust pipeline before their blocks are persisted and returned', () => {
  const source = read('../../src/services/ask/execution/createAskExecution.ts');
  const validation = source.indexOf('validateAskAnswerTrustPipeline({');
  const assertion = source.indexOf('assertSkillResultBlocksAllowed(', validation);
  const persisted = source.indexOf('resultJson: asInputJson({ schemaVersion: ASK_RESPONSE_SCHEMA_VERSION, blocks: result.blocks', assertion);
  const returned = source.indexOf('return mapPersistedExecution(', persisted);
  assert.ok(validation > 0 && assertion > validation && persisted > assertion && returned > persisted,
    'validation and the allowed-block assertion must precede persistence and delivery');
});

test('composed delivery assembles persisted child results rather than provider token output', () => {
  const source = read('../../src/services/ask/composition/runComposedTurn.ts');
  assert.match(source, /child\.resultJson|resultJson/);
  assert.doesNotMatch(source, /onToken|tokenCallback|providerToken/);
  assert.match(source, /return persist\(/);
});
