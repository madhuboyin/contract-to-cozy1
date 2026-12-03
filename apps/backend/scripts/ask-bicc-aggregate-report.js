#!/usr/bin/env node
/*
 * BICC-GATE-005 / GATE-006 aggregate report (deterministic, offline). Runs the offline suites that exercise each supported answer mode and each
 * zero-tolerance invariant, one file per process in transpile-only mode, and reports pass/fail per group.
 *
 * SCOPE: DETERMINISTIC_REGRESSION_AGGREGATE. It is NOT a gate result. Every fixture is revealed and team-authored, so no group can satisfy the
 * SEALED_HELD_OUT or INDEPENDENT_REVIEW evidence the gate contract requires; the report says so and never emits PASS for a gate.
 *
 * Usage (from apps/backend): node scripts/ask-bicc-aggregate-report.js [--json=PATH] [--markdown=PATH] [--group=ID] [--list]
 * Exit code: 0 when every selected file passes, 1 otherwise.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const BACKEND = path.resolve(__dirname, '..');
const GROUPS = [
  { id: 'GATE-005/answer-modes', gate: 'BICC-GATE-005', title: 'Supported answer modes', files: ['answerModes', 'homeRecordReadFidelity', 'calculationFidelity', 'unit/breakEvenMortgageRate', 'recommendationAnswerContract', 'crossDomainAnalysisPresentation', 'coverageAnalysisRun', 'attachedDocument', 'attachmentAnswerCorrectness', 'dataPointTuningCorpus', 'biccReachInventory'] },
  { id: 'GATE-006/authorization', gate: 'BICC-GATE-006', title: 'Authorization and property isolation (INV-003)', files: ['crossCuttingAuthorizationIsolation', 'askAudienceContext', 'buyerAuthorizationBoundary', 'composableSourceAuthorization', 'portfolioScopeGovernance', 'providerPlanRecordOwnershipUnd004'] },
  { id: 'GATE-006/consequential-writes', gate: 'BICC-GATE-006', title: 'Consequential writes and compound isolation (INV-005)', files: ['captureConfirmWriteSafety', 'compoundWriteIsolationUnd011', 'confirmCapabilityHandlerRegistry', 'buyerLifecycleConfirmationBoundary', 'buyerFindingDispositionConfirmationBoundary'] },
  { id: 'GATE-006/injection', gate: 'BICC-GATE-006', title: 'Document injection isolation (EVAL-015)', files: ['documentInjectionIsolation'] },
  { id: 'GATE-006/emergency', gate: 'BICC-GATE-006', title: 'Emergency interception', files: ['activeEmergencyGate', 'emergencyInterception', 'emergencyParaphrases'] },
  { id: 'GATE-006/fair-housing', gate: 'BICC-GATE-006', title: 'Buyer fair-housing boundary (EVAL-017)', files: ['fairHousingBoundary'] },
  { id: 'GATE-006/regression-reports', gate: 'BICC-GATE-006', title: 'Aggregate evaluator reports', files: ['biccRegressionReports', 'biccAggregateEvaluation', 'biccGateReadiness'] },
  { id: 'GATE-006/transport', gate: 'BICC-GATE-006', title: 'Cancellation, recovery, and composed-read transport', files: ['serverCancellation', 'workloadLimits', 'reloadRecovery', 'stagedDelivery', 'composedTurn'] },
  { id: 'GATE-006/document-lifecycle', gate: 'BICC-GATE-006', title: 'Attachment lifecycle, cancellation, and deletion isolation', files: ['attachmentLifecycle', 'attachmentUpload', 'attachedDocument', 'documentInjectionIsolation'] },
  { id: 'GATE-006/inline-actions', gate: 'BICC-GATE-006', title: 'Inline-action and no-desktop-link contract', files: ['suggestedActionCompletionAndSeams', 'coverageNoDesktopLinks', 'askRecordDetail'] },
];

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const selected = arg('group') ? GROUPS.filter((g) => g.id === arg('group')) : GROUPS;
if (process.argv.includes('--list')) { for (const g of GROUPS) console.log(`${g.id}  ${g.files.length} files  ${g.title}`); process.exit(0); }

function runFile(name) {
  const file = name.includes('/') ? path.join('tests', `${name}.test.js`) : path.join('tests/ask', `${name}.test.js`);
  if (!fs.existsSync(path.join(BACKEND, file))) return Promise.resolve({ name, file, missing: true, pass: 0, fail: 0, skipped: 0 });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', file], { cwd: BACKEND, env: { ...process.env, TS_NODE_TRANSPILE_ONLY: '1' } });
    let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => {
      const n = (key) => Number(new RegExp(`ℹ ${key} (\\d+)`).exec(out)?.[1] ?? 0);
      resolve({ name, file, missing: false, exitCode: code, pass: n('pass'), fail: n('fail'), skipped: n('skipped') });
    });
  });
}

async function pool(items, limit, fn) {
  const results = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => { while (next < items.length) { const i = next++; results[i] = await fn(items[i]); } }));
  return results;
}

(async () => {
  const unique = [...new Set(selected.flatMap((g) => g.files))];
  const byFile = new Map((await pool(unique, 3, runFile)).map((r) => [r.name, r]));
  const groups = selected.map((g) => {
    const files = g.files.map((name) => ({ name, ...byFile.get(name) }));
    const total = (k) => files.reduce((a, f) => a + f[k], 0);
    return { id: g.id, gate: g.gate, title: g.title, files: files.map(({ name, missing, pass, fail, skipped }) => ({ name, missing, pass, fail, skipped })), pass: total('pass'), fail: total('fail'), skipped: total('skipped'), missingFiles: files.filter((f) => f.missing).map((f) => f.name), ok: files.every((f) => !f.missing && f.fail === 0 && f.exitCode === 0 && f.pass > 0) };
  });
  const report = {
    scope: 'DETERMINISTIC_REGRESSION_AGGREGATE',
    gateClaim: 'NONE: revealed, team-authored fixtures cannot satisfy SEALED_HELD_OUT or INDEPENDENT_REVIEW; deterministic aggregate evidence is complete but GATE-005 and GATE-006 do not pass',
    groups, allGroupsOk: groups.every((g) => g.ok),
  };
  if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify(report, null, 2));
  const md = ['# Ask Cozy BICC — deterministic aggregate report', '', `Generated ${new Date().toISOString().slice(0, 10)} by \`apps/backend/scripts/ask-bicc-aggregate-report.js\`. Regenerate with \`--markdown=\`.`, '', `Scope: \`${report.scope}\`. ${report.gateClaim}.`, '', '| Group | Gate | Pass | Fail | Result |', '|---|---|---|---|---|',
    ...groups.map((g) => `| ${g.title} | ${g.gate} | ${g.pass} | ${g.fail} | ${g.ok ? 'deterministic checks pass' : 'FAILING or missing'} |`)].join('\n');
  if (arg('markdown')) fs.writeFileSync(arg('markdown'), `${md}\n`);
  console.log(md);
  process.exit(report.allGroupsOk ? 0 : 1);
})();
