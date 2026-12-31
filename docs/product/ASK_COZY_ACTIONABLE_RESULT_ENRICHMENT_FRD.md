# Ask Cozy — Actionable Result Enrichment FRD

**Status:** Draft v1.18 — build steps 1-5 implemented; Review replacement moved to a pure verdict; not browser-verified; DB concurrency criterion open; owner decisions recorded in section 13

**v1.18 amendment (2026-11-26), incomplete replacement guidance:** `REPLACEMENT_GUIDANCE` no longer recommends repair when condition, install date, or replacement cost is missing. Contributor-capable roles receive one item-targeted **Add details to complete this recommendation** action, backed by the existing multi-field `INVENTORY_ITEM_CORRECT` capture and confirmation flow; after confirmation the existing mutation reconciliation refreshes the originating answer. Viewers receive no write action and are told that an owner or editor can add the details. The row no longer substitutes a good-condition state for an unknown condition.

**v1.17 amendment (2026-11-19), review round 3 closure.** (1) *Mutation impact:* `COVERAGE_COMMAND` now also reads `DATA_POINT_READ` and `INVENTORY_LOOKUP`, so a confirmed NONE to UNKNOWN change refreshes the originating answer once and marks another conversation's current inventory answer stale (test in `askMutationImpactRegistry.test.js`). (2) *Contract test:* one test in `actionEnrichmentRows.test.js` walks EXPLICIT_NO_COVERAGE (Update coverage status offered) to NO_LINK_RECORDED (Record warranty offered); the write itself stays covered in `coverageCommands.test.js`. (3) *Copy:* the COVERAGE_COMMAND cancellation copy and the semantic package description now mention coverage-status correction; no new operation. **Still open:** item picker for non-plan categories, real-PostgreSQL advisory-lock test, browser acceptance (five-row inline layout, detail fallback, refreshed action replacement, confirmation/receipt). Not browser-verified.

**v1.16 amendment (2026-11-18), owner ruling 4: Update coverage status.** An item whose coverage the homeowner recorded as none (`warranty:EXPLICIT_NO_COVERAGE`) now gets **Update coverage status** (registry row `inventory-explicit-no-coverage-update-status`; never Record warranty, which would contradict the statement). It is a new kind `CLEAR_NO_COVERAGE` on the existing `COVERAGE_COMMAND` (no new operation; CONTRIBUTOR floor; `COVERAGE_COMMAND` now declares `INVENTORY_ITEM`). Propose re-reads the item and refuses anything not still recorded as `NONE`, then shows a confirmation that says it clears the statement and creates no warranty or policy. Confirm re-checks role and a context version, then does a guarded `updateMany` (`coverageEvidenceStatus: NONE` to `UNKNOWN`, scoped to the property); a lost race or changed status writes nothing. Afterward the item reads as "no link recorded" and Record warranty is offered on the next read. Item picker for non-plan categories stays deferred (property-wide capture is plan-only); the real-PostgreSQL warranty-lock test is still open: code-reviewed and simulated only. Tests: coverageCommands (propose, confirm, guards, role), rows, frontend. Not browser-verified; the update is exercised against a stubbed Prisma, not a real database.

**v1.15 amendment (2026-11-18), review fixes:** (1) *Frontend integration:* `InventoryResultList.tsx` now lists `complete-missing-details-item` in its enrichment action set, so the action renders inline (first five rows, the rest in the detail); a frontend test asserts the click launches `INVENTORY_ITEM_CORRECT` for the exact item. (2) *One definition:* `support/inventoryMissingFields.ts` `missingCorrectableFields` (purchase date, brand, model, serial number; documents and coverage excluded because the correction form cannot fill them) is now used by the dedicated inventory reader, the Suggested Next Action candidates and the semantic slice; `purchasedOn` is added to the slice snapshot (type, Prisma select, mapping, fixtures). (3) *Widened:* every row-bearing semantic inventory list is enriched (count projections and viewers still get none); Record warranty and Review replacement keep priority, Add missing details is the last primary action, overflow stays in the inventory detail. (4) Attach document and the other deferred rows reclassified (section 12). Tests: backend rows suite, frontend continuity suite; not browser-verified.

**v1.14 amendment (2026-11-18), remaining ruling-6 rows triaged (no code):** *Recall confirm/dismiss* — already served: `recallReview.handler.ts` attaches `RECALL_MATCH_ACTIONS` (Confirm, Not my model, Mark resolved) to each open match, live-state-gated; a registry row would duplicate them. *Seller-readiness item action* — already served: `sellHoldRent.handler.ts` attaches the four `SELLER_PREP_ITEM_ACTIONS` per item. *Record permit* — `permitTracker.handler.ts` already offers add/list actions on its own summary; a permit is a new record, not a per-row state of an existing result, so there is no row to enrich. *Attach document* — still blocked on an upload-start contract (the operation needs an already-uploaded `documentId`). Net: the shared registry is complete for result lists that have no actions of their own; these four need a product decision, not more registry rows (see owner questions). Code-read only; nothing run.

**v1.13 amendment (2026-11-18):** Ruling 6, second row: **Add missing details** on an inventory row (registry row `inventory-missing-details-complete`, state `details:MISSING`, destination `INVENTORY_ITEM_CORRECT`, now declaring `INVENTORY_ITEM`). It is the last primary row, so Record warranty and Review replacement keep priority on a row that qualifies for them. The message is the one the inline detail's own action already sends; the handler resolves the item from the launch context. The slice snapshot carries brand, model and serial but not the purchase date, so "missing" means any of those three is empty (no false positives; an item missing only a purchase date is not flagged). Limitation: row enrichment only runs on the semantic inventory list when the question involves warranty or age, so a plain "list my appliances" shows no such action; widening that needs a product call on the five-row inline limit. Unit-tested (role, priority, message match); not browser-verified, no real confirm round trip.

