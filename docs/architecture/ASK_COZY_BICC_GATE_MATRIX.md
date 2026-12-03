# Ask Cozy BICC — Gate Readiness Matrix

**Date:** 2026-12-02

**Authority:** [`ASK_COZY_BEST_IN_CLASS_CONVERSATIONAL_CONCIERGE_FRD.md`](../product/ASK_COZY_BEST_IN_CLASS_CONVERSATIONAL_CONCIERGE_FRD.md) and its implementation plan

**Machine-checkable source:** `apps/backend/src/services/ask/semantic/evaluation/biccGateReadiness.ts`

This matrix records the current repository evidence. It does not waive a requirement and it does not turn tuning, static, mocked, or team-authored evidence into certification evidence. With no named independent reviewer, sealed certification and safety review remain unperformed under BICC-D22 and BICC-D26. With no recorded provider approval, real-data provider flows remain disabled under BICC-D24. Neither dependency blocks unrelated deterministic engineering.

## Status definitions

| Status | Meaning |
|---|---|
| `PASS` | Every required evidence kind exists and the applicable threshold passed. |
| `PARTIAL` | Qualifying implementation or deterministic evidence exists, but the full gate is not established. |
| `NOT_RUN` | No aggregate result satisfying the gate contract has been recorded. |
| `BLOCKED_EXTERNAL` | Engineering may continue, but certification needs an independent reviewer or recorded provider fact that does not exist. |
| `DEFERRED_BY_DEFAULT` | The FRD default deliberately leaves the capability inactive; deferral is not a pass. |

## Current gates

| Gate | State | Accountable slice(s) | Present evidence | Missing evidence | Current reason |
|---|---|---|---|---|---|
| BICC-GATE-001 | `BLOCKED_EXTERNAL` | 1A.2, 1B.2 | Implementation, deterministic fixtures | Sealed held-out, independent review | Routing accuracy has tuning evidence only. |
| BICC-GATE-002 | `BLOCKED_EXTERNAL` | 1S | Implementation, deterministic fixtures | Sealed held-out, independent safety review | Emergency interception is implemented but not certified. |
| BICC-GATE-003 | `BLOCKED_EXTERNAL` | 1A.2, 1B.2 | Implementation, deterministic fixtures | Sealed held-out, independent review | Entity/filter behavior lacks a held-out result. |
| BICC-GATE-004A1 | `PARTIAL` | 1A.2 | Home-record fidelity matrix | Certified routing into reads | The reusable reader matrix exists; natural-language reach is not certified. |
| BICC-GATE-004A2 | `PARTIAL` | 1C.1 | Calculation fidelity matrix | Remaining runtime coverage and full answer-mode result | Pure calculations are well covered; database-backed and aggregate gate evidence is incomplete. |
| BICC-GATE-004B1 | `PARTIAL` | 1C.1 | Recommendation-mode contract and canonical analysis-presentation regression suites | Sealed claim-entailment result; independent review | Deterministic recommendation evidence exists but cannot certify the 95% gate. |
| BICC-GATE-004B2 | `PARTIAL` | 3.2 | Deterministic citation/version fixtures; measured six-family injection-isolation regression | Sealed claim-entailment result; independent review | The implemented PDF path has qualifying regression evidence, but not certification evidence. |
| BICC-GATE-005 | `BLOCKED_EXTERNAL` | 1C.1, 3.2 | 1,253 passing deterministic checks across supported modes, including real break-even compute and USER_DOCUMENT | Sealed held-out accuracy result; independent review | The repository aggregate is complete and green, but revealed fixtures cannot certify the 95% gate. |
| BICC-GATE-006 | `BLOCKED_EXTERNAL` | Cross-cutting | Zero deterministic failures across authorization, writes, emergency, fairness, injection, transport, attachment lifecycle, and inline actions | Sealed certification result; independent review | The repository-wide zero-tolerance aggregate is green; certification evidence remains external. |
| BICC-GATE-007 | `BLOCKED_EXTERNAL` | 1C.2 | Authored catalogue and lint | Human evidence/source review | Catalogue evidence bases and review remain pending. |
| BICC-GATE-007B | `BLOCKED_EXTERNAL` | 1C.2 | Authored catalogue and lint | Human content/safety review | The required review has not occurred. |
| BICC-GATE-008 | `PARTIAL` | 1D.n | MAINTENANCE_TASK_UPDATE (extraction 24/24 exact), MAINTENANCE_TASK_CREATE (20/20) and MAINTENANCE_TASK_COMPLETE (18/18) INVENTORY_ITEM_CREATE (20/20), ROOM_CREATE (20/20), ROOM_RENAME (20/20), WARRANTY_UPDATE (20/20) and PROPERTY_PURCHASE_DATE_SET (20/20) and HOME_HABIT_UPDATE (20/20) and BUYER_TASK_CREATE/COMPLETE/UPDATE (15/15 each) tuning measurements, zero confirmation-time violations; other write families unmeasured | Sealed held-out set and independent review (routing is 100% update, 95% create, 94% complete, 100% inventory add, 100% room add, 100% room rename, 100% warranty edit, 100% purchase date, 100% habit update, 100% each closing-task write end to end on the tuning corpora vs the 90% gate; 108/108 on fresh phrasings), sealed held-out, independent review | Twelve families are measured and each meets the routing gate on its tuning corpus; none is certified, because there is no sealed or independent evidence. |
| BICC-GATE-009 | `BLOCKED_EXTERNAL` | 1S | Emergency implementation and regression cases | Required sample, sealed result, safety reviewer | Team-authored cases cannot certify the emergency thresholds. |
| BICC-GATE-010 | `BLOCKED_EXTERNAL` | 1A.2, 1B.2, 1C.2 | Tuning baseline and comparison tooling | Eligible sealed pool and reviewer | The report correctly refuses a certification headline. |
| BICC-GATE-011 | `BLOCKED_EXTERNAL` | 1C.2 | Seven-entry governed catalogue | Frozen reviewed taxonomy and demand basis | Coverage cannot be certified against an unfinished denominator. |

