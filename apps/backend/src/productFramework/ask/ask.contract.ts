import { z } from 'zod';
import { answerAnatomyIssues } from './answerFamilyAnatomy';
import { FEEDBACK_REASON_CODES } from '../feedback.contract';

export const ASK_RESPONSE_SCHEMA_VERSION = '1.0' as const;
/** FR-DEC-1 / FR-FACET-2: a public response can carry every supported facet. */
export const MAX_ASK_CHILD_EXECUTIONS = 6;

export const ASK_EXECUTION_STATUSES = [
  'RECEIVED',
  'ROUTING',
  'NEEDS_PROPERTY',
  'NEEDS_ENTITY',
  'NEEDS_CLARIFICATION',
  'NEEDS_CONTEXT',
  'READY_WITH_LIMITATIONS',
  'NEEDS_CONFIRMATION',
  'RUNNING',
  'OUTCOME_UNKNOWN',
  'ANSWERED',
  'COMPLETED',
  'NOT_APPLICABLE',
  'UNAVAILABLE',
  'OUT_OF_SCOPE',
  'BLOCKED',
  'FAILED_RETRYABLE',
  'FAILED_TERMINAL',
  'CANCELLED',
  'EXPIRED',
] as const;

export const AskExecutionStatusSchema = z.enum(ASK_EXECUTION_STATUSES);

/** Statuses in which the homeowner owes the next input (a pick, a confirmation, a missing fact); the result owns the whole turn. */
export const INTERACTIVE_ASK_EXECUTION_STATUSES: readonly (typeof ASK_EXECUTION_STATUSES)[number][] = ['NEEDS_PROPERTY', 'NEEDS_ENTITY', 'NEEDS_CLARIFICATION', 'NEEDS_CONTEXT', 'NEEDS_CONFIRMATION'];

const AskActionSchema = z.object({
  id: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(160),
  href: z.string().trim().min(1).max(1200).optional(),
  // Response-level workflow actions use the same server-owned Ask command
  // path as row actions. OPEN_FILE_INTAKE launches the existing local intake
  // dialog, while legacy destinations remain ordinary hrefs.
  interactionType: z.enum(['START_WORKFLOW', 'OPEN_FILE_INTAKE']).optional(),
  // OPEN_FILE_INTAKE only: which kind of file the dialog should expect, so the person is not asked what a declarations page is. A preselection, not a guarantee: they can still change it.
  intakeKind: z.enum(['WARRANTY', 'RECEIPT', 'INSURANCE_POLICY', 'APPLIANCE_LABEL', 'INSPECTION_REPORT']).optional(),
  message: z.string().trim().min(1).max(300).optional(),
  operationId: z.string().trim().min(1).max(120).optional(),
  // A rich response action may target the same registered outcome as a compact
  // Suggested Next Action. Publishing the bounded outcome lets finalization
  // suppress that duplicate without interpreting homeowner-facing copy.
  outcomeKey: z.string().regex(/^[A-Z][A-Z0-9_]{2,79}$/).optional(),
  entityType: z.string().trim().min(1).max(120).optional(),
  entityId: z.string().trim().min(1).max(160).optional(),
  actionId: z.string().trim().min(1).max(160).optional(),
  // The guided-journey step this action carries through its flow (an action on its own entity, such as a coverage comparison, still completes the exact step it
  // was offered from). Only a hint: the server re-reads the step, its journey, its tool and its status before it reports anything.
  guidanceStepId: z.string().trim().min(1).max(160).optional(),
  // START_WORKFLOW only: what this action would ask first, so a client can ask it on the spot and send the chosen one's own message and target. A client
  // that does not know them sends the action itself and is asked the same question in the answer.
  choices: z.array(z.object({
    label: z.string().trim().min(1).max(160), description: z.string().trim().min(1).max(300).optional(), message: z.string().trim().min(1).max(300),
    entityType: z.string().trim().min(1).max(120), entityId: z.string().trim().min(1).max(160),
  })).min(2).max(8).optional(),
  style: z.enum(['PRIMARY', 'SECONDARY', 'QUIET']).default('SECONDARY'),
}).superRefine((action, ctx) => {
  if (action.choices && action.interactionType !== 'START_WORKFLOW') ctx.addIssue({ code: 'custom', path: ['choices'], message: 'choices require interactionType START_WORKFLOW.' });
  if (action.interactionType === 'START_WORKFLOW') {
    if (!action.message) ctx.addIssue({ code: 'custom', path: ['message'], message: 'START_WORKFLOW actions require a message.' });
    if (!action.operationId) ctx.addIssue({ code: 'custom', path: ['operationId'], message: 'START_WORKFLOW actions require an operationId.' });
    if (action.href) ctx.addIssue({ code: 'custom', path: ['href'], message: 'START_WORKFLOW actions must not also navigate.' });
    if (action.intakeKind) ctx.addIssue({ code: 'custom', path: ['intakeKind'], message: 'intakeKind requires interactionType OPEN_FILE_INTAKE.' });
  } else if (action.interactionType === 'OPEN_FILE_INTAKE') {
    if (action.href || action.message || action.operationId || action.outcomeKey || action.entityType || action.entityId || action.actionId || action.guidanceStepId) {
      ctx.addIssue({ code: 'custom', path: ['interactionType'], message: 'OPEN_FILE_INTAKE actions must not navigate or carry workflow metadata.' });
    }
  } else if (action.intakeKind) {
    ctx.addIssue({ code: 'custom', path: ['intakeKind'], message: 'intakeKind requires interactionType OPEN_FILE_INTAKE.' });
  } else if (action.message || action.operationId || action.outcomeKey || action.entityType || action.entityId || action.actionId || action.guidanceStepId) {
    ctx.addIssue({ code: 'custom', path: ['interactionType'], message: 'Workflow metadata requires interactionType START_WORKFLOW.' });
  }
});

const AskDisplayToneSchema = z.enum(['DEFAULT', 'POSITIVE', 'CAUTION', 'CRITICAL']);

const AskAnswerChipSchema = z.object({
  label: z.string().trim().min(1).max(60),
  tone: AskDisplayToneSchema.default('DEFAULT'),
});

const AskSummaryBulletSchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  body: z.string().trim().min(1).max(240),
});

// UI review 2026-11-21 (slice 2): every answer selects ONE presentation family, so the client chooses a layout from the answer's meaning and not from the shape of its
// data. A response is not a list merely because it contains a row.
export const ASK_PRESENTATION_FAMILIES = ['DIRECT_ANSWER', 'ENTITY_LIST', 'ANALYSIS', 'COMPARISON', 'CLARIFICATION', 'BOUNDARY', 'WORKFLOW'] as const;
export type AskPresentationFamily = (typeof ASK_PRESENTATION_FAMILIES)[number];
// The kind of record a list carries, for lists that have a canonical domain renderer. Declared by the producer so the client never has to infer it from a block id.
export const ASK_LIST_RECORD_KINDS = [
  // Kinds with a canonical domain renderer.
  'INVENTORY_ITEM', 'MAINTENANCE_TASK', 'CLAIM', 'PERMIT', 'WARRANTY', 'DOCUMENT', 'HOME_EVENT',
  // Kinds the shared list renders. Declaring one is a statement that the list has no domain renderer by design, which is different from not saying what the records are.
  'PROJECT', 'QUOTE', 'TAX_BILL', 'INSURANCE_POLICY', 'RECALL', 'INSPECTION_FINDING', 'SELLER_READINESS_ITEM', 'BUYER_TASK', 'CLAIM_DOCUMENT', 'SAVED_RESULT', 'ENVIRONMENTAL_RISK', 'OTHER',
] as const;
export type AskListRecordKind = (typeof ASK_LIST_RECORD_KINDS)[number];

const SummaryBlockSchema = z.object({
  type: z.literal('SUMMARY'),
  id: z.string(),
  title: z.string(),
  body: z.string(),
  // The presentation family of the whole answer (see ASK_PRESENTATION_FAMILIES). Optional so existing producers are unchanged.
  presentationFamily: z.enum(ASK_PRESENTATION_FAMILIES).optional(),
  tone: z.enum(['DEFAULT', 'POSITIVE', 'CAUTION', 'CRITICAL']).default('DEFAULT'),
  actions: z.array(AskActionSchema).max(3).default([]),
  // IW-PRES-013 (answer first): up to four number chips taken from the same records as the result. Optional so
  // existing producers are unchanged.
  chips: z.array(AskAnswerChipSchema).max(4).optional(),
  // IW-CALM-001 (FRD v1.111): a one-sentence answer and one supporting line, composed by the producer from the same
  // counts as the chips. Optional so existing producers are unchanged; a client falls back to `title` and `body`.
  headline: z.string().max(200).optional(),
  supportLine: z.string().max(240).optional(),
  // Typed, producer-authored scan points. Clients must render these as a semantic list and must not infer bullets by splitting prose.
  // Bounded to four so SUMMARY stays an answer-first orientation block; longer content belongs in a list block.
  bullets: z.array(AskSummaryBulletSchema).min(1).max(4).optional(),
  // Property Brief preview: typed header facts, so the client never parses `body`. Counts come from the section type,
  // not the section title. Optional so every other summary is unchanged.
  propertyBrief: z.object({
    purposeLabel: z.string().max(80),
    snapshotAsOf: z.string().max(40),
    excludedSections: z.array(z.string().max(60)).max(12),
    changedSections: z.array(z.string().max(60)).max(12),
    counts: z.object({ facts: z.number().int().min(0), history: z.number().int().min(0), gaps: z.number().int().min(0), otherRecords: z.number().int().min(0) }),
  }).optional(),
});

// Ask Cozy Stage 3, Phase 5 (implementation plan §11; FRD §28/§29). The one
// new block type this phase adds -- per FRD §28's own explicit "no existing
// field distinguishes a Cozy-initiated execution" gap. Structurally a
// SUMMARY block plus `triggerSource` (which background producer created
// this turn -- e.g. `REFINANCE_RATE_MONITOR`, `MAINTENANCE_DEADLINE_MONITOR`,
// `HOME_EVENT_RADAR` -- lets the frontend render "Cozy noticed via X"
// distinctly from an ordinary homeowner-initiated SUMMARY). Replaces the
// SUMMARY block `createAskNotificationContinuation` previously built for
// every proactive turn, rather than being added alongside it, so a
// proactive turn is now structurally distinguishable, not just
// conventionally recognizable by reasonCode.
const ProactiveInsightBlockSchema = z.object({
  type: z.literal('PROACTIVE_INSIGHT'),
  id: z.string(),
  title: z.string(),
  body: z.string(),
  tone: z.enum(['DEFAULT', 'POSITIVE', 'CAUTION', 'CRITICAL']).default('DEFAULT'),
  triggerSource: z.string().trim().min(1).max(80),
  source: z.object({ label: z.string().trim().min(1).max(160), observedAt: z.string().datetime().nullable() }).optional(),
  affectedSubject: z.object({ kind: z.enum(['PROPERTY', 'CANDIDATE']), id: z.string().trim().min(1).max(160), label: z.string().trim().min(1).max(160) }).optional(),
  whyNow: z.string().trim().min(1).max(500).optional(),
  availableDispositions: z.array(z.enum(['DISMISS', 'REMIND_LATER', 'ALREADY_HANDLED'])).max(3).optional(),
  actions: z.array(AskActionSchema).max(3).default([]),
});

// ASK_COZY_INTERACTION_MODEL_UI_FRD §7's own interaction taxonomy (ACT-001).
// Not every value has an implemented item action yet -- declaring the full
// enum here (rather than a single literal) means a future FILTER_RESULT or
// REMIND_LATER item action validates against the same contract without a
// schema change.
const ASK_ITEM_ACTION_INTERACTION_TYPES = [
  'CONVERSATION_CONTINUE', 'FILTER_RESULT', 'MUTATE_RECORD', 'NAVIGATE', 'CONFIRM', 'EDIT_PROPOSAL', 'REFRESH', 'DISMISS', 'REMIND_LATER',
] as const;

// ASK_COZY_INTERACTION_MODEL_UI_FRD §7 (ACT-001/ACT-003): a declared item
// command, not a navigation link -- entityType/the item's own id identify
// the canonical target, and `message` is the exact natural-language command
// the frontend sends back through the normal ask() path (launchContext
// carries entityType/entityId so the operation resolves the target
// directly; see launchMaintenanceTaskId in askOrchestrator.service.ts).
// Deliberately not reusing AskActionSchema: item commands also carry their
// target entity, while response-level START_WORKFLOW actions only start a
// workflow and navigation actions remain href-based.
// External review finding: this shape originally carried only a label and
// a canned message string, with no declared interaction type or registered
// operation at all -- ACT-001 requires separating interaction type, domain
// operation and target, and ACT-003 requires the contract to carry the
// registered operation explicitly. `operationId` is deliberately typed as a
// plain string (not the AskOperationId union from services/ask) to avoid
// this contract module importing from the services layer.
const GroupedListItemActionSchema = z.object({
  id: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(160),
  message: z.string().trim().min(1).max(300),
  style: z.enum(['PRIMARY', 'SECONDARY', 'QUIET']).default('SECONDARY'),
  interactionType: z.enum(ASK_ITEM_ACTION_INTERACTION_TYPES),
  operationId: z.string().trim().min(1).max(120),
  // A row's action may act on something other than the row itself (a work row's request, a saved row's own list entry). Without these the action
  // targets the row: its `entityType` and its id.
  entityType: z.string().trim().min(1).max(120).optional(),
  entityId: z.string().trim().min(1).max(160).optional(),
  // The declared action a command checks on launch (e.g. item coverage analysis). Must survive parsing, or the press is refused.
  actionId: z.string().trim().min(1).max(160).optional(),
  // SUGGESTED_NEXT_ACTIONS plan §7.3: the registered outcome this rich action performs. Optional and additive: an action that
  // declares it publishes its semantic identity to response finalization, which then suppresses an equivalent compact action.
  outcomeKey: z.string().regex(/^[A-Z][A-Z0-9_]{2,79}$/).optional(),
});

const GroupedListItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable().optional(),
  // A recorded or derived condition is distinct from both the recommended
  // next step (`description`) and short display metadata (`meta`). Keeping it
  // typed prevents table renderers from depending on positional metadata.
  condition: z.string().trim().min(1).max(500).nullable().optional(),
  // 8: an inventory row shows room, category, the filter fact that matched it, identity, purchase and lifecycle dates, documents and verification (FRD 1.607).
  meta: z.array(z.string()).max(8).default([]),
  status: z.string().nullable().optional(),
  href: z.string().nullable().optional(),
  entityType: z.string().trim().min(1).max(60).nullable().optional(),
  // Why this record is in the answer, in the homeowner's words ("no manual on file"). Distinct from `description` (the next step) and `condition`.
  matchReason: z.string().trim().min(1).max(200).nullable().optional(),
  // A document's own file name when its title says something else, so a list can be searched by it (FRD 1.649).
  fileName: z.string().trim().min(1).max(300).nullable().optional(),
  // This row is the one place a photo or document can be attached to `entityType`/`id` (FRD 1.400); the composer offers the upload for it.
  evidenceTarget: z.boolean().optional(),
  // The entity's parent record, when the inline detail must re-read it through its parent (an inspection finding is
  // read through its report). Additive; FRD v1.43.
  parentId: z.string().trim().min(1).max(160).nullable().optional(),
  // Additive for existing grouped-list producers: actionable rows opt in;
  // historical/non-actionable rows remain valid without emitting an empty list.
  // Inventory exposes thirteen governed correction fields on an inline
  // record. Keep a bounded list, but allow the complete declared set so a
  // valid inventory answer survives persistence instead of degrading to
  // the generic schema-refresh fallback.
  actions: z.array(GroupedListItemActionSchema).max(16).optional(),
  // ASK_COZY_INLINE_WORKSPACE_FRD §11.10 (FRD v1.72): typed display facts the shared patterns use. All optional and
  // additive; a renderer that does not know them keeps showing `description` and `meta`.
  tone: AskDisplayToneSchema.optional(),
  timingLabel: z.string().trim().min(1).max(80).nullable().optional(),
  amountLabel: z.string().trim().min(1).max(80).nullable().optional(),
  // A declared 0-100 share for proportional comparisons such as a budget breakdown. Renderers must not infer this
  // value from a human-readable description or status label.
  proportionPercent: z.number().min(0).max(100).nullable().optional(),
  floorLevel: z.number().int().min(-5).max(200).nullable().optional(),
  countLabel: z.string().trim().min(1).max(60).nullable().optional(),
  badgeLabel: z.string().trim().min(1).max(60).nullable().optional(),
  // Compact, producer-declared comparison facts for domain result lists. These
  // avoid encoding labels and values into positional `meta` strings.
  attributes: z.array(z.object({
    label: z.string().trim().min(1).max(60),
    value: z.string().trim().min(1).max(160),
    tone: AskDisplayToneSchema.optional(),
  })).max(8).optional(),
  highlights: z.array(z.string().trim().min(1).max(240)).max(8).optional(),
  warnings: z.array(z.string().trim().min(1).max(300)).max(8).optional(),
  // Structured, progressively disclosed guidance. Domain renderers can give
  // care, placement or similar advice a scannable label without parsing a
  // newline-delimited detail string.
  guidance: z.array(z.object({
    label: z.string().trim().min(1).max(60),
    value: z.string().trim().min(1).max(500),
    kind: z.enum(['CARE', 'PLACEMENT', 'DEFAULT']).optional(),
  })).max(6).optional(),
  // Orthogonal to the item's condition: Status Board uses this to expose records whose condition
  // cannot be fully assessed without an install or purchase date.
  needsInfo: z.boolean().optional(),
  // Longer text revealed on demand (a seasonal task's "how to do it"). Additive: a renderer that does not know it ignores it.
  detail: z.string().trim().min(1).max(1200).nullable().optional(),
  // A routine task's written general steps and where they stop (support/maintenanceHowTo.ts, FRD 1.653). Additive, like `detail`.
  howTo: z.object({
    steps: z.array(z.object({ label: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(400) })).min(1).max(6),
    boundary: z.string().trim().min(1).max(400),
  }).nullable().optional(),
});

// IW-PRES-022: the server declares which shared pattern a grouped list uses. The client uses it only when the
// block's data fits the pattern, and otherwise renders the ordinary grouped list (IW-PRES-012).
const GroupedListPresentationSchema = z.discriminatedUnion('pattern', [
  // A bounded set of mutually exclusive workflow choices. Every item must carry one action; the client verifies
  // that shape before turning the whole compact tile into the control and falls back to the ordinary list if it drifts.
  z.object({ pattern: z.literal('CHOICE_GRID') }),
  // A compact proportional breakdown. The first section is the primary comparison; later sections are progressively
  // disclosed so a long financial forecast does not become a page-sized stack of cards.
  z.object({
    pattern: z.literal('BUDGET_BREAKDOWN'),
    summary: z.object({
      annual: z.string().trim().min(1).max(60),
      monthly: z.string().trim().min(1).max(60),
      peakMonth: z.string().trim().min(1).max(40),
      peakAmount: z.string().trim().min(1).max(60),
      confidence: z.string().trim().min(1).max(40),
    }).optional(),
    plan: z.object({
      headline: z.string().trim().min(1).max(120),
      guidance: z.string().trim().min(1).max(300),
      peakDelta: z.string().trim().min(1).max(60),
      topDrivers: z.array(z.string().trim().min(1).max(80)).min(1).max(3),
    }).optional(),
    costMix: z.array(z.object({
      label: z.string().trim().min(1).max(40),
      annual: z.string().trim().min(1).max(60),
      monthly: z.string().trim().min(1).max(60),
      proportionPercent: z.number().min(0).max(100),
    })).max(3).optional(),
    calculation: z.object({
      basis: z.string().trim().min(1).max(400),
      factors: z.array(z.string().trim().min(1).max(200)).min(1).max(6),
      improvements: z.array(z.string().trim().min(1).max(200)).max(4),
    }).optional(),
  }),
  // A compact, condition-tabbed list whose records disclose supporting facts and actions in place.
  z.object({ pattern: z.literal('STATUS_ACCORDION') }),
  z.object({ pattern: z.literal('SHELVES') }),
  z.object({
    pattern: z.literal('DECK'),
    // Item action ids a right or left swipe performs. Each must be declared on every item, or swiping is off.
    swipeRightActionId: z.string().trim().min(1).max(120).nullable().optional(),
    swipeLeftActionId: z.string().trim().min(1).max(120).nullable().optional(),
    // IW-PRES-015 (FRD v1.75): decisions using these item actions are collected in the deck and sent together, as one
    // request to `operationId` carrying `launchContext.batchDecisions`, which returns ONE confirmation for all of
    // them. Any other declared item action is still sent on its own. Nothing is written until that confirmation.
    batch: z.object({
      operationId: z.string().trim().min(1).max(120),
      entityType: z.string().trim().min(1).max(60),
      actionIds: z.array(z.string().trim().min(1).max(120)).min(1).max(3),
      message: z.string().trim().min(1).max(300),
    }).nullable().optional(),
  }),
  z.object({ pattern: z.literal('ROOM_MAP'), focused: z.boolean().optional() }),
]);

// ASK_COZY_INTERACTION_MODEL_UI_FRD §7 (ACT-001 FILTER_RESULT): a declared,
// clickable filter -- `message` is the exact canned phrasing the existing
// askFollowUpContext.ts filter-continuation matcher already recognizes
// (e.g. "Only show overdue tasks"), so a chip click reuses that mechanism
// (and RES-003's duplicate-card suppression) instead of a new dispatch
// path. `active` reflects the currently-applied filter so the UI can show
// which chip is selected.
const GroupedListFilterSchema = z.object({
  // How many the filter would show, when the producer knows it (FRD v1.662).
  count: z.number().int().nonnegative().optional(),
  id: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(80),
  message: z.string().trim().min(1).max(300),
  active: z.boolean(),
});

// Presentation Quality 2A: one honest vocabulary for "how much of the collection is this". Producer-declared and optional
// (a list without it keeps the older section `count` / `items.length` reading). `sourceTotal` is the authoritative size of the
// collection in its source, null when the producer cannot know it; `fetchedCount` is what the producer read; `deliveredCount`
// is what this block carries (the sum of its section items); `nextPageAvailable` is true only when an authoritative continuation
// exists; `deliveryTruncated` is true when the producer read more than it delivered.
const AskCollectionDescriptorSchema = z.object({
  sourceTotal: z.number().int().nonnegative().nullable(),
  fetchedCount: z.number().int().nonnegative(),
  deliveredCount: z.number().int().nonnegative(),
  nextPageAvailable: z.boolean(),
  deliveryTruncated: z.boolean(),
});

const GroupedListBlockSchema = z.object({
  type: z.literal('GROUPED_LIST'),
  id: z.string(),
  title: z.string(),
  description: z.string().nullable().optional(),
  // The kind of record this list carries. When set, the client renders the canonical domain list for that kind whatever the block id is.
  recordKind: z.enum(ASK_LIST_RECORD_KINDS).optional(),
  // A DIRECT_ANSWER carries no collection unless the producer says why this one belongs (for example, the three records that were counted).
  justifiedCollection: z.string().trim().min(1).max(160).optional(),
  // Producer-owned density for factual/action rows that should scan like a conversational list rather than cards.
  listDensity: z.literal('DENSE').optional(),
  sections: z.array(z.object({
    id: z.string(),
    title: z.string(),
    // One line under the section title (why the group matters). Additive, like the item fields above.
    caption: z.string().trim().min(1).max(200).nullable().optional(),
    count: z.number().int().nonnegative(),
    // Server-owned window into the full collection. Omitted by legacy
    // producers; Maintenance uses it for stable inline pagination.
    offset: z.number().int().nonnegative().optional(),
    // The producer's disclosure boundary: how many of this section's items are visible before "Show more". The client only
    // implements the local expand/collapse; without it every item is shown. Additive: stored executions stay lossless.
    initialVisibleCount: z.number().int().positive().optional(),
    items: z.array(GroupedListItemSchema).max(100),
  })).max(12),
  // Six, not three (FRD v1.391): the Home Continuity Plan toolbar carries Emergency view, Edit details, Mark plan ready, Add trusted contact,
  // Restore section and the packet download, which a calm answer can no longer keep on its summary.
  actions: z.array(AskActionSchema).max(6).default([]),
  // FRD v1.92: 12, not 6. The Home Event Radar feed declares four time chips, an all-sources chip, one chip per source present and
  // two dismissed chips (eight with one source, up to twelve with six), which the earlier limit of six rejected.
  // Sixteen: the Home Event Radar feed offers timing (4), source (all + 6), dismissed events (2) and a way back (1) = 14 when every source has events.
  filters: z.array(GroupedListFilterSchema).max(16).default([]),
  presentation: GroupedListPresentationSchema.optional(),
  collection: AskCollectionDescriptorSchema.optional(),
}).superRefine((block, ctx) => {
  const collection = block.collection;
  if (!collection) return;
  const issue = (message: string) => ctx.addIssue({ code: 'custom', path: ['collection'], message });
  const delivered = block.sections.reduce((sum, section) => sum + section.items.length, 0);
  if (collection.deliveredCount !== delivered) issue(`deliveredCount ${collection.deliveredCount} must equal the ${delivered} items the sections carry.`);
  if (collection.deliveredCount > collection.fetchedCount) issue('deliveredCount cannot exceed fetchedCount.');
  if (collection.sourceTotal != null && collection.fetchedCount > collection.sourceTotal) issue('fetchedCount cannot exceed sourceTotal.');
  if (collection.deliveryTruncated !== collection.deliveredCount < collection.fetchedCount) issue('deliveryTruncated must be true exactly when fewer items were delivered than fetched.');
  if (collection.nextPageAvailable && collection.sourceTotal != null && collection.sourceTotal <= collection.deliveredCount) issue('nextPageAvailable cannot be true when the whole source was delivered.');
});

const TableBlockSchema = z.object({
  type: z.literal('TABLE'),
  id: z.string(),
  title: z.string(),
  description: z.string().nullable().optional(),
  // A producer may declare the clearest lossless default for a specific
  // result. A homeowner's stored view choice still wins when choices apply.
  preferredPresentation: z.enum(['AUTO', 'TABLE', 'CARDS']).optional(),
  columns: z.array(z.object({ key: z.string(), label: z.string() })).min(1).max(12),
  rows: z.array(z.object({ id: z.string(), values: z.record(z.string(), z.string()) })).max(100),
  // The true row count when the adapter truncated for display (e.g. a
  // 20-item capital timeline shown as 12 rows). Omitted or equal to
  // rows.length means nothing was truncated. Mirrors the count/items.length
  // distinction GROUPED_LIST sections already carry, so tables can render
  // the same "+N more" affordance instead of silently dropping rows from
  // view with no indication more exist.
  totalCount: z.number().int().nonnegative().optional(),
  actions: z.array(AskActionSchema).max(3).default([]),
});

