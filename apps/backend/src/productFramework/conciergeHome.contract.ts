// Ask Intelligence FRD §18.4, Phase 9B — Concierge Home. A dedicated,
// composed read surface for the Ask starting page, not an Ask operation:
// it never accepts a message, creates no AskExecution, and mutates
// nothing. Each section states its own honest status (FRD: "must
// distinguish loading, unavailable, uncovered, stale, no-change, and
// no-action states... An empty panel must never imply the home is safe,
// complete, or monitored when source coverage is unavailable") --
// `loading` is a client-only transient state, not part of this payload.
//
// Every section is built from an already-governed source this codebase
// already owns -- getHomeActionFeed/buildPriorityListView (Phase 9B
// ranking), listPropertyChanges (Phase 9A HomeChangeView), and
// DecisionThread (Phase 7A/8A) -- so this module never becomes a second
// source of truth, only a read composition of three existing ones.

import { z } from 'zod';
import { ASK_TARGET_SELECTOR_IDS } from './ask/askTargetSelection.contract';

export const ConciergeHomeSubjectSchema = z.object({
  kind: z.enum(['INVENTORY_ITEM', 'CHECKLIST', 'PROPERTY', 'EVENT', 'SALE_READINESS_ITEM', 'GUIDANCE_JOURNEY', 'WORK_ITEM']),
  id: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(180),
});

export const ConciergeHomePriorityItemSchema = z.object({
  homeActionId: z.string(),
  title: z.string(),
  askQuestion: z.string(),
  askCategoryId: z.enum(['MAINTAIN', 'PROTECT', 'SAVE', 'PLAN_MONITOR']),
  askCategoryLabel: z.enum(['Maintain', 'Protect', 'Save', 'Plan']),
  subject: ConciergeHomeSubjectSchema.nullable(),
  rawPriority: z.enum(['NOW', 'SOON', 'PLAN', 'CONSIDER']),
  consumerPriority: z.enum(['DO_NOW', 'PLAN_SOON', 'WATCH', 'OPTIONAL', 'NO_ACTION']),
  comparativeReasonCodes: z.array(z.string()),
  confidenceLabel: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  deadlineAt: z.string().nullable(),
  cta: z.object({ label: z.string(), href: z.string() }).nullable(),
  watchState: z.string().nullable(),
  suppressed: z.boolean(),
  completed: z.boolean(),
  unavailable: z.boolean(),
  stale: z.boolean(),
});

export const ConciergeHomePriorityListSchema = z.object({
  state: z.enum(['AVAILABLE', 'NO_ACTION', 'UNAVAILABLE']),
  rankingPolicyVersion: z.string().nullable(),
  generatedAt: z.string().nullable(),
  items: z.array(ConciergeHomePriorityItemSchema),
  truncated: z.boolean(),
  /** Every action to handle now and soon, not only the items above. */
  attentionCounts: z.object({ now: z.number().int().nonnegative(), soon: z.number().int().nonnegative() }).optional(),
  href: z.string(),
});

export const ConciergeHomeChangeItemSchema = z.object({
  id: z.string(),
  source: z.string(),
  summary: z.string(),
  materiality: z.enum(['INFORMATIONAL', 'MEANINGFUL', 'IMPORTANT', 'URGENT']),
  detectedAt: z.string(),
  effectiveAt: z.string().nullable(),
});

export const ConciergeHomeChangesSchema = z.object({
  state: z.enum(['AVAILABLE', 'NO_CHANGE', 'UNAVAILABLE']),
  windowDays: z.number().int().positive(),
  items: z.array(ConciergeHomeChangeItemSchema),
  href: z.string(),
});

export const ConciergeHomeDecisionItemSchema = z.object({
  decisionThreadId: z.string(),
  title: z.string(),
  lifecycleStatus: z.string(),
  contextStatus: z.string(),
  verdict: z.string().nullable(),
  confidenceLabel: z.enum(['HIGH', 'MEDIUM', 'LOW']).nullable(),
  subject: ConciergeHomeSubjectSchema.nullable(),
  updatedAt: z.string(),
});

export const ConciergeHomeDecisionsSchema = z.object({
  state: z.enum(['AVAILABLE', 'NO_DECISIONS', 'UNAVAILABLE']),
  items: z.array(ConciergeHomeDecisionItemSchema),
  href: z.string(),
});