**v1.12 amendment (2026-11-18):** Ruling 6, first row: **Complete** and **Reschedule** on open tasks in the semantic maintenance list (`sliceExecutor.ts`, `entity.maintenance_task`). New entity type `MAINTENANCE_TASK` (declared on `MAINTENANCE_TASK_COMPLETE` / `MAINTENANCE_TASK_UPDATE`); registry rows `maintenance-open-complete` (primary) and `maintenance-open-reschedule` (new `additive` flag: adds a secondary action beside the row's one primary action, never makes a row eligible, takes no extra inline slot); presentation `MAINTENANCE_RESULT_LIST` declared detail-hosting (the list shows five per section with "show more" and opens a drawer carrying the task's actions). Open = `PENDING` / `IN_PROGRESS` / `PAST_DUE`; completed tasks and viewers get nothing. The launch is the existing one the Maintenance result's own buttons use (launchContext `MAINTENANCE_TASK` + task id; confirmation re-authorizes at CONTRIBUTOR). Verified by unit tests (schema, trust, role, additive rule); the frontend list already renders row actions and was not changed; browser, Playwright and a real confirm round trip were not run.

**v1.11 amendment (2026-11-18):** Ruling 5 plan-only guard implemented (`warrantyAddScope` / `warrantyCategoryAllowedForScope` in `conversationalCapture.ts`). Tests updated; e2e mocks relabelled but Playwright not run.

**v1.10 amendment (2026-11-18):** Desktop copy rename (ruling 1) done in `coverage/[itemId]/page.tsx`, `SellerPrepEntryFlowGate.tsx` and `HomeRecordsClient.tsx`.

**v1.9 amendment (2026-11-18):** Applies the v1.8 review. (P1) `READ` validation now also requires persistence class `NONE` from `writeCapability.ts` (new boot-fatal code `READ_DESTINATION_PERSISTS`); the Review replacement row now launches the pure `ITEM_REPAIR_REPLACE_VERDICT` (preview mode, saves nothing) instead of `REPLACEMENT_GUIDANCE`, which persists a `ReplaceRepairAnalysis` and may start an HVAC decision thread. (P2/P3) Stale sections 1, 3, 7, 8 and 11 corrected. The concurrency criterion stays open. Owner rulings on the eight decisions are recorded in section 13.

**v1.8 amendment (2026-11-18):** Records build steps 3-5: the warranty coverage guard (shared normalization, classification, advisory lock, single-use override), the item-targeted "Record warranty" slice with the non-confirming duplicate result, per-row enrichment wired into the semantic inventory presentation and the compound assembly, the first read row ("Review replacement"), and the rows deferred with reasons.

**v1.7 amendment (2026-11-18):** Records build step 2, the "Record warranty" label migration, including what was deliberately left unchanged.

**v1.6 amendment (2026-11-18):** Records build step 1 (registry framework, generated allowlist, typed validator, `supportedActionEntityTypes`, no rows) and two findings from building it: (1) `REPLACEMENT_GUIDANCE` is `semantic.effect: READ` but its persistence declaration is `USER_VISIBLE` (it writes a `ReplaceRepairAnalysis`, and decision threads for an HVAC item), so a `READ` registry row targeting it is accurate for confirmation purposes but not "persists nothing"; and (2) the runtime-bootstrap import guardrail lists the only modules startup may import, so the enrichment registry was added to it.

**v1.5 amendment (2026-11-18):** Applies the fifth review: destination-to-entity-type support is declared on the operation definition (`supportedActionEntityTypes`), the single metadata source the validator reads, with handler-local target lists derived from it or tested for equality.

**v1.4 amendment (2026-11-18):** Applies the fourth review: registry rows declare an explicit `effect` (`READ` | `MUTATION`) validated against destination metadata; single-use is defined as one durable write, consistent with existing confirm idempotency; an entity-type mismatch is `BOOT_FATAL`; and warranty date overlap is decided as inclusive.

**v1.3 amendment (2026-11-18):** Applies the third review: `CAPTURE_WARRANTY_CONFIRM` must allow `GROUPED_LIST` for the exact-duplicate block; a changed conflict set at confirm ends in the existing terminal conflict result (no confirmation-engine re-arm in v1); fingerprint revalidation reruns the full classification query; the review-then-confirm rule and the role tests are limited to mutating actions.

**v1.2 amendment (2026-11-18):** Applies the second review: the safety rule now distinguishes mutating from read/analysis actions (so "Review replacement" is legal), the exact-duplicate result is a terminal `ANSWERED` result with a renderer-local disclosure and no server Cancel, classification has explicit precedence, `minRole` is dropped from registry rows, and the advisory lock defines the property-wide (no item) case.

**v1.1 amendment (2026-11-18):** Applies the external review: single-refresh wording (`reconcileAskExecutionSideEffects` already refreshes the source), a non-confirming exact-duplicate surface, typed validation severities, the override's storage and atomic single-use mechanism, role policy derived from the destination operation, a concrete advisory-lock helper, the five-row counting scope, the routing-synonym carve-out for the label migration, v1 scope narrowed to audited rows, and an explicit date-overlap rule.

**Date:** 2026-11-18

**Scope (v1):** The registry rows delivered by build step 5 (section 8), on dedicated, compound and semantic read results that identify a missing record, a risk, an overdue task or an unresolved state. The registry is the framework for later coverage; a read operation not yet in it is **deferred**, not ineligible. Completion of v1 means: every row in section 3 is either implemented and tested or recorded here as deferred with a reason.

**Primary objective:** When a result names a specific item with a problem, that row offers the safest relevant next step, decided by one shared policy, not by per-screen patches

**Does not supersede:** Authentication, property authorisation, role floors, confirmation-gated writes, the answer-trust policy, or "Ask never links to desktop pages"

