// Request plan (reliability FRD FR-FACET-1..3, 13): what a model MAY propose, and the deterministic validation that decides what runs. A model plan is advisory: every
// facet is checked against the registry and the reviewed data-point catalogue, and a facet that fails is DROPPED AND REPORTED, never silently. Nothing here calls a model.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { COMPOSITION_PURE_VARIANTS, getAskOperationDefinition, type AskOperationId } from '../askOperationRegistry';
import { DATA_POINT_BY_ID } from '../dataPoint/dataPointCatalogue';
import { isWriteCapableOperation } from '../support/writeCapability';

export const DEFAULT_MAX_FACETS = 6;
export const REQUESTED_ANSWER_MODE_HINTS = ['HOME_RECORD', 'USER_DOCUMENT', 'CALCULATION', 'ESTIMATE', 'RECOMMENDATION', 'GENERAL_GUIDANCE', 'UNAVAILABLE'] as const;

const ClarificationNeedSchema = z.object({
  slotId: z.string().min(1).max(80),
  question: z.string().min(1).max(240),
  options: z.array(z.string().min(1).max(120)).max(8).default([]),
}).strict();

export const RawFacetSchema = z.object({
  /** The words of the message this facet answers (FR-FACET-13 span); validated to occur in the message. */
  span: z.string().min(1).max(300),
  target: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('OPERATION'), operationId: z.string().min(1).max(80),
      evidence: z.object({ jobMatch: z.enum(['DIRECT', 'PARTIAL', 'NONE']), itemNamed: z.boolean() }).strict().optional(),
    }).strict(),
    z.object({
      kind: z.literal('DATA_POINT'), dataPointId: z.string().min(1).max(80), entityRef: z.string().max(80).nullish(),
      parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
      requiredSlots: z.array(z.string().min(1).max(80)).max(12).default([]),
      evidence: z.object({ jobMatch: z.enum(['DIRECT', 'PARTIAL', 'NONE']), itemNamed: z.boolean() }).strict().optional(),
    }).strict(),
  ]),
  /** The recorded thing the facet is about ("water heater"); shared across facets (FR-FACET-5). */
  entity: z.string().max(80).nullish(),
  /** Indices of earlier facets this one depends on. */
  dependsOn: z.array(z.number().int().min(0).max(31)).max(8).default([]),
  confidence: z.number().min(0).max(1),
  /** Advisory only. The deterministic handler/result assigns the delivered answer mode. */
  requestedAnswerModeHint: z.enum(REQUESTED_ANSWER_MODE_HINTS).optional(),
  /** Missing typed details the planner wants the deterministic clarification contract to resolve. */
  clarificationNeeds: z.array(ClarificationNeedSchema).max(8).default([]),
}).strict();
export const RawPlanSchema = z.object({ facets: z.array(RawFacetSchema).max(32) }).strict();
export type RawPlan = z.infer<typeof RawPlanSchema>;

export type DropReason = 'UNKNOWN_TARGET' | 'NOT_ELIGIBLE' | 'WRITE_NOT_COMPOSABLE' | 'NOT_A_COMPOSABLE_READ' | 'SPAN_NOT_IN_MESSAGE' | 'DUPLICATE' | 'BAD_DEPENDENCY' | 'DEPENDS_ON_DROPPED' | 'OVER_LIMIT';
export interface ValidFacet {
  readonly id: string; readonly span: string;
  readonly target: { kind: 'OPERATION'; operationId: AskOperationId; evidence?: { jobMatch: 'DIRECT' | 'PARTIAL' | 'NONE'; itemNamed: boolean } }
    | { kind: 'DATA_POINT'; dataPointId: string; entityRef: string | null; parameters: Readonly<Record<string, string | number | boolean | null>>; requiredSlots: readonly string[]; evidence?: { jobMatch: 'DIRECT' | 'PARTIAL' | 'NONE'; itemNamed: boolean } };
  readonly entity: string | null; readonly dependsOn: readonly string[]; readonly confidence: number;
  readonly requestedAnswerModeHint: typeof REQUESTED_ANSWER_MODE_HINTS[number] | null;
  readonly clarificationNeeds: readonly z.infer<typeof ClarificationNeedSchema>[];
}
export interface DroppedFacet { readonly index: number; readonly span: string; readonly reason: DropReason; readonly operationId?: AskOperationId }
export interface PlanValidation { readonly accepted: readonly ValidFacet[]; readonly dropped: readonly DroppedFacet[]; readonly overflow: number }

