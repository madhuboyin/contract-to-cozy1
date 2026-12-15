// Browser re-run 2026-12-15: a label scan filled Brand "MFG", Model "SERIAL", Serial "DATE" (each at 90%) from a plain appliance label.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { labeledManufacturer, labeledModelNumber, labeledSerialNumber } = require('../../src/services/inventoryOcr.service.ts');

const LABEL = 'ACME HOME APPLIANCES\nDishwasher\nMODEL NO.: DW-4500X\nSERIAL NO.: SN7Q2K9X4410\nMFG DATE: 2023-03\n120V~ 60Hz 12A\nMade in USA';

test('the synthetic appliance label reads as its printed values, never as label words', () => {
  const upper = LABEL.toUpperCase();
  assert.equal(labeledModelNumber(upper), 'DW-4500X');
  assert.equal(labeledSerialNumber(upper), 'SN7Q2K9X4410');
  assert.equal(labeledManufacturer(LABEL), null, '"MFG DATE" is a date, so the top-line heuristic decides the brand');
});

test('common label spellings', () => {
  assert.equal(labeledModelNumber('MODEL: WRF555SDFZ'), 'WRF555SDFZ');
  assert.equal(labeledModelNumber('MODEL # GDF630PSMSS'), 'GDF630PSMSS');
  assert.equal(labeledModelNumber('M/N: ABC-123'), 'ABC-123');
  assert.equal(labeledSerialNumber('S/N: 12345XY'), '12345XY');
  assert.equal(labeledSerialNumber('SERIAL NUMBER 9988AB'), '9988AB');
  assert.equal(labeledManufacturer('Brand: Whirlpool'), 'Whirlpool');
  assert.equal(labeledManufacturer('MFG: Carrier Corp'), 'Carrier Corp');
});

test('a label with nothing after it on the line gives no value instead of the next label', () => {
  assert.equal(labeledModelNumber('MODEL NO.:\nSERIAL NO.: X1234'), null);
  assert.equal(labeledSerialNumber('SERIAL NO.\nMFG DATE: 2023-03'), null);
});
