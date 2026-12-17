// DATA_POINT_READ (reliability FRD D12, Phase 1b): "what is the serial number of my fridge", "when was my furnace installed", "what did I pay for my dryer".
// A STANDARD, read-only fact read through the one allowlisted template in dataPoint/dataPointReader.ts. No side effects; a value that is not recorded is said plainly,
// with the authorised way to add it, and never guessed (FR-REC-2 MISSING_RECORD_DATA).
import { INVENTORY_ROOM_COUNT_QUESTION, INVENTORY_ROOM_COUNT_TEMPLATE } from '../support/inventoryRoomCount';
import { recallsWithWarrantyAnswer, warrantiesResult } from './warranties.handler';
import { insurancePoliciesResult } from './insurancePolicyCommands.handler';
import { clarifiedDocumentModeFrom, clarifiedQuoteIdsFrom, clarifiedReadingFrom } from '../support/clarificationContract';
import type { NegativeOrReading } from '../semantic/deterministicSemanticParser';
import { appliedAmountOverCents, withUnappliedAmountComparison } from '../semantic/amountComparison';
import { parseCompareSubjects, unresolvedCompareCopy } from '../support/unresolvedCompare';
import { agreementRefusalCopy } from '../support/unmatchedWords';
import { inDomainNotUnderstoodResult } from '../recovery/inDomainNotUnderstood';
import { askUnderstandingCoverageGapTotal } from '../../../lib/metrics';
import { sourceRef, type CompositeSourceType } from '../composition/sourceAuthorization';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { humanDate, money } from '../askFormatting';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { ALTERNATE_POINT, audienceFloorCopy, DATA_POINT_BY_ID, resolveDataPoint, resolveDataPointsMulti, roleMayRead, type DataPointDefinition } from '../dataPoint/dataPointCatalogue';
import { loadAuthorizedNamedLabels, namedTaxYears, readDataPoint } from '../dataPoint/dataPointReader';
import { planDataPointQuery, pointOf, type QueryPlan } from '../dataPoint/dataPointQueryPlan';
import { prisma } from '../../../lib/prisma';
import { safeTimezone } from '../support/propertyContext';
import { runDataPointQuery } from '../dataPoint/dataPointQueryRunner';
import { applyLaunchHints } from '../dataPoint/dataPointLaunchHints';
import { dataPointReadGrammarAgreement, PRISMA_ENTITY_TO_BASIC_READ_SUBJECT, type LegacyGrammarAgreement } from '../semantic/legacyGrammarAgreement';
import { buildSemanticReadReceipt } from '../semantic/semanticExecutionReceipt';
import { verifySemanticReadReceiptEntailment } from '../semantic/semanticReceiptEntailment';
import { humanizePresentationToken } from '../semantic/containment/presentationHumanizer';
import { visibleInventoryItemWhere } from '../../riskAssetApplicability';
import { parseDeterministicSemanticRequest } from '../semantic/deterministicSemanticParser';
import { executeSliceOnProperty } from '../semantic/slice/sliceExecutor';
import { type DynamicPlaceholderEntityCandidate } from '../semantic/slice/placeholderSpanMap';
import { mayNeedDynamicQuoteResolution, parseCrossDomainSemanticRequest, type DynamicQuoteCandidate } from '../semantic/crossDomain/crossDomainPlanBuilder';
import {
  executeCrossDomainOnProperty,
  loadAuthorizedProviderContext,
  type AuthorizedProviderContext,
} from '../semantic/crossDomain/crossDomainExecutor';
import {
  GeminiSemanticUnderstandingProvider,
  interpretWithSemanticProducers,
  resolveDefaultSemanticProviderPolicy,
  type SemanticProviderPolicy,
  type SemanticUnderstandingProvider,
} from '../semantic/evaluation/semanticProviderOrchestrator';

const ENTITY_COPY: Record<string, { plural: string; singular: string; collection: string; record: string; none?: string }> = {
  InventoryItem: { plural: 'items', singular: 'inventory', collection: 'inventory', record: 'Home inventory record' },
  Warranty: { plural: 'warranties', singular: 'warranty', collection: 'warranties', record: 'Warranty record' },
  InsurancePolicy: { plural: 'insurance policies', singular: 'insurance policy', collection: 'insurance policies', record: 'Insurance policy record' },
  PropertyMaintenanceTask: { plural: 'maintenance tasks', singular: 'maintenance task', collection: 'maintenance tasks', record: 'Maintenance task record' },
  Property: { plural: 'homes', singular: 'home', collection: 'home profile', record: 'Home profile', none: 'No home profile is recorded yet' },
  HomeReserveFund: { plural: 'reserve funds', singular: 'reserve fund', collection: 'reserve fund', record: 'Home reserve fund record', none: 'No reserve fund is set up for this home yet' },
  PropertySalePrepProfile: { plural: 'sale prep profiles', singular: 'sale prep profile', collection: 'sale prep profile', record: 'Sale prep profile', none: 'No sale prep profile is recorded yet' },
  PropertySaleCase: { plural: 'sale plans', singular: 'sale plan', collection: 'sale plan', record: 'Sale plan record', none: 'No sale plan is started for this home yet' },
  HomeBuyerChecklist: { plural: 'buyer journeys', singular: 'buyer journey', collection: 'buyer journey', record: 'Buyer journey record', none: 'No buyer journey is started for this home yet' },
  BuyerJourneyMilestone: { plural: 'buyer milestones', singular: 'buyer milestone', collection: 'buyer milestones', record: 'Buyer journey milestone', none: 'No buyer milestone is recorded yet' },
  SaleReadinessItem: { plural: 'sale-readiness items', singular: 'sale-readiness item', collection: 'sale-readiness items', record: 'Sale-readiness item', none: 'No sale-readiness item is recorded yet' },
  PropertyRecordVersion: { plural: 'record versions', singular: 'record', collection: 'home records', record: 'Home record version', none: 'No home record is on file yet' },
  Claim: { plural: 'claims', singular: 'claim', collection: 'claims', record: 'Claim', none: 'No claim is recorded for this home yet' },
  ClaimChecklistItem: { plural: 'claim checklist steps', singular: 'claim checklist step', collection: 'claim checklist', record: 'Claim checklist step', none: 'No claim is recorded for this home yet' },
  ClaimTimelineEvent: { plural: 'claim timeline events', singular: 'claim timeline event', collection: 'claim timeline', record: 'Claim timeline event', none: 'No claim is recorded for this home yet' },
  ClaimDocument: { plural: 'claim documents', singular: 'claim document', collection: 'claim documents', record: 'Claim document', none: 'No claim is recorded for this home yet' },
  HomeBuyerTask: { plural: 'buyer tasks', singular: 'buyer task', collection: 'buyer tasks', record: 'Buyer plan task', none: 'No buyer task is recorded yet' },
  PropertyRecord: { plural: 'home records', singular: 'home record', collection: 'home records', record: 'Home record' },
  PropertyTaxBillRecord: { plural: 'property tax bills', singular: 'property tax bill', collection: 'property tax bills', record: 'Property tax bill record', none: 'No property tax bill is recorded yet' },
  PropertyTaxAssessmentRecord: { plural: 'property tax assessments', singular: 'property tax assessment', collection: 'property tax assessments', record: 'Property tax assessment record', none: 'No property tax assessment is recorded yet' },
};
// A single upper-case enum word ("GOOD", "HIGH") reads as lower-case words. The shared humanizer only rewrites multi-word codes, so a one-word code passed
// through unchanged; acronyms keep their capitals (fidelity suite BICC-GATE-004A1: enum cases).
const ENUM_ACRONYMS = new Set(['HVAC', 'HOA', 'DIY', 'EPA', 'FHA', 'VA', 'LLC']);
const words = (v: unknown) => {
  const raw = String(v);
  const human = humanizePresentationToken(raw);
  if (human && human === raw && /^[A-Z][A-Z0-9]+$/.test(raw) && !ENUM_ACRONYMS.has(raw)) return raw.toLowerCase();
  return human || raw.toLowerCase().replace(/_/g, ' ');
};
/** "How old is it": the recorded purchase date (or roof year) read back as an approximate age. Only for the install-date points, only when the question asks for an age, and never for a date in the future. */
export function ageSentence(point: DataPointDefinition, value: unknown, message: string, now: Date = new Date()): string {
  if (!/\bhow old\b|\bage\b/i.test(message)) return '';
  let years: number | null = null;
  if (point.id === 'item.installedOn' || point.id === 'item.purchasedOn') { const when = value instanceof Date ? value : new Date(String(value)); if (!Number.isNaN(when.getTime())) years = (now.getTime() - when.getTime()) / (365.25 * 86_400_000); }
  else if (point.id === 'home.roofReplacementYear') years = now.getUTCFullYear() - Number(value);
  if (years === null || !Number.isFinite(years) || years < 0) return '';
  const whole = Math.floor(years);
  return whole < 1 ? ' That is less than a year ago.' : ` That makes it about ${whole} ${whole === 1 ? 'year' : 'years'} old.`;
}
export function formatDataPointValue(point: DataPointDefinition, value: unknown): string {
  switch (point.family) {
    case 'date': {
      // An unreadable stored date is shown as nothing, never a crash (fidelity suite BICC-GATE-004A1: date:invalid-never-throws).
      const when = value instanceof Date ? value : new Date(String(value));
      return Number.isNaN(when.getTime()) ? '' : humanDate(when) ?? '';
    }
    case 'money': return money(Math.round(Number(value) / 100));
    case 'dollars': return money(Math.round(Number(typeof value === 'object' && value && 'toNumber' in value ? (value as { toNumber(): number }).toNumber() : value)));
    case 'enum': return words(value);
    case 'percent': return `${(Number(typeof value === 'object' && value && 'toNumber' in value ? (value as { toNumber(): number }).toNumber() : value) * 100).toFixed(3)}%`;
    case 'number': {
      const n = Number(value);
      if (point.id === 'home.livingArea') return `${n.toLocaleString('en-US')} sq ft`;
      if (point.id === 'home.bedrooms') return `${n} ${n === 1 ? 'bedroom' : 'bedrooms'}`;
      if (point.id === 'home.bathrooms') return `${n} ${n === 1 ? 'bathroom' : 'bathrooms'}`;
      return String(value);
    }
    case 'flag': return value === true ? 'yes' : value === false ? 'no' : String(value);
    case 'tags': return (value as unknown[]).map(String).join(', ');
    default: return String(value);
  }
}
/** A question about whether a property tax bill is paid, late or overdue. */
export const TAX_PAYMENT_STATUS_QUESTION = /\btax(?:es| bills?)?\b.{0,40}\b(?:overdue|past due|late|delinquent|unpaid|paid(?: up)?)\b|\b(?:overdue|past due|late|delinquent|unpaid)\b.{0,20}\b(?:property\s+)?tax(?:es| bills?)?\b/i;

