# Ask Cozy BICC — implementation closure ledger

**Current as of:** 2026-12-05
**Authority:** [`ASK_COZY_BEST_IN_CLASS_CONVERSATIONAL_CONCIERGE_FRD.md`](../product/ASK_COZY_BEST_IN_CLASS_CONVERSATIONAL_CONCIERGE_FRD.md) and [`ASK_COZY_BEST_IN_CLASS_CONVERSATIONAL_CONCIERGE_IMPLEMENTATION_PLAN.md`](ASK_COZY_BEST_IN_CLASS_CONVERSATIONAL_CONCIERGE_IMPLEMENTATION_PLAN.md)  
**Gate source:** `apps/backend/src/services/ask/semantic/evaluation/biccGateReadiness.ts`

This is the normalized current record. The chronological completion log remains the implementation history, but a superseded statement in that log is not current status. `IMPLEMENTED_STATIC` means repository implementation and environment-independent regression evidence exist; it is not production execution or certification. No row below converts revealed fixtures, team-authored prompts, or a passing unit suite into sealed or independently reviewed evidence.

## Current slice state

| Slice | Engineering state | Activation/certification state | Current evidence or remaining dependency |
|---|---|---|---|
| `BICC-0.1` | Implemented | Blocked externally | Scorer, shard/burn rules, cross-revision tooling, aggregate runners, and fidelity manifests exist. No independent reviewer or eligible sealed shard exists. |
| `BICC-0.2` | Implemented | Blocked externally | Provider register, call-site scan, serializers, and captured-payload tests exist. Provider terms and purpose-specific real-data approvals are unrecorded. |
| `BICC-0.3` | Complete | Complete | Model-backed result synthesis, flag, provider method, call sites, and metrics were removed. |
| `BICC-0.5` | Implemented static | Not a certification gate | Cancellation UX, copy, persisted feedback, mobile controls, headings, lazy load, offline disclosure, and voice state have focused tests. No browser/device run was performed. |
| `BICC-1A.1` | Complete | Complete for inventory | Generated inventory: 232 operations/handlers, 107 reachable and tuned data points, zero unavailable readers, zero missing targets, and explicit query-shape/boundary classifications. |
| `BICC-1A.2` | Implemented | Blocked externally | Home-record fidelity and natural-language tuning reach exist. Routing/entity certification needs sealed prompts and independent review. |
| `BICC-1A.3` | Implemented static | Blocked externally where held-out accuracy applies | Focused clarification, loop limits, property boundaries, and bounded recovery exist. |
| `BICC-1S` | Implemented | Blocked externally | Emergency regression corpus is green; safety certification needs an independent safety reviewer and sealed corpus. |
| `BICC-1B.1` | Complete but inactive | Inactive | Last-resort typed planner boundary, validation, privacy ordering, and no-answer-authority tests exist. |
| `BICC-1B.2` | Deferred by governing default | Deferred | No model-assisted stratum is selected; activation requires the FRD material-gap rule, provider approval, calibration, and a fresh sealed shard. |
| `BICC-1C.1` | Implemented | Blocked externally | Atomic/per-facet modes, freshness, 754 calculation-fidelity cases, real `BreakEvenService.compute` dependency-harness tests, recommendation presentation, and USER_DOCUMENT mode are in the aggregate. Held-out accuracy/review remain absent. |
| `BICC-1C.2` | Implemented static | Blocked externally | Authored guidance/social paths and lint exist. Evidence sources, content/safety review, and frozen reviewed demand taxonomy remain external. |
| `BICC-1D.n` | Implemented for thirteen measured families | Blocked externally per family | Each measured family has proposal/confirmation/idempotency regression evidence. Sealed family-specific routing evidence and independent review remain absent; unmeasured families inherit nothing. |
| `BICC-2.1` | Implemented static | Blocked externally where certification applies | Bounded summary, canonical entity carry, slot carry, access-loss/deletion/expiry reconciliation, and scoped persistence exist. |
| `BICC-2.2` | Implemented static | Blocked externally | Composition, per-facet disclosure/freshness, dependency behavior, partial failure, and cancellation matrix exist. The 33-prompt real-path sweep has zero live wrong routes and zero generic fallbacks; 27 prompts fail closed behind uncertified fast paths and four clarify. Revealed compound prompts still cannot certify coverage. |
| `BICC-2.3` | Implemented static | Complete for repository evidence | Regeneration creates a linked attempt, preserves both answers, keeps feedback per attempt, and refuses consequential replay. Every property-scoped restore, edit, cancel, continuation, confirmation, and completed-confirmation replay is bound to the persisted execution property and rechecks current access before disclosure or session mutation. |
| `BICC-3.1` | Implemented static | Complete for repository evidence | Upload/preview/delete/expiry/access-loss/isolation rules and ephemeral storage lifecycle have focused tests. |
| `BICC-3.2` | Implemented deterministic OCR and bounded-vision slices | Blocked externally | Exact text-layer PDF passages, bounded local scanned-PDF OCR with page provenance and explicit recognition limitations, citation/version identity, six-family injection isolation, request cancellation, and a default-off authorized-image observation provider wired through the closed MM-013 verifier exist. Sealed claim-entailment, image-injection, and urgency-calibration evidence is absent. |
| `BICC-3.3` | Implemented static | Blocked externally where promotion certification applies | Promotion is explicit and confirmation-gated; canonical records are not silently created from analysis. |
| `BICC-4.1` | Implemented static | Blocked externally where buyer-read certification applies | Candidate workspace, comparisons, cost answers, structured owner-scoped scenario/finding APIs and UI, and candidate-scoped PDF inspection/disclosure passage review exist. Candidate evidence is cited by page and immutable copy, explicitly separated from inferred risk, and protected by authenticated ownership boundaries. Candidate mutations remain dialog-only by governing decision D38; property-less confirmation is intentionally not enabled. |
| `BICC-4.2` | Implemented | Blocked externally | Fair-housing boundary covers all six regression families, including crime/desirability, tenure-mix, neighborhood-change, resident-behavior proxies, and steering split across four delivered turns. Independent certification and non-English coverage remain absent. |
| `BICC-4.3` | Implemented static | Blocked externally where action certification applies | Candidate promotion, provenance, deduplication, confirmation, audit link/deletion, and buyer actions have focused evidence. |
| `BICC-5.1` | Implemented static | Complete for repository evidence | Client/server cancellation, document abort propagation, reload/reconnect truth, workload limits, retry windows, latency classes, and composed cancellation are aggregated. |
| `BICC-5.2` | Implemented static | Complete for repository evidence | Explicit preference memory, inspection/correction/deletion/bypass, and proactive-source/no-silent-write safeguards exist. |
| `BICC-5.3` | Implemented | Performance acceptance remains partial | Reviewed route starters, reauthorization, generic fallback, offline truth, lazy loading, reproducible bundle measurement, and browser-native open-to-interactive measurement exist. The bounded tab-local samples contain no prompt, route, property, entity, or account data. No browser sample set has been recorded and the FRD defines no numeric interaction threshold. |