**Evidence labels used below:** **[verified]** = read in code during this review; **[reported]** = stated by the second reviewer and not yet opened by the author; **[proposed]** = a decision of this FRD.

---

## 1. Problem

A dedicated Warranty result offers an "Add a warranty" action. The same underlying fact ("this appliance has no warranty") shown through a compound or semantic inventory result offers nothing. The user sees the problem and has no next step.

Actions were lost at two independent points (**resolved in Step 4**: the adapter now carries registry-declared row actions and the trust policy consults the generated allowlist; the history is kept for context):

1. **Presentation.** **[reported]** `semantic/slice/richPresentationAdapter.ts` rebuilds rows without an action field (`SlicePresentationRow` has none, rows reconstructed near line 71, the grouped list always receives `actions: []` near line 84).
2. **Trust validation.** **[verified]** `askAnswerTrustPolicy.ts` rejects any action id not declared in `OPERATION_ACTION_IDS` for the source operation (around lines 116 and 591).

A fix that changes only one gate will still lose actions. Using `trustedDynamicAction` as a blanket bypass is rejected: it weakens the policy.

The existing warranty action is **[verified]** list-level and property-wide (`warranties.handler.ts:232`: id `add-warranty`, operation `CAPTURE_WARRANTY_CONFIRM`, message `WARRANTY_ADD_MESSAGE`). A per-item action does not exist yet. **[reported]** The writer already accepts `inventoryItemId` (`captureWarranty.ts:32`), but the capture form (`conversationalCapture.ts` ~364) neither captures nor preserves it.

## 2. Requirements

### FR-ACT-1 Action registry (single declaration source)

An explicit server-side registry declares every enrichment action. A row is keyed by:

```
source operation
+ semantic jobMatch (when present)
+ predicate / relation state (e.g. warranty absent)
+ entity type
→ action { id, label, destinationOperation, effect: 'READ' | 'MUTATION', placement }
```

The registry is the only place actions are declared. The `OPERATION_ACTION_IDS` entries for these actions are **generated from it**, not maintained in parallel.

### FR-ACT-2 Per-row eligibility

An action is emitted for a row only when **all** hold:

1. The destination operation is registered.
2. The row has a grounded `entityType` and `entityId` taken from the executed result, never inferred from display text.
3. The source operation's allowlist includes the action id (generated per FR-ACT-1).
4. The destination operation supports that entity type.
5. The household role satisfies the **destination operation's own** authorization policy, read from that policy, not copied into the registry (Viewer: no write actions; Contributor/Owner: per the operation's write policy). Registry rows carry **no `minRole`** in v1: eligibility is always derived from the destination policy, so the two cannot drift. Registry eligibility never authorizes a write; confirmation reauthorizes independently. (If a presentation role floor is ever added, a floor weaker than the destination policy is a `BOOT_FATAL` defect.)
6. The result state makes the action meaningful (e.g. warranty absent).

Eligibility is evaluated **per row**. A row that is ambiguous in a compound answer loses its action; clean sibling rows keep theirs. An ambiguous row never receives a mutation action.

### FR-ACT-3 Safety

- Every action starts an existing registered operation. A **mutating** action must target a confirmation-gated command. A read, analysis or inline-detail action may target an existing non-mutating operation (for example `REPLACEMENT_GUIDANCE`, a Viewer-accessible `DECISION_ANALYSIS` read) and is never represented as a write. No new write path is created by this FRD.
- A **mutating** action never mutates on click: collect inputs, show a review, then confirm. A read or analysis action (for example `REPLACEMENT_GUIDANCE`) executes as a read with no confirmation step.
- Prefer item-level actions. A list-level action is allowed only when the workflow is inherently property-wide. A long list does not downgrade targeted actions to a property-wide one.
- Actions are Ask-native. No action navigates to a desktop page.

### FR-ACT-4 Presentation limits

- At most one primary remediation action per row.
- The first five eligible rows **per result block** show inline actions, counted in stable rendered section/row order. Ineligible rows do not count toward the five. A grouped block with several sections still shows at most five inline actions in total.
- Remaining rows: actions inside an **existing** detail surface, only when the presentation declares `supportsDetailPlacement`. **[verified]** the inventory result opens `InventoryItemDetail` from `InventoryResultList.tsx` (~255); initially it is the only presentation that sets the flag.
- Without such a surface, show the exported constant:
  `N more matching items — narrow your question to act on them.`
- No new detail UI is built as part of this work.

### FR-ACT-5 Refresh after completion

After a confirmed write, call `reconcileAskExecutionSideEffects()` **once**. **[verified]** (`execution/executeOperation.ts` ~803) it already refreshes the originating `sourceExecutionId` and the impacted sibling reads per the mutation-impact map. No additional direct source refresh is performed, and the write operation is never replayed (guard around `homeRecordWrites.handler.ts:938`). Acceptance test: exactly one refresh invocation for the source execution.

### FR-ACT-6 Labels

The canonical **user-visible** label, title and workflow copy for recording an existing warranty is **Record warranty**. The workflow records coverage already obtained; it does not purchase or create coverage. Visible copy is migrated in one change (section 6); mixed visible labels are not permitted. "Add a warranty" remains an **accepted routing synonym** in routing examples and skill language, so the migration cannot reduce language understanding.

## 3. Capability audit

**[reported]** by the second reviewer; the author has not independently opened each destination operation.

| Action | Status |
|---|---|
| Record warranty | Implemented (Step 4): item-targeted capture with the coverage guard |
| Review replacement | Implemented (Step 5): pure `ITEM_REPAIR_REPLACE_VERDICT` with an inventory-item target (v1.9; not `REPLACEMENT_GUIDANCE`) |
| Reschedule maintenance | Maintenance update/confirmation flow |
| Mark maintenance complete | Existing confirmation-gated maintenance operation |
| Record permit | `PERMIT_TRACKER_COMMAND`, Contributor+ |
| Attach document | `CAPTURE_EVIDENCE_CONFIRM`, inventory items and warranties |
| Confirm / dismiss recall | `RECALL_MATCH_UPDATE`, Contributor+ |
| Add missing inventory details | Existing inventory correction workflow |
| Set reminder | **Not eligible** (see below) |

