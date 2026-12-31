const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

// P03 fix (docs/architecture/ASK_COZY_PHASE8_PROTECTION_ACCEPTANCE_VERIFICATION.md,
// per the audit's own recommended contrast with MAINTENANCE_TASK_CREATE):
// claimFileResult previously lost the entire original message when the
// incident type couldn't be parsed, via durableFreeTextClarification (no
// field for the original text). It now uses a real captureRequests GROUP
// form (CLAIM_FILE_INPUTS) with currentAnswer pre-filling whatever was
// already extracted, same as Maintenance's own richer pattern.
const { claimFileResult, ClaimFileWorkflowInputSchema } = require('../../src/services/ask/askOrchestrator.service.ts');

const { prisma } = require('../../src/lib/prisma.ts');
const { ClaimsService } = require('../../src/services/claims/claims.service.ts');
const RECORDS = [{ id: 'photo-1', title: 'Wet ceiling', recordType: 'CLAIM', sensitivity: 'CLAIM', currentVersionId: 'v1', currentVersion: { mimeType: 'image/jpeg' } }];
prisma.inventoryRoom.findMany = async () => [{ id: 'room-b', name: 'Basement' }, { id: 'room-bath', name: 'Bathroom' }, { id: 'room-pb', name: 'Primary bathroom' }];
prisma.propertyRecord.findMany = async ({ where }) => RECORDS.filter((record) => !where.id || where.id.in.includes(record.id));

test('an unrecognized incident type returns a captureRequests form, not a free-text clarification that discards the message', async () => {
  const message = 'Something strange happened overnight and there was an odd smell in the hallway this morning.';
  const result = await claimFileResult('property-1', message);
  assert.equal(result.status, 'NEEDS_CONTEXT');
  assert.equal(result.reasonCode, 'CLAIM_TYPE_REQUIRED');
  assert.equal(result.clarification, undefined);
  assert.equal(result.captureRequests.length, 1);
  const request = result.captureRequests[0];
  assert.equal(request.captureKey, 'CLAIM_FILE_INPUTS');
  assert.equal(request.currentAnswer.description, message);
  assert.equal(request.currentAnswer.title, undefined);
  const typeField = request.inputSchema.fields.find((field) => field.key === 'type');
  assert.equal(typeField.required, true);
  assert.equal(typeField.inputSchema.options.length, 10);
});

test('an explicit "titled X" phrase in the unrecognized message is retained as the pre-filled title', async () => {
  const message = 'Something strange happened, titled Odd hallway smell. Not sure what category this is.';
  const result = await claimFileResult('property-1', message);
  const request = result.captureRequests[0];
  assert.equal(request.currentAnswer.title, 'Odd hallway smell');
  assert.equal(request.currentAnswer.description, message);
});

test('a recognized incident opens the same form, filled in with what was said, so the date, room and photos can be given', async () => {
  const message = 'Water damage in the basement from a burst pipe.';
  const result = await claimFileResult('property-1', message);
  assert.equal(result.status, 'NEEDS_CONTEXT');
  assert.equal(result.reasonCode, 'CLAIM_DETAILS_REQUIRED');
  const request = result.captureRequests[0];
  assert.deepEqual(request.currentAnswer, { type: 'WATER_DAMAGE', roomId: 'room-b', description: message });
  assert.deepEqual(request.inputSchema.fields.map((field) => [field.key, field.required]),
    [['type', true], ['description', true], ['incidentOn', false], ['roomId', false], ['recordIds', false], ['title', false]]);
  assert.match(request.inputSchema.fields.find((field) => field.key === 'recordIds').inputSchema.uploadRecord.notice, /everyone in your household/);
  const bare = await claimFileResult('property-1', 'File a water damage claim');
  assert.deepEqual(bare.captureRequests[0].currentAnswer, { type: 'WATER_DAMAGE' });
  const fuller = await claimFileResult('property-1', 'A leak in the primary bathroom');
  assert.equal(fuller.captureRequests[0].currentAnswer.roomId, 'room-pb');
});

test('the date, room and photos are shown in the review and kept for the save; a room or photo that is not in this home is refused', async () => {
  const answer = ClaimFileWorkflowInputSchema.parse({ type: 'WATER_DAMAGE', description: 'The pipe burst.', incidentOn: { precision: 'EXACT_DATE', value: '2026-03-02' }, roomId: 'room-b', recordIds: ['photo-1'] });
  const result = await claimFileResult('property-1', 'File an insurance claim', answer);
  const shown = Object.fromEntries(result.confirmation.fields.map((field) => [field.label, field.value]));
  assert.equal(shown['When it happened'], 'Mar 2, 2026');
  assert.equal(shown.Room, 'Basement');
  assert.equal(shown['Photos and documents'], 'Wet ceiling');
  assert.equal(result.parameters.claimIncidentOn, '2026-03-02');
  assert.equal(result.parameters.claimRoomId, 'room-b');
  assert.deepEqual(result.parameters.claimRecordIds, ['photo-1']);
  assert.equal(result.parameters.claimSourceType, 'INSURANCE');
  await assert.rejects(claimFileResult('property-1', 'x', { ...answer, roomId: 'elsewhere' }), /no longer in this home/);
  await assert.rejects(claimFileResult('property-1', 'x', { ...answer, recordIds: ['elsewhere'] }), /no longer available/);
});

