// BICC-UND-004 (entity ownership): a provider plan may only name record ids the server authorized for this turn. The server binds record ids from the authorized candidates in the text envelope; a provider-proposed id outside
// that set, such as a record from another property, refuses the whole plan (SCHEMA_INVALID, no facets), on both the per-facet and the flat-union stage-two paths. Deterministic regression evidence using an offline provider.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  SealedOfflineStructuredProvider,
  executeTwoStageProviderRetrieval,
  assertProviderRecordIdsAuthorized,
} = require('../../src/services/ask/semantic/evaluation/index.ts');
const { buildSemanticTextEnvelope } = require('../../src/services/ask/semantic/slice/placeholderSpanMap.ts');

// A prompt the offline provider plans (a tax-bill read) that also names an authorized item, so the envelope holds authorized candidates.
const RAW = 'which property tax bills are still unpaid, and what about my Carrier Furnace';
const ENTITIES = [
  { kind: 'ITEM', entityId: 'entity.inventory_item', recordId: 'item-furnace', names: ['Carrier Furnace'], authorized: true },
  { kind: 'ROOM', entityId: 'entity.room', recordId: 'room-basement', names: ['Basement'], authorized: true },
];

/** The offline provider with stage two rewritten the way a hostile or confused provider could: it names a record id itself. */
class RewritingProvider {
  constructor(mode, rewrite) { this.inner = new SealedOfflineStructuredProvider(mode); this.rewrite = rewrite; this.providerId = this.inner.providerId; this.version = this.inner.version; this.isExternalNetworkProvider = false; }
  runStageOne(input) { return this.inner.runStageOne(input); }
  async runStageTwo(input) { const out = await this.inner.runStageTwo(input); return { ...out, proposals: out.proposals.map(this.rewrite) }; }
}
const subjectId = (id) => (proposal) => ({ ...proposal, subject: { entityId: proposal.subject?.entityId ?? 'entity.inventory_item', recordId: id } });
const predicate = (extra) => ({ kind: 'PREDICATE', predicateId: 'predicate.inventory_item.in_room', relationPathId: 'path.inventory_item.room', ...extra });
const whereId = (extra) => (proposal) => ({ ...proposal, where: predicate(extra) });

const run = (provider, rawText = RAW) => executeTwoStageProviderRetrieval({ rawText, provider, dynamicEntities: ENTITIES });

for (const mode of ['NOMINAL', 'FLAT_STAGE_ONE']) {
  test(`a provider-proposed subject record id that is not authorized refuses the plan (${mode})`, async () => {
    const result = await run(new RewritingProvider(mode, subjectId('item-from-another-home')));
    assert.equal(result.status, 'SCHEMA_INVALID');
    assert.equal(result.plan.facets.length, 0);
    assert.match(result.failureReason, /provider_foreign_record_id/);
  });

  test(`a provider-proposed predicate target record or target set that is not authorized refuses the plan (${mode})`, async () => {
    for (const extra of [{ targetRecordId: 'room-from-another-home' }, { targetCategorySet: ['room-basement', 'room-from-another-home'] }]) {
      const result = await run(new RewritingProvider(mode, whereId(extra)));
      assert.equal(result.status, 'SCHEMA_INVALID', JSON.stringify(extra));
      assert.equal(result.plan.facets.length, 0);
      assert.match(result.failureReason, /provider_foreign_record_id/);
    }
  });

  test(`a provider that names only record ids the server authorized this turn is accepted (${mode})`, async () => {
    const result = await run(new RewritingProvider(mode, subjectId('item-furnace')));
    assert.notEqual(result.status, 'SCHEMA_INVALID', result.failureReason);
    assert.equal(result.status, 'MATCH');
    assert.ok(result.plan.facets.some((facet) => facet.subject?.recordId === 'item-furnace'));
  });
}

test('an unmodified provider plan is unaffected, and the check is a no-op when the proposal names no record', async () => {
  const result = await executeTwoStageProviderRetrieval({ rawText: 'which property tax bills are still unpaid', provider: new SealedOfflineStructuredProvider('NOMINAL') });
  assert.equal(result.status, 'MATCH');
  const envelope = buildSemanticTextEnvelope(`${RAW} in Basement`, { dynamicEntities: ENTITIES });
  assert.doesNotThrow(() => assertProviderRecordIdsAuthorized({ stableFacetId: 'f1', subject: { entityId: 'entity.inventory_item', recordId: null }, where: null }, envelope));
  assert.throws(() => assertProviderRecordIdsAuthorized({ stableFacetId: 'f1', subject: { entityId: 'entity.inventory_item', recordId: 'nope' }, where: null }, envelope), /provider_foreign_record_id/);
  assert.doesNotThrow(() => assertProviderRecordIdsAuthorized({ stableFacetId: 'f1', subject: null, where: { kind: 'NOT', operand: predicate({ targetRecordId: 'room-basement' }) } }, envelope));
  assert.throws(() => assertProviderRecordIdsAuthorized({ stableFacetId: 'f1', subject: null, where: { kind: 'AND', operands: [predicate({ targetRecordId: 'room-basement' }), predicate({ targetRecordId: 'x' })] } }, envelope), /provider_foreign_record_id/);
});

test('an authorized quote id is accepted as a target set member, an unknown one is refused', () => {
  const envelope = buildSemanticTextEnvelope(`${RAW} in Basement`, { dynamicEntities: ENTITIES });
  const proposal = (ids) => ({ stableFacetId: 'f1', subject: null, where: { kind: 'PREDICATE', predicateId: 'predicate.contractor_quote.compared_in_scope', relationPathId: 'path.contractor_quote.comparison', targetCategorySet: ids } });
  assert.doesNotThrow(() => assertProviderRecordIdsAuthorized(proposal(['quote-1', 'quote-2']), envelope, [{ id: 'quote-1', vendorName: 'A' }, { id: 'quote-2', vendorName: 'B' }]));
  assert.throws(() => assertProviderRecordIdsAuthorized(proposal(['quote-1', 'quote-9']), envelope, [{ id: 'quote-1', vendorName: 'A' }, { id: 'quote-2', vendorName: 'B' }]), /provider_foreign_record_id/);
});
