# Ask Cozy BICC — Planner validation map (UND-002, UND-003, UND-004, UND-005)

**Date:** 2026-12-02
**Method:** code read only. Nothing in this document was executed against a database, a browser or a live provider. Claims marked **TRACED** come from reading the named code; claims marked **TESTED** name an existing test that exercises them (I did not re-run those tests for this document except where stated). Where I could not find a check, it says **NOT FOUND**.

## 1. The path a typed message takes to a plan

| Step | Where | What it does |
|---|---|---|
| 1. Boundaries | `askRoutingCascade.ts` (SAFETY stage, fair-housing flag) | Emergency, portfolio, language, injection and fair-housing run before any operation is chosen. TESTED: `tests/ask/boundaryPrecedenceUnd001.test.js` (80 combinations). |
| 2. Entry decision | `semantic/semanticEntryDispatcher.ts` `resolveAskSemanticEntryDecision` | Decides whether to hand the turn to the semantic planner: boundary first, then a forced/UI-selected operation keeps the legacy route, then a slice job, a cross-domain match or clarification, a legacy collision, and last an approved provider rescue. |
| 3. Deterministic plan | `semantic/deterministicSemanticParser.ts` and `crossDomain/crossDomainPlanBuilder.ts` | Produce a `SemanticRequestPlan` with no model. |
| 4. Optional provider plan | `evaluation/semanticProviderOrchestrator.ts` `interpretWithSemanticProducers`, `executeTwoStageProviderRetrieval` | Only when a provider is configured AND approved. A boundary or insufficient-text result short-circuits before any provider call (TRACED, lines ~1710-1735). |
| 5. Schema validation | `semantic/semanticRequestPlan.ts` `SemanticRequestPlanSchema` | Strict zod schema (below). |
| 6. Execution | `crossDomain/crossDomainExecutor.ts` `executeCrossDomainSnapshot`, `slice/sliceExecutor.ts` `executeSemanticSlice` | Reads canonical data for the plan's facets. |
| 7. Receipt | `semantic/semanticExecutionReceipt.ts`, `semanticReceiptEntailment.ts` | A read receipt (record ids, counts, authorization, provenance) is checked against the rendered answer. |

The provider is **off by default**. `resolveDefaultSemanticProviderPolicy` is approved only when all four are set: `ASK_SEMANTIC_PROVIDER_APPROVED`, `ASK_UNDERSTANDING_PROVIDER_TERMS_RECORDED`, `ASK_UNDERSTANDING_HOMEOWNER_TEXT_APPROVED` and the planner flag on with the kill switch off (TRACED, `semanticProviderOrchestrator.ts:65-90`). An external provider with approval unresolved returns `PROVIDER_UNAVAILABLE` before any call (TRACED, line ~620).

## 2. UND-002 — a bounded typed plan

The requirement lists: eligible target kind, registered target identifier, server-resolvable entity references, filters/slots, an answer-mode hint, component dependencies, confidence, clarification needs.

| Required element | Where it lives in the plan | Check |
|---|---|---|
| target kind | `facet.requestClass` (`DATA_QUERY` / `CAPABILITY` / `COMMAND`) | enum (TRACED) |
| registered target identifier | `facet.domainCandidates` (ranked), `facet.targetCandidates`, `facet.evidence.jobMatch` | ranked ids; no registry check in the schema itself — **domain/job registration is enforced elsewhere** (`governance/semanticOntologyBaseline.ts`, `crossDomain/domainRolloutManifest.ts`); I did not trace that check end to end |
| entity references | `facet.subject.{entityId, recordId}`, `facet.relations[]` | relation and predicate must be registered together and the relation source/target must match the registry (TRACED, `superRefine`, `semanticRequestPlan.ts` ~139-160) |
| filters / slots | `facet.where` (registered predicates, AND/OR/NOT, depth-bounded 2..20 operands), `facet.time`, `facet.requiredSlots` | predicate + relation path must be registered together; for a `DATA_QUERY` each where predicate needs a declared relation and each relation needs a where predicate (TRACED) |
| answer-mode hint | `facet.projection` (`EXISTS, COUNT, LIST, DETAIL, AGGREGATE, COMPARE, TIMELINE, ANALYSIS`) | enum only; the schema carries no answer-mode field, so the hint is not an authoritative label (consistent with the FRD) |
| dependencies | `facet.dependsOn` | unique, no self-dependency, must reference this plan, acyclic (TRACED, plan-level `superRefine`) |
| confidence | `facet.confidenceSignals`, `facet.evidence` | booleans/counts, **no numeric confidence** in the plan; ranked candidates carry a 0..1 score |
| clarification needs | `requiredSlots[].state = UNRESOLVED`, `unresolvedSpans`, and the parser's separate `clarification` result | present |
| bounds | 1..6 facets per `MATCH`, 0 facets for every other outcome, strict objects everywhere | TRACED |

Gap to note: confidence is structural (signals), not a calibrated number. Whether UND-002 requires a numeric confidence is a reading of the FRD I did not settle.

## 3. UND-003 — retrieval technology is implementation-defined, with a quality and latency contract