const CapabilityListBlockSchema = z.object({
  type: z.literal('CAPABILITY_LIST'),
  id: z.string(),
  title: z.string(),
  description: z.string().nullable().optional(),
  capabilities: z.array(z.object({
    id: z.string(),
    label: z.string(),
    description: z.string(),
    expectedOutput: z.string(),
    href: z.string().nullable(),
    inlineLaunch: z.object({ interactionType: z.literal('CONVERSATION_CONTINUE'), operationId: z.string().trim().min(1).max(120), message: z.string().trim().min(1).max(300) }).nullable(),
    inlineBoundary: z.string().trim().min(1).max(300),
    readiness: z.enum(['READY', 'NEEDS_PROPERTY', 'NEEDS_CONTEXT', 'UNAVAILABLE', 'AVAILABLE']),
    readinessLabel: z.string().max(240).nullable().default(null),
    readinessReasons: z.array(z.string().max(600)).max(5).default([]),
    releaseStage: z.enum(['ACTIVE', 'BETA']),
  })).min(1).max(5),
});

const EvidenceBlockSchema = z.object({
  type: z.literal('EVIDENCE'),
  id: z.string(),
  title: z.string(),
  items: z.array(z.object({
    label: z.string(),
    source: z.string().nullable(),
    observedAt: z.string().nullable(),
    // IW-SHELL-006 phase 2: producers may bind a source to the exact
    // schema-validated result item it supports. The response-level schema
    // below rejects dangling block/item references; the client never
    // infers this relationship from labels, URLs, or display order.
    claim: z.object({
      targetBlockId: z.string().trim().min(1).max(160),
      targetItemId: z.string().trim().min(1).max(160).nullable().default(null),
      text: z.string().trim().min(1).max(500),
    }).nullable().optional(),
  })).max(30),
});

const BoundaryBlockSchema = z.object({
  type: z.literal('BOUNDARY'),
  id: z.string(),
  title: z.string(),
  body: z.string(),
  // The longer explanation behind a short body, shown as a disclosure (FRD v1.393); optional so every other boundary is unchanged.
  detail: z.string().max(1200).optional(),
  severity: z.enum(['INFO', 'CAUTION', 'EMERGENCY']),
  suggestions: z.array(z.string()).max(5).default([]),
  actions: z.array(AskActionSchema).max(2).optional(),
});

const MonitorBlockSchema = z.object({
  type: z.literal('MONITOR'),
  id: z.string(),
  monitorId: z.string(),
  title: z.string(),
  status: z.enum(['ACTIVE', 'PAUSED', 'STOPPED']),
  threshold: z.string(),
  product: z.string(),
  channel: z.string(),
  cadence: z.string(),
  quietHours: z.string().nullable(),
  sourceBoundary: z.string(),
  actions: z.array(AskActionSchema).max(3),
});

/** The most lines a review and its receipt may hold. A review that is refused for its length hides everything the person typed, so this is well above the longest form. */
export const ASK_REVIEW_ROWS_MAX = 60;

const WorkflowProgressBlockSchema = z.object({
  type: z.literal('WORKFLOW_PROGRESS'),
  id: z.string(),
  title: z.string(),
  status: z.enum(['PENDING', 'COMPLETED', 'CANCELLED', 'EXPIRED']),
  description: z.string(),
  details: z.array(z.object({ label: z.string(), value: z.string() })).max(ASK_REVIEW_ROWS_MAX),
  actions: z.array(AskActionSchema).max(3),
});

// IW-SHELL-006 contextual output category. Each governed producer has its own
// discriminated artifact lifecycle: maintenance creation can only declare a
// created task, while quote comparison can declare the exact workspace the
// canonical create-or-reuse service returned. The client must not infer
// artifacts from workflow copy, action URLs, or display order.
const OutputArtifactNavigationSchema = z.object({
  label: z.string().trim().min(1).max(120),
  href: z.string().regex(/^\/dashboard\//),
}).nullable().default(null);

const OutputArtifactsBlockSchema = z.object({
  type: z.literal('OUTPUT_ARTIFACTS'),
  id: z.string(),
  title: z.string(),
  items: z.array(z.discriminatedUnion('artifactType', [
    z.object({
      artifactType: z.literal('PROPERTY_MAINTENANCE_TASK'),
      artifactId: z.string().trim().min(1).max(160),
      relationship: z.literal('CREATED'),
      label: z.string().trim().min(1).max(240),
      status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NEEDS_REVIEW']),
      createdAt: z.string().datetime(),
      navigation: OutputArtifactNavigationSchema,
    }),
    z.object({
      artifactType: z.literal('QUOTE_COMPARISON_WORKSPACE'),
      artifactId: z.string().trim().min(1).max(160),
      relationship: z.enum(['CREATED', 'REUSED']),
      label: z.string().trim().min(1).max(240),
      status: z.enum(['DRAFT', 'SHORTLISTED', 'DECIDED', 'ARCHIVED']),
      createdAt: z.string().datetime(),
      navigation: OutputArtifactNavigationSchema,
    }),
  ])).min(1).max(10),
});

// IW-SHELL-006 contextual related-record category. Relationships are
// producer-declared from canonical IDs; the client must never derive them
// from matching labels, URLs, or neighboring blocks.
const RelatedRecordsBlockSchema = z.object({
  type: z.literal('RELATED_RECORDS'),
  id: z.string(),
  title: z.string(),
  relationships: z.array(z.object({
    relationshipType: z.literal('DOCUMENT_EVIDENCE_FOR_HOME_EVENT'),
    source: z.object({
      recordType: z.literal('DOCUMENT'),
      recordId: z.string().trim().min(1).max(160),
      label: z.string().trim().min(1).max(240),
    }),
    target: z.object({
      recordType: z.literal('HOME_EVENT'),
      recordId: z.string().trim().min(1).max(160),
      label: z.string().trim().min(1).max(240),
    }),
    navigation: z.object({
      label: z.string().trim().min(1).max(120),
      href: z.string().regex(/^\/dashboard\//),
    }).nullable().default(null),
  })).min(1).max(20),
});

const MetricRowBlockSchema = z.object({
  type: z.literal('METRIC_ROW'), id: z.string(), title: z.string(), description: z.string().nullable().optional(),
  metrics: z.array(z.object({ label: z.string(), value: z.string(), detail: z.string().nullable().optional(), tone: z.enum(['DEFAULT', 'POSITIVE', 'CAUTION', 'CRITICAL']).default('DEFAULT') })).min(1).max(6),
});

const TimelineBlockSchema = z.object({
  type: z.literal('TIMELINE'), id: z.string(), title: z.string(), description: z.string().nullable().optional(),
  actions: z.array(AskActionSchema).max(3).default([]),
  controls: z.object({
    search: z.boolean().default(false),
    typeFilter: z.boolean().default(false),
    dateFilter: z.boolean().default(false),
    limitFilter: z.boolean().default(false),
    selectionExport: z.boolean().default(false),
    annualRecap: z.boolean().default(false),
    storyPlayback: z.boolean().default(false),
  }).optional(),
  items: z.array(z.object({
    id: z.string(), label: z.string(), date: z.string().nullable().optional(), description: z.string().nullable().optional(), status: z.string().nullable().optional(), href: z.string().nullable().optional(),
    // IW-PRES-017 (FRD v1.72): optional category (legend and filter), recorded date precision, and item actions.
    category: z.object({ id: z.string().trim().min(1).max(60), label: z.string().trim().min(1).max(60) }).nullable().optional(),
    datePrecision: z.enum(['DAY', 'MONTH', 'YEAR']).nullable().optional(),
    entityType: z.string().trim().min(1).max(60).nullable().optional(),
    actions: z.array(GroupedListItemActionSchema).max(4).optional(),
    // FRD v1.77: short record facts shown in the selected item's detail (for example type, "Highlight", a date range).
    meta: z.array(z.string().trim().min(1).max(80)).max(6).optional(),
    // In-Ask record detail (no navigation): labelled facts and the evidence behind the record, written by the server from the record the answer
    // already read, so the privacy rule that chose the item also bounds what is shown.
    detail: z.object({
      facts: z.array(z.object({ label: z.string().trim().min(1).max(40), value: z.string().trim().min(1).max(200) })).max(12),
      evidence: z.array(z.object({ label: z.string().trim().min(1).max(120), meta: z.string().trim().min(1).max(160).nullable().optional() })).max(12),
      canReviewVerification: z.boolean().optional(),
      canAttachEvidence: z.boolean().optional(),
    }).nullable().optional(),
  })).max(200),
});

const ComparisonBadgeSchema = z.object({
  label: z.string().trim().min(1).max(48),
  basis: z.string().trim().min(1).max(300),
  policyCode: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,79}$/),
});

// IW-PRES-018 (FRD v1.72): age against a typical life range, one bar per item. Status is declared by the server
// from the range, never worked out by the renderer. Items without an age are listed separately so the homeowner
// can add the missing year through a declared item action.
const LifespanBlockSchema = z.object({
  type: z.literal('LIFESPAN'), id: z.string(), title: z.string(), description: z.string().nullable().optional(),
  basis: z.string().trim().min(1).max(300),
  items: z.array(z.object({
    id: z.string(),
    label: z.string(),
    ageYears: z.number().min(0).max(200),
    typicalLifeYears: z.object({ min: z.number().min(0).max(200), max: z.number().min(0).max(200) })
      .refine((range) => range.min <= range.max, { message: 'Typical life minimum must not exceed its maximum.' }),
    status: z.enum(['WITHIN_RANGE', 'PLAN_AHEAD', 'PAST_RANGE']),
    statusLabel: z.string().trim().min(1).max(60),
    entityType: z.string().trim().min(1).max(60).nullable().optional(),
    actions: z.array(GroupedListItemActionSchema).max(4).optional(),
    // FRD v1.78: short facts under the bar (for example a replacement cost), written by the server.
    meta: z.array(z.string().trim().min(1).max(80)).max(4).optional(),
  })).max(50),
  missingAge: z.array(z.object({
    id: z.string(),
    label: z.string(),
    entityType: z.string().trim().min(1).max(60).nullable().optional(),
    actions: z.array(GroupedListItemActionSchema).max(4).optional(),
  })).max(20).default([]),
  // FRD v1.78: the heading over `missingAge`, naming what is missing (for example "No purchase date yet").
  missingAgeTitle: z.string().trim().min(1).max(120).nullable().optional(),
  // The lifespan pattern is also a record collection: predictions and missing-age rows can each be capped by the producer.
  collection: AskCollectionDescriptorSchema.optional(),
}).superRefine((block, ctx) => {
  const collection = block.collection;
  if (!collection) return;
  const issue = (message: string) => ctx.addIssue({ code: 'custom', path: ['collection'], message });
  const delivered = block.items.length + block.missingAge.length;
  if (collection.deliveredCount !== delivered) issue(`deliveredCount ${collection.deliveredCount} must equal the ${delivered} lifespan rows carried by the block.`);
  if (collection.deliveredCount > collection.fetchedCount) issue('deliveredCount cannot exceed fetchedCount.');
  if (collection.sourceTotal != null && collection.fetchedCount > collection.sourceTotal) issue('fetchedCount cannot exceed sourceTotal.');
  if (collection.deliveryTruncated !== collection.deliveredCount < collection.fetchedCount) issue('deliveryTruncated must be true exactly when fewer items were delivered than fetched.');
  if (collection.nextPageAvailable && collection.sourceTotal != null && collection.sourceTotal <= collection.deliveredCount) issue('nextPageAvailable cannot be true when the whole source was delivered.');
});

// IW-PRES-020 (FRD v1.72): checklist readiness as a ring. `percent` is the domain's own readiness figure and
// `basis` says what it counts; the renderer never recomputes it.
const ProgressBlockSchema = z.object({
  type: z.literal('PROGRESS'), id: z.string(), title: z.string(), description: z.string().nullable().optional(),
  percent: z.number().min(0).max(100),
  basis: z.string().trim().min(1).max(200),
  metrics: z.array(z.object({ label: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(40), tone: AskDisplayToneSchema.default('DEFAULT') })).max(3).default([]),
  nextSteps: z.array(GroupedListItemSchema).max(3).default([]),
  actions: z.array(AskActionSchema).max(3).default([]),
});

// FRD v1.386: cumulative lines over a shared x axis (the Break-Even cost-vs-appreciation chart). The producer declares every series, its
// line style, the markers and the basis; the renderer only draws them. `actions` carry the range switch (for example 5 and 10 years).
const TrendChartBlockSchema = z.object({
  type: z.literal('TREND_CHART'), id: z.string(), title: z.string(), description: z.string().nullable().optional(),
  basis: z.string().trim().min(1).max(300),
  valueFormat: z.enum(['CURRENCY', 'PERCENT']).default('CURRENCY'),
  // ZERO draws the value axis from zero (cumulative dollars); FIT frames the plotted range, for a series that moves in a narrow band (a mortgage rate).
  scale: z.enum(['ZERO', 'FIT']).default('ZERO'),
  categories: z.array(z.string().trim().min(1).max(12)).min(1).max(52),
  series: z.array(z.object({
    id: z.string(), label: z.string().trim().min(1).max(60),
    style: z.enum(['SOLID', 'DASHED']).default('SOLID'),
    tone: AskDisplayToneSchema.default('DEFAULT'),
    values: z.array(z.number().finite()).min(1).max(52),
  })).min(1).max(4),
  markers: z.array(z.object({ id: z.string(), label: z.string().trim().min(1).max(60), categoryIndex: z.number().int().min(0).max(51) })).max(8).default([]),
  ranges: z.array(z.object({
    id: z.string(), label: z.string().trim().min(1).max(60),
    startIndex: z.number().int().min(0).max(51), endIndex: z.number().int().min(0).max(51),
    tone: AskDisplayToneSchema.default('POSITIVE'),
  })).max(6).optional(),
  referenceLines: z.array(z.object({
    id: z.string(), label: z.string().trim().min(1).max(80), value: z.number().finite(),
    tone: AskDisplayToneSchema.default('DEFAULT'), style: z.enum(['SOLID', 'DASHED']).default('DASHED'), seriesId: z.string().optional(),
  })).max(4).optional(),
  highlights: z.array(z.object({
    id: z.string(), label: z.string().trim().min(1).max(80), categoryIndex: z.number().int().min(0).max(51),
    seriesId: z.string(), tone: AskDisplayToneSchema.default('DEFAULT'),
  })).max(8).optional(),
  actions: z.array(AskActionSchema).max(3).default([]),
}).superRefine((block, ctx) => {
  block.series.forEach((series, index) => {
    if (series.values.length !== block.categories.length) ctx.addIssue({ code: 'custom', path: ['series', index, 'values'], message: 'Every series needs one value per category.' });
  });
  block.markers.forEach((marker, index) => {
    if (marker.categoryIndex >= block.categories.length) ctx.addIssue({ code: 'custom', path: ['markers', index, 'categoryIndex'], message: 'A marker must point at a category.' });
  });
  (block.ranges ?? []).forEach((range, index) => {
    if (range.startIndex >= block.categories.length || range.endIndex >= block.categories.length || range.endIndex < range.startIndex) ctx.addIssue({ code: 'custom', path: ['ranges', index], message: 'A range must use ordered category indexes.' });
  });
  (block.highlights ?? []).forEach((highlight, index) => {
    if (highlight.categoryIndex >= block.categories.length || !block.series.some((series) => series.id === highlight.seriesId)) ctx.addIssue({ code: 'custom', path: ['highlights', index], message: 'A highlight must point at a category and declared series.' });
  });
  (block.referenceLines ?? []).forEach((line, index) => {
    if (line.seriesId && !block.series.some((series) => series.id === line.seriesId)) ctx.addIssue({ code: 'custom', path: ['referenceLines', index, 'seriesId'], message: 'A reference line series must be declared.' });
  });
});

