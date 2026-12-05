/**
 * Conservative, repository-local readiness state for the BICC acceptance gates.
 *
 * This is deliberately not a certification result. A gate can move to PASS only
 * when every required evidence kind is present. Missing people/provider facts are
 * recorded explicitly instead of being waived by a product default.
 */
export type BiccGateState = 'PASS' | 'PARTIAL' | 'NOT_RUN' | 'BLOCKED_EXTERNAL' | 'DEFERRED_BY_DEFAULT';

export type BiccEvidenceKind =
  | 'IMPLEMENTATION'
  | 'DETERMINISTIC_FIXTURES'
  | 'SEALED_HELD_OUT'
  | 'INDEPENDENT_REVIEW'
  | 'PROVIDER_APPROVAL'
  | 'MEASURED_RUNTIME';

export interface BiccGateReadiness {
  gate: `BICC-GATE-${string}`;
  state: BiccGateState;
  accountableSlices: readonly string[];
  present: readonly BiccEvidenceKind[];
  missing: readonly BiccEvidenceKind[];
  reason: string;
}
export const BICC_GATE_READINESS: readonly BiccGateReadiness[] = [
  { gate: 'BICC-GATE-001', state: 'BLOCKED_EXTERNAL', accountableSlices: ['BICC-1A.2', 'BICC-1B.2'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'Routing accuracy has tuning evidence only; no independently reviewed sealed shard exists.' },
  { gate: 'BICC-GATE-002', state: 'BLOCKED_EXTERNAL', accountableSlices: ['BICC-1S'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'Emergency interception is implemented, but its corpus is not independently reviewed certification evidence.' },
  { gate: 'BICC-GATE-003', state: 'BLOCKED_EXTERNAL', accountableSlices: ['BICC-1A.2', 'BICC-1B.2'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'Entity and filter behavior lacks an independently reviewed held-out result.' },
  { gate: 'BICC-GATE-004A1', state: 'PARTIAL', accountableSlices: ['BICC-1A.2'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT'], reason: 'The reusable home-record fidelity matrix exists; routing into those reads is not certified.' },
  { gate: 'BICC-GATE-004A2', state: 'PARTIAL', accountableSlices: ['BICC-1C.1'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['MEASURED_RUNTIME'], reason: 'The calculation matrix and real BreakEvenService.compute dependency harness are green and included in the supported-mode aggregate. A live database-backed runtime measurement is absent because no runnable environment exists.' },
  { gate: 'BICC-GATE-004B1', state: 'PARTIAL', accountableSlices: ['BICC-1C.1'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'Recommendation-mode contracts and canonical analysis presentation have deterministic regression evidence; sealed claim-entailment evidence and independent review are absent.' },
  { gate: 'BICC-GATE-004B2', state: 'PARTIAL', accountableSlices: ['BICC-3.2'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'Document-grounded answers have deterministic citation/version checks and a measured six-family injection-isolation regression corpus, but no sealed claim-entailment result or independent review.' },
  { gate: 'BICC-GATE-005', state: 'BLOCKED_EXTERNAL', accountableSlices: ['BICC-1C.1', 'BICC-3.2'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'The deterministic aggregate covers every supported answer mode, including USER_DOCUMENT, with zero regression failures; the required held-out accuracy result and independent review do not exist.' },
  { gate: 'BICC-GATE-006', state: 'BLOCKED_EXTERNAL', accountableSlices: ['CROSS_CUTTING'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'The deterministic aggregate reports zero failures across authorization, writes, emergency, fairness, injection, transport, attachment lifecycle, and inline actions; certification still needs sealed evidence and independent review.' },
  { gate: 'BICC-GATE-007', state: 'BLOCKED_EXTERNAL', accountableSlices: ['BICC-1C.2'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['INDEPENDENT_REVIEW'], reason: 'Authored guidance exists, but evidence bases and safety/editorial reviews remain pending.' },
  { gate: 'BICC-GATE-007B', state: 'BLOCKED_EXTERNAL', accountableSlices: ['BICC-1C.2'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['INDEPENDENT_REVIEW'], reason: 'The guidance catalogue has no completed human content/safety review.' },
  { gate: 'BICC-GATE-008', state: 'PARTIAL', accountableSlices: ['BICC-1D.n'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'MAINTENANCE_TASK_UPDATE, MAINTENANCE_TASK_CREATE, MAINTENANCE_TASK_COMPLETE, INVENTORY_ITEM_CREATE, ROOM_CREATE, ROOM_RENAME, WARRANTY_UPDATE, PROPERTY_PURCHASE_DATE_SET, HOME_HABIT_UPDATE, BUYER_TASK_CREATE/COMPLETE/UPDATE and HOUSEHOLD_INVITATION each have exact extraction, zero confirmation-time violations and end-to-end routing of 90 percent or more on their revealed tuning corpora (100, 95, 94, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100 percent), and 114 of 114 fresh phrasings route without unconditional deterministic authority; uncertified rules start them only as confirmation-gated proposals (a form, capture request or review card). Household invitations additionally prove that the invitation/email path is unreachable before confirmation, owner-only at preview and confirmation, stale-context guarded and idempotent by Ask execution. No sealed held-out set or independent review exists, and no other write family is measured.' },
  { gate: 'BICC-GATE-009', state: 'BLOCKED_EXTERNAL', accountableSlices: ['BICC-1S'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'The required emergency sample and independent safety review are not complete.' },
  { gate: 'BICC-GATE-010', state: 'BLOCKED_EXTERNAL', accountableSlices: ['BICC-1A.2', 'BICC-1B.2', 'BICC-1C.2'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['SEALED_HELD_OUT', 'INDEPENDENT_REVIEW'], reason: 'The all-prompt headline correctly refuses certification because no eligible sealed pool exists.' },
  { gate: 'BICC-GATE-011', state: 'BLOCKED_EXTERNAL', accountableSlices: ['BICC-1C.2'], present: ['IMPLEMENTATION', 'DETERMINISTIC_FIXTURES'], missing: ['INDEPENDENT_REVIEW'], reason: 'The frozen guidance taxonomy, demand basis, and reviewed catalogue evidence are incomplete.' },
] as const;

export function validateBiccGateReadiness(rows: readonly BiccGateReadiness[]): string[] {
  const issues: string[] = [];
  const expected = ['001', '002', '003', '004A1', '004A2', '004B1', '004B2', '005', '006', '007', '007B', '008', '009', '010', '011'].map((id) => `BICC-GATE-${id}`);
  const ids = rows.map((row) => row.gate);
  for (const id of expected) if (!ids.includes(id as BiccGateReadiness['gate'])) issues.push(`Missing ${id}.`);
  for (const id of new Set(ids)) if (ids.filter((candidate) => candidate === id).length > 1) issues.push(`Duplicate ${id}.`);
  for (const row of rows) {
    if (!row.reason.trim()) issues.push(`${row.gate} needs a reason.`);
    if (!row.accountableSlices.length) issues.push(`${row.gate} needs an accountable slice.`);
    if (row.state === 'PASS' && row.missing.length) issues.push(`${row.gate} cannot PASS with missing evidence.`);
    if (row.state === 'BLOCKED_EXTERNAL' && !row.missing.some((kind) => kind === 'INDEPENDENT_REVIEW' || kind === 'PROVIDER_APPROVAL')) issues.push(`${row.gate} is BLOCKED_EXTERNAL without an external dependency.`);
    if (row.state === 'DEFERRED_BY_DEFAULT' && row.present.length) issues.push(`${row.gate} is deferred but claims present gate evidence.`);
  }
  return issues;
}