export const ConciergeHomeContinuitySchema = z.object({
  state: z.enum(['AVAILABLE', 'UNAVAILABLE']),
  decisions: z.array(z.object({
    id: z.string(),
    title: z.string(),
    summary: z.string().nullable(),
    href: z.string(),
    // Ask Home opens the canonical decision as a focused Ask turn. The href
    // remains the traditional destination for other continuity consumers.
    askQuestion: z.string(),
    askCategoryId: z.enum(['MAINTAIN', 'PROTECT', 'SAVE', 'PLAN_MONITOR']),
    askCategoryLabel: z.enum(['Maintain', 'Protect', 'Save', 'Plan']),
  })),
  activeMajorMoment: z.object({
    kind: z.enum(['PROJECT', 'GUIDANCE_JOURNEY']),
    id: z.string(),
    title: z.string(),
    stage: z.string(),
    context: z.string().nullable(),
    blocker: z.string().nullable(),
    nextMilestone: z.string(),
    href: z.string(),
  }).nullable(),
});

export const ConciergeHomeCapabilityPromptSchema = z.object({
  id: z.string(),
  categoryId: z.enum(['UNDERSTAND', 'MAINTAIN', 'PROTECT', 'SAVE', 'DECIDE', 'PLAN_MONITOR']),
  categoryLabel: z.string(),
  question: z.string(),
  // Capability explorer entries (askExplorerRegistry): a homeowner label, the registered operation the selection launches, approved search
  // aliases, and -- for a governed workflow -- the consequence stated before anything is confirmed. All optional so personalized prompts are unchanged.
  label: z.string().optional(),
  operationId: z.string().optional(),
  aliases: z.array(z.string()).optional(),
  note: z.string().optional(),
  subject: ConciergeHomeSubjectSchema.optional(),
  context: z.object({
    entityType: z.enum(['HOME_ACTION', 'DECISION_THREAD', 'INVENTORY_ITEM']),
    entityId: z.string().trim().min(1).max(160),
    actionId: z.string().trim().min(1).max(160).optional(),
    capabilityId: z.string().trim().min(1).max(120).optional(),
  }).optional(),
});

export const ConciergeHomeFeaturedPromptSchema = ConciergeHomeCapabilityPromptSchema.extend({
  source: z.enum(['PERSONALIZED', 'DISCOVERY']),
});

export const ConciergeHomeCapabilityGroupSchema = z.object({
  id: ConciergeHomeCapabilityPromptSchema.shape.categoryId,
  label: z.string(),
  description: z.string(),
  capabilityIds: z.array(z.string()),
  prompts: z.array(ConciergeHomeCapabilityPromptSchema),
});

// Explore with Cozy (docs/product/ASK_COZY_LIGHTWEIGHT_CAPABILITY_DISCOVERY_IMPLEMENTATION_PLAN.md §3). Server-owned: the topic ids,
// labels and order are stable product configuration; starters and their availability come from the Ask operation registry. Selecting a
// topic is client view state and creates no execution -- only a starter launches, through the ordinary Ask path.
export const ASK_DISCOVERY_TOPIC_IDS = ['HOME_CARE', 'DIY_PROJECTS', 'HOME_RECORD'] as const;
export type AskDiscoveryTopicId = (typeof ASK_DISCOVERY_TOPIC_IDS)[number];

export const AskDiscoveryStarterSchema = z.object({
  id: z.string().trim().min(1).max(80),
  // Join keys for lifecycle telemetry (IW-SHELL-021): the reviewed explorer entry this starter references and the capability it belongs to.
  entryId: z.string().trim().min(1).max(80),
  capabilityId: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(300),
  operationId: z.string().trim().min(1).max(120),
  // SELECT_TARGET: choosing the starter opens a domain-owned target selector (`selectorId`) instead of sending `message`, which is then only the idea's prompt.
  interactionType: z.enum(['CONVERSATION_CONTINUE', 'START_WORKFLOW', 'SELECT_TARGET']),
  selectorId: z.enum(ASK_TARGET_SELECTOR_IDS).nullable(),
  availability: z.enum(['AVAILABLE', 'NEEDS_CONTEXT', 'UNAVAILABLE']),
  reasonCodes: z.array(z.string().max(80)),
  entityContext: z.record(z.string(), z.string()).nullable(),
});