test('a date in the future or one that does not exist is refused; leaving the optional fields out is fine', () => {
  const base = { type: 'WATER_DAMAGE', description: 'x' };
  const on = (value) => ClaimFileWorkflowInputSchema.safeParse({ ...base, incidentOn: { precision: 'EXACT_DATE', value } }).success;
  assert.equal(on(new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)), false);
  assert.equal(on('2026-02-30'), false);
  assert.equal(on(new Date().toISOString().slice(0, 10)), true);
  assert.equal(ClaimFileWorkflowInputSchema.safeParse({ ...base, incidentOn: null, roomId: null, recordIds: [], title: null }).success, true);
});

test('creating a claim refuses a room of another home before anything is written', async () => {
  prisma.inventoryRoom.findFirst = async () => null;
  let written = false;
  prisma.claim.create = async () => { written = true; };
  await assert.rejects(ClaimsService.createClaim('property-1', 'user-1', { title: 'Leak', type: 'WATER_DAMAGE', roomId: 'elsewhere' }), (error) => error.code === 'CLAIM_ROOM_UNAVAILABLE');
  assert.equal(written, false);
});

test('resuming with a suppliedInput answer (post-capture-form submission) builds the confirmation from the structured answer, not by re-parsing the original message', async () => {
  const originalMessage = 'Something happened, not sure what category, titled Old title.';
  const result = await claimFileResult('property-1', originalMessage, {
    type: 'PLUMBING', title: 'Kitchen sink leak', description: 'The kitchen sink pipe burst and flooded the cabinet below.',
  });
  assert.equal(result.status, 'NEEDS_CONFIRMATION');
  assert.equal(result.parameters.claimType, 'PLUMBING');
  assert.equal(result.parameters.claimTitle, 'Kitchen sink leak');
  assert.equal(result.parameters.claimDescription, 'The kitchen sink pipe burst and flooded the cabinet below.');
});

test('resuming with a suppliedInput answer that omits an optional title derives one from the incident type label, not the original message', async () => {
  const result = await claimFileResult('property-1', 'unrelated original message', {
    type: 'HVAC', description: 'The furnace stopped producing heat overnight.',
  });
  assert.equal(result.parameters.claimTitle, 'HVAC claim');
});

test('ClaimFileWorkflowInputSchema requires type and description but not title', () => {
  assert.equal(ClaimFileWorkflowInputSchema.safeParse({ type: 'FIRE_SMOKE', description: 'Kitchen fire.' }).success, true);
  assert.equal(ClaimFileWorkflowInputSchema.safeParse({ description: 'Kitchen fire.' }).success, false);
  assert.equal(ClaimFileWorkflowInputSchema.safeParse({ type: 'FIRE_SMOKE' }).success, false);
  assert.equal(ClaimFileWorkflowInputSchema.safeParse({ type: 'NOT_A_REAL_TYPE', description: 'x' }).success, false);
});

test('the missing-type capture form carries no link to the Claims page', async () => {
  const result = await claimFileResult('property-1', 'Something happened at the house last week.');
  assert.equal(result.reasonCode, 'CLAIM_TYPE_REQUIRED');
  assert.deepEqual(result.blocks[0].actions, []);
  assert.equal(JSON.stringify(result.blocks).includes('/dashboard/'), false);
});

test('the words that start a claim are not taken for what happened', async () => {
  for (const message of ['Start a claim', 'Start a claim.', 'I want to file an insurance claim', 'Help me start a new claim']) {
    const result = await claimFileResult('property-1', message);
    assert.equal(result.captureRequests[0].currentAnswer.description, undefined, message);
  }
  const told = await claimFileResult('property-1', 'Start a claim, something odd happened in the hallway');
  assert.match(told.captureRequests[0].currentAnswer.description, /hallway/);
});

test('photos are attached in the same save as the claim, so a failure leaves neither', async () => {
  const seen = [];
  prisma.inventoryRoom.findFirst = async () => ({ id: 'room-b' });
  prisma.claim.create = async () => { throw new Error('the claim must be created inside the transaction'); };
  const tx = {
    claim: { create: async ({ data }) => { seen.push(['claim', data.roomId, data.incidentAt.toISOString().slice(0, 10)]); return { id: 'claim-1', ...data }; } },
    claimDocument: { create: async ({ data }) => { seen.push(['document', data.documentId, data.type]); return { id: 'doc-1' }; } },
    claimTimelineEvent: { create: async () => { throw new Error('stop here'); } },
  };
  const original = prisma.$transaction;
  prisma.$transaction = async (run) => run(tx);
  try {
    await assert.rejects(ClaimsService.createClaim('property-1', 'user-1', { title: 'Leak', type: 'WATER_DAMAGE', incidentAt: '2026-03-02', roomId: 'room-b', recordIds: ['photo-1', 'photo-1'] }), /stop here/);
  } finally { prisma.$transaction = original; }
  assert.deepEqual(seen, [['claim', 'room-b', '2026-03-02'], ['document', 'photo-1', 'PHOTO']]);
});