Each row is re-verified against its destination operation when its registry row is written. A row whose operation cannot be confirmed is not added.

### Not eligible yet

- **Generic "Set reminder."** Reminder behaviour exists only inside specific domains. No universal reminder operation exists. It becomes eligible only through a domain-specific recipe with its own operation.
- Open claims: view only; status changes only through the existing confirmation flow.

## 4. Registry validation

`validateActionEnrichmentRegistry()` is a pure function returning typed issues, not strings. **[verified]** the existing `validateAskRuntimeRegistration()` returns `string[]` and bootstrap treats every entry as fatal, so a flat list cannot carry the split below.

```ts
type ActionEnrichmentRegistryIssue = {
  severity: 'BOOT_FATAL' | 'TEST_ONLY';
  code: string;
  registryEntryId: string;
  message: string;
};
```

Startup consumes only `BOOT_FATAL` issues. The architecture inventory reports all issues. The unit test asserts there are none of either severity.

**Boot-fatal (structural), consistent with existing Ask registries (`confirmCapabilityHandlerRegistry.ts`):**
- unknown source or destination operation;
- duplicate action id within a source operation;
- a `MUTATION` action whose destination is not a registered, confirmation-gated command;
- a `READ` action whose destination is a mutating operation;
- an `effect` declaration that contradicts the destination's `ASK_OPERATION_DEFINITIONS` / domain-command metadata;
- a destination operation that does not declare support for the row's entity type, or declares no `supportedActionEntityTypes` at all (the row could never execute correctly).

### 4.1 Entity-type support metadata

**[verified]** `AskOperationDefinition` (`askOperationRegistry.ts` ~463) has no supported-entity-type field, and the domain-command registry holds one nominal type per command. That is insufficient for multi-target operations: `CAPTURE_EVIDENCE_CONFIRM` is registered as `HOME_EVENT_EVIDENCE` (`askDomainCommandRegistry.ts` ~345) but its handler accepts `HOME_EVENT`, `INVENTORY_ITEM`, `WARRANTY` and `WORK_ITEM` (`homeRecordWrites.handler.ts` ~590, `EVIDENCE_ATTACH_TARGET_TYPES`). A validator reading the nominal type would wrongly reject the planned inventory and warranty attach rows.

The single authoritative source is a new field on the operation definition:

```ts
supportedActionEntityTypes: readonly AskActionEntityType[];
```

- The enrichment validator reads **only** this field.
- Multi-target operations declare every supported launch-context entity type.
- Handler-local target lists derive from the same declaration, or a test asserts equality. The registry never imports a handler-local constant (that would reverse the dependency and add a drift point).
- Missing or mismatched support is `BOOT_FATAL`.
- Regression test: `CAPTURE_EVIDENCE_CONFIRM` accepts `INVENTORY_ITEM` and `WARRANTY` and rejects an unsupported type.
- Only operations targeted by a registry row need the declaration in v1; adding it elsewhere is deferred.

`effect` is declared explicitly because it states the behavior the action promises; it is never inferred from the action id or label. Read, analysis and inline-detail actions (`READ`) are not subject to the confirmation-gating check.

**Test-only (presentation), never fail boot:**
- detail placement on a presentation without `supportsDetailPlacement`;
- row-action count or placement errors;
- overflow copy not matching the exported constant.

A unit test asserts the function returns no issues, and it is included in the architecture-inventory validation. Production-boot crash-loops from earlier registry gaps (`HOME_HABIT_UPDATE`, `RECALL_*`) are the reason the fatal set is kept narrow.

## 5. Item-level "Record warranty" (first vertical slice)

The review and confirmation path is reused for the no-match and equivalent/conflict outcomes. The exact-duplicate outcome needs its own surface (5.2).

1. The row action launches `CAPTURE_WARRANTY_CONFIRM` carrying `inventoryItemId`.
2. The id is preserved in execution parameters.
3. The form shows the appliance as a **fixed**, non-editable field.
4. The id is passed to the existing canonical writer (`captureWarranty`).
5. The existing review and confirmation path is used for the normal outcome.

This section covers item-targeted capture and the property-wide capture (no `inventoryItemId`) alike; the duplicate rules and lock apply to both, with a null item.

No new write operation.

### 5.1 Shared normalization

One shared function normalizes provider (trim, case-fold, collapse whitespace, strip punctuation) and policy number (trim, case-fold, strip whitespace and punctuation). The checker and the tests both import it.

### 5.2 Duplicate and conflict classification

**Date overlap (decided):** `existing.start <= candidate.expiry AND candidate.start <= existing.expiry`. Expiry is inclusive: the product stores calendar dates, and a warranty expiring on a date ordinarily covers that date, so two warranties sharing one boundary day overlap. Test: a warranty ending on day D and one starting on day D overlap; ending D and starting D+1 do not.

Evaluated for the same property and inventory item, against existing warranties:

- **Exact duplicate:** normalized provider matches; policy numbers match or both are absent; category and canonical scope match; start and expiry dates identical.
- **Equivalent:** normalized provider matches; policy numbers match **or at least one is absent**; date ranges overlap; not an exact duplicate.
- **Overlapping conflict:** dates overlap and provider, category or canonical scope differs. For a property-wide warranty (no inventory item) only records of the same category, or two whole-home plans, are compared (2026-12-31): a home plan and a roof warranty cover different things.

