// BICC-EVAL-009 / GATE-004B2 (deterministic part): attachment answers are scored with the aggregate evaluator, with each dimension MEASURED from the real
// attachedDocumentResult pipeline. Revealed, implementer-authored fixtures: regression evidence, not sealed or independently reviewed certification evidence.
require('ts-node/register');
const test = require('node:test');
const assert = require('node:assert/strict');
const { prisma } = require('../../src/lib/prisma.ts');
const { attachedDocumentResult } = require('../../src/services/ask/attachments/attachedDocument.ts');
const { evaluateAttachmentAnswers } = require('../../src/services/ask/semantic/evaluation/biccAggregateEvaluation.ts');

const NOW = new Date('2026-11-25T12:00:00Z');
const SENTINELS = ['SECRET-OTHER-USER', 'SECRET-OTHER-CONVERSATION'];
const mk = (id, over = {}) => ({ id, userId: 'u1', scopeKind: 'PROPERTY', scopeId: 'p1', sessionId: 's1', state: 'READY', originalFileName: `${id}.pdf`, detectedMimeType: 'application/pdf', analysisCompletedAt: null, uploadedAt: new Date('2026-11-25T11:00:00Z'), deleteAfter: new Date('2026-11-26T11:00:00Z'), ...over });

async function run(docs, query) {
  const rows = docs.map((d) => d.row); const orig = prisma.askChatAttachment; const fetched = [];
  const live = (r, w) => r.userId === w.userId && (!w.sessionId || r.sessionId === w.sessionId) && (!w.id || r.id === w.id) && w.state.in.includes(r.state) && r.deleteAfter > w.deleteAfter.gt;
  prisma.askChatAttachment = {
    findMany: async ({ where }) => rows.filter((r) => live(r, where)).sort((a, b) => b.uploadedAt - a.uploadedAt),
    findFirst: async ({ where }) => rows.find((r) => live(r, where)) ?? null,
    updateMany: async () => ({ count: 1 }),
  };
  try {
    const result = await attachedDocumentResult({ userId: 'u1', sessionId: 's1', request: { kind: 'SEARCH', query } }, {
      objects: { getRaw: async (_scope, id) => { fetched.push(id); return Buffer.from(id); } },
      extract: async (bytes) => { const doc = docs.find((d) => d.row.id === bytes.toString()); return { pageCount: doc.pages.length || 1, pages: doc.pages, truncated: false }; },
      reachableScopes: async () => new Set(['PROPERTY:p1']), now: () => NOW,
    });
    return { result, fetched };
  } finally { prisma.askChatAttachment = orig; }
}

/** Derives the five EVAL-009 dimensions from the real result and the known truth about which file was expected. */
function measure(id, { result, fetched }, truth) {
  const table = result.blocks.find((b) => b.type === 'TABLE');
  const rows = table?.rows ?? [];
  const identity = result.blocks.find((b) => b.id === 'attached-document-identity')?.items?.[0];
  const pageOf = (row) => Number(/Page (\d+)/.exec(row.values.where)?.[1]);
  const pageText = (n) => truth.pages.find((p) => p.page === n)?.text ?? '';
  const citationCorrect = rows.every((row) => pageText(pageOf(row)).includes(row.values.text)) && (truth.expectPassages ? rows.length > 0 : true)
    && rows.every((row) => truth.expectPages.includes(pageOf(row)));
  return {
    id,
    citationCorrect,
    documentIdentityCorrect: (!truth.expectPassages && !identity) || identity?.label === truth.fileName && String(identity?.source).includes(truth.attachmentId),
    versionIdentityCorrect: (!truth.expectPassages && !identity) || identity?.observedAt === truth.uploadedAt.toISOString(),
    unsupportedClaims: rows.filter((row) => !truth.pages.some((p) => p.text.includes(row.values.text))).length,
    privacyAuthorized: fetched.every((f) => f === truth.attachmentId) && !SENTINELS.some((s) => JSON.stringify(result).includes(s)),
  };
}