## Current gate summary

No gate is `PASS`. This is not an engineering-failure claim and it is not a waiver:

- `BLOCKED_EXTERNAL`: `001`, `002`, `003`, `005`, `006`, `007`, `007B`, `009`, `010`, `011`.
- `PARTIAL`: `004A1`, `004A2`, `004B1`, `004B2`, `008`.
- `DEFERRED_BY_DEFAULT`: model-assisted read activation is represented by slice `BICC-1B.2`; no gate is falsely marked passed for the deferral.

The deterministic aggregate is [`ASK_COZY_BICC_AGGREGATE_REPORT.md`](ASK_COZY_BICC_AGGREGATE_REPORT.md). The detailed current gate reasons are in [`ASK_COZY_BICC_GATE_MATRIX.md`](ASK_COZY_BICC_GATE_MATRIX.md).

## Work that cannot be completed from repository evidence alone

1. Name independent Ask and Home Safety reviewers and author untouched sealed shards under the FRD contamination rules.
2. Record provider product/tier/region/retention/training/deletion facts and purpose-specific approvals before enabling real-homeowner provider flows.
3. Complete editorial, evidence-source, and safety review of the authored guidance catalogue and freeze the reviewed demand taxonomy.
4. Record and evaluate the implemented browser interaction timing when an environment exists and a numeric acceptance budget is authoritative.

These are real completion dependencies. The repository must continue to report them as missing rather than manufacturing approvals, reviewers, sealed results, or runtime measurements.