// FRD v1.405: a visual board of grouped findings (the Do-Nothing Simulator's losses, drivers, steps and trace). Each section picks how it is drawn:
// BARS (proportional cost ranges), CARDS (tone-accented cards with a badge), STEPS (numbered, with a priority badge) or DISCLOSURE (collapsed rows).
// The producer declares every label, badge and number; the renderer only scales the bars and applies the tone colours.
const InsightBoardBlockSchema = z.object({
  type: z.literal('INSIGHT_BOARD'), id: z.string(), title: z.string(), description: z.string().nullable().optional(),
  sections: z.array(z.object({
    id: z.string(), title: z.string().trim().min(1).max(80),
    layout: z.enum(['BARS', 'CARDS', 'STEPS', 'DISCLOSURE']),
    summary: z.string().trim().min(1).max(160).nullable().optional(),
    items: z.array(z.object({
      id: z.string(), title: z.string().trim().min(1).max(200), detail: z.string().trim().min(1).max(400).nullable().optional(),
      badge: z.object({ label: z.string().trim().min(1).max(40), tone: AskDisplayToneSchema.default('DEFAULT') }).nullable().optional(),
      valueLabel: z.string().trim().min(1).max(60).nullable().optional(),
      range: z.object({ min: z.number().finite().min(0), max: z.number().finite().min(0) }).refine((range) => range.min <= range.max, { message: 'A range minimum must not exceed its maximum.' }).nullable().optional(),
      // Recommendations may continue into an existing governed Ask workflow. The action carries the canonical
      // target when it differs from this presentation-only item's id; legacy informational findings omit it.
      entityType: z.string().trim().min(1).max(120).nullable().optional(),
      actions: z.array(GroupedListItemActionSchema).max(2).optional(),
    })).min(1).max(100),
  })).min(1).max(6),
});

// A single task, habit or step presented as one conversational card: where it sits (breadcrumb), what it is, its key facts as chips, an
// optional tip, what to do, short explanatory rows, and the next actions. Every string is the producer's own recorded content; the renderer
// invents nothing (no steps, photos or advice of its own). A row may point at one of `actions` by id so its button sits in the row.
const TaskGuideBlockSchema = z.object({
  type: z.literal('TASK_GUIDE'), id: z.string(), title: z.string(), summary: z.string(),
  eyebrow: z.array(z.string().trim().min(1).max(60)).max(3).default([]),
  icon: z.enum(['HVAC', 'PLUMBING', 'ELECTRICAL', 'ROOF', 'OUTDOOR', 'SAFETY', 'APPLIANCE', 'HABIT', 'TASK']).default('TASK'),
  chips: z.array(z.object({
    label: z.string().trim().min(1).max(60),
    kind: z.enum(['PRIORITY_HIGH', 'PRIORITY', 'TIME', 'COST', 'DIY', 'PRO', 'DATE', 'STATUS', 'TAG']).default('TAG'),
  })).max(6).default([]),
  tip: z.object({ title: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(400) }).nullable().optional(),
  main: z.object({
    title: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(800),
    facts: z.array(z.object({ label: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(200) })).max(8).default([]),
  }).nullable().optional(),
  history: z.array(z.object({ label: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(60) })).max(5).default([]),
  notes: z.array(z.object({
    id: z.string(), title: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(500), actionId: z.string().trim().min(1).max(120).optional(),
  })).max(4).default([]),
  actions: z.array(AskActionSchema).max(6).default([]),
  // docs/architecture/ASK_COZY_DIY_PROJECT_GUIDE_PLAN.md (decision O1): a RENDERED SNAPSHOT of where the person is in a stepped guide, for display only. The block
  // never owns progress and no action trusts these fields: every command re-reads canonical state. Both are optional, so a block without them is exactly the
  // block that existed before and every stored execution parses unchanged. `current` is the one-based position of the current step in the sorted outline (not a raw
  // step number); `completed` counts only COMPLETED steps and `skipped` counts SKIPPED ones separately (a skipped step is never "done").
  progress: z.object({
    current: z.number().int().min(1).max(40), total: z.number().int().min(1).max(40),
    completed: z.number().int().min(0).max(40), skipped: z.number().int().min(0).max(40),
    label: z.string().trim().min(1).max(120), asOf: z.string().trim().min(1).max(40),
  }).optional(),
  outline: z.array(z.object({
    stepId: z.string().trim().min(1).max(160), title: z.string().trim().min(1).max(160),
    state: z.enum(['DONE', 'SKIPPED', 'CURRENT', 'UPCOMING']), optional: z.boolean().default(false),
  })).max(40).optional(),
});

const ComparisonBlockSchema = z.object({
  type: z.literal('COMPARISON'), id: z.string(), title: z.string(), description: z.string().nullable().optional(),
  options: z.array(z.object({
    id: z.string(),
    label: z.string(),
    summary: z.string().nullable().optional(),
    // Badges are server-declared decisions, never labels inferred by the
    // renderer. The policy code makes the governing rule inspectable while
    // basis provides the homeowner-facing explanation required by IW-PRES-006.
    badge: ComparisonBadgeSchema.nullable().optional(),
    // IW-PRES-016 (FRD v1.72): an option may lead on several declared things ("Lowest price", "Soonest start").
    // `badge` stays for existing producers; a renderer shows `badges` when present.
    badges: z.array(ComparisonBadgeSchema).max(3).optional(),
    // IW-PRES-016 (FRD v1.76): the recorded price as a number, so a renderer can draw a relative bar without parsing
    // display text. Bars are drawn only when every option declares one in the same currency.
    amount: z.object({ value: z.number().finite().min(0), currency: z.string().trim().regex(/^[A-Z]{3}$/) }).nullable().optional(),
    // `leading` is server-declared (it follows a declared badge policy); the table view marks it, never infers it.
    attributes: z.array(z.object({ label: z.string(), value: z.string(), tone: z.enum(['DEFAULT', 'POSITIVE', 'CAUTION', 'CRITICAL']).default('DEFAULT'), leading: z.boolean().optional() })).max(12),
    actions: z.array(AskActionSchema).max(2).default([]),
  })).min(2).max(4),
  actions: z.array(AskActionSchema).max(3).default([]),
});

const DecisionTraceBlockSchema = z.object({
  type: z.literal('DECISION_TRACE'), id: z.string(), title: z.string(),
  steps: z.array(z.object({ label: z.string(), detail: z.string(), outcome: z.string().nullable().optional() })).min(1).max(12),
});

// Ask Intelligence FRD §21.4. Renders a durable DecisionThread without
// relying on raw conversation history. lifecycleStatus and contextStatus are
// independent (FRD §10.2/§10.3) and both surfaced distinctly, never
// collapsed into one status string.
const DecisionProgressBlockSchema = z.object({
  type: z.literal('DECISION_PROGRESS'), id: z.string(), title: z.string(),
  decisionThreadId: z.string(),
  lifecycleStatus: z.enum(['OPEN', 'GATHERING_CONTEXT', 'READY_TO_COMPARE', 'RECOMMENDATION_AVAILABLE', 'ACTION_IN_PROGRESS', 'DECIDED', 'COMPLETED', 'ABANDONED', 'ARCHIVED']),
  contextStatus: z.enum(['CURRENT', 'STALE', 'CONFLICTED']),
  verdict: z.string().nullable(),
  reasonCodes: z.array(z.string()).max(12),
  limitationCodes: z.array(z.string()).max(12),
  contextIssueCodes: z.array(z.string()).max(12),
  confidenceLabel: z.enum(['HIGH', 'MEDIUM', 'LOW']).nullable(),
  generatedAt: z.string().nullable(),
  actions: z.array(AskActionSchema).max(4).default([]),
});

// Ask Intelligence FRD §21.3. Compares a registered baseline against one
// Scenario version (FRD §13); never mutates the thread's current snapshot.
const ScenarioComparisonBlockSchema = z.object({
  type: z.literal('SCENARIO_COMPARISON'), id: z.string(), title: z.string(),
  decisionThreadId: z.string(), scenarioId: z.string(),
  baseline: z.object({
    label: z.string(), verdict: z.string(),
    reasonCodes: z.array(z.string()).max(12), limitationCodes: z.array(z.string()).max(12),
  }),
  scenario: z.object({
    label: z.string(), verdict: z.string(),
    reasonCodes: z.array(z.string()).max(12), limitationCodes: z.array(z.string()).max(12),
    assumptions: z.array(z.object({ label: z.string(), value: z.string() })).max(8),
  }),
  comparisonDirection: z.enum(['SCENARIO_FAVORS_REPLACE', 'SCENARIO_FAVORS_REPAIR', 'NO_CHANGE']),
  actions: z.array(AskActionSchema).max(3).default([]),
});

// Ask Intelligence FRD §11.4. Rendered whenever a confirmed, active
// preference materially affected a recommendation; privacy-appropriate
// summary copy only, never the raw stored value. "Change"/"forget" controls
// are surfaced as suggested follow-up messages (see askOrchestrator.service.ts),
// not action hrefs -- AskAction is link-only and these are commands, not
// navigation.
const PreferenceReferenceBlockSchema = z.object({
  type: z.literal('PREFERENCE_REFERENCE'), id: z.string(), title: z.string(),
  preferenceKey: z.string(),
  summary: z.string(),
  visibility: z.enum(['PRIVATE', 'OWNER_ONLY', 'HOUSEHOLD_SUMMARY', 'HOUSEHOLD_DETAIL']),
  confirmedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  withoutPreferenceQuestion: z.string().trim().min(1).max(300).optional(),
});

// Ask Intelligence FRD §14.2. Rendered only from recorded trigger, evidence,
// timing, and confidence codes -- never generated as a post-hoc rationale.
const WhyNowBlockSchema = z.object({
  type: z.literal('WHY_NOW'), id: z.string(), title: z.string(),
  triggerCodes: z.array(z.string()).max(12),
  evidenceCodes: z.array(z.string()).max(12),
  timingNote: z.string().nullable(),
  confidenceLabel: z.enum(['HIGH', 'MEDIUM', 'LOW']).nullable(),
});

// Ask Intelligence FRD §14.3. Compares two compatible snapshots; a changed
// engine/contract version with no changed homeowner fact must be disclosed
// as a system-method change, distinct from a material verdict change.
const RecommendationChangeBlockSchema = z.object({
  type: z.literal('RECOMMENDATION_CHANGE'), id: z.string(), title: z.string(),
  decisionThreadId: z.string(),
  previousVerdict: z.string(), currentVerdict: z.string(),
  category: z.enum(['MATERIAL', 'CONFIDENCE_ONLY', 'SYSTEM_METHOD_ONLY', 'UNCHANGED']),
  changedFactors: z.array(z.string()).max(12),
  changedAt: z.string(),
});

// Ask Intelligence FRD §16.4. Rendered from PropertyChange rows (the
// existing HomeChangeView read projection, see decisionPlatformChangeEmitter.ts
// and propertyChange.service.ts) -- never a copied source value, since
// PropertyChange itself stores none. "Previous/current semantic state" is
// disclosed via changeType + a server-built summary rather than a literal
// value diff.
const ChangeSummaryBlockSchema = z.object({
  type: z.literal('CHANGE_SUMMARY'), id: z.string(), title: z.string(),
  source: z.string(),
  changeType: z.enum([
    'SOURCE_RECORD_CREATED', 'SOURCE_RECORD_REVISED', 'SOURCE_LIFECYCLE_CHANGED',
    'PROPERTY_FACT_CHANGED', 'ACTION_STATE_CHANGED', 'OUTCOME_CONFIRMED', 'SOURCE_HEALTH_CHANGED', 'DOCUMENT_PROMOTED',
  ]),
  summary: z.string(),
  effectiveAt: z.string().nullable(),
  detectedAt: z.string(),
  materiality: z.enum(['INFORMATIONAL', 'MEANINGFUL', 'IMPORTANT', 'URGENT']),
  materialityReasonCodes: z.array(z.string()).max(12),
  whyItMatters: z.string().trim().min(1).max(400),
  dateLabel: z.enum(['Changed', 'Due', 'Recorded']),
  confidence: z.number().min(0).max(1).nullable(),
  linkedAction: z.object({ label: z.string(), href: z.string() }).nullable(),
  reviewAction: AskActionSchema.nullable(),
  actions: z.array(AskActionSchema).max(1).default([]),
});