export interface PlanContext {
  readonly message: string;
  readonly eligibleOperationIds?: ReadonlySet<AskOperationId>;
  readonly eligibleDataPointIds?: ReadonlySet<string>;
  readonly maxFacets?: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9$ ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Stable facet identity (FR-FACET-13 (2)): from entity and target, never from call order. */
export const facetId = (target: string, entity: string | null) => createHash('sha256').update(`${norm(entity ?? '')}|${target}`).digest('hex').slice(0, 12);

export function validateRequestPlan(raw: unknown, ctx: PlanContext): PlanValidation {
  const parsed = RawPlanSchema.safeParse(raw);
  if (!parsed.success) return { accepted: [], dropped: [], overflow: 0 };
  const limit = ctx.maxFacets ?? DEFAULT_MAX_FACETS; const message = norm(ctx.message);
  const accepted: ValidFacet[] = []; const dropped: DroppedFacet[] = []; const indexToId = new Map<number, string>(); const seen = new Set<string>(); let overflow = 0;
  parsed.data.facets.forEach((facet, index) => {
    const drop = (reason: DropReason, operationId?: AskOperationId) => { dropped.push({ index, span: facet.span, reason, ...(operationId ? { operationId } : {}) }); };
    if (!message.includes(norm(facet.span))) return drop('SPAN_NOT_IN_MESSAGE');
    let target: ValidFacet['target']; let key: string;
    if (facet.target.kind === 'DATA_POINT') {
      if (!DATA_POINT_BY_ID.has(facet.target.dataPointId)) return drop('UNKNOWN_TARGET');
      if (ctx.eligibleDataPointIds && !ctx.eligibleDataPointIds.has(facet.target.dataPointId)) return drop('NOT_ELIGIBLE');
      target = {
        kind: 'DATA_POINT', dataPointId: facet.target.dataPointId, entityRef: facet.target.entityRef ?? null,
        parameters: facet.target.parameters, requiredSlots: facet.target.requiredSlots,
        ...(facet.target.evidence ? { evidence: facet.target.evidence } : {}),
      }; key = `DP:${facet.target.dataPointId}`;
    } else {
      const requested = facet.target.operationId as AskOperationId; let def: ReturnType<typeof getAskOperationDefinition>;
      try { def = getAskOperationDefinition(requested); } catch { return drop('UNKNOWN_TARGET'); }
      if (!def) return drop('UNKNOWN_TARGET');
      // A write is never composed (FR-DEC-0); a persisting decision runs as its pure variant (D17) or not at all.
      const runs = COMPOSITION_PURE_VARIANTS[requested] ?? requested;
      if (isWriteCapableOperation(runs)) return drop('WRITE_NOT_COMPOSABLE', requested);
      if (ctx.eligibleOperationIds && !ctx.eligibleOperationIds.has(requested)) return drop('NOT_ELIGIBLE');
      if (!getAskOperationDefinition(runs).composableRead) return drop('NOT_A_COMPOSABLE_READ');
      target = { kind: 'OPERATION', operationId: runs, ...(facet.target.evidence ? { evidence: facet.target.evidence } : {}) }; key = `OP:${runs}`;
    }
    const id = facetId(key, facet.entity ?? null);
    if (seen.has(id)) return drop('DUPLICATE');
    // dependencies refer to earlier facets only (acyclic by construction) and to ones that were accepted
    const deps: string[] = [];
    for (const d of facet.dependsOn) {
      if (d >= index) return drop('BAD_DEPENDENCY');
      const dep = indexToId.get(d); if (!dep) return drop('DEPENDS_ON_DROPPED'); deps.push(dep);
    }
    if (accepted.length >= limit) { overflow += 1; return drop('OVER_LIMIT'); }
    seen.add(id); indexToId.set(index, id);
    accepted.push({
      id, span: facet.span, target, entity: facet.entity ?? null, dependsOn: deps, confidence: facet.confidence,
      requestedAnswerModeHint: facet.requestedAnswerModeHint ?? null,
      clarificationNeeds: facet.clarificationNeeds,
    });
  });
  return { accepted, dropped, overflow };
}