const notice = (reasonCode: string, id: string, title: string, body: string): AskOperationResult => ({
  status: 'READY_WITH_LIMITATIONS', reasonCode, parameters: { sources: [] }, blocks: [{ type: 'SUMMARY', id, title, body, tone: 'CAUTION', actions: [] } as AskPresentationBlock], suggestions: [],
});

async function propertyTimeZone(propertyId: string): Promise<string> {
  try { const row = await prisma.property.findUnique({ where: { id: propertyId }, select: { timezone: true } }); return safeTimezone(row?.timezone); } catch { return 'UTC'; }
}
const ROLE_RANK: Record<string, number> = { VIEWER: 0, CONTRIBUTOR: 1, OWNER: 2 };
const RANK_ROLE = ['VIEWER', 'CONTRIBUTOR', 'OWNER'] as const;
const NUMBER_FAMILY_LABEL = (family: string, value: unknown) => formatDataPointValue({ family } as unknown as DataPointDefinition, value);

/**
 * A scalar answer remains answer-first, but warranty and policy facts also show the bounded
 * canonical records behind that value. Reusing the owning handlers keeps masking, ownership
 * labels, status and field formatting aligned with the Warranties and Insurance pages. Commands
 * are intentionally removed here: this read offers safe navigation, while edits and deletes stay
 * in their owning workflows.
 */
export function coverageRecordDetailsFromResult(
  entity: 'Warranty' | 'InsurancePolicy',
  result: AskOperationResult,
  recordIds?: ReadonlySet<string>,
): AskPresentationBlock[] {
  const route = entity === 'Warranty' ? '/dashboard/warranties' : '/dashboard/insurance';
  const title = entity === 'Warranty' ? 'Warranty details' : 'Policy details';
  const source = result.blocks.find((block) => block.type === 'GROUPED_LIST');
  if (!source || source.type !== 'GROUPED_LIST') return [];
  const sections = source.sections.map((section) => ({
    ...section,
    items: section.items
      .filter((item) => !recordIds || recordIds.has(item.id))
      .map((item) => ({ ...item, href: route, actions: undefined })),
  })).filter((section) => section.items.length > 0).map((section) => ({ ...section, count: section.items.length }));
  if (!sections.length) return [];
  return [{
    ...source,
    id: entity === 'Warranty' ? 'data-point-warranty-details' : 'data-point-policy-details',
    title,
    description: 'The recorded details behind this answer. Select a record to open its full workspace.',
    sections,
    collection: undefined,
    actions: [],
  }];
}

async function coverageRecordDetailBlocks(
  userId: string,
  propertyId: string,
  entity: string,
  recordIds?: ReadonlySet<string>,
): Promise<AskPresentationBlock[]> {
  if (entity !== 'Warranty' && entity !== 'InsurancePolicy') return [];
  try {
    const result = entity === 'Warranty'
      ? await warrantiesResult(userId, propertyId, 'Show my warranties.')
      : await insurancePoliciesResult(userId, propertyId);
    return coverageRecordDetailsFromResult(entity, result, recordIds);
  } catch {
    // The requested scalar remains a truthful answer if optional presentation enrichment fails.
    return [];
  }
}