// Ask Intelligence FRD §17/§21.2, Phase 9B. Renders the versioned,
// channel-specific ranked view of the existing governed Home Actions feed
// (see priorityListPolicy.ts) -- never a second ranking, just an
// explainable annotation of the same feed homeActionsResult() already
// queries. No internal numeric score is exposed, only the comparative
// reason codes and consumer category FRD §17.3 requires; `truncated` is a
// list-level flag, not per item, per §21.2's bullet list.
const PriorityListItemSchema = z.object({
  homeActionId: z.string(),
  title: z.string(),
  consumerPriority: z.enum(['DO_NOW', 'PLAN_SOON', 'WATCH', 'OPTIONAL', 'NO_ACTION']),
  // The feed bucket (the same one the filter counts use), so a row's badge and the chips never disagree.
  rawPriority: z.enum(['NOW', 'SOON', 'PLAN', 'CONSIDER']).optional(),
  comparativeReasonCodes: z.array(z.string()).max(8),
  // Governed homeowner copy from the canonical Home Action presentation.
  // Comparative reason codes remain available for ranking audit, but the
  // calm UI must not translate those internal comparisons into user copy.
  whyThisAppeared: z.string().trim().min(1).max(500).nullable().default(null),
  confidenceLabel: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  deadlineAt: z.string().nullable(),
  dependencyRefs: z.array(z.string()).max(10).default([]),
  cta: AskActionSchema.nullable(),
  inlineLaunch: z.object({
    interactionType: z.literal('CONVERSATION_CONTINUE'),
    operationId: z.literal('HOME_ACTIONS'),
    message: z.string().trim().min(1).max(300),
    label: z.string().trim().min(1).max(80).default('Review details'),
  }).nullable().default(null),
  presentation: z.object({
    kind: z.enum(['WEATHER', 'SEASONAL', 'GENERIC']),
    tone: z.enum(['EMERGENCY', 'TIME_BOUND', 'MAINTENANCE', 'PLANNING', 'NEUTRAL']).default('NEUTRAL'),
    variant: z.enum(['ASSET_LIFECYCLE', 'SEASONAL_CHECKLIST', 'WEATHER_ALERT', 'ENVIRONMENT_PREPARATION', 'COVERAGE_REVIEW', 'FINANCIAL_EXPOSURE', 'SALE_PREPARATION', 'HOME_FACT_REVIEW', 'HEALTH_FACTOR_REVIEW', 'ACCEPTED_WORK', 'GENERIC_ACTION']),
    eyebrow: z.string().trim().min(1).max(80).nullable(),
    summary: z.string().trim().min(1).max(320),
    whyItMatters: z.string().trim().min(1).max(1200),
    recommendedAction: z.string().trim().min(1).max(1200),
    expectedOutcome: z.string().trim().min(1).max(1200),
    detailLabel: z.string().trim().min(1).max(80),
    timing: z.object({
      windowStart: z.string().datetime().nullable(),
      windowEnd: z.string().datetime().nullable(),
      rationale: z.string().trim().min(1).max(500),
    }),
    keyFacts: z.array(z.object({ label: z.string().trim().min(1).max(80), value: z.string().trim().min(1).max(240) })).max(8),
    source: z.object({
      label: z.string().trim().min(1).max(240),
      observedAt: z.string().datetime().nullable(),
      freshness: z.string().trim().min(1).max(40),
    }).nullable(),
    controls: z.array(z.object({
      command: z.enum(['ACKNOWLEDGE', 'DEFER', 'SNOOZE']),
      label: z.string().trim().min(1).max(80),
    })).max(2),
  }).nullable().default(null),
  // The open maintenance task this action is, when the person may mark it done here (FRD v1.662). It is completed as that task.
  doneTaskId: z.string().max(160).nullable().optional(),
  watchState: z.string().nullable(),
  suppressed: z.boolean(),
  completed: z.boolean(),
  unavailable: z.boolean(),
  stale: z.boolean(),
});

/** Every action the list counts is in it (FRD v1.669): the client shows a few first and the rest behind "Show more". */
export const PRIORITY_LIST_MAX_ITEMS = 50;
const PriorityListBlockSchema = z.object({
  type: z.literal('PRIORITY_LIST'), id: z.string(), title: z.string(),
  propertyId: z.string(),
  rankingPolicyVersion: z.string(),
  generatedAt: z.string(),
  sourceFreshnessAt: z.string().nullable(),
  items: z.array(PriorityListItemSchema).max(PRIORITY_LIST_MAX_ITEMS),
  truncated: z.boolean(),
  // Server-declared timing filters with true full-feed counts (FRD v1.395); each message is a normal Home Actions query.
  filters: z.array(z.object({
    id: z.string(), label: z.string().max(40), count: z.number().int().min(0),
    message: z.string().trim().min(1).max(300), active: z.boolean(),
  })).max(5).optional(),
});

// Ask Intelligence FRD §19.1/§21.5, Phase 10A. One entry per recorded
// RecommendationAttribution + its OutcomeObservation. `comparable` is false
// (and cost/timing labels are omitted) whenever units, inclusions, time
// basis, or attribution are not comparable -- per §21.5, the block must not
// show a predicted-vs-observed delta in that case. Correction/dispute/unlink
// controls are surfaced as suggested follow-up messages (see
// askOrchestrator.service.ts), not action hrefs, matching
// PREFERENCE_REFERENCE's "change"/"forget" convention -- these are commands,
// not navigation.
const OutcomeSummaryEntrySchema = z.object({
  outcomeObservationId: z.string(),
  recommendationSnapshotId: z.string(),
  observedType: z.string(),
  occurredAt: z.string(),
  verificationStatus: z.enum(['REPORTED', 'CORROBORATED', 'VERIFIED', 'REJECTED', 'SUPERSEDED']),
  sourceLabel: z.string(),
  relationshipType: z.enum(['SELECTED_OPTION', 'ACTION_STARTED', 'ACTION_COMPLETED', 'COST_OBSERVED', 'TIMING_OBSERVED', 'RESULT_OBSERVED']),
  attributionConfidence: z.number().min(0).max(1).nullable(),
  reviewStatus: z.enum(['PENDING', 'CONFIRMED', 'DISPUTED', 'REJECTED']),
  comparable: z.boolean(),
  observedCostLabel: z.string().nullable(),
  predictedCostLabel: z.string().nullable(),
  note: z.string().nullable(),
});

const OutcomeSummaryBlockSchema = z.object({
  type: z.literal('OUTCOME_SUMMARY'), id: z.string(), title: z.string(),
  decisionThreadId: z.string(),
  entries: z.array(OutcomeSummaryEntrySchema).max(20),
  // FRD §21.5's required limitation: "deviation or a different homeowner
  // choice does not by itself prove that the recommendation was incorrect."
  limitation: z.string(),
});

const AssumptionsBlockSchema = z.object({ type: z.literal('ASSUMPTIONS'), id: z.string(), title: z.string(), items: z.array(z.string()).min(1).max(20) });
const LimitationBlockSchema = z.object({ type: z.literal('LIMITATION'), id: z.string(), title: z.string(), body: z.string(), severity: z.enum(['INFO', 'CAUTION']) });
const EmptyStateBlockSchema = z.object({ type: z.literal('EMPTY_STATE'), id: z.string(), title: z.string(), body: z.string(), actions: z.array(AskActionSchema).max(3).default([]) });
const ErrorStateBlockSchema = z.object({ type: z.literal('ERROR_STATE'), id: z.string(), title: z.string(), body: z.string(), retryable: z.boolean(), actions: z.array(AskActionSchema).max(3).default([]) });

const EnvironmentSectionStatusSchema = z.enum(['ok', 'unavailable']);

const EnvironmentReportBlockSchema = z.object({
  type: z.literal('ENVIRONMENT_REPORT'),
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  generatedAt: z.string(),
  property: z.object({
    name: z.string().nullable().optional(),
    address: z.string(),
    city: z.string(),
    state: z.string(),
    zipCode: z.string(),
  }),
  location: z.object({
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    countyFips: z.string().nullable(),
    zipCode: z.string().nullable(),
  }),
  conditionSourcesComplete: z.boolean(),
  insights: z.array(z.object({
    id: z.string(),
    category: z.enum(['rain', 'snow', 'freeze', 'heat', 'storm', 'air_quality', 'drought']),
    severity: z.enum(['info', 'watch', 'action']),
    title: z.string(),
    summary: z.string(),
    homeImplication: z.string(),
    timeframe: z.string(),
    effectiveFrom: z.string(),
    effectiveTo: z.string(),
    affectedSystems: z.array(z.string()).max(12),
    recommendedActions: z.array(z.string()).max(12),
    source: z.string(),
    relatedIncidentId: z.string().nullable().optional(),
    isOfficialAlert: z.boolean().optional(),
    entityType: z.string().nullable().optional(),
    entityId: z.string().nullable().optional(),
    actions: z.array(GroupedListItemActionSchema).max(4).default([]),
  })).max(20).default([]),
  preparations: z.array(z.object({
    id: z.string(),
    insightId: z.string(),
    title: z.string(),
    summary: z.string(),
    timeframe: z.string(),
    status: z.string(),
    progress: z.object({
      completed: z.number().int().min(0),
      skipped: z.number().int().min(0),
      resolved: z.number().int().min(0),
      total: z.number().int().min(0),
    }),
    items: z.array(z.object({
      id: z.string(),
      entityId: z.string(),
      entityType: z.string(),
      label: z.string(),
      status: z.enum(['CREATED', 'COMPLETED', 'CANCELED']),
      sortOrder: z.number().int(),
      actions: z.array(GroupedListItemActionSchema).max(4).default([]),
    })).max(30),
  })).max(10).default([]),
  questions: z.array(z.object({
    id: z.string(),
    insightId: z.string(),
    field: z.string(),
    prompt: z.string(),
    reason: z.string(),
    entityType: z.string().nullable().optional(),
    entityId: z.string().nullable().optional(),
    actions: z.array(GroupedListItemActionSchema).max(4).default([]),
  })).max(15).default([]),
  plantAdvisorModules: z.array(z.object({
    id: z.string(),
    trigger: z.enum(['heat', 'freeze', 'low_humidity', 'storm', 'air_quality']),
    relatedInsightId: z.string().nullable(),
    title: z.string(),
    summary: z.string(),
    contextLevel: z.enum(['added_plants', 'saved_recommendations', 'room_profiles', 'setup']),
    plantNames: z.array(z.string()).max(20),
    roomNames: z.array(z.string()).max(20),
    actions: z.array(GroupedListItemActionSchema).max(4).default([]),
  })).max(10).default([]),
  longTermHazardContext: z.object({
    state: z.string(),
    checkedThrough: z.string().nullable(),
    emptyState: z.string().nullable(),
    hazards: z.array(z.object({
      propertyMatchId: z.string(),
      hazardType: z.string(),
      hazardLabel: z.string(),
      title: z.string(),
      factualSummary: z.string().nullable(),
      lifecycleStatus: z.string(),
      precision: z.string().nullable().optional(),
      distanceMiles: z.number().nullable().optional(),
      provider: z.string().nullable().optional(),
    })).max(20).default([]),
    actions: z.array(GroupedListItemActionSchema).max(4).default([]),
  }).nullable().optional(),
  sections: z.object({
    weather: z.object({
      status: EnvironmentSectionStatusSchema,
      reason: z.string().optional(),
      fetchedAt: z.string().optional(),
      data: z.object({
        current: z.object({
          temperatureF: z.number(),
          apparentTemperatureF: z.number(),
          humidityPercent: z.number(),
          windSpeedMph: z.number(),
          precipitationIn: z.number(),
          weatherCode: z.number(),
          isDay: z.boolean().optional(),
          observedAt: z.string(),
        }),
        hourly: z.array(z.object({
          time: z.string(),
          temperatureF: z.number(),
          precipitationProbabilityPercent: z.number(),
          weatherCode: z.number(),
        })).max(60).default([]),
        tenDayForecast: z.array(z.object({
          date: z.string(),
          tempMaxF: z.number(),
          tempMinF: z.number(),
          precipitationSumIn: z.number(),
          weatherCode: z.number(),
        })).max(14).default([]),
        thirtyDayHistory: z.array(z.object({
          date: z.string(),
          tempMaxF: z.number(),
          tempMinF: z.number(),
          precipitationSumIn: z.number(),
        })).max(40).default([]),
      }).optional(),
    }),
    airQuality: z.object({
      status: EnvironmentSectionStatusSchema,
      reason: z.string().optional(),
      fetchedAt: z.string().optional(),
      data: z.object({
        current: z.object({
          aqi: z.number(),
          pm2_5: z.number(),
          pm10: z.number(),
          observedAt: z.string(),
        }),
        history: z.array(z.object({
          date: z.string(),
          avgAqi: z.number(),
          avgPm2_5: z.number(),
        })).max(40).default([]),
      }).optional(),
    }),
    drought: z.object({
      status: EnvironmentSectionStatusSchema,
      reason: z.string().optional(),
      fetchedAt: z.string().optional(),
      data: z.object({
        current: z.object({
          date: z.string(),
          dominantCategory: z.enum(['None', 'D0', 'D1', 'D2', 'D3', 'D4']),
          percentArea: z.record(z.string(), z.number()),
        }).nullable(),
        history: z.array(z.object({
          date: z.string(),
          dominantCategory: z.enum(['None', 'D0', 'D1', 'D2', 'D3', 'D4']),
          percentArea: z.record(z.string(), z.number()),
        })).max(20).default([]),
      }).optional(),
    }),
    floodElevation: z.object({
      status: EnvironmentSectionStatusSchema,
      reason: z.string().optional(),
      fetchedAt: z.string().optional(),
      data: z.object({
        femaFloodZone: z.string().nullable(),
        femaZoneSubtype: z.string().nullable(),
        elevationFeet: z.number().nullable(),
      }).optional(),
    }),
    radon: z.object({
      status: EnvironmentSectionStatusSchema,
      reason: z.string().optional(),
      fetchedAt: z.string().optional(),
      data: z.object({
        zone: z.union([z.literal(1), z.literal(2), z.literal(3)]),
        zoneDescription: z.string(),
        countyName: z.string().nullable(),
        stateName: z.string().nullable(),
      }).optional(),
    }),
    hazards: z.object({
      status: EnvironmentSectionStatusSchema,
      reason: z.string().optional(),
      fetchedAt: z.string().optional(),
      data: z.object({
        facilities: z.array(z.object({
          registryId: z.string(),
          name: z.string(),
          address: z.string(),
          programs: z.array(z.string()).max(12),
          complianceStatus: z.string().nullable(),
          significantNoncompliance: z.boolean(),
          inspectionCount: z.number(),
          lastInspectionDate: z.string().nullable(),
          penaltyCount: z.number(),
          latitude: z.number().nullable(),
          longitude: z.number().nullable(),
          distanceMiles: z.number().nullable(),
        })).max(30).default([]),
        totalFacilitiesInRadius: z.number(),
        totalPenaltiesInRadius: z.string().nullable(),
        searchRadiusMiles: z.number(),
      }).optional(),
    }),
    climate: z.object({
      status: EnvironmentSectionStatusSchema,
      reason: z.string().optional(),
      fetchedAt: z.string().optional(),
      data: z.object({
        normals: z.object({
          status: EnvironmentSectionStatusSchema,
          reason: z.string().optional(),
          fetchedAt: z.string().optional(),
          data: z.object({
            stationId: z.string(),
            stationName: z.string(),
            monthly: z.array(z.object({
              month: z.number(),
              avgTempF: z.number().nullable(),
              avgHighF: z.number().nullable(),
              avgLowF: z.number().nullable(),
            })).max(12).default([]),
            annualHeatingDegreeDays: z.number().nullable(),
            annualCoolingDegreeDays: z.number().nullable(),
          }).optional(),
        }),
        hardinessZone: z.object({
          status: EnvironmentSectionStatusSchema,
          reason: z.string().optional(),
          fetchedAt: z.string().optional(),
          data: z.object({
            zone: z.string(),
            temperatureRangeF: z.string(),
          }).optional(),
        }),
      }).optional(),
    }),
  }),
  actions: z.array(AskActionSchema).max(6).default([]),
});