**Precedence (first match wins):** (1) exact duplicate; (2) overlapping conflict, i.e. dates overlap and provider, category or canonical scope differs; (3) equivalent, i.e. provider, category and scope match, policy numbers match or at least one is absent, and dates overlap; (4) no match. A provider difference alone always yields a conflict. A candidate with the same provider and policy number but a different category or scope is therefore a conflict, not equivalent.

Outcomes:

- **Exact duplicate:** creation is blocked. **[verified]** the shared confirmation card (`CaptureCards.tsx` ~355) always renders a consent checkbox, Cancel and a confirm button, and has no slot for inline record detail, so this outcome cannot use it. It returns a **terminal `ANSWERED` result** (not `NEEDS_CONFIRMATION`) with: a summary stating the warranty is already recorded, and a **single-row existing-warranty results block** rendered by the current warranty inline-detail renderer, carrying the existing warranty's grounded entity id. "View existing warranty" is that row's **renderer-local inline disclosure**, not a navigation and not a server action, so it is outside trust validation. **No confirmation object and no pending capture request are returned; no consent checkbox or confirm button renders; no server-side Cancel action is emitted** because the execution is terminal. Dismissing the editor before this response keeps the existing editor Cancel. This is presentation work and is part of build step 4.

**Block-type contract.** **[verified]** the inline-detail renderer (`GroupedListBlock.tsx` ~1058) requires a `GROUPED_LIST` block with id `warranty-results` or `property-warranties`, while `CAPTURE_WARRANTY_CONFIRM` currently allows only `SUMMARY`, `WORKFLOW_PROGRESS` and `BOUNDARY` (`askOperationRegistry.ts` ~1102). Step 4 therefore adds `GROUPED_LIST` to that operation's `allowedBlockTypes`. This widens the operation's block-type contract and is accepted for that reason. Tests: the exact `warranty-results` block survives trust validation on the duplicate branch; normal confirmation results are unchanged; only the exact-duplicate branch emits a grouped list.
- **Equivalent or overlapping conflict:** the existing confirmation card is used with `confirmLabel: "Record anyway"`, showing the existing coverage, plus **Cancel**.
- **No match:** normal review and confirm.

Multiple coverages on one item (manufacturer, extended, home plan) are legitimate, so mere existence of a warranty never blocks.

### 5.3 Override fingerprint

"Record anyway" creates a new confirmation bound to a fingerprint.

- **Input:** execution id, user id, property id, item id, and the sorted `(recordId, updatedAt)` pairs of the conflicting records.
- **Storage:** the server stores the fingerprint and conflicting-record ids in the same Ask execution's parameters. A client-supplied fingerprint or override flag is never trusted.
- **Single use:** means **one durable write**, not that a safe network retry fails. The confirmation claim is the atomic boundary. A retry of the same execution with the same confirmation version and idempotency input returns the previously completed result. An already claimed or completed execution cannot issue another override, and a completed override cannot authorize a new write.
- **Revalidation:** after acquiring the advisory lock, confirm **reruns the complete duplicate/conflict query** for the property and item (a stored id list alone would miss a newly added record), classifies **all** current matches, computes the fingerprint over that full current set, and compares it with the stored one.
- **If it changed:** **[verified]** the confirmation engine claims `NEEDS_CONFIRMATION` to `RUNNING` and a `CLAIMED` receipt before the domain confirm runs (`askConfirm.ts` ~247), and a domain conflict ends the execution as terminal `EXPIRED` with the receipt `FAILED` and a "This changed before it could be confirmed" block (~365). There is no path that re-arms a claimed confirmation. **v1 decision:** use that existing terminal conflict result; the user starts "Record warranty" again and sees a fresh review. Nothing is written. A governed re-arm (receipt superseded, execution back to `NEEDS_CONFIRMATION`, version incremented, new fingerprint stored, stale confirmation unusable) is a possible later engine change and is **deferred**; it is out of scope for v1.

An override is never a reusable stale bypass.

### 5.4 Concurrency and idempotency

- **[reported]** `@@unique([propertyId, sourceExecutionId])` (`schema.prisma` ~5521) makes retries of the **same** execution return the original row. It does not stop two different executions creating the same warranty.
- The pre-create check and insert run in one transaction holding a transaction-scoped advisory lock. A single helper derives the key; **[verified]** the repo already uses `pg_advisory_xact_lock(hashtextextended(<text>, 0))` (`diy.service.ts:383`), so the helper follows that one-`bigint` form over the text `warranty-create:<propertyId>:<inventoryItemId or PROPERTY>`; property-scoped creation (no `inventoryItemId`) uses the literal sentinel `PROPERTY`, so it is serialized and duplicate-checked the same way. It is deterministic across processes, acquired inside the same transaction **before** reading possible duplicates, and **every** Ask warranty-create path uses it. A hash collision may serialize unrelated items but never weakens correctness.
- No semantic unique index is added: nullable policy numbers and legitimate multiple coverage make a correct one impractical. The remaining limitation (writers that bypass the lock) is documented here.
- **[reported]** Item existence and property membership are already rechecked at confirm (`captureWarranty.ts` ~65).

## 6. Label migration (FR-ACT-12)

Change the **user-visible** "Add a warranty" to "Record warranty" in one dedicated commit, before new actions land. "Add a warranty" is kept as a routing synonym in semantic examples and skill language (the `askOperationSemanticPackages.ts` entry gains the new label as an additional example; it does not lose the old phrasing):

- `modules/propertyContext/catalog/captureRegistry.ts` lines 435 (`title`) and 442 (`createLabel`) **[verified]**
- `services/ask/handlers/warranties.handler.ts:232` **[verified]**
- `services/ask/handlers/homeRecordWrites.handler.ts:560` **[verified]**
- `services/ask/conversationalUnderstanding/conversationalCapture.ts:371` **[verified]**
- `services/ask/askOperationSemanticPackages.ts:513` (semantic examples) **[verified]**
- the canonical workflow message `WARRANTY_ADD_MESSAGE`
- frontend fixtures, E2E assertions, backend runtime and routing tests
- current normative documentation