/** Shapes 3-6 (list, filter, sort/top-k, aggregate), FR-DATA-10/15. The plan is allowlisted and pure (dataPointQueryPlan); the audience floor of EVERY field the plan touches is checked here before anything is read. */
async function dataPointQueryResult(userId: string, propertyId: string, role: string, plan: QueryPlan, agreement: LegacyGrammarAgreement | null = null): Promise<AskOperationResult> {
  const t = plan.template;
  const touchedFields = [...new Set([...plan.touched, ...(plan.showField ? [plan.showField] : []), ...(plan.aggregate?.field ? [plan.aggregate.field] : [])])];
  let floor = ROLE_RANK[t.countFloor];
  for (const field of touchedFields) {
    const point = pointOf(t, field);
    floor = Math.max(floor, ROLE_RANK[point.audience]);
    if (!roleMayRead(role, point)) {
      const copy = audienceFloorCopy(point.audience);
      return notice('DATA_POINT_RESTRICTED', 'data-point-restricted', copy.title, `${point.label} is only shown to ${copy.who}, so I can't filter, rank or total by it for you. Ask the home’s owner if you need it.`);
    }
  }
  if ((ROLE_RANK[role] ?? 0) < ROLE_RANK[t.countFloor]) {
    const copy = audienceFloorCopy(t.countFloor);
    return notice('DATA_POINT_RESTRICTED', 'data-point-restricted', copy.title, `Your ${t.plural} are only shown to ${copy.who}. Ask the home’s owner if you need them.`);
  }
  const run = await runDataPointQuery(propertyId, plan, role);
  const minRole = RANK_ROLE[floor] !== 'VIEWER' ? { minRole: RANK_ROLE[floor] } : {};
  const where = ENTITY_COPY[t.entity];
  const applianceScoped = t.id === 'inventory' && plan.predicates.some((p) => p.field === 'category' && p.op === 'equals' && p.value === 'APPLIANCE');
  const conditions = [...new Set(plan.predicates.map((p) => p.describe))].filter((d) => d !== 'from today' && !(applianceScoped && d === 'category appliance'));
  const qualifier = conditions.length ? ` (${conditions.join(', ')})` : '';
  const singularLabel = applianceScoped ? 'appliance' : t.singular;
  const pluralLabel = applianceScoped ? 'appliances' : t.plural;
  const noun = (n: number) => (n === 1 ? singularLabel : pluralLabel);
  const showFam = plan.showField ? pointOf(t, plan.showField).family : null;
  const valueText = (v: unknown) => (v === null || v === undefined ? 'not recorded' : NUMBER_FAMILY_LABEL(showFam ?? 'text', v));
  const lines: string[] = []; let title = ''; let limited = false;
  if (plan.shape === 'AGGREGATE') {
    const a = run.aggregate!;
    if (a.fn === 'COUNT') {
      title = `${run.total} ${noun(run.total)}`;
      lines.push(`You have ${run.total} ${noun(run.total)}${qualifier}.`);
      if (run.groups) lines.push(`By ${plan.aggregate!.groupBy}: ${run.groups.map((g) => `${g.key.toLowerCase().replace(/_/g, ' ')} ${g.count}`).join(', ')}.`);
    } else {
      const fam = pointOf(t, a.field!).family; const label = t.fields[a.field!].label;
      title = a.value === null ? `No ${label} recorded` : `${a.fn === 'SUM' ? 'Total' : 'Average'} ${label}: ${formatDataPointValue({ family: fam } as unknown as DataPointDefinition, a.value)}`;
      lines.push(a.value === null ? `None of your ${pluralLabel}${qualifier} has a ${label} recorded, so there is nothing to ${a.fn === 'SUM' ? 'add up' : 'average'}.` : `The ${a.fn === 'SUM' ? 'total' : 'average'} ${label} across your ${pluralLabel}${qualifier} is ${formatDataPointValue({ family: fam } as unknown as DataPointDefinition, a.value)}, from ${a.counted} ${noun(a.counted)} with a recorded value.`);
      if (run.unrecorded > 0) { limited = true; lines.push(`${run.unrecorded} ${noun(run.unrecorded)} ${run.unrecorded === 1 ? 'has' : 'have'} no ${label} recorded and ${run.unrecorded === 1 ? 'is' : 'are'} not included.`); }
    }
  } else {
    const shown = run.rows.slice(0, 10);
    const sorted = plan.shape === 'TOP_K';
    title = run.total === 0 ? `No ${t.plural} match` : sorted ? (plan.limit === 1 ? `Top ${t.singular}: ${shown[0]?.label}` : `Top ${Math.min(plan.limit, run.total)} ${t.plural}`) : `${run.total} ${noun(run.total)}${qualifier}`;
    if (run.total === 0) lines.push(`No ${t.plural}${qualifier} match.`);
    else {
      lines.push(`${sorted ? `Ranked${plan.sort ? ` by ${t.fields[plan.sort.field].label}, ${plan.sort.dir === 'desc' ? 'highest' : 'lowest'} first` : ''}: ` : `${run.total} ${noun(run.total)}${qualifier}: `}${shown.map((r) => (plan.showField ? `${r.label} (${valueText(r.value)})` : r.label)).join('; ')}${!sorted && run.total > shown.length ? `; and ${run.total - shown.length} more` : ''}.`);
    }
    if (run.unrecorded > 0) { limited = true; lines.push(`${run.unrecorded} ${noun(run.unrecorded)} ${run.unrecorded === 1 ? 'has' : 'have'} no ${t.fields[plan.sort!.field].label} recorded, so ${run.unrecorded === 1 ? 'it is' : 'they are'} not ranked.`); }
  }
  // Browser run 2026-12-16: "What rooms do I have?" listed names only. Each room now says how many items it holds, so an empty room is visible.
  let summaryActions: Array<Record<string, unknown>> = [];
  if (t.id === 'rooms' && !plan.predicates.length && plan.shape !== 'AGGREGATE') {
    const rooms = await prisma.inventoryRoom.findMany({ where: { propertyId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { name: true, _count: { select: { items: true } } }, take: 50 });
    if (rooms.length) {
      const empty = rooms.filter((room) => room._count.items === 0).length;
      title = `${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'}`;
      lines.splice(0, lines.length, `${rooms.map((room) => `${room.name} (${room._count.items ? `${room._count.items} ${room._count.items === 1 ? 'item' : 'items'}` : 'no items'})`).join('; ')}.${empty ? ` ${empty} ${empty === 1 ? 'room has' : 'rooms have'} no items recorded yet.` : ''}`);
    }
    if (role !== 'VIEWER') summaryActions = [{ id: 'room-add', label: 'Add a room', message: 'Add a room', operationId: 'ROOM_CREATE', interactionType: 'START_WORKFLOW', style: 'SECONDARY' }];
  }
  const sources = plan.shape === 'AGGREGATE' || !run.rows.length ? [{ ...sourceRef('Property', propertyId), ...minRole }] : run.rows.slice(0, 10).map((r) => ({ ...sourceRef(t.entity as CompositeSourceType, r.id), ...minRole }));
  const asOf = new Date().toISOString();
  const queryReceipt = buildSemanticReadReceipt({
    facetId: agreement?.facet?.id ?? `query-${t.id}-${plan.shape.toLowerCase()}`,
    entityId: agreement?.facet?.subject?.entityId ?? `entity.${t.id}`,
    projection: plan.shape === 'AGGREGATE' ? (plan.aggregate?.fn === 'COUNT' ? 'COUNT' : 'AGGREGATE') : 'LIST',
    predicateIds: agreement?.facet?.relations.length
      ? agreement.facet.relations.map((r) => r.predicateId)
      : plan.predicates.length ? plan.predicates.map((p) => `predicate.${t.id}.${p.field}`) : [`predicate.${t.id}.all`],
    resolvedRecordIds: plan.shape === 'AGGREGATE' ? [] : run.rows.map((r) => r.id),
    confirmedCount: run.total,
    unknownCount: run.unrecorded,
    displayedCount: plan.shape === 'AGGREGATE' ? 0 : Math.min(run.rows.length, 10),
    propertyId,
    role,
    sourceType: t.entity,
    observedAt: asOf,
    answerVariantId: 'data-point-query-summary',
  });
  const detailBlocks: AskPresentationBlock[] = plan.shape === 'AGGREGATE' && plan.aggregate?.fn === 'COUNT'
    ? await coverageRecordDetailBlocks(userId, propertyId, t.entity)
    : [];
  if (t.id === 'inventory' && plan.shape === 'AGGREGATE' && run.total > 0) {
    const countItems = await prisma.inventoryItem.findMany({
      where: { propertyId, ...visibleInventoryItemWhere(), ...(applianceScoped ? { category: 'APPLIANCE' } : {}) },
      select: { id: true, name: true, category: true, condition: true, brand: true, manufacturer: true, model: true, modelNumber: true, replacementCostCents: true, purchaseCostCents: true, room: { select: { name: true } } },
      orderBy: { name: 'asc' },
      take: 20,
    });
    if (countItems.length) {
      const humanCat = (cat: string) => cat === 'HVAC' ? 'HVAC' : cat === 'ROOF_EXTERIOR' ? 'Roof & exterior' : cat === 'SMART_HOME' ? 'Smart home' : cat.charAt(0) + cat.slice(1).toLowerCase().replace(/_/g, ' ');
      const fmtDollars = (cents: number | null | undefined) => (typeof cents === 'number' && cents > 0 ? `$${Math.round(cents / 100).toLocaleString('en-US')}` : null);
      const isCostAggregate = plan.aggregate?.fn !== 'COUNT' && (plan.aggregate?.field === 'replacementCost' || plan.aggregate?.field === 'purchaseCost');
      detailBlocks.push({
        type: 'GROUPED_LIST', id: 'inventory-results', title: applianceScoped ? 'Appliances' : 'Inventory items', filters: [], description: null,
        sections: [{
          id: 'items', title: applianceScoped ? 'Appliances' : 'Items', count: run.total,
          items: countItems.map((item) => {
            const costLabel = isCostAggregate
              ? (plan.aggregate?.field === 'replacementCost'
                ? (fmtDollars(item.replacementCostCents) ? `Replacement: ${fmtDollars(item.replacementCostCents)}` : 'Replacement cost not set')
                : (fmtDollars(item.purchaseCostCents) ? `Purchase: ${fmtDollars(item.purchaseCostCents)}` : 'Purchase cost not set'))
              : null;
            return {
              id: item.id, title: item.name, entityType: 'INVENTORY_ITEM', description: null, status: item.condition, href: null,
              meta: [item.room?.name, humanCat(item.category), costLabel, [item.brand ?? item.manufacturer, item.model ?? item.modelNumber].filter(Boolean).join(' ')].filter((v): v is string => Boolean(v)),
            };
          }),
        }],
        actions: [],
      } as AskPresentationBlock);
    }
  }
  const queryResult: AskOperationResult = {
    status: limited ? 'READY_WITH_LIMITATIONS' : 'ANSWERED', reasonCode: limited ? 'DATA_POINT_QUERY_PARTIAL' : undefined,
    // BICC-ANS-005: COUNT/SUM/AVG over canonical home records is an authoritative CALCULATION (partial aggregates still compute over recorded inputs and disclose unrecorded rows).
    ...(plan.shape === 'AGGREGATE' && (plan.aggregate?.fn === 'COUNT' || run.aggregate?.value !== null) ? { calculationProvenance: 'AUTHORITATIVE_ONLY' as const } : {}),
    // A count, total, ranking or filter changes when ANY record is added, removed, edited or stops matching, which per-row sources cannot detect. It is therefore a snapshot as of `asOf`, and is NOT composable: a composite
    // never reuses it (describeSources returns null for it); asking again re-runs the plan.
    parameters: { sources, dataPointQuery: { snapshot: true, shape: plan.shape, template: t.id, asOf }, semanticExecutionReceipt: queryReceipt },
    blocks: [
      { type: 'SUMMARY', id: 'data-point-query-summary', title, body: lines.join(' '), tone: limited ? 'CAUTION' : 'DEFAULT', actions: summaryActions },
      ...detailBlocks,
      { type: 'EVIDENCE', id: 'data-point-evidence', title: 'Where this comes from', items: [{ label: `Your ${t.plural}`, source: where?.record ?? t.entity, observedAt: asOf }] },
    ] as AskPresentationBlock[],
    suggestions: [],
  };
  const queryEntailment = verifySemanticReadReceiptEntailment(queryResult);
  if (queryEntailment.outcome === 'FAIL') {
    return notice('DATA_POINT_RECEIPT_ENTAILMENT_FAILED', 'data-point-receipt-entailment-failed', 'I could not verify that answer', 'The read receipt failed structural entailment verification.');
  }
  return queryResult;
}


/** One summary for a multi-part question: each facet's own answer (value, limitation or notice) in order, with the union of their sources, so no facet is silently dropped. */
function mergeFacetResults(results: AskOperationResult[]): AskOperationResult {
  const summaries = results.map((r) => r.blocks.find((b) => (b as { type: string }).type === 'SUMMARY') as { title?: string; body?: string } | undefined);
  const evidence = results.flatMap((r) => ((r.blocks.find((b) => (b as { type: string }).type === 'EVIDENCE') as { items?: unknown[] } | undefined)?.items ?? []));
  const sources = results.flatMap((r) => ((r.parameters as { sources?: Array<Record<string, unknown>> } | undefined)?.sources ?? []));
  const seen = new Set<string>(); const uniqueSources = sources.filter((x) => { const k = JSON.stringify(x); if (seen.has(k)) return false; seen.add(k); return true; });
  const allAnswered = results.every((r) => r.status === 'ANSWERED');
  return {
    status: allAnswered ? 'ANSWERED' : 'READY_WITH_LIMITATIONS', reasonCode: results.find((r) => r.reasonCode)?.reasonCode,
    parameters: { dataPointRead: { pointIds: [...new Set(results.flatMap((r) => ((r.parameters as { dataPointRead?: { pointIds?: string[] } } | undefined)?.dataPointRead?.pointIds ?? [])))] }, sources: uniqueSources },
    blocks: [
      { type: 'SUMMARY', id: 'data-point-summary', title: summaries.map((x) => x?.title ?? '').filter(Boolean).join(' · '), body: summaries.map((x) => x?.body ?? '').filter(Boolean).join(' '), tone: allAnswered ? 'DEFAULT' : 'CAUTION', actions: [] },
      { type: 'EVIDENCE', id: 'data-point-evidence', title: 'Where this comes from', items: evidence },
    ] as AskPresentationBlock[],
    suggestions: [],
  };
}

export interface DataPointReadSemanticOptions {
  readonly semanticProvider?: SemanticUnderstandingProvider | null;
  readonly semanticProviderPolicy?: SemanticProviderPolicy;
  readonly evaluationMode?: 'PRODUCTION_SHORT_CIRCUIT' | 'DUAL_PRODUCER';
  /** The homeowner's answer to a "no A or B" question (a typed clarification option), re-applied to this same message. */
  readonly coordinationReading?: NegativeOrReading;
  /** Typed clarification choices (stored server-side, never from the client): which reading of "no manual or receipt", or which two quotes to compare. */
  readonly documentMode?: 'EITHER_MISSING' | 'BOTH_MISSING';
  readonly boundQuoteIds?: readonly [string, string];
}

function attachOrchestrationParameters(
  result: AskOperationResult,
  orchestration: Awaited<ReturnType<typeof interpretWithSemanticProducers>>,
): AskOperationResult {
  return {
    ...result,
    parameters: {
      ...(result.parameters ?? {}),
      providerOrchestration: {
        reconciliationStatus: orchestration.reconciliationStatus,
        shortCircuitedProvider: orchestration.shortCircuitedProvider,
        providerStatus: orchestration.providerResult?.status ?? null,
        matchedJobMatches: orchestration.plan.facets
          .map((f) => f.evidence.jobMatch)
          .filter((j): j is string => Boolean(j)),
        disagreements: orchestration.disagreements,
        ...(orchestration.providerResult?.failureReason
          ? { failureReason: orchestration.providerResult.failureReason }
          : {}),
      },
    },
  };
}

async function tryExecuteWithSemanticOrchestration(input: {
  readonly userId: string;
  readonly propertyId: string;
  readonly role: string;
  readonly message: string;
  readonly timeZone: string;
  readonly evaluationMode: 'PRODUCTION_SHORT_CIRCUIT' | 'DUAL_PRODUCER';
  readonly provider: SemanticUnderstandingProvider | null;
  readonly policy: SemanticProviderPolicy;
  readonly dynamicEntities?: readonly DynamicPlaceholderEntityCandidate[];
  readonly dynamicQuotes?: readonly DynamicQuoteCandidate[];
}): Promise<{
  readonly result: AskOperationResult;
  readonly isProviderFailure: boolean;
} | null> {
  if (!input.provider) {
    return null;
  }
  const orchestration = await interpretWithSemanticProducers({
    rawText: input.message,
    evaluationMode: input.evaluationMode,
    provider: input.provider,
    policy: input.policy,
    dynamicEntities: input.dynamicEntities,
    dynamicQuotes: input.dynamicQuotes,
  });

  if (orchestration.reconciliationStatus === 'MATERIAL_DISAGREEMENT') {
    return {
      result: attachOrchestrationParameters(
        notice(
          'DATA_POINT_SEMANTIC_AGREEMENT_REQUIRED',
          'data-point-semantic-disagreement',
          'I need to confirm what you meant',
          'Two independent interpretations of your question disagreed materially, so I did not run this read automatically. Try rephrasing more specifically.',
        ),
        orchestration,
      ),
      isProviderFailure: false,
    };
  }

  if (orchestration.plan.outcome === 'MATCH' || orchestration.plan.outcome === 'BOUNDARY') {
    const execRes = await executeCrossDomainOnProperty({
      propertyId: input.propertyId,
      userId: input.userId,
      role: input.role,
      propertyAuthorized: true,
      rawText: input.message,
      timeZone: input.timeZone,
      planOverride: orchestration.plan,
    });
    if (execRes.execution.status !== 'NONE_FITS') {
      return {
        result: attachOrchestrationParameters(execRes.operationResult, orchestration),
        isProviderFailure: false,
      };
    }
  }

  if (
    orchestration.providerResult?.status === 'PROVIDER_UNAVAILABLE'
    || orchestration.providerResult?.status === 'SCHEMA_INVALID'
  ) {
    return {
      result: attachOrchestrationParameters(
        notice(
          orchestration.providerResult.status,
          'data-point-provider-unavailable',
          'I could not complete an AI-expanded interpretation right now',
          'The structured semantic interpreter was unavailable or exceeded safety limits. Try rephrasing using direct terms.',
        ),
        orchestration,
      ),
      isProviderFailure: true,
    };
  }

  return null;
}

/** Data points read by naming one of the household's records (a claim, record, task, milestone or item). */
const RECORD_NAMED_ENTITIES: ReadonlySet<string> = new Set(['PropertyRecord', 'PropertyRecordVersion', 'Claim', 'ClaimChecklistItem', 'ClaimTimelineEvent', 'ClaimDocument', 'HomeBuyerTask', 'BuyerJourneyMilestone', 'SaleReadinessItem']);
const MAX_UNKNOWN_NAME_TOKENS = 8;

/** True only when the typed grammar agreed on the entity, a field and a single-value read, and the one thing it could not resolve is a contiguous run of words (the record's name). */
function unknownRecordName(agreement: LegacyGrammarAgreement | null, point: DataPointDefinition): boolean {
  if (!agreement || agreement.outcome !== 'DISAGREE' || agreement.reasonCode !== 'GRAMMAR_HAS_UNRESOLVED_MEANING' || !RECORD_NAMED_ENTITIES.has(point.entity)) return false;
  const facet = agreement.facet;
  const spans = agreement.plan.unresolvedSpans;
  if (!facet || !facet.fields.length || facet.projection !== 'DETAIL' || facet.requestClass !== 'DATA_QUERY' || !spans.length || spans.length > MAX_UNKNOWN_NAME_TOKENS) return false;
  if (facet.subject?.entityId !== PRISMA_ENTITY_TO_BASIC_READ_SUBJECT[point.entity]) return false;
  const ordered = [...spans].sort((left, right) => left.start - right.start);
  // one run: only whitespace or a joining word between consecutive unresolved words ("will and trust"), so a stray unrelated word elsewhere in the question still fails closed
  return ordered.every((span, index) => index === 0 || /^\s*(?:(?:and|or|of|the|a|an|for|to|in|on|&)\s+)*$/i.test(agreement.plan.rawText.slice(ordered[index - 1].end, span.start)));
}

export async function dataPointReadResult(
  userId: string,
  propertyId: string,
  message: string,
  forcedPoint?: DataPointDefinition,
  options?: DataPointReadSemanticOptions,
): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const role = String(access.role);
  // Browser run 2026-12-13: "are my property taxes overdue" / "what about the overdue taxes on my property?" A tax bill record holds amounts and due
  // dates, never whether a bill was paid, so the question is answered as exactly that instead of a grammar refusal or a bill amount.
  if (!forcedPoint && TAX_PAYMENT_STATUS_QUESTION.test(message)) {
    return notice('DATA_POINT_TAX_PAYMENT_STATUS_NOT_RECORDED', 'data-point-tax-payment-status', 'I can’t tell whether your property taxes are paid',
      'Your tax records hold bill amounts and due dates, but not whether a bill was paid or is overdue. Your county tax office or your mortgage servicer (if taxes are paid from escrow) can confirm it. Ask “what is my property tax bill” for the amount and due dates on record.');
  }
  const roomCount = !forcedPoint && message.match(INVENTORY_ROOM_COUNT_QUESTION);
  if (roomCount) {
    const roomName = roomCount[1];
    const roomWhere = { propertyId, ...visibleInventoryItemWhere(), room: { name: { equals: roomName, mode: 'insensitive' as const } } };
    const total = await prisma.inventoryItem.count({ where: roomWhere });
    const roomItems = total
      ? await prisma.inventoryItem.findMany({
          where: roomWhere,
          select: { id: true, name: true, category: true, condition: true, brand: true, manufacturer: true, model: true, modelNumber: true },
          orderBy: { name: 'asc' },
          take: 20,
        })
      : [];
    const label = roomName.replace(/\b\w/g, (letter) => letter.toUpperCase());
    const humanCat = (cat: string) => cat === 'HVAC' ? 'HVAC' : cat === 'ROOF_EXTERIOR' ? 'Roof & exterior' : cat === 'SMART_HOME' ? 'Smart home' : cat.charAt(0) + cat.slice(1).toLowerCase().replace(/_/g, ' ');
    const asOf = new Date().toISOString();
    const listBlock: AskPresentationBlock[] = roomItems.length ? [{
      type: 'GROUPED_LIST', id: 'inventory-results', title: `${label} items`, filters: [], description: null,
      sections: [{
        id: 'items', title: label, count: total,
        items: roomItems.map((item) => ({
          id: item.id, title: item.name, entityType: 'INVENTORY_ITEM', description: null, status: item.condition, href: null,
          meta: [humanCat(item.category), [item.brand ?? item.manufacturer, item.model ?? item.modelNumber].filter(Boolean).join(' ')].filter((v): v is string => Boolean(v)),
        })),
      }],
      actions: [],
    } as AskPresentationBlock] : [];
    return {
      status: 'ANSWERED', calculationProvenance: 'AUTHORITATIVE_ONLY',
      parameters: { sources: [{ ...sourceRef('Property', propertyId) }], dataPointQuery: { snapshot: true, shape: 'AGGREGATE', template: INVENTORY_ROOM_COUNT_TEMPLATE, roomName: roomName.toLowerCase(), asOf } },
      blocks: [
        { type: 'SUMMARY', id: 'inventory-room-count-summary', title: `${total} ${total === 1 ? 'item' : 'items'} in your ${label}`, body: total ? 'Open any item below to see its details.' : `No items are saved in your ${label} yet.`, tone: 'DEFAULT', actions: [] },
        ...listBlock,
        { type: 'EVIDENCE', id: 'inventory-room-count-evidence', title: 'Where this comes from', items: [{ label: `Inventory assigned to ${label}`, source: 'Home inventory record', observedAt: asOf }] },
      ],
      suggestions: [],
    };
  }
  // The planner is pure: the property's timezone is read here and passed in, so calendar periods (this month, next week) use the property's calendar, not UTC.
  const timeZone = await propertyTimeZone(propertyId);
  const queryOutcome = forcedPoint ? ({ kind: 'NONE' } as const) : planDataPointQuery(message, new Date(), timeZone);
  const providerPolicy = options?.semanticProviderPolicy ?? resolveDefaultSemanticProviderPolicy();
  const activeSemanticProvider: SemanticUnderstandingProvider | null =
    options?.semanticProvider !== undefined
      ? options.semanticProvider
      : providerPolicy.approvalStatus === 'APPROVED_FOR_STRUCTURED_PLANNING'
        ? new GeminiSemanticUnderstandingProvider()
        : null;
  const evaluationMode = options?.evaluationMode ?? 'PRODUCTION_SHORT_CIRCUIT';
  let deferredProviderFailure: AskOperationResult | null = null;
  let orchestrationAttempted = false;

  if (!forcedPoint) {
    // "appliances with open recalls and no active warranty" joins two records. The dedicated combined answer owns it; the cross-domain recall review would only
    // answer the recall half and say the warranty half was left out.
    const recallWarranty = await recallsWithWarrantyAnswer(propertyId, message, role !== 'VIEWER');
    if (recallWarranty) return recallWarranty;
    const authorizedProviderContext: AuthorizedProviderContext | null = activeSemanticProvider
      ? await loadAuthorizedProviderContext(propertyId)
      : null;

    const slicePlan = parseDeterministicSemanticRequest(
      message,
      authorizedProviderContext || options?.coordinationReading
        ? { ...(authorizedProviderContext ? { dynamicEntities: authorizedProviderContext.dynamicEntities } : {}), ...(options?.coordinationReading ? { coordinationReading: options.coordinationReading } : {}) }
        : undefined,
    );
    const sliceJob = slicePlan.outcome === 'MATCH' ? slicePlan.facets[0]?.evidence.jobMatch : null;
    if (
      slicePlan.outcome === 'BOUNDARY'
      || sliceJob === 'query.inventory_item.relation_boolean'
      || sliceJob === 'job.inventory.replacement_guidance'
      || sliceJob === 'job.maintenance.create'
    ) {
      const sliceExecution = await executeSliceOnProperty({
        propertyId,
        role,
        propertyAuthorized: true,
        rawText: message,
        ...(options?.coordinationReading ? { coordinationReading: options.coordinationReading } : {}),
      });
      return withUnappliedAmountComparison(sliceExecution.operationResult, message);
    }

    // The typed choices a homeowner made on a clarification card are re-applied to this same message at every cross-domain parse and execution below.
    const chosen = {
      ...(options?.documentMode ? { documentMode: options.documentMode } : {}),
      ...(options?.boundQuoteIds ? { boundQuoteIds: options.boundQuoteIds } : {}),
    };
    const crossDomainParsed = parseCrossDomainSemanticRequest(
      message,
      authorizedProviderContext || Object.keys(chosen).length > 0
        ? { ...(authorizedProviderContext ? { dynamicQuotes: authorizedProviderContext.dynamicQuotes } : {}), ...chosen }
        : undefined,
    );
    const isCompleteDeterministicCrossDomain =
      !crossDomainParsed.clarification
      && (
        crossDomainParsed.plan.outcome === 'BOUNDARY'
        || (crossDomainParsed.plan.outcome === 'MATCH' && crossDomainParsed.plan.unresolvedSpans.length === 0)
      );

    const isAuthoritativeAggregatePlan = queryOutcome.kind === 'PLAN'
      && queryOutcome.plan.shape === 'AGGREGATE'
      && queryOutcome.plan.aggregate?.fn !== 'COUNT';
    if (
      !isAuthoritativeAggregatePlan
      && (
        crossDomainParsed.clarification
        || crossDomainParsed.plan.outcome === 'BOUNDARY'
        || (isCompleteDeterministicCrossDomain && evaluationMode === 'PRODUCTION_SHORT_CIRCUIT')
        || (!activeSemanticProvider && crossDomainParsed.plan.outcome === 'MATCH')
      )
    ) {
      const crossDomainExecution = await executeCrossDomainOnProperty({
        propertyId,
        userId,
        role,
        propertyAuthorized: true,
        rawText: message,
        timeZone,
        ...chosen,
      });
      // The typed stack answers only what it can execute. A plan whose every facet has no enabled owner (a job family no rollout registers,
      // e.g. a single named-item field read) executed nothing and must not become the answer: the audited single-value reader below, still
      // gated by typed-grammar agreement, answers it. Clarifications, boundaries and any executed facet are returned as before.
      const typedStackExecutedNothing = crossDomainExecution.execution.status === 'PARTIAL'
        && !crossDomainParsed.clarification
        && crossDomainExecution.execution.facetResults.length > 0
        && crossDomainExecution.execution.facetResults.every((facet) => facet.status === 'UNRESOLVED' && facet.owner.owner === 'UNRESOLVED');
      if (
        !typedStackExecutedNothing
        && (
          crossDomainExecution.execution.status !== 'NONE_FITS'
          || crossDomainParsed.plan.outcome === 'MATCH'
          || Boolean(crossDomainParsed.clarification)
        )
      ) {
        return withUnappliedAmountComparison(crossDomainExecution.operationResult, message, appliedAmountOverCents(crossDomainParsed.plan));
      }
    }

    if (mayNeedDynamicQuoteResolution(message)) {
      const quoteCrossDomainExecution = await executeCrossDomainOnProperty({
        propertyId,
        userId,
        role,
        propertyAuthorized: true,
        rawText: message,
        timeZone,
        ...chosen,
      });
      if (quoteCrossDomainExecution.execution.status !== 'NONE_FITS') {
        return withUnappliedAmountComparison(quoteCrossDomainExecution.operationResult, message);
      }
    }

    // Invoke FR-UND provider expansion/reconciliation before legacy keyword/query branches so
    // unresolved, NONE_FITS, ambiguous, or DUAL_PRODUCER prompts are never prematurely captured or
    // rejected by legacy matchers before the provider sees the protected prompt.
    if (activeSemanticProvider) {
      orchestrationAttempted = true;
      const orchestrated = await tryExecuteWithSemanticOrchestration({
        userId,
        propertyId,
        role,
        message,
        timeZone,
        evaluationMode,
        provider: activeSemanticProvider,
        policy: providerPolicy,
        dynamicEntities: authorizedProviderContext?.dynamicEntities,
        dynamicQuotes: authorizedProviderContext?.dynamicQuotes,
      });
      if (orchestrated) {
        if (!orchestrated.isProviderFailure) {
          return orchestrated.result;
        }
        // Preserve deterministic legacy fallback availability on provider outages (FR-UND-6).
        deferredProviderFailure = orchestrated.result;
      }
    }

  }
  // A multi-part question ("what is my deductible and when does my insurance policy expire") has several facets: each is read through the ordinary single-point path and all are answered in one summary.
  if (!forcedPoint && queryOutcome.kind === 'NONE') {
    const facets = resolveDataPointsMulti(message);
    if (facets.length >= 2) return mergeFacetResults(await Promise.all(facets.map((facet) => dataPointReadResult(userId, propertyId, message, facet, options))));
  }
  if (queryOutcome.kind === 'CLARIFY') return notice(queryOutcome.reasonCode, 'data-point-query-clarify', queryOutcome.title, queryOutcome.body);
  if (queryOutcome.kind === 'PLAN') {
    let queryAgreement: LegacyGrammarAgreement | null = null;
    const isDeterministicAggregate = queryOutcome.plan.shape === 'AGGREGATE' && queryOutcome.plan.aggregate?.fn !== 'COUNT';
    if (!forcedPoint && !isDeterministicAggregate) {
      const projection = queryOutcome.plan.shape === 'AGGREGATE' && queryOutcome.plan.aggregate?.fn === 'COUNT'
        ? 'COUNT'
        : /\bdetails?\b/i.test(message) ? 'DETAIL' : 'LIST';
      queryAgreement = dataPointReadGrammarAgreement(message, {
        prismaEntity: queryOutcome.plan.template.entity,
        projection,
      });
      if (!queryAgreement || queryAgreement.outcome !== 'AGREE') {
        return deferredProviderFailure
          ?? notice('DATA_POINT_SEMANTIC_AGREEMENT_REQUIRED', 'data-point-semantic-agreement-required', agreementRefusalCopy(message).title, agreementRefusalCopy(message).body);
      }
    }
    return dataPointQueryResult(userId, propertyId, role, queryOutcome.plan, queryAgreement);
  }
  const point = forcedPoint ?? resolveDataPoint(message);
  if (!point) {
    if (deferredProviderFailure) {
      return deferredProviderFailure;
    }
    if (!forcedPoint && activeSemanticProvider && !orchestrationAttempted) {
      const authorizedProviderContext = await loadAuthorizedProviderContext(propertyId);
      const orchestrated = await tryExecuteWithSemanticOrchestration({
        userId,
        propertyId,
        role,
        message,
        timeZone,
        evaluationMode,
        provider: activeSemanticProvider,
        policy: providerPolicy,
        dynamicEntities: authorizedProviderContext.dynamicEntities,
        dynamicQuotes: authorizedProviderContext.dynamicQuotes,
      });
      if (orchestrated) {
        return orchestrated.result;
      }
    }
    // Cross-domain FRD §15: a message with verified subject evidence but no validated plan gets the specific, defect-counted recovery; anything else keeps the generic reply.
    const inDomainRecovery = !forcedPoint ? inDomainNotUnderstoodResult(message) : null;
    if (inDomainRecovery) {
      askUnderstandingCoverageGapTotal.inc({ kind: 'IN_DOMAIN_NOT_UNDERSTOOD', area: String(inDomainRecovery.parameters?.recoveryArea ?? 'unknown') });
      return inDomainRecovery;
    }
    // A compare request naming two things nothing recognised is answered as that, not with a data-point example about something never asked (live prompt #20).
    const compareSubjects = !forcedPoint ? parseCompareSubjects(message) : null;
    if (compareSubjects) {
      const copy = unresolvedCompareCopy(compareSubjects);
      return notice('COMPARE_SUBJECTS_NOT_RECOGNIZED', 'data-point-unidentified', copy.title, copy.body);
    }
    return notice('DATA_POINT_NOT_IDENTIFIED', 'data-point-unidentified', 'Which detail do you mean?', 'Tell me the detail and the item, for example “the serial number of my refrigerator” or “when my furnace was installed”.');
  }
  let singlePointAgreement: LegacyGrammarAgreement | null = null;
  if (!forcedPoint) {
    // The household's own record titles resolve the words of a named record ("my roof permit"); nothing else about the question is forgiven.
    const namedLabels = await loadAuthorizedNamedLabels(propertyId, role, point);
    singlePointAgreement = dataPointReadGrammarAgreement(message, {
      prismaEntity: point.entity,
      projection: 'DETAIL',
    }, namedLabels.length ? { namedLabels } : undefined);
    if (!singlePointAgreement || singlePointAgreement.outcome !== 'AGREE') {
      // The grammar understood the whole question except one run of words, and the point is read by naming a record ("what type of document is my gazebo plan"): the
      // household has no record under that name that this role may see, so say exactly that. Nothing is read or answered, and a record the role may not see reads the
      // same as one that does not exist.
      if (unknownRecordName(singlePointAgreement, point)) {
        const where = ENTITY_COPY[point.entity];
        // No record of this kind is visible to this role at all: the same "none recorded yet" answer the reader gives (a hidden record reads exactly like an empty list).
        if (!namedLabels.length) return notice('DATA_POINT_NO_INVENTORY', 'data-point-no-inventory', where.none ?? `No ${where.plural} are recorded yet`, where.none ? 'Add it to your home record and I can tell you.' : `Add it to your home record and I can tell you its details.`);
        return notice('DATA_POINT_ITEM_NOT_FOUND', 'data-point-item-not-found', `I don’t see that in your ${where.collection}`, `${point.label} comes from the ${where.singular} record. Name one you have recorded, or add it first.`);
      }
      return deferredProviderFailure
        ?? notice('DATA_POINT_SEMANTIC_AGREEMENT_REQUIRED', 'data-point-semantic-agreement-required', agreementRefusalCopy(message).title, agreementRefusalCopy(message).body);
    }
  }
  if (!roleMayRead(role, point)) {
    const copy = audienceFloorCopy(point.audience);
    return notice('DATA_POINT_RESTRICTED', 'data-point-restricted', copy.title, `${point.label} is only shown to ${copy.who}. Ask the home’s owner if you need it.`);
  }
  let readPoint = point;
  let read = await readDataPoint(propertyId, role, point, message);
  // "How old is my furnace?" with no install date recorded: the purchase date is the nearest recorded start, said as such (never presented as the install date).
  let ageFromPurchase = false;
  if (point.id === 'item.installedOn' && /\bhow old\b|\bage\b/i.test(message) && read.status === 'NOT_RECORDED') {
    const purchased = DATA_POINT_BY_ID.get('item.purchasedOn');
    if (purchased && roleMayRead(role, purchased)) { const other = await readDataPoint(propertyId, role, purchased, message); if (other.rows.some((r) => r.value !== null && r.value !== '')) { read = other; readPoint = purchased; ageFromPurchase = true; } }
  }
  // "When is my closing date?" is a buyer or a seller question: when the home has no record of the kind the wording leans to, the other kind answers it.
  const alternateId = ALTERNATE_POINT[point.id]; const alternate = alternateId ? DATA_POINT_BY_ID.get(alternateId) : undefined;
  if (read.status === 'ITEM_NOT_FOUND' && alternate && roleMayRead(role, alternate)) { const other = await readDataPoint(propertyId, role, alternate, message); if (other.status !== 'ITEM_NOT_FOUND') { read = other; readPoint = alternate; } }

  const where = ENTITY_COPY[readPoint.entity];
  if (read.status === 'AMBIGUOUS' && !read.rows.length) return notice('DATA_POINT_AMBIGUOUS', 'data-point-ambiguous', `Which ${where.singular} do you mean?`, `${read.candidateCount ?? 'More than one'} ${where.plural} could match. Name the one you mean more specifically and I’ll tell you ${readPoint.label.charAt(0).toLowerCase()}${readPoint.label.slice(1)}.`);
  if (read.status === 'AMBIGUOUS') return notice('DATA_POINT_AMBIGUOUS', 'data-point-ambiguous', `Which ${where.singular} do you mean?`, `You have more than one: ${read.rows.map((r) => r.name).join(', ')}. Name one and I’ll tell you ${readPoint.label.charAt(0).toLowerCase()}${readPoint.label.slice(1)}.`);
  if (read.status === 'ITEM_NOT_FOUND') return notice('DATA_POINT_NO_INVENTORY', 'data-point-no-inventory', where.none ?? `No ${where.plural} are recorded yet`, where.none ? 'Add it to your home record and I can tell you.' : `Add it to your home record and I can tell you its details.`);
  if (read.status === 'NO_ITEM_NAMED' && namedTaxYears(message).length) return notice('DATA_POINT_ITEM_NOT_FOUND', 'data-point-year-not-found', `No ${namedTaxYears(message)[0]} record`, `I don’t have an active ${where.singular} for that tax year. Ask without a year and I’ll use your latest.`);
  if (read.status === 'NO_ITEM_NAMED') return notice('DATA_POINT_ITEM_NOT_FOUND', 'data-point-item-not-found', `I don’t see that in your ${where.collection}`, `${readPoint.label} comes from the ${where.singular} record. Name one you have recorded, or add it first.`);
  const present = read.rows.filter((r) => r.value !== null && r.value !== '' && !(Array.isArray(r.value) && r.value.length === 0));
  if (read.status === 'NOT_RECORDED') {
    const names = read.rows.map((r) => r.name).join(' and ');
    return notice('DATA_POINT_NOT_RECORDED', 'data-point-not-recorded', `${readPoint.label.replace(/^The /, 'The ')} for your ${names} isn’t recorded`, `Nothing is saved for this yet. You can add it by editing the record, and then I can tell you.`);
  }
  // A cancelled / not-needed child is worded as a recorded past value, never as a current obligation ("is due" is not used for it).
  const sentences = present.map((r) => (r.historicalStatus ? `Your ${r.name} is ${r.historicalStatus}. Its recorded ${readPoint.family === 'date' ? 'date' : 'value'} was ${formatDataPointValue(readPoint, r.value)}.` : `Your ${r.name} ${readPoint.sentence} ${formatDataPointValue(readPoint, r.value)}.${ageSentence(readPoint, r.value, message)}`));
  if (ageFromPurchase) sentences.unshift('No install date is recorded, so this goes by the purchase date.');
  const missing = read.rows.length - present.length;
  if (missing > 0) sentences.push(`${missing === 1 ? 'One matching item has' : `${missing} matching items have`} nothing recorded for this.`);
  // Provenance/confidence limitation (FR-REC-2): a low-confidence or self-entered record is not stated plainly.
  const limits = [...new Set(present.map((r) => r.limitation).filter((x): x is string => Boolean(x)))];
  sentences.push(...limits);
  const singlePointReceipt = buildSemanticReadReceipt({
    facetId: singlePointAgreement?.facet?.id ?? `point-${readPoint.id}`,
    entityId: singlePointAgreement?.facet?.subject?.entityId ?? `entity.${readPoint.entity}`,
    projection: 'DETAIL',
    predicateIds: [`predicate.${readPoint.id}.present`],
    resolvedRecordIds: present.map((r) => r.id),
    confirmedCount: present.length,
    unknownCount: missing,
    displayedCount: present.length,
    propertyId,
    role,
    sourceType: readPoint.entity,
    answerVariantId: 'data-point-summary',
  });
  const detailBlocks = await coverageRecordDetailBlocks(userId, propertyId, readPoint.entity, new Set(present.map((row) => row.id)));
  const singlePointResult: AskOperationResult = {
    status: missing > 0 || limits.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED', reasonCode: missing > 0 ? 'DATA_POINT_PARTIAL' : limits.length ? 'DATA_POINT_LIMITED_PROVENANCE' : undefined,
    // `dataPointRead` names the reviewed data point(s) whose VALUE this answer states, so the delivery gate can check the answer against the question without a text-similarity guess.
    parameters: { dataPointRead: { pointIds: [readPoint.id] }, semanticExecutionReceipt: singlePointReceipt, sources: present.map((r) => ({ ...sourceRef((r.sourceType ?? readPoint.entity) as CompositeSourceType, r.id), ...(readPoint.audience !== 'VIEWER' ? { minRole: readPoint.audience } : {}) })) },
    blocks: [
      { type: 'SUMMARY', id: 'data-point-summary', title: `${readPoint.label}: ${present.map((r) => formatDataPointValue(readPoint, r.value)).join('; ')}`, body: sentences.join(' '), tone: missing > 0 || limits.length ? 'CAUTION' : 'DEFAULT', actions: [] },
      ...detailBlocks,
      { type: 'EVIDENCE', id: 'data-point-evidence', title: 'Where this comes from', items: present.map((r) => ({ label: r.name, source: `${where.record}${r.roomName ? ` (${r.roomName})` : ''}`, observedAt: null })) },
    ] as AskPresentationBlock[],
    suggestions: [],
  };
  const singlePointEntailment = verifySemanticReadReceiptEntailment(singlePointResult);
  if (singlePointEntailment.outcome === 'FAIL') {
    return notice('DATA_POINT_RECEIPT_ENTAILMENT_FAILED', 'data-point-receipt-entailment-failed', 'I could not verify that answer', 'The single-point read receipt failed structural entailment verification.');
  }
  return singlePointResult;
}