export const AskPresentationBlockSchema = z.discriminatedUnion('type', [
  SummaryBlockSchema,
  TaskGuideBlockSchema,
  ProactiveInsightBlockSchema,
  GroupedListBlockSchema,
  TableBlockSchema,
  CapabilityListBlockSchema,
  EvidenceBlockSchema,
  BoundaryBlockSchema,
  MonitorBlockSchema,
  WorkflowProgressBlockSchema,
  OutputArtifactsBlockSchema,
  RelatedRecordsBlockSchema,
  MetricRowBlockSchema,
  TimelineBlockSchema,
  ComparisonBlockSchema,
  DecisionTraceBlockSchema,
  DecisionProgressBlockSchema,
  ScenarioComparisonBlockSchema,
  PreferenceReferenceBlockSchema,
  WhyNowBlockSchema,
  RecommendationChangeBlockSchema,
  ChangeSummaryBlockSchema,
  PriorityListBlockSchema,
  OutcomeSummaryBlockSchema,
  AssumptionsBlockSchema,
  LimitationBlockSchema,
  EmptyStateBlockSchema,
  ErrorStateBlockSchema,
  LifespanBlockSchema,
  ProgressBlockSchema,
  TrendChartBlockSchema,
  InsightBoardBlockSchema,
  EnvironmentReportBlockSchema,
]);

// ASK_COZY_INTERACTION_MODEL_UI_FRD §8 (CONF-002/CONF-003): a declared,
// typed field the homeowner may change before confirming, distinct from
// `fields` (read-only display). Deliberately just DATE for now -- the only
// case maintenance v1 needs (rescheduling) -- rather than building a
// generic form-field type system speculatively; extend this enum when a
// second editable-field case is actually implemented.
const AskConfirmationEditableFieldSchema = z.object({
  key: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(160),
  // DATE (YYYY-MM-DD), single-line TEXT, multi-line TEXTAREA, SELECT (one of
  // `options`) and MONEY (dollars, up to two decimals). The value is always a
  // string; each operation's own edit handler owns the field-specific validation.
  type: z.enum(['DATE', 'TEXT', 'TEXTAREA', 'SELECT', 'MONEY']),
  value: z.string().max(2000),
  // An optional field may stay empty and the confirmation can still be sent; every other editable field needs a value.
  optional: z.boolean().optional(),
  options: z.array(z.object({ label: z.string().trim().min(1).max(80), value: z.string().trim().min(1).max(80) })).max(12).optional(),
});

export const AskConfirmationSchema = z.object({
  confirmationId: z.string(),
  version: z.number().int().positive(),
  title: z.string(),
  description: z.string(),
  fields: z.array(z.object({ label: z.string(), value: z.string() })).max(ASK_REVIEW_ROWS_MAX),
  editableFields: z.array(AskConfirmationEditableFieldSchema).max(3).default([]),
  confirmLabel: z.string(),
  consentText: z.string(),
  expiresAt: z.string().datetime(),
});

export const SubmitAskConfirmationSchema = z.object({
  confirmationVersion: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(128),
  consentConfirmed: z.literal(true),
}).strict();

// ASK_COZY_INTERACTION_MODEL_UI_FRD CONF-003: editing invalidates the
// version being edited and returns a newly validated proposal -- it never
// applies a write itself, so unlike SubmitAskConfirmationSchema it carries
// no consent/idempotency key. `confirmationVersion` must match the
// confirmation currently open, exactly like confirming does.
export const EditAskConfirmationSchema = z.object({
  confirmationVersion: z.number().int().positive(),
  edits: z.record(z.string().trim().min(1).max(60), z.string().trim().min(1).max(2000)).refine(
    (value) => Object.keys(value).length > 0 && Object.keys(value).length <= 3,
    { message: 'Provide at least one edited field.' },
  ),
}).strict();

// Home Intelligence Functional Completeness FRD Phase 7 (HI-FBK-003):
// optional elaboration on why the rating was given, drawn from the one
// platform-wide reason-code vocabulary. Bounded to 3 — this is a quick
// reason chip selection, not a free-form list.
const FeedbackReasonCodesSchema = z.array(z.enum(FEEDBACK_REASON_CODES)).max(3).optional();

export const SubmitAskFeedbackSchema = z.object({
  rating: z.enum(['UP', 'DOWN']),
  comment: z.string().trim().max(1000).optional(),
  reasonCodes: FeedbackReasonCodesSchema,
}).strict();

// Ask Intelligence FRD §22.1/Phase 9B "usefulness feedback" deliverable.
// Per-item feedback on a single PRIORITY_LIST entry (FRD §21.2), distinct
// from SubmitAskFeedbackSchema's whole-execution UP/DOWN rating.
export const SubmitHomeActionUsefulnessFeedbackSchema = z.object({
  rating: z.enum(['USEFUL', 'NOT_USEFUL']),
  comment: z.string().trim().max(1000).optional(),
  reasonCodes: FeedbackReasonCodesSchema,
}).strict();

export const RequestAskCorrectionSchema = z.object({
  kind: z.enum(['HOME_RECORD', 'RETRY_RESPONSE', 'INTENT', 'ENTITY']),
}).strict();

export const ContinueAskExecutionSchema = z.object({
  surface: z.enum(['ASK_PAGE', 'GLOBAL_LAUNCHER']),
}).strict();

// BICC-CTX-006: "regenerate" asks the same question again as a NEW attempt linked to the original. Both results are kept; nothing is overwritten.
export const RegenerateAskExecutionSchema = z.object({
  clientRequestId: z.string().trim().min(1).max(160),
}).strict();
export type RegenerateAskExecution = z.infer<typeof RegenerateAskExecutionSchema>;

export const RetryAskExecutionSchema = z.object({
  clientRequestId: z.string().trim().min(1).max(160),
}).strict();

export const ResolveAskExecutionPropertySchema = z.object({
  propertyId: z.string().trim().min(1).max(160),
}).strict();

export const AskClarificationSchema = z.object({
  version: z.number().int().positive(),
  question: z.string().trim().min(1).max(500),
  options: z.array(z.object({
    operationId: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(160),
    // Names the option when pressed. Two options may run the same operation with different typed payloads (the payload stays on the server: the client sends only this
    // id, and the server looks the payload up), so the operation id alone does not identify a button.
    optionId: z.string().trim().min(1).max(80).optional(),
  })).max(3),
  allowFreeText: z.boolean(),
  expiresAt: z.string().datetime(),
});

export const SubmitAskClarificationSchema = z.object({
  clarificationVersion: z.number().int().positive(),
  idempotencyKey: z.string().trim().min(8).max(128),
  operationId: z.string().trim().min(1).max(120).optional(),
  optionId: z.string().trim().min(1).max(80).optional(),
  answer: z.string().trim().min(1).max(1000).optional(),
}).strict().refine((value) => Boolean(value.operationId || value.optionId || value.answer), {
  message: 'Choose an option or add a clarification.',
});

export const AskCaptureRequestSchema = z.object({
  requirementId: z.string(),
  captureKey: z.string(),
  classification: z.enum([
    'REQUIRED_APPLICABILITY',
    'REQUIRED_SAFETY',
    'REQUIRED_CALCULATION',
    'ENHANCEMENT_ACCURACY',
    'SCENARIO_INPUT',
    'PREFERENCE_INPUT',
    'WORKFLOW_INPUT',
  ]),
  state: z.enum(['KNOWN', 'UNKNOWN', 'CONFLICTED', 'STALE']),
  title: z.string(),
  question: z.string(),
  helpText: z.string().nullable(),
  // The recorded thing this form is about, for a client that shows it above the fields. `title` still names it.
  about: z.object({ name: z.string(), detail: z.string().optional(), /** Set when the form has a live result for this item. */ itemId: z.string().optional() }).optional(),
  inputSchema: z.unknown(),
  currentAnswer: z.unknown().optional(),
  allowNotSure: z.boolean(),
  sensitivity: z.enum(['STANDARD', 'FINANCIAL', 'SECURITY']),
  // What sending the form does: nothing is kept (a what-if), a review comes before saving, or it is saved at once. A client asks for
  // consent on a FINANCIAL form unless it is one of the first two, so every FINANCIAL form says it.
  saves: z.enum(['NOTHING', 'AFTER_REVIEW', 'NOW']).optional(),
  destinationLabel: z.string().nullable().default(null),
  fallbackHref: z.string().startsWith('/').nullable().optional(),
  confirmationText: z.string().nullable().default(null),
  expectedContextVersion: z.string(),
  // Some bounded, item-scoped workflows are clearer as one form even when
  // Calm Answers normally asks GROUP fields conversationally one at a time.
  presentation: z.enum(['CONVERSATIONAL', 'FORM']).optional(),
  // The homeowner may skip this question for now (Property Summary per-area capture). Skipping writes nothing.
  skippable: z.boolean().optional(),
  // Present when the form edits one existing record (shared RecordEditor, FRD v1.385): the client renders sections, dirty
  // state and a changes-only save from this instead of the generic GROUP form. `inputSchema` stays an honest fallback.
  editor: z.object({
    recordLabel: z.string(),
    // 'add' starts from an empty record (Continue stays disabled with a reason until the required fields are valid); the default is edit.
    mode: z.enum(['add', 'edit']).optional(), saveLabel: z.string().optional(),
    sections: z.array(z.object({ id: z.string(), title: z.string(), collapsed: z.boolean().optional() })),
    fields: z.array(z.object({
      key: z.string(), label: z.string(), shortLabel: z.string().optional(), kind: z.enum(['TEXT', 'TEXTAREA', 'SELECT', 'DATE', 'MONEY', 'APPROX_DATE']), section: z.string(), required: z.boolean(),
      maxLength: z.number().optional(), options: z.array(z.object({ label: z.string(), value: z.string(), notFor: z.object({ field: z.string(), values: z.array(z.string()), why: z.string() }).optional(), fills: z.object({ field: z.string(), value: z.string() }).optional() })).optional(), helpText: z.string().optional(), placeholder: z.string().optional(), inputType: z.enum(['email', 'tel']).optional(), pastDateNote: z.string().optional(), emptyLabel: z.string().optional(), disabledReason: z.string().optional(), visibleWhen: z.object({ field: z.string(), in: z.array(z.string()) }).optional(), requiredWith: z.object({ field: z.string(), message: z.string() }).optional(),
    })),
    original: z.record(z.string(), z.string()),
    // Per-field problems from the last submit (field-level and cross-field), shown on the field and as a summary.
    errors: z.record(z.string(), z.string()).optional(),
  }).optional(),
});

export const SubmitAskCaptureRequestSchema = z.object({
  requirementId: z.string().trim().min(1).max(100),
  captureKey: z.string().trim().min(1).max(100),
  expectedContextVersion: z.string().trim().min(1).max(128),
  idempotencyKey: z.string().trim().min(8).max(128),
  answer: z.record(z.string(), z.unknown()),
  sensitiveDataConfirmed: z.boolean().optional(),
}).strict();

export const RecordAskCaptureEventSchema = z.object({
  requirementId: z.string().trim().min(1).max(100),
  captureKey: z.string().trim().min(1).max(100),
  event: z.enum(['DISMISSED', 'FULL_FORM_OPENED']),
}).strict();