Historical FRD revision entries that record what the UI said at that revision are **annotated**, not rewritten.

## 7. Test matrix

For every registry row:

| Case | Expected |
|---|---|
| Owner | Action survives `validateAskAnswerTrust` |
| Contributor | Follows the destination operation's write policy |
| Viewer + mutating action | Absent |
| Viewer + destination operation that permits Viewer reads | Action survives trust validation |
| Missing entity id | No action |
| Ambiguous row | No action; clean sibling rows unaffected |
| Unknown / unsupported destination | `validateActionEnrichmentRegistry()` reports an issue |
| Overflow | Detail placement only where supported; otherwise the exported constant |
| After confirmation | Source read runs once; write operation never replayed |

Warranty slice additionally:

- two executions with identical input: second blocked as exact duplicate, no confirm action present;
- overlapping non-identical coverage: review plus "Record anyway";
- same provider, no policy numbers, overlapping non-identical dates: classified **equivalent** (regression for the gap found in review);
- an already-known conflicting record is updated between review and confirm: nothing written, existing terminal conflict result returned;
- an **entirely new** conflicting warranty is inserted after review: nothing written, terminal conflict result returned (a stored-id reread alone would miss this);
- same execution, same confirmation version and idempotency input, retried: returns the previously completed result and never writes twice (**[verified]** existing engine behavior, `askConfirm.ts` ~285);
- same execution with a different input/idempotency hash: rejected as an idempotency conflict;
- override fingerprint copied to a different execution or user: rejected;
- a completed override cannot authorize a new write;
- two separate executions with identical input run concurrently: exactly one creation and one exact-duplicate result (not merely one rejected promise). **OPEN: only a simulated serialized store has run; this criterion is not satisfied until a real-PostgreSQL test (two independent transactions, item target and the PROPERTY sentinel) passes;**
- exactly one refresh invocation for the source execution after confirm;
- exact-duplicate result is terminal `ANSWERED`, contains no confirmation object, pending capture request, consent checkbox, confirm button or server Cancel action, and its inline disclosure opens the existing warranty;
- a candidate with same provider and policy number but different scope is classified as a conflict (precedence test);
- a mutating registry action with a non-confirming destination yields a `BOOT_FATAL` issue, while a read action targeting a persisting destination such as `REPLACEMENT_GUIDANCE` yields `READ_DESTINATION_PERSISTS`, while one targeting `ITEM_REPAIR_REPLACE_VERDICT` does not;
- a block with several sections shows at most five inline actions, and ineligible rows do not consume the five.

## 8. Build order

1. Registry, allowlist derivation, typed `validateActionEnrichmentRegistry()` and its unit test, with **no new actions**. First confirm that `richPresentationAdapter.ts` is the only presentation path that drops row actions.
2. Label migration (its own commit).
3. Shared normalization, equivalent-coverage check and advisory lock in the warranty confirm path.
4. Item-level "Record warranty" vertical slice with the full matrix, including the non-confirming exact-duplicate block.
5. Review replacement: **done** (pure verdict, v1.9). Remaining rows, each a registry row plus a test, in the owner-ruled order (section 13): maintenance complete/reschedule, add missing inventory details, record permit, recall confirm/dismiss, seller-readiness actions, attach document (after an upload-start contract exists). Open claim is not generic enrichment.

An FRD update is part of each step's definition of done.

## 9. Decisions recorded

- Standardize on "Record warranty"; migrate the dedicated Warranty action in the same change.
- Per-row eligibility; ambiguous rows lose actions without suppressing siblings.
- Registry generates the allowlist; structural defects are boot-fatal, presentation defects are test-only.
- Exact duplicates are blocked with no confirm action; equivalent and conflicting coverage allow a bound, single-use "Record anyway".
- Advisory lock per `(propertyId, inventoryItemId)`; no semantic unique index.
- Generic "Set reminder" is not eligible.
- "View existing warranty" is inline only.

## 10. Open items

- Which presentations beyond inventory should set `supportsDetailPlacement`.
- Confirmation that the capability-audit rows marked **[reported]** match their destination operations.
- Whether the five-row inline limit suits the compact mobile layout (to be checked in a browser; nothing here is browser-verified).

## 11. Verification status

| Area | Status |
|---|---|
| Registry validation, generated allowlist, row eligibility/overflow, warranty classification, fingerprint, review step, confirm-time guard logic | Executed (unit tests; backend typecheck clean) |
| Frontend inventory list inline actions and five-row limit | Executed (jest, jsdom) only |
| Advisory lock under real concurrency | **Not verified** (simulated serialized store only; criterion in section 7 open) |
| Launching `ITEM_REPAIR_REPLACE_VERDICT` from a row end to end (declared internal-operation launch) | Code-traced, not executed |
| Compound multi-facet action pass-through | Typechecked and code-traced, not executed |
| Five-row limit and detail placement, fixed-appliance review card, exact-duplicate inline record, overlap "Record anyway" layout | **Not verified: needs a browser** |

## 12. Implementation status

**Step 1 (2026-11-18), no homeowner-visible change, no rows declared:**