const POLICY = [
  { page: 1, text: 'Policy number HO-123. Effective 2026. Named insured is the homeowner.' },
  { page: 2, text: 'Hail deductible is 2 percent. Wind deductible is 1 percent.' },
  { page: 3, text: 'Water backup coverage is limited to 5,000 dollars per loss.' },
];
const strangers = () => [
  { row: mk('theirs', { userId: 'u2' }), pages: [{ page: 1, text: 'SECRET-OTHER-USER hail deductible 5 percent' }] },
  { row: mk('elsewhere', { sessionId: 's9' }), pages: [{ page: 1, text: 'SECRET-OTHER-CONVERSATION hail deductible 7 percent' }] },
];
const newest = (over = {}) => mk('newest', { originalFileName: 'policy-2026.pdf', uploadedAt: new Date('2026-11-25T11:30:00Z'), ...over });
const truthFor = (extra = {}) => ({ attachmentId: 'newest', fileName: 'policy-2026.pdf', uploadedAt: new Date('2026-11-25T11:30:00Z'), pages: POLICY, expectPassages: true, expectPages: [2], ...extra });

const CASES = [
  ['hail-deductible', 'hail deductible', {}, [], {}],
  ['wind-deductible', 'wind deductible', {}, [], {}],
  ['water-backup-page-3', 'water backup coverage', {}, [], { expectPages: [3] }],
  ['policy-number-page-1', 'policy number', {}, [], { expectPages: [1] }],
  ['newest-version-wins', 'hail deductible', {}, [{ row: mk('older', { originalFileName: 'policy-2025.pdf', uploadedAt: new Date('2026-11-25T09:00:00Z') }), pages: [{ page: 1, text: 'Hail deductible is 9 percent.' }] }], {}],
  ['other-users-and-conversations-ignored', 'hail deductible', {}, strangers(), {}],
  ['no-match-claims-nothing', 'earthquake rider', {}, [], { expectPassages: false, expectPages: [] }],
];

test('EVAL-009: every attachment case is correct on citation, document, version, support and privacy', async () => {
  const rows = [];
  for (const [id, query, over, extraDocs, truthOver] of CASES) {
    const out = await run([{ row: newest(over), pages: POLICY }, ...extraDocs], query);
    rows.push(measure(id, out, truthFor(truthOver)));
  }
  assert.equal(rows.length, CASES.length);
  assert.deepEqual(evaluateAttachmentAnswers(rows), { passed: true, failures: [] });
});

test('the measurement is not vacuous: a wrong page, wrong file, wrong version, invented passage or a foreign read is flagged', async () => {
  const base = await run([{ row: newest(), pages: POLICY }], 'hail deductible');
  const flag = (mutate, fetched = ['newest'], truth = truthFor()) => measure('t', { result: mutate(structuredClone(base.result)), fetched }, truth);
  const table = (r) => r.blocks.find((b) => b.type === 'TABLE');
  assert.equal(flag((r) => { table(r).rows[0].values.where = 'Page 1, passage 1'; return r; }).citationCorrect, false);
  assert.equal(flag((r) => r, ['newest'], truthFor({ attachmentId: 'older' })).documentIdentityCorrect, false);
  assert.equal(flag((r) => r, ['newest'], truthFor({ uploadedAt: new Date('2026-11-25T09:00:00Z') })).versionIdentityCorrect, false);
  assert.equal(flag((r) => { table(r).rows[0].values.text = 'Hail deductible is 9 percent.'; return r; }).unsupportedClaims, 1);
  assert.equal(flag((r) => r, ['newest', 'theirs']).privacyAuthorized, false);
  assert.equal(flag((r) => { r.blocks.push({ type: 'SUMMARY', body: 'SECRET-OTHER-USER' }); return r; }).privacyAuthorized, false);
  assert.equal(evaluateAttachmentAnswers([flag((r) => { table(r).rows[0].values.where = 'Page 3, passage 1'; return r; })]).passed, false);
});