// ASK_COZY_SUGGESTED_NEXT_ACTIONS_IMPLEMENTATION_PLAN §4 (Phase 1). The compact, server-authored follow-up contract.
// `operationId` and `outcomeKey` are validated structurally here; membership in ASK_OPERATION_DEFINITIONS and the
// operation's own outcome-key registry is enforced by services/ask/suggestedActions (this module deliberately does not
// import from the services layer, same as GroupedListItemActionSchema above). NAVIGATE and FILTER_RESULT controls are
// not Suggested Next Actions (plan §4); they keep their existing link/result-control contracts.
export const SUGGESTED_NEXT_ACTION_INTERACTION_TYPES = ['CONVERSATION_CONTINUE', 'MUTATE_RECORD', 'START_WORKFLOW'] as const;
export const SUGGESTED_NEXT_ACTION_SOURCES = [
  'OPERATION_RESULT', 'ENTITY_ACTION', 'MISSING_DETAIL', 'PENDING_WORK', 'SKILL_HANDOFF', 'CAPABILITY_RECOMMENDATION',
  'ACTIVE_GOAL', 'PLATFORM_STATE',
] as const;
export const SUGGESTED_NEXT_ACTION_TIERS = ['CONTINUE', 'RECORD_ACTION', 'RELATED', 'DISCOVERY'] as const;
export const SUGGESTED_NEXT_ACTIONS_MAX = 4;
export const SUGGESTED_NEXT_ACTION_ID_PATTERN = /^v[0-9]{1,3}\.[A-Za-z0-9_-]{16,64}$/;
const SUGGESTED_NEXT_ACTION_TOKEN_PATTERN = /^[A-Z][A-Z0-9_]{2,79}$/;

export const SuggestedNextActionsStatusSchema = z.object({
  state: z.enum(['READY', 'EXEMPT', 'DEGRADED']),
  shownCount: z.number().int().min(0).max(SUGGESTED_NEXT_ACTIONS_MAX),
  expectedCount: z.number().int().min(0).max(SUGGESTED_NEXT_ACTIONS_MAX),
  reasonCodes: z.array(z.string().regex(SUGGESTED_NEXT_ACTION_TOKEN_PATTERN)).max(8),
}).strict();

export const SuggestedNextActionSchema = z.object({
  id: z.string().regex(SUGGESTED_NEXT_ACTION_ID_PATTERN),
  outcomeKey: z.string().regex(SUGGESTED_NEXT_ACTION_TOKEN_PATTERN),
  label: z.string().trim().min(1).max(80),
  message: z.string().trim().min(1).max(300),
  operationId: z.string().trim().min(1).max(120),
  interactionType: z.enum(SUGGESTED_NEXT_ACTION_INTERACTION_TYPES),
  entityContext: z.object({
    propertyId: z.string().trim().min(1).max(160).nullable(),
    entityType: z.string().trim().min(1).max(120).nullable(),
    entityId: z.string().trim().min(1).max(160).nullable(),
    contextVersion: z.string().trim().min(1).max(160).nullable(),
  }),
  eligibility: z.object({
    // UNAVAILABLE candidates are never an ordinary follow-up chip (plan §4), so they cannot appear in a response.
    state: z.enum(['ELIGIBLE', 'NEEDS_CONTEXT']),
    reasonCodes: z.array(z.string().regex(SUGGESTED_NEXT_ACTION_TOKEN_PATTERN)).max(8),
    missingFactKeys: z.array(z.string().regex(SUGGESTED_NEXT_ACTION_TOKEN_PATTERN)).max(8),
  }),
  provenance: z.object({
    source: z.enum(SUGGESTED_NEXT_ACTION_SOURCES),
    sourceOperationId: z.string().trim().min(1).max(120).nullable(),
    sourceExecutionId: z.string().trim().min(1).max(160).nullable(),
    reasonCodes: z.array(z.string().regex(SUGGESTED_NEXT_ACTION_TOKEN_PATTERN)).max(8),
  }),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  priority: z.object({
    tier: z.enum(SUGGESTED_NEXT_ACTION_TIERS),
    score: z.number().int().min(0).max(100000),
  }),
}).superRefine((action, ctx) => {
  if (Date.parse(action.expiresAt) < Date.parse(action.createdAt)) {
    ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt must not precede createdAt' });
  }
  if (action.eligibility.state === 'NEEDS_CONTEXT' && action.eligibility.missingFactKeys.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['eligibility', 'missingFactKeys'], message: 'NEEDS_CONTEXT requires at least one missing fact key' });
  }
  if (action.eligibility.state === 'ELIGIBLE' && action.eligibility.missingFactKeys.length > 0) {
    ctx.addIssue({ code: 'custom', path: ['eligibility', 'missingFactKeys'], message: 'ELIGIBLE actions cannot advertise missing facts' });
  }
});
export type SuggestedNextAction = z.infer<typeof SuggestedNextActionSchema>;

// Plan §4.1: the client proves an app-authored selection by naming the offered action and the execution that offered it. It never
// supplies the operation or entity; the server resolves those from the stored offer.
// An explicit dismissal of one offered action ("Not now" or "Not relevant"). The server resolves the action from its own stored offer; the
// client names only the reason.
export const DismissSuggestedActionSchema = z.object({ reason: z.enum(['NOT_NOW', 'NOT_RELEVANT']) }).strict();
export type DismissSuggestedAction = z.infer<typeof DismissSuggestedActionSchema>;

export const SuggestedNextActionSelectionSchema = z.object({
  suggestedActionId: z.string().regex(SUGGESTED_NEXT_ACTION_ID_PATTERN),
  suggestedActionFromExecutionId: z.string().trim().min(1).max(160),
  message: z.string().trim().min(1).max(4000),
}).strict();
export type SuggestedNextActionSelection = z.infer<typeof SuggestedNextActionSelectionSchema>;

export const CreateAskExecutionRequestSchema = z.object({
  clientRequestId: z.string().trim().min(1).max(160),
  sessionId: z.string().trim().min(1).max(160),
  message: z.string().trim().min(1).max(4000),
  propertyId: z.string().trim().min(1).max(160).nullable().optional(),
  // BICC-D42: explicit entry to buyer mode for this session; null leaves it. Omitted keeps the stored value.
  lifecycleMode: z.literal('PROSPECTIVE_BUYER').nullable().optional(),
  suggestedActionSelection: SuggestedNextActionSelectionSchema.optional(),
  launchContext: z.object({
    surface: z.string().trim().min(1).max(80),
    capabilityId: z.string().trim().max(120).nullable().optional(),
    entityType: z.string().trim().max(120).nullable().optional(),
    entityId: z.string().trim().max(160).nullable().optional(),
    actionId: z.string().trim().max(160).nullable().optional(),
    decisionThreadId: z.string().trim().max(160).nullable().optional(),
    workItemId: z.string().trim().max(160).nullable().optional(),
    journeyId: z.string().trim().max(160).nullable().optional(),
    // The guided-journey step this turn was started from; see AskActionSchema.guidanceStepId.
    guidanceStepId: z.string().trim().max(160).nullable().optional(),
    contextVersion: z.string().trim().max(160).nullable().optional(),
    returnTo: z.string().trim().max(1000).nullable().optional(),
    // ASK_COZY_INTERACTION_MODEL_UI_FRD MAINT-005/A12: the execution this
    // turn's item action was clicked from (e.g. a "Complete" button on a
    // pending-maintenance list row), if any. Lets a confirm handler refresh
    // that still-visible result in place once its mutation succeeds,
    // instead of leaving it showing stale pending/complete state.
    sourceExecutionId: z.string().trim().max(160).nullable().optional(),
    // FRD v1.168: the execution whose Skill-handoff card ("Suggested next step") was clicked. Telemetry only --
    // deliberately separate from sourceExecutionId, which drives in-place refresh. The server derives every
    // metric label from that execution's own stored handoff and never trusts the client for them.
    handoffFromExecutionId: z.string().trim().max(160).nullable().optional(),
    // ASK_COZY_INTERACTION_MODEL_UI_FRD ACT-001/ACT-003: a declared item
    // action's own registered operation (GroupedListItemActionSchema.operationId
    // above), threaded through so the server can route directly to it
    // instead of re-deriving the operation from free-text pattern matching
    // on a canned message. Only ever a routing HINT, not a bypass of
    // authorization -- createAskExecution validates it against
    // ASK_OPERATION_DEFINITIONS before honoring it, and every downstream
    // role/target/confirmation check still runs exactly as it does for any
    // other route to that same operation (ACT-002).
    operationId: z.string().trim().max(120).nullable().optional(),
    // Server-authored only for a validated model request-plan component. The
    // DATA_POINT_READ handler revalidates this id against the reviewed
    // catalogue and applies its ordinary role/property authorization.
    dataPointId: z.string().trim().max(120).nullable().optional(),
    dataPointParameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
    dataPointRequiredSlots: z.array(z.string().trim().min(1).max(80)).max(12).optional(),
    dataPointEntityRef: z.string().trim().max(80).nullable().optional(),
    // SUGGESTED_NEXT_ACTIONS: the registered outcome of a selected Suggested Next Action. Set by the server from the stored offer, so an
    // operation that needs more than free text to pick a field (inventory correction) never re-parses its own message.
    outcomeKey: z.string().trim().max(80).nullable().optional(),
    // ASK_COZY_INLINE_WORKSPACE_FRD Phase 3, evidence upload design
    // (approved 2026-09-22): the id of a Document already uploaded via
    // POST /api/documents/property/:propertyId/evidence-upload, carried
    // the same way entityId carries an existing record's id. Only ever
    // honored by capture.evidence.confirm's own declared-action guard,
    // which independently re-verifies the document belongs to this
    // property before building any confirmation -- like operationId, a
    // routing hint, never a bypass of that re-check.
    documentId: z.string().trim().max(160).nullable().optional(),
    // IW-PRES-015 (FRD v1.75): the decisions a card deck collected, sent together for one confirmation. Only ever
    // honored by an operation that declared a deck batch; each entity and action is re-checked on the server.
    batchDecisions: z.array(z.object({
      entityId: z.string().trim().min(1).max(160),
      actionId: z.string().trim().min(1).max(160),
    })).min(1).max(30).nullable().optional(),
    // Capability discovery Phase 6 (Inline Workspace FRD IW-SHELL-021): which reviewed discovery entry started this turn, and from where. Bounded
    // identifiers only. The server derives the capability and operation from the entry and ignores the attribution unless the declared operation
    // and the message match that entry exactly, so it is a join key for lifecycle telemetry and nothing more.
    discovery: z.object({
      entryId: z.string().trim().min(1).max(80),
      surface: z.enum(['TOPIC', 'EXPLORER', 'LANDING_PROMPT']),
      topicId: z.string().trim().min(1).max(40).nullable().optional(),
    }).strict().nullable().optional(),
  }).optional(),
}).strict();