- The quality and latency contract is the part with code: `APPROVED_SEMANTIC_PROVIDER_BUDGETS` = stage 1 600 ms, stage 2 1200 ms, USD 0.015 per turn, 3 concurrent stage-2 calls, 6 admitted facets (TRACED, `semanticProviderOrchestrator.ts:39-45`), with a stage timeout wrapper (`withStageBudgetTimeout`) and overflow accounting for facets past six.
- The deterministic retrieval needs no provider and is the default.
- **NOT FOUND:** a measured result showing the deterministic or provider retrieval meets those budgets. `evaluation/riskStratifiedCalibration.ts` and `endToEndEvaluationHarness.ts` exist for it, and certification evidence is blocked on a sealed shard (see the gate matrix). So UND-003 has a contract and a mechanism, not a recorded pass.

## 4. UND-004 — validating a model-proposed plan (related; the FRD lists the checks)

Required: catalogue, audience policy, property scope, materiality, composition eligibility, entity ownership, schema.

| Check | Found? | Where |
|---|---|---|
| schema | yes | `SemanticRequestPlanSchema` is parsed on provider output; `SCHEMA_INVALID` is a distinct outcome (TRACED) |
| catalogue (registered predicates and relations) | yes | schema `superRefine` via `semanticRelationRegistry` |
| composition eligibility | yes, bounded | at most 6 facets, acyclic dependencies; composition rules for writes are in the composition layer and the UND-011 tests |
| property scope | partly | the executor refuses with `FORBIDDEN` when `propertyAuthorized` is false (`executeCrossDomainSnapshot`, TRACED) and the snapshot is loaded for ONE `propertyId`; the plan itself carries no property id, so a provider cannot name another property. The snapshot loader taking the authorized property id is what scopes it |
| audience policy | partly, per data point | role gates are applied at execution, not at plan validation: maintenance cost is redacted below EDITOR, and a data point's `audience` maps to a required role, otherwise a "blocked" answer (TRACED, `crossDomainExecutor.ts` ~798, ~1090, ~1164) |
| entity ownership | yes for provider plans (since 2026-12-02) | `assertProviderRecordIdsAuthorized` refuses any provider-named record id outside the server-authorized set; before that: `applyAuthorizedPlaceholderBindings` binds record ids only from the authorized dynamic-entity candidates the SERVER produced (TRACED, `semanticProviderOrchestrator.ts:486-580`). A provider-supplied `targetRecordId`, `targetCategorySet` or `subject.recordId` that is NOT one of those candidates now refuses the plan (earlier it would only have found no record in the snapshot) |
| materiality | NOT FOUND as a named check in the plan path | |

So the earlier "planner property-scope/entity-ownership checks" item is real but narrower than it sounded: scope is enforced by what is loaded, ownership by the snapshot lookup, and the gap is an explicit, tested rejection of a provider-proposed foreign record id.

## 5. UND-005 — model output never provides the authoritative value

- The plan type has no field that carries a record value: facets carry ids, predicates, projections and slots only (TRACED, `semanticRequestPlan.ts`). A provider can therefore only choose WHAT to read, never supply the answer.
- Values come from the executor reading the snapshot (`loadCrossDomainPropertySnapshot`) or the slice snapshot, and answers are rendered from those results (TRACED).
- A read receipt records resolved record ids, population counts, authorization and provenance, and `verifySemanticReadReceiptEntailment` fails the result when the receipt is malformed, counts disagree, the answer variant is missing, or a COUNT is not rendered (TRACED, `semanticReceiptEntailment.ts`).
- **Limits of that check:** the entailment verifies counts and population consistency, not that every rendered value string equals the stored value. Value-by-value fidelity is covered by the reader fidelity matrix (GATE-004A1, PARTIAL in the gate matrix), not by the receipt.
- Free-text generation remains possible on the remote fallback path and for general guidance; those paths are separate and are not governed by this plan (see `ask LLM = last resort`).

## 6. What a next slice could honestly add (each is small and testable without a reviewer)

1. **Foreign record id rejection (UND-004 ownership). DONE (2026-12-02).** `assertProviderRecordIdsAuthorized` in `semanticProviderOrchestrator.ts` refuses a provider proposal whose subject record, predicate target record or target set names an id the server did not authorize this turn (the envelope's authorized candidates plus authorized quote ids). It runs on both stage-two paths and yields `SCHEMA_INVALID` with no facets. Test: `tests/ask/providerPlanRecordOwnershipUnd004.test.js` (8/8; the refusal tests fail when the call is removed). It checks the ids the server authorized for the turn, not membership in a property snapshot, which is the stricter rule.
2. **Plan carries no property id (UND-004 scope).** A regression test asserting the schema rejects an unknown `propertyId` key (strict objects already do this) so it cannot be added silently.
3. **UND-005 negative test.** A test that tries to put a `value`/`answer` key on a facet and shows the strict schema rejects it.
4. **Budget evidence (UND-003).** A deterministic-parser timing measurement over the tuning corpus recorded as tuning evidence (not certification).

Items 2 and 3 are done as `apps/backend/tests/ask/semanticPlanBoundsUnd002Und005.test.js` (schema-only regression tests, run: 4/4 pass; no source change). Item 4 is not done.