export const AskDiscoveryTopicSchema = z.object({
  id: z.enum(ASK_DISCOVERY_TOPIC_IDS),
  label: z.string().trim().min(1).max(80),
  order: z.number().int().nonnegative(),
  // Phase 3 supplies the owning-domain indicator; null means "no indicator", never "zero".
  indicator: z.object({
    label: z.string().max(80),
    value: z.union([z.number(), z.string()]),
    sourceVersion: z.string().nullable(),
    freshness: z.enum(['CURRENT', 'STALE', 'UNAVAILABLE']),
  }).nullable(),
  starters: z.array(AskDiscoveryStarterSchema),
});

export type AskDiscoveryStarter = z.infer<typeof AskDiscoveryStarterSchema>;
export type AskDiscoveryTopic = z.infer<typeof AskDiscoveryTopicSchema>;

export const ConciergeHomeJourneyContextSchema = z.object({
  state: z.enum(['AVAILABLE', 'UNKNOWN', 'UNAVAILABLE']),
  ownershipState: z.enum(['SHOPPING', 'UNDER_CONTRACT', 'RECENT_OWNER', 'ESTABLISHED_OWNER', 'PREPARING_TRANSFER', 'UNKNOWN']).nullable(),
  operatingMode: z.enum(['BUYING', 'OWNING', 'SELLING', 'UNKNOWN']),
  entryPath: z.enum(['EXISTING_OWNER_TRIGGER', 'EXISTING_HOME_PURCHASE', 'NEW_HOME_SETUP', 'MAJOR_MOMENT', 'EXPLORATION']).nullable(),
  propertyOrigin: z.enum(['EXISTING_HOME', 'NEW_CONSTRUCTION', 'UNKNOWN']).nullable(),
  contextVersion: z.string().nullable(),
  capturedAt: z.string().nullable(),
});

const ConciergeHomeNextDateSchema = z.object({ title: z.string(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), overdue: z.boolean() });
export const ConciergeHomeViewSchema = z.object({
  propertyId: z.string(),
  generatedAt: z.string(),
  journeyContext: ConciergeHomeJourneyContextSchema,
  priorityList: ConciergeHomePriorityListSchema,
  changes: ConciergeHomeChangesSchema,
  decisions: ConciergeHomeDecisionsSchema,
  homeContinuity: ConciergeHomeContinuitySchema,
  landingSpotlight: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('ATTENTION'), entityId: z.string().trim().min(1).max(160) }),
    z.object({ kind: z.literal('DECISION'), entityId: z.string().trim().min(1).max(160) }),
  ]).nullable(),
  capabilityGroups: z.array(ConciergeHomeCapabilityGroupSchema),
  discoveryTopics: z.array(AskDiscoveryTopicSchema),
  /** How much the home record holds. Absent or null when it could not be read, which is not the same as none. */
  recordCounts: z.object({ rooms: z.number().int().nonnegative(), items: z.number().int().nonnegative(), materials: z.number().int().nonnegative(),
    openTasks: z.number().int().nonnegative().optional(), habits: z.number().int().nonnegative().optional(), plants: z.number().int().nonnegative().optional(),
    warranties: z.number().int().nonnegative().optional(), policies: z.number().int().nonnegative().optional(), claims: z.number().int().nonnegative().optional(),
    upgradeOptions: z.number().int().nonnegative().optional(),
    /** Kept for the primary account holder, so left out for everyone else. */
    quoteChecks: z.number().int().nonnegative().optional(), agreedPrices: z.number().int().nonnegative().optional(),
    repairEstimate: z.enum(['NONE', 'CURRENT', 'OUT_OF_DATE']).optional(),
    /** Running costs the last total left out. Absent before there is a total. */
    costsMissing: z.number().int().nonnegative().optional(),
    /** What the person asking recorded themselves, as the expenses answer lists. */
    expenses: z.number().int().nonnegative().optional(),
    taxAssessment: z.enum(['MATCHED', 'NOT_MATCHED']).optional(),
    /** Work under way, and the next dated step of it: a day, and overdue when that day has passed. */
    projects: z.number().int().nonnegative().optional(), projectDate: ConciergeHomeNextDateSchema.optional(),
    diyProjects: z.number().int().nonnegative().optional(), openFindings: z.number().int().nonnegative().optional(),
    /** When the next HOA dues are due, as recorded. */
    hoaDues: ConciergeHomeNextDateSchema.optional() }).nullable().optional(),
  featuredPrompts: z.array(ConciergeHomeFeaturedPromptSchema),
  suggestedQuestions: z.array(z.string()),
});

export type ConciergeHomeView = z.infer<typeof ConciergeHomeViewSchema>;