// Ask Cozy Stage 3, Phase 3 (implementation plan §9/§19; FRD §14/§16/§28).
// Factored out of AskExecutionResponseSchema so childExecutions below can
// nest ONE level (each child is a full response object) without a truly
// recursive Zod schema: AskExecutionResponseChildSchema fixes its own
// childExecutions at [] by construction (z.tuple([]) accepts only an empty
// array), matching the plan's explicit decision not to allow arbitrarily
// deep candidate chains.
const AskExecutionResponseBaseSchema = z.object({
  schemaVersion: z.literal(ASK_RESPONSE_SCHEMA_VERSION),
  executionId: z.string(),
  sessionId: z.string(),
  question: z.string(),
  status: AskExecutionStatusSchema,
  property: z.object({ id: z.string(), label: z.string() }).nullable(),
  skill: z.object({ id: z.string(), version: z.string(), domain: z.string() }).nullable().default(null),
  skillHandoff: z.object({
    suggestedNextSkillId: z.string().trim().min(1).max(100),
    suggestedGoal: z.string().trim().min(1).max(160),
    // Display-only; absent on executions persisted before FRD v1.166.
    suggestedLabel: z.string().trim().min(1).max(80).nullable().default(null),
    reasonCodes: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{2,79}$/)).min(1).max(8),
    contextReferenceIds: z.array(z.string().trim().min(1).max(128)).max(8),
    continuity: z.object({
      propertyId: z.string().nullable(), sourceEntityType: z.string().nullable(), sourceEntityId: z.string().nullable(),
      sourceHomeActionId: z.string().nullable(), decisionThreadId: z.string().nullable(), workItemId: z.string().nullable(),
      journeyId: z.string().nullable(), contextVersion: z.string().nullable(), returnDestination: z.string().nullable(),
    }).default({ propertyId: null, sourceEntityType: null, sourceEntityId: null, sourceHomeActionId: null, decisionThreadId: null, workItemId: null, journeyId: null, contextVersion: null, returnDestination: null }),
  }).nullable().default(null),
  operation: z.object({ id: z.string(), version: z.string(), family: z.string() }).nullable(),
  // The answer's presentation family at the level of the whole response (the owner review of the first five UI slices): the client validates the blocks against it and shows only what the
  // family permits. A producer that declares none gets the family its status and blocks fit when the answer is delivered (declareAnswerFamily); null only when the blocks fit no family.
  presentationFamily: z.enum(ASK_PRESENTATION_FAMILIES).nullable().default(null),
  // Present only when this execution's stored launch context declared the same operation that actually ran. This lets an unchanged
  // "Change and resend" preserve reviewed starter/action routing without treating an inferred operation as a client-owned declaration.
  declaredOperationId: z.string().trim().min(1).max(120).nullable().default(null),
  // ASK_COZY_INTERACTION_MODEL_UI_FRD RES-003/MAINT-003: set only when this
  // execution is a bare filter refinement of an existing read result (e.g.
  // "only show urgent") -- askFollowUpContext.ts's isFilterContinuation
  // branch already resolves the prior execution id for routing but never
  // exposed it, so the frontend had no way to distinguish "new question"
  // from "refine the surface I'm already looking at" and always rendered a
  // second full response. Never set for a mutation, entity-pronoun, or
  // pagination continuation -- those are legitimately separate turns.
  continuesExecutionId: z.string().nullable().default(null),
  // UX-12 (consolidated plan 2B): set when this execution exists only because a result control was used (a next/previous page, or a filter
  // chip on the result already on screen). The workspace shows such a turn as the updated result, not as a new user message. Derived from the
  // stored launch context, so it survives reload; typed questions are never marked.
  viewContinuation: z.enum(['PAGE', 'FILTER']).nullable().default(null),
  // ASK_COZY_INTERACTION_MODEL_UI_FRD RES-001: the three-layer model's
  // "original response" -- frozen the first time this execution's result
  // was ever computed, and never overwritten by a later refresh/confirm/
  // edit write (each of those preserves whatever was already stored here).
  // `blocks` above is always "current data"; this is what Cozy originally
  // answered. Stored inside resultJson itself (not a new column) so no
  // database migration is required for this to take effect.
  originalResponse: z.object({
    blocks: z.array(AskPresentationBlockSchema),
    observedAt: z.string().datetime(),
  }).nullable().default(null),
  // ASK_COZY_INTERACTION_MODEL_UI_FRD RES-001-005/FRESH-001/HAND-001-003: an
  // explicit representation of "what the homeowner is currently viewing,"
  // separate from any one conversational turn -- resultId is stable across
  // every filter-chip click and refresh of the SAME interactive result.
  // Deliberately generic (not maintenance-only) in shape, though only
  // maintenance populates it today; a domain-specific consumer reads its
  // own known fields and ignores the rest.
  viewState: z.object({
    resultId: z.string(),
    domainScopePhrase: z.string().nullable(),
    dateScopePhrase: z.string().nullable(),
    statusFilter: z.string(),
    selectedTaskId: z.string().nullable(),
    queryMessage: z.string().nullable().optional(),
    collectionOffsets: z.record(z.string(), z.number().int().nonnegative()).optional(),
    revision: z.number().int().nonnegative(),
  }).nullable().default(null),
  contextVersion: z.string().nullable(),
  blocks: z.array(AskPresentationBlockSchema),
  captureRequests: z.array(AskCaptureRequestSchema).max(3).default([]),
  clarification: AskClarificationSchema.nullable().default(null),
  confirmation: AskConfirmationSchema.nullable().default(null),
  correctionCapabilities: z.object({
    intent: z.boolean(),
    entity: z.boolean(),
    homeRecord: z.boolean(),
    retryResponse: z.boolean(),
    /** BICC-CTX-006: a settled read answer can be asked again as a new, linked attempt. */
    regenerate: z.boolean().default(false),
  }).default({ intent: false, entity: false, homeRecord: false, retryResponse: false, regenerate: false }),
  /** The execution this one regenerates, when it is a regeneration attempt. The original is untouched. */
  regeneratedFromExecutionId: z.string().nullable().default(null),
  /** BICC-ANS-001: the origin and epistemic class of this answer, assigned by the deterministic handler's operation. Null when there is no substantive answer yet. */
  answerMode: z.enum(['HOME_RECORD', 'USER_DOCUMENT', 'CALCULATION', 'ESTIMATE', 'RECOMMENDATION', 'GENERAL_GUIDANCE', 'UNAVAILABLE']).nullable().default(null),
  /** BICC-ANS-003: oldest known evidence timestamp for an atomic HOME_RECORD answer. Never execution/request time. */
  answerAsOf: z.string().datetime().optional(),
  /** BICC-ANS-001/002: the mode of each facet of a composed answer, in delivery order. Absent for a single answer. The response-level `answerMode` is null when this is present. */
  facetModes: z.array(z.object({
    blockIdPrefix: z.string(), operationId: z.string(), clause: z.string(), asOf: z.string().nullable().optional(),
    mode: z.enum(['HOME_RECORD', 'USER_DOCUMENT', 'CALCULATION', 'ESTIMATE', 'RECOMMENDATION', 'GENERAL_GUIDANCE', 'UNAVAILABLE']).nullable(),
  })).optional(),
  /** BICC-ANS-002: aggregate known evidence range for a composed answer. Unknown evidence times are not replaced with request time. */
  compositeFreshness: z.object({ freshestAt: z.string().datetime(), stalestAt: z.string().datetime() }).optional(),
  suggestions: z.array(z.string()).max(5),
  // Present on every result that passed through the governed Suggested Next Action finalizer. Historical
  // executions predate this marker and may still render their string suggestions; governed results never do.
  suggestedNextActionsGoverned: z.boolean().optional(),
  // Text-free finalizer outcome. Historical executions omit it; new results distinguish an intentional exemption from a degraded row.
  suggestedNextActionsStatus: SuggestedNextActionsStatusSchema.optional(),
  // Plan §4 (Phase 1): absent on executions persisted before the typed contract, which keep rendering from `suggestions`.
  suggestedNextActions: z.array(SuggestedNextActionSchema).max(SUGGESTED_NEXT_ACTIONS_MAX).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  // Phase 8 (FR-PLAT-002): set while a write has changed what this answer shows and it has not been refreshed. Cleared by a successful refresh.
  staleSince: z.string().datetime().nullable().optional(),
  // BICC-UX-003: the rating saved against THIS execution (attempt) and nothing else; a regenerated answer is a new execution with its own.
  feedback: z.object({
    rating: z.enum(['UP', 'DOWN']),
    attemptExecutionId: z.string(),
    comment: z.string().nullable().default(null),
    submittedAt: z.string().datetime(),
  }).nullable().default(null),
  // Phase 8: present on a confirmation's response. The answers in this conversation that could not be refreshed after the write, and how many answers in
  // other conversations were marked stale. The write itself succeeded either way.
  reconciliation: z.object({ staleExecutionIds: z.array(z.string()).max(50), markedElsewhere: z.number().int().min(0) }).optional(),
});

function validateEvidenceClaimMappings(
  response: z.infer<typeof AskExecutionResponseBaseSchema>,
  ctx: z.RefinementCtx,
) {
  const validateBlocks = (
    blocks: z.infer<typeof AskPresentationBlockSchema>[],
    pathPrefix: Array<string | number>,
  ) => {
    const blocksById = new Map(blocks.map((block) => [block.id, block]));

    blocks.forEach((block, blockIndex) => {
      if (block.type !== 'EVIDENCE') return;
      block.items.forEach((item, itemIndex) => {
        if (!item.claim) return;
        const target = blocksById.get(item.claim.targetBlockId);
        const path = [...pathPrefix, blockIndex, 'items', itemIndex, 'claim'];
        if (!target || target.type === 'EVIDENCE') {
          ctx.addIssue({ code: 'custom', path: [...path, 'targetBlockId'], message: 'Evidence claims must reference a non-evidence block in the same response.' });
          return;
        }
        if (!item.claim.targetItemId) return;

        const targetItemExists = target.type === 'TABLE'
          ? target.rows.some((row) => row.id === item.claim!.targetItemId)
          : target.type === 'GROUPED_LIST'
            ? target.sections.some((section) => section.items.some((entry) => entry.id === item.claim!.targetItemId))
            : target.type === 'COMPARISON'
              ? target.options.some((option) => option.id === item.claim!.targetItemId)
              : target.type === 'TIMELINE'
                ? target.items.some((entry) => entry.id === item.claim!.targetItemId)
                : target.type === 'LIFESPAN'
                  ? target.items.some((entry) => entry.id === item.claim!.targetItemId)
                  : false;
        if (!targetItemExists) {
          ctx.addIssue({ code: 'custom', path: [...path, 'targetItemId'], message: 'Evidence claim item must exist in the referenced result block.' });
        }
      });
    });
  };

  validateBlocks(response.blocks, ['blocks']);
  if (response.originalResponse) validateBlocks(response.originalResponse.blocks, ['originalResponse', 'blocks']);
  // A declared family is a promise about the blocks; an answer that breaks it is rejected, never shown with a layout its family forbids.
  for (const issue of answerAnatomyIssues(response.presentationFamily, response.blocks)) ctx.addIssue({ code: 'custom', path: ['presentationFamily'], message: issue });
}

const AskExecutionResponseChildSchema = AskExecutionResponseBaseSchema.extend({
  childExecutions: z.tuple([]).default([]),
}).superRefine(validateEvidenceClaimMappings);

export const AskExecutionResponseSchema = AskExecutionResponseBaseSchema.extend({
  childExecutions: z.array(AskExecutionResponseChildSchema).max(MAX_ASK_CHILD_EXECUTIONS).default([]),
}).superRefine(validateEvidenceClaimMappings);

export const AskPendingWorkItemSchema = z.object({
  pendingKind: z.enum(['CLARIFICATION', 'PROPERTY_SELECTION', 'ENTITY_SELECTION', 'CONTEXT_CAPTURE', 'CONFIRMATION', 'COMMAND_RECOVERY']),
  actionLabel: z.string().trim().min(1).max(120),
  execution: AskExecutionResponseSchema,
});

export const AskRecentSessionSummarySchema = z.object({
  sessionId: z.string(),
  title: z.string().trim().min(1).max(120),
  /** null only in the list of conversations about no home. */
  property: z.object({ id: z.string(), label: z.string() }).nullable(),
  latestStatus: AskExecutionStatusSchema,
  latestExecutionId: z.string(),
  executionCount: z.number().int().positive(),
  lastActiveAt: z.string().datetime(),
  // IW-HIST-009..011: lifecycle state the history rail's session menu reads.
  pinned: z.boolean(),
  archived: z.boolean(),
  titleSetByUser: z.boolean(),
});

export const AskRecentSessionPageSchema = z.object({
  items: z.array(AskRecentSessionSummarySchema),
  nextCursor: z.string().nullable(),
  // IW-HIST-003: pinned conversations in their own stable group, returned with the first page of the recent list only
  // (not with search results, the archived view, or later pages). Items never repeat pinned conversations.
  pinned: z.array(AskRecentSessionSummarySchema).optional(),
});

// IW-HIST-009..011, IW-HIST-014: one session-menu change at a time from the rail. A title is the homeowner's own; an
// empty title is rejected rather than treated as "reset".
export const AskSessionUpdateRequestSchema = z.union([
  z.object({ title: z.string().trim().min(1).max(120) }).strict(),
  z.object({ pinned: z.boolean() }).strict(),
  z.object({ archived: z.boolean() }).strict(),
]);

// IW-HIST-012: bulk cleanup is an explicit privacy control, separate from
// clearing the active canvas. The bound keeps cleanup work predictable.
export const AskSessionBulkActionRequestSchema = z.object({
  sessionIds: z.array(z.string().trim().min(1).max(160)).min(1).max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'Conversation ids must be unique.'),
  action: z.enum(['ARCHIVE', 'DELETE']),
}).strict();

const AskSessionSearchBaseSchema = z.object({
  query: z.string().trim().min(1).max(120),
  cursor: z.string().min(1).max(512).optional(),
});
export const AskSessionSearchRequestSchema = z.union([
  AskSessionSearchBaseSchema.extend({ propertyId: z.string().trim().min(1).max(160) }).strict(),
  AskSessionSearchBaseSchema.extend({ scope: z.enum(['ALL_HOMES', 'NO_HOME']) }).strict(),
]);

export type AskExecutionStatus = z.infer<typeof AskExecutionStatusSchema>;
export type AskPresentationBlock = z.infer<typeof AskPresentationBlockSchema>;
export type AskCaptureRequest = z.infer<typeof AskCaptureRequestSchema>;
export type AskConfirmation = z.infer<typeof AskConfirmationSchema>;
export type AskClarification = z.infer<typeof AskClarificationSchema>;
export type CreateAskExecutionRequest = z.infer<typeof CreateAskExecutionRequestSchema>;
export type SubmitAskCaptureRequest = z.infer<typeof SubmitAskCaptureRequestSchema>;
export type RecordAskCaptureEvent = z.infer<typeof RecordAskCaptureEventSchema>;
export type SubmitAskConfirmation = z.infer<typeof SubmitAskConfirmationSchema>;
export type EditAskConfirmation = z.infer<typeof EditAskConfirmationSchema>;
export type SubmitAskFeedback = z.infer<typeof SubmitAskFeedbackSchema>;
export type SubmitHomeActionUsefulnessFeedback = z.infer<typeof SubmitHomeActionUsefulnessFeedbackSchema>;
export type RequestAskCorrection = z.infer<typeof RequestAskCorrectionSchema>;
export type ContinueAskExecution = z.infer<typeof ContinueAskExecutionSchema>;
export type RetryAskExecution = z.infer<typeof RetryAskExecutionSchema>;
export type ResolveAskExecutionProperty = z.infer<typeof ResolveAskExecutionPropertySchema>;
export type AskPendingWorkItem = z.infer<typeof AskPendingWorkItemSchema>;
export type AskRecentSessionSummary = z.infer<typeof AskRecentSessionSummarySchema>;
export type AskRecentSessionPage = z.infer<typeof AskRecentSessionPageSchema>;
export type AskSessionUpdateRequest = z.infer<typeof AskSessionUpdateRequestSchema>;
export type AskSessionBulkActionRequest = z.infer<typeof AskSessionBulkActionRequestSchema>;
export type SubmitAskClarification = z.infer<typeof SubmitAskClarificationSchema>;
export type AskExecutionResponse = z.infer<typeof AskExecutionResponseSchema>;
export type SuggestedNextActionsStatus = z.infer<typeof SuggestedNextActionsStatusSchema>;