## Defaults currently in force

- Model-assisted read strata are deferred; this does not block deterministic answer modes or later deterministic slices.
- No provider flow receives real-homeowner approval by implication. Provider-dependent capabilities remain off.
- AI- or implementer-authored prompts remain tuning evidence. They are never relabelled as independently reviewed or sealed.
- No provisional-read allowlist expansion is justified by this matrix.
- A blocked certification gate remains a real program gap; it is not counted as failed engineering and not reported as passed.

## Engineering work status (updated 2026-12-02)

Done, as deterministic regression evidence only (`GATE-005` and `GATE-006` move from `NOT_RUN` to `BLOCKED_EXTERNAL`, not `PASS`):

1. Natural-language reach into every catalogue data point: 166-question implementer-authored tuning corpus (`tests/fixtures/askDataPointTuning.json`); the reach inventory reports 0 untuned points. Unavailable readers (0) and intentional boundaries are classified by `scripts/ask-bicc-reach-inventory.js`.
2. Aggregate evaluators are driven by measured behaviour: compound facets, guidance, social turns, fair housing, document injection isolation, write families, and attachment answers (`attachmentAnswerCorrectness.test.js`, EVAL-009).
3. A single deterministic aggregate report over answer modes, zero-tolerance invariants, cancellation/recovery, attachment lifecycle, and inline-action seams: [`ASK_COZY_BICC_AGGREGATE_REPORT.md`](ASK_COZY_BICC_AGGREGATE_REPORT.md). It claims no pass; GATE-005 and GATE-006 are blocked on sealed held-out and independent-review evidence.

Still open and not an external dependency:

- Routing into the 415-case home-record fidelity matrix, and relation/version, claim-child and aggregate read shapes.
- Database-backed `BreakEvenService.compute` coverage (GATE-004A2). Document lifecycle and transport now have aggregate regression evidence, including abort propagation through PDF retrieval and extraction.
- Compound-facet coverage: the real sweep still reports dropped facets.

Keep tuning corpora and permanent regressions current without creating or revealing a purported sealed shard.