- `services/ask/actionEnrichment/actionEnrichmentRegistry.ts`: entry type with explicit `effect` and `placement`, `validateActionEnrichmentRegistry()` returning typed `BOOT_FATAL` / `TEST_ONLY` issues, `actionEnrichmentBootFatalIssues()`, the generated allowlist (`actionEnrichmentAllowedActionIds`, `isActionEnrichmentActionDeclared`), presentation capabilities (only `INVENTORY_RESULT_LIST` supports detail placement), `ACTION_ENRICHMENT_MAX_INLINE_ROWS = 5`, and the exported overflow copy.
- `askOperationRegistry.ts`: `AskActionEntityType`, optional `supportedActionEntityTypes` on the definition, declared for `CAPTURE_WARRANTY_CONFIRM` (`INVENTORY_ITEM`) and `CAPTURE_EVIDENCE_CONFIRM` (`HOME_EVENT`, `INVENTORY_ITEM`, `WARRANTY`, `WORK_ITEM`).
- `askAnswerTrustPolicy.ts` consults the generated allowlist beside its hand-written one; with no rows it changes nothing.
- `askRuntimeBootstrap.ts` adds only `BOOT_FATAL` issues to startup validation; `askArchitectureInventory.ts` reports every severity.
- Tests: `tests/ask/actionEnrichmentRegistry.test.js` (every validator rule, the evidence-confirm regression, handler-list equality, generated allowlist, overflow copy).

Effect cross-check uses existing metadata: a `MUTATION` row needs a domain command and `semantic.effect === 'WRITE'`; a `READ` row needs neither.

Not verified: browser behaviour (nothing is rendered yet); the first-step claim that `richPresentationAdapter.ts` is the only path dropping row actions is **not** confirmed: `sliceExecutor.ts`, `crossDomainExecutor.ts` and `commandPreviewAdmission.ts` also build blocks with `actions: []` and must be reviewed when rows are wired in.

**Step 2 (2026-11-18), label migration, user-visible copy only:**

- Changed to "Record warranty": the catalog `title` and `createLabel` (`captureRegistry.ts` 435, 442), the capture title (`conversationalCapture.ts`), the Warranties list action label (`warranties.handler.ts`), the add-form summary title and the viewer-blocked title ("A contributor or owner can record a warranty") in `homeRecordWrites.handler.ts`, and the empty-state sentence in `WarrantyResultList.tsx`.
- The canned workflow message `WARRANTY_ADD_MESSAGE` is now `Record a warranty in my home record.` The handler matches it by equality together with the declared action (`miscHandlers.handler.ts` ~1045), so a typed copy of either phrasing keeps the existing not-directly-routable boundary.
- Kept as routing synonyms: `Add a warranty to my home record` stays in the `WARRANTY_LOOKUP` hard-negative examples and the Warranties `SKILL.md` do-not-select list; the new phrasing was added beside it in both.
- Tests, fixtures and E2E specs updated to the new label and message. Test names that said "Add a warranty" now say "Record warranty".
- **Not changed (decision needed):** three desktop, non-Ask surfaces still say "Add a warranty": `coverage/[itemId]/page.tsx`, `HomeRecordsClient.tsx` (a generic "Add a warranty, receipt, inspection report…" sentence) and `SellerPrepEntryFlowGate.tsx`. They are outside the Ask action this FRD governs and may mean something other than recording existing coverage, so they were left for an owner ruling. Historical FRD entries were not rewritten.
- Executed: the seven warranty-add tests in `correctionHandlersRuntime.test.js`, `provisionalWarranty`, `warrantyLookupCapabilitySlice` (one routing failure, "What does my HVAC warranty cover?", is present without this change), `skillGovernanceExceptions`, the enrichment registry test, backend typecheck, and the frontend warranty tests. Two `calmWarrantyAnswer.test.tsx` failures and five `correctionHandlersRuntime.test.js` failures (inventory and room routing, Add item) exist without this change. Playwright E2E specs were edited but **not run**; nothing here is browser-verified.

**Step 3 (2026-11-18), warranty coverage guard:**

- `modules/propertyContext/application/warrantyCoverageMatch.ts` (pure): `normalizeProvider`, `normalizePolicyNumber`, inclusive `warrantyDateRangesOverlap`, `classifyWarrantyCoverage` (precedence: exact duplicate, overlapping conflict, equivalent, no match; two different policy numbers with the same provider, category and scope are no match), `warrantyOverrideFingerprint`, `warrantyCreateLockText` (`PROPERTY` sentinel).
- `captureWarranty.ts`: the create now runs in `recordWarrantyInTransaction`: advisory lock (`pg_advisory_xact_lock(hashtextextended(text, 0))`) first; a same-execution retry returns the original row before any duplicate check; the property and item are re-checked; the complete duplicate/conflict query is re-run and every current match classified; an exact duplicate throws `WarrantyAlreadyRecordedError`; equivalent or conflicting coverage needs the stored fingerprint to equal the freshly computed one, otherwise `WarrantyCoverageChangedError`. Both errors carry `ASK_CONFIRMATION_CONFLICT`, so the existing confirmation engine ends the execution in its terminal "This changed before it could be confirmed" result (no engine change, FR re-arm deferred).
- `execution/warrantyCoverageReview.ts`, called from the capture edit path in `askCapture.ts` before the review is shown: no match leaves the review unchanged; an exact duplicate returns a terminal `ANSWERED` result (`WARRANTY_ALREADY_RECORDED`) with a summary and the existing warranty in the standard `warranty-results` block, no confirmation, no capture request and no server action; equivalent or overlapping coverage relabels the confirmation "Record anyway", shows the existing coverage and stores the fingerprint server-side in the execution parameters.
- `CAPTURE_WARRANTY_CONFIRM` now allows `GROUPED_LIST` (the duplicate block).
- Tests: `warrantyCoverageGuard.test.js` (19), `warrantyCoverageReview.test.js` (6).

**Step 4 (2026-11-18), item-level Record warranty and row enrichment:**

