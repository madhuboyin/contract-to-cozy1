// The app asks for consent on a financial form unless the form says nothing is kept or a review comes first. Saying it is not optional.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const ROOT = join(__dirname, '../../src/services/ask/handlers');
const forms = readdirSync(ROOT).filter((file) => file.endsWith('.ts')).flatMap((file) => readFileSync(join(ROOT, file), 'utf8').split('\n')
  .map((line, index) => ({ at: `${file}:${index + 1}`, line })).filter(({ line }) => line.includes("sensitivity: 'FINANCIAL'")
    // How private an uploaded file is, not a form.
    && !line.includes('uploadRecord:')));

test('every financial Ask form says what sending it does', () => {
  assert.ok(forms.length > 30);
  assert.deepEqual(forms.filter(({ line }) => !/sensitivity: 'FINANCIAL'(?: as const)?, saves: '(?:NOTHING|AFTER_REVIEW|NOW)'/.test(line)).map(({ at }) => at), []);
});

test('only the mortgage details of a refinance answer are saved without a review', () => {
  assert.deepEqual(forms.filter(({ line }) => /saves: 'NOW'/.test(line)).map(({ at }) => at.split(':')[0]), ['refinance.handler.ts']);
});