/** The data-point read capability, exported so it can be exercised directly. */
export const handleDataPointRead: Parameters<typeof registerCapabilityHandler>[1] = async (envelope, deps) => {
  const requestedId = envelope.launchContext?.dataPointId;
  const forcedPoint = requestedId ? DATA_POINT_BY_ID.get(requestedId) : undefined;
  // A server-authored launch id that is no longer catalogued fails closed; it
  // is never silently reinterpreted from message text.
  if (requestedId && !forcedPoint) return notice('DATA_POINT_NOT_IDENTIFIED', 'data-point-unidentified', 'That home detail is not available', 'Ask for the detail again and I’ll use the current home-data catalogue.');
  const requiredSlots = envelope.launchContext?.dataPointRequiredSlots ?? [];
  if (requiredSlots.length) return notice('DATA_POINT_REQUIRED_SLOT_MISSING', 'data-point-required-slot', 'I need one more detail', `Tell me ${requiredSlots.join(' and ')} so I can read the right home record.`);
  // The entity a plan carried across facets and a short allowlist of parameters (an item name, a tax year) are turned into words the ordinary reader already understands, so they are matched against the home's own records under
  // this caller's authorization. Any other model-chosen key is refused, never guessed: that would recreate the raw-predicate path FR-DATA-15 forbids.
  const hinted = applyLaunchHints(envelope.message, { entityRef: envelope.launchContext?.dataPointEntityRef, parameters: envelope.launchContext?.dataPointParameters });
  if (hinted.kind === 'UNSUPPORTED') return notice('DATA_POINT_PARAMETERS_UNSUPPORTED', 'data-point-parameters-unsupported', 'I need a simpler question', 'Ask for the recorded detail directly. Filtered and grouped questions use only reviewed query templates.');
  // A typed clarification option chosen by the homeowner (supplied by the server from the stored option, never by the client): validated against the closed set of readings.
  const coordinationReading: NegativeOrReading | undefined = clarifiedReadingFrom(envelope.suppliedInput);
  const documentMode = clarifiedDocumentModeFrom(envelope.suppliedInput);
  const boundQuoteIds = clarifiedQuoteIdsFrom(envelope.suppliedInput);
  const semanticOptions: DataPointReadSemanticOptions | undefined =
    (deps && (deps.semanticProvider !== undefined || deps.semanticProviderPolicy !== undefined || deps.semanticEvaluationMode !== undefined)) || coordinationReading || documentMode || boundQuoteIds
      ? {
          ...(deps?.semanticProvider !== undefined ? { semanticProvider: deps.semanticProvider } : {}),
          ...(deps?.semanticProviderPolicy !== undefined ? { semanticProviderPolicy: deps.semanticProviderPolicy } : {}),
          ...(deps?.semanticEvaluationMode !== undefined ? { evaluationMode: deps.semanticEvaluationMode } : {}),
          ...(coordinationReading ? { coordinationReading } : {}),
          ...(documentMode ? { documentMode } : {}),
          ...(boundQuoteIds ? { boundQuoteIds } : {}),
        }
      : undefined;
  return dataPointReadResult(envelope.userId, envelope.propertyId!, hinted.message, forcedPoint, semanticOptions);
};
registerCapabilityHandler('data-point-read.read', handleDataPointRead);