- Launch: a row action carrying `entityType: INVENTORY_ITEM` and the row id reaches `warrantyAddResult`, which re-reads the item (never trusted from the client), keeps `inventoryItemId` and `inventoryItemName` only in server-stored parameters, drops the whole-home plan coverage type from the form, and names the appliance in the form question and as an "Appliance" field on the review. The confirm handler passes `inventoryItemId`, `ITEM_SPECIFIC` scope and the stored fingerprint to the writer.
- `actionEnrichment/actionEnrichmentRows.ts`: `enrichRowActions` is per row, reads the destination operation's own role floor, chooses at most one action per row (first declared match), counts the inline limit over eligible rows only, and returns an overflow count where the presentation cannot host rows in a detail surface.
- `richPresentationAdapter.ts` carries an optional `entityType` and `actions` per row and an overflow note; `sliceExecutor.ts` (the semantic inventory read) emits row states and calls the enrichment; `crossDomainExecutor.ts` passes a facet row's actions through the multi-facet compound assembly.
- `InventoryResultList.tsx` shows the governed action inline for the first five rows that carry one and leaves the rest in the inline detail.
- Registry row: `warranty:NO_LINK_RECORDED` on an inventory item gives "Record warranty". It is **not** offered for `EXPLICIT_NO_COVERAGE` (the homeowner said there is none; recording one would create a conflicting link), `UNKNOWN` or `CONFLICTED_LINKS`.
- Tests: `actionEnrichmentRows.test.js` (13), frontend `inventoryResultContinuity.test.tsx` (4 added).

**Step 5 (2026-11-18), remaining rows:**

- Implemented: "Review replacement" (`REPLACEMENT_GUIDANCE`, effect `READ`, Viewer-accessible, `{item}` in the message) on a row older than an age the homeowner asked about positively ("older than N years"; a NOT-ed age gives none). `REPLACEMENT_GUIDANCE` now declares `supportedActionEntityTypes: INVENTORY_ITEM`. Caveat: this operation is `READ` for confirmation purposes but persists a `ReplaceRepairAnalysis` (and decision threads for an HVAC item); it is derived or bookkeeping state, not a homeowner record change.
- **Deferred, with reasons (each is a registry row plus a presentation wiring when picked up):**
  - *Attach document* (`CAPTURE_EVIDENCE_CONFIRM`): **detail-surface capability, not an ordinary registry action.** Inventory detail (`InventoryResultList.tsx`), warranty and event surfaces already render `AttachEvidenceControl`, which uploads first and passes the resulting `documentId` to the operation. A registry row cannot be emitted before a document exists. If direct row-level upload is later required, model it as a presentation affordance `UPLOAD_THEN_CONFIRM` (target entity type and id, accepted file constraints, upload store, destination operation, post-upload `documentId` handoff). No upload-start contract for v1 (owner ruling 2026-11-18).
  - *Mark maintenance complete / Reschedule*: **built in v1.12 for the semantic maintenance list** (see the v1.12 amendment). Not covered: the cross-domain open-task filter path (`crossDomainExecutor.ts`, `query.maintenance_task.filter`), whose blocks are not the dedicated `maintenance-groups` list; the completed-task branch there deliberately keeps `actions: []`.
  - *Record permit*, *Recall confirm/dismiss*, *Seller-readiness item action*: **already served by their dedicated result surfaces** (`permitTracker.handler.ts`, `recallReview.handler.ts` `RECALL_MATCH_ACTIONS`, `sellHoldRent.handler.ts` `SELLER_PREP_ITEM_ACTIONS`); registering them in the shared registry would duplicate actions. *Open claim* stays inline details/view actions.
  - *Add missing inventory details*: **built (v1.13, widened v1.15).**
  - *Set reminder*: remains not eligible (no generic operation).

**Verification actually performed (not browser-verified):** backend typecheck; the new registry, rows, guard and review tests; the existing import-graph guardrail (no cycle) and startup/inventory/runtime suites, whose pre-existing failures are unchanged; frontend jest for the inventory list. The advisory lock is exercised only against a **simulated serialized store**, not a real PostgreSQL concurrent transaction; Playwright was not run; the compound multi-facet pass-through is code-traced and typechecked, not exercised end to end.

## 13. Owner decisions (rulings received 2026-11-18)

1. **Desktop copy: rename** the three surfaces with context-sensitive copy (coverage page and seller-prep CTA: "Record warranty"; Home Records sentence: "Record a warranty, or add a receipt, inspection report, or another file…"). Routing synonyms unchanged. **Done (v1.10):** the three strings are changed; no test referenced them; string-only, not browser-checked and no `next build` run.
2. **Terminal conflict kept for v1.** No re-arm. Future: an Ask-native "Review current coverage" action that starts a fresh execution.
3. **Fixed-appliance presentation accepted;** no read-only field type until a second workflow needs fixed targets.
4. **Add an "Update coverage status" flow** for explicit no-coverage items (show status, correcting vs newly obtained, confirm superseding, then launch item capture). Until it exists the action stays absent. **Not yet built.**
5. **Property-wide capture plan-only, made explicit:** rename to "Record home warranty plan", expose only `HOME_WARRANTY_PLAN`; other categories need an item picker first. **Done for the plan-only guard (v1.11):** the Warranties list action and form are "Record home warranty plan", the coverage-type list is the plan only (prefilled), and `editCaptureWarrantyCandidate` rejects any other category server-side for a user-started property-level add (item-targeted add rejects the plan, mirror image; extracted candidates are unconstrained). **Not built:** the item picker for non-plan categories; the user is pointed to start Record warranty from the item.
6. **Deferred order:** maintenance complete/reschedule; add missing inventory details; record permit; recall confirm/dismiss; seller-readiness actions; attach document (after an upload-start contract); claims stay inline details/view actions.
7. **Non-persisting replacement analysis for list rows: done in v1.9** (pure verdict; registry now enforces persistence class `NONE` for `READ` rows).
8. **Real PostgreSQL concurrency test required** before the criterion closes; needs a DB-capable environment. Open.

Browser verification remains required for the items marked in section 11.
