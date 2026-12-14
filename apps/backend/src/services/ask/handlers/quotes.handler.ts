// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { ServiceCategory } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { NEGOTIATION_QUOTE_WORKSPACE_ACTION_ID, NEGOTIATION_QUOTE_WORKSPACE_MESSAGE } from '../support/negotiationShieldStart';
import { getQuoteComparisonWorkspace, getWorkspaceComparability } from '../../quoteComparison.service';
import { money, humanDate, titleCase } from '../askFormatting';
import { quoteQualifierWords } from '../support/provisionalRead';
import { askContextFingerprint, durableFreeTextClarification, QuoteWorkspaceCommandInputSchema, ensurePropertyAccess } from '../askHandlerSupport';
import { PRICE_COMMAND_ACTION_IDS, PRICE_COMMAND_MESSAGES } from '../support/priceFinalizationCommand';
import { SERVICE_QUOTE_OUTCOME_CONSENT_COPY } from '../../quoteOutcomeConsentCopy';
import { QUOTE_COMMAND_ACTION_IDS, QUOTE_COMMAND_MESSAGES, QUOTE_ENTITY_TYPE, QUOTE_WORKSPACE_ENTITY_TYPE } from '../support/quoteComparisonCommand';

/** The declared Open on another quote comparison (FRD v1.464). It re-runs the review focused on that comparison; the message is the review's own. */
export const QUOTE_OPEN_WORKSPACE_ACTION_ID = 'quote-comparison-open-workspace';

export async function quoteWorkspaceContextVersion(propertyId: string): Promise<string> {
  const workspaces = await prisma.quoteComparisonWorkspace.findMany({ where: { propertyId }, select: { id: true, status: true, updatedAt: true }, orderBy: { id: 'asc' } });
  return askContextFingerprint(workspaces.map((workspace) => [workspace.id, workspace.status, workspace.updatedAt.toISOString()]));
}

function serviceCategoryFromMessage(message: string): ServiceCategory | null {
  const categories: Array<[RegExp, ServiceCategory]> = [
    [/\b(?:roof|roofing)\b/i, ServiceCategory.ROOFING], [/\bplumb/i, ServiceCategory.PLUMBING],
    [/\belectric/i, ServiceCategory.ELECTRICAL], [/\b(?:hvac|heating|cooling|furnace|air conditioner)\b/i, ServiceCategory.HVAC],
    [/\b(?:clean|cleaning)\b/i, ServiceCategory.CLEANING], [/\b(?:paint|painting)\b/i, ServiceCategory.PAINTING],
    [/\b(?:landscap|yard)\b/i, ServiceCategory.LANDSCAPING], [/\b(?:appliance)\b/i, ServiceCategory.APPLIANCE_REPAIR],
    [/\b(?:inspect|inspection)\b/i, ServiceCategory.INSPECTION], [/\b(?:warranty)\b/i, ServiceCategory.WARRANTY],
    [/\b(?:insurance|coverage)\b/i, ServiceCategory.INSURANCE],
    [/\bwater heater\b/i, ServiceCategory.WATER_HEATER], [/\bfoundation\b/i, ServiceCategory.FOUNDATION], [/\b(?:windows?|doors?)\b/i, ServiceCategory.WINDOWS_DOORS],
    [/\binsulat/i, ServiceCategory.INSULATION], [/\bgutters?\b/i, ServiceCategory.GUTTERS], [/\bsolar\b/i, ServiceCategory.SOLAR],
    [/\b(?:floor|flooring|carpet|tile)\b/i, ServiceCategory.FLOORING], [/\bsiding\b/i, ServiceCategory.SIDING], [/\bmold\b/i, ServiceCategory.MOLD_REMEDIATION],
    [/\b(?:pest|termite|rodent)/i, ServiceCategory.PEST_CONTROL], [/\b(?:lock|locksmith)\b/i, ServiceCategory.LOCKSMITH],
    [/\b(?:handyman|deck|fence|patio|carpentr\w*|drywall)\b/i, ServiceCategory.HANDYMAN],
  ];
  const known = categories.find(([pattern]) => pattern.test(message))?.[1];
  if (known) return known;
  // Browser run 2026-12-13: "new quote comparison for the deck" still asked what service the quotes were for. A named project counts as the scope.
  return /\bfor (?:the|my|our|a|an|new)\s+[a-z]{3,}/i.test(message) ? ServiceCategory.OTHER : null;
}

/**
 * What the quotes are for, without the command words: "new quote comparison for the deck" -> "Deck" (browser re-run 2026-12-13: the preview's scope read
 * "new quote comparison for the deck"). A message that is nothing but the command keeps its own words.
 */
export function quoteScopeFromMessage(message: string): string {
  const stripped = message.trim()
    .replace(/^(?:please\s+)?(?:(?:can|could) you\s+)?(?:i\s+(?:want|need)\s+to\s+)?(?:start|create|make|open|set up|begin|add|do|run|build)?\s*(?:a|an|my)?\s*(?:new\s+)?(?:quote|bid|estimate)s?\s+(?:comparison|compare|review)s?\s*(?:for|on|of|about)?\s*/i, '')
    .replace(/^(?:compare|comparing)\s+(?:the\s+)?(?:quotes|bids|estimates)\s+(?:for|on|of)\s+/i, '')
    .replace(/^(?:the|my|our|a|an)\s+/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
  return stripped ? `${stripped.charAt(0).toUpperCase()}${stripped.slice(1)}` : message.trim();
}

async function quoteComparisonCreateResult(propertyId: string, message: string): Promise<AskOperationResult> {
  const serviceCategory = serviceCategoryFromMessage(message);
  if (!serviceCategory) return {
    status: 'NEEDS_CLARIFICATION', reasonCode: 'QUOTE_COMPARISON_SCOPE_REQUIRED',
    ...durableFreeTextClarification('QUOTE_COMPARISON_CREATE', 'What service are the quotes for?'),
    blocks: [{ type: 'SUMMARY', id: 'quote-workspace-scope', title: 'What service are the quotes for?', body: 'Name the service—such as roofing, plumbing, HVAC, electrical, cleaning, or painting—before creating the comparison workspace.', tone: 'CAUTION', actions: [] }],
    suggestions: [],
  };
  const input = QuoteWorkspaceCommandInputSchema.parse({ serviceCategory, scopeSummary: quoteScopeFromMessage(message).slice(0, 1000) });
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const contextVersion = await quoteWorkspaceContextVersion(propertyId);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'QUOTE_COMPARISON_CONFIRMATION_REQUIRED', contextVersion, parameters: { quoteWorkspace: input, quoteWorkspaceContextVersion: contextVersion, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'quote-workspace-review', title: 'Review this comparison workspace', body: 'No workspace or quote has been created yet.', tone: 'DEFAULT', actions: [] }],
    confirmation: { confirmationId: `quote-workspace-${propertyId}-1`, version: 1, title: 'Create this quote comparison?', description: 'This creates one canonical draft workspace; it does not select a provider or accept a quote.', fields: [{ label: 'Service', value: serviceCategory.toLowerCase().replace(/_/g, ' ') }, { label: 'Scope', value: input.scopeSummary }], editableFields: [], confirmLabel: 'Create workspace', consentText: 'I authorize creating this draft comparison workspace for the selected home.', expiresAt: expiresAt.toISOString() }, suggestions: [],
  };
}

const QUOTE_STALE_AFTER_DAYS = 90;

const quoteDate = (value: Date) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(value);

const quoteReadinessLabel = (stage: unknown) => String(stage ?? 'Needs review').toLowerCase().replace(/_/g, ' ');

export const QUOTE_LOWEST_PRICE_BADGE = {
  label: 'Lowest price',
  policyCode: 'QUOTE_LOWEST_PRICE_SCOPE_ALIGNED',
  basis: 'The lowest recorded total among the comparison-ready proposals, which cover the same confirmed scope. It is not a recommendation: check exclusions, warranty and payment terms.',
} as const;

type QuoteForReview = {
  id: string; vendorName: string; quoteAmount: unknown; currency?: string | null; decision?: string | null;
  readinessStage?: string | null; scopeSummary?: string | null; serviceLabelRaw?: string | null;
  quoteDate?: Date | null; expirationDate?: Date | null; missingFactsJson?: unknown;
  terms?: Array<{ type: string; value: string }> | null;
  providerLicenseNumber?: string | null; providerLicenseVerified?: boolean | null;
};

/** The contractor's licence as recorded on the quote. A number on file is shown as recorded; it is called verified only when the quote says it was. */
export function quoteLicenseLabel(quote: Pick<QuoteForReview, 'providerLicenseNumber' | 'providerLicenseVerified'>): string {
  const number = quote.providerLicenseNumber?.trim();
  if (!number) return 'Not recorded';
  return `${number} · recorded, ${quote.providerLicenseVerified === true ? 'verified' : 'not verified'}`;
}
/** "This comparison covers Kitchen: <scope>." The workspace's own category and scope words; the scope is cut so one long description cannot swamp the answer. */
export function quoteScopeSentence(workspace: { serviceCategory?: unknown; scopeSummary?: string | null }): string {
  const category = workspace.serviceCategory ? titleCase(String(workspace.serviceCategory).replace(/_/g, ' ').toLowerCase()) : '';
  const scope = (workspace.scopeSummary ?? '').trim().replace(/\s+/g, ' ');
  const shownScope = scope.length > 120 ? `${scope.slice(0, 117)}...` : scope;
  const parts = [category, shownScope].filter(Boolean);
  return parts.length ? `This comparison covers ${parts.join(': ')}. ` : '';
}
const QUOTE_LICENSE_NOTE = ' A recorded licence number is not proof the licence is current; check it with your licensing authority.';

/**
 * IW-PRES-016 (FRD v1.76). The quotes still in play (every quote the homeowner has not rejected) as a comparison
 * strip, or null when there are fewer than two or more than four of them; the caller then keeps the table. The only
 * badge is "Lowest price", and only when the workspace is COMPARABLE, among its comparison-ready quotes, in one
 * currency and without a tie; its Price attribute is then the declared leading value. Freshness mirrors the
 * comparison page (expired, no quote date, or over 90 days old is a caution). Pure and exported for tests.
 */
export function quoteReviewComparison(
  quotes: QuoteForReview[],
  comparability: { status: string; eligibleQuoteIds: string[] },
  now: Date = new Date(),
): Extract<AskPresentationBlock, { type: 'COMPARISON' }> | null {
  const active = quotes.filter((quote) => quote.decision !== 'REJECTED');
  if (active.length < 2 || active.length > 4) return null;
  const rejected = quotes.length - active.length;
  const amountOf = (quote: QuoteForReview) => {
    const value = Number(quote.quoteAmount);
    return Number.isFinite(value) && value >= 0 ? { value, currency: (quote.currency ?? 'USD').toUpperCase() } : null;
  };
  let lowestId: string | null = null;
  if (comparability.status === 'COMPARABLE') {
    const eligible = new Set(comparability.eligibleQuoteIds);
    const priced = active.filter((quote) => eligible.has(quote.id)).map((quote) => ({ id: quote.id, amount: amountOf(quote) }));
    const currencies = new Set(priced.map((entry) => entry.amount?.currency));
    if (priced.length >= 2 && priced.every((entry) => entry.amount) && currencies.size === 1) {
      const min = Math.min(...priced.map((entry) => entry.amount!.value));
      const atMin = priced.filter((entry) => entry.amount!.value === min);
      if (atMin.length === 1) lowestId = atMin[0].id;
    }
  }
  const ready = new Set(comparability.eligibleQuoteIds);
  return {
    type: 'COMPARISON', id: 'quote-review-table', title: 'Recorded proposals',
    description: `Ask preserves the canonical readiness state and does not select a provider.${active.some((quote) => quote.providerLicenseNumber?.trim()) ? QUOTE_LICENSE_NOTE : ''}${rejected ? ` ${rejected} rejected ${rejected === 1 ? 'quote is' : 'quotes are'} not shown here.` : ''}`,
    options: active.map((quote) => {
      const amount = amountOf(quote);
      const leading = quote.id === lowestId;
      const expired = quote.expirationDate ? quote.expirationDate.getTime() < now.getTime() : false;
      const ageDays = quote.quoteDate ? Math.floor((now.getTime() - quote.quoteDate.getTime()) / 86_400_000) : null;
      const freshness = expired
        ? { value: `Expired ${quoteDate(quote.expirationDate!)}`, tone: 'CAUTION' as const }
        : ageDays === null
          ? { value: 'Quote date not recorded', tone: 'CAUTION' as const }
          : ageDays > QUOTE_STALE_AFTER_DAYS
            ? { value: `Quoted ${quoteDate(quote.quoteDate!)}, over ${QUOTE_STALE_AFTER_DAYS} days ago`, tone: 'CAUTION' as const }
            : { value: `Quoted ${quoteDate(quote.quoteDate!)}`, tone: 'DEFAULT' as const };
      const scope = quote.scopeSummary ?? quote.serviceLabelRaw ?? null;
      const warranty = (quote.terms ?? []).find((term) => term.type === 'WARRANTY')?.value ?? null;
      const missing = Array.isArray(quote.missingFactsJson)
        ? (quote.missingFactsJson as Array<{ label?: unknown }>).map((fact) => (typeof fact?.label === 'string' ? fact.label : null)).filter((label): label is string => Boolean(label))
        : [];
      return {
        id: quote.id, label: quote.vendorName, summary: null,
        ...(leading ? { badges: [{ ...QUOTE_LOWEST_PRICE_BADGE }] } : {}),
        amount,
        attributes: [
          { label: 'Price', value: amount ? `${amount.currency} ${amount.value.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : 'Price not recorded', tone: amount ? 'DEFAULT' as const : 'CAUTION' as const, ...(leading ? { leading: true } : {}) },
          ready.has(quote.id)
            ? { label: 'Readiness', value: 'Comparison ready', tone: 'POSITIVE' as const }
            : { label: 'Readiness', value: quoteReadinessLabel(quote.readinessStage), tone: 'CAUTION' as const },
          { label: 'Scope', value: scope ?? 'Scope not confirmed', tone: scope ? 'DEFAULT' as const : 'CAUTION' as const },
          { label: 'Warranty', value: warranty ?? 'Not recorded', tone: 'DEFAULT' as const },
          { label: 'Licence', value: quoteLicenseLabel(quote), tone: 'DEFAULT' as const },
          { label: 'Freshness', ...freshness },
          missing.length
            ? { label: 'Missing facts', value: missing.slice(0, 3).join(', ') + (missing.length > 3 ? ` and ${missing.length - 3} more` : ''), tone: 'CAUTION' as const }
            : { label: 'Missing facts', value: 'None', tone: 'DEFAULT' as const },
        ],
        actions: [],
      };
    }),
    actions: [],
  };
}

async function quoteComparisonReviewResult(propertyId: string, canChange = false, isOwner = false, requestedWorkspaceId: string | null = null, message = ''): Promise<AskOperationResult> {
  const reviewSelect = { id: true, serviceCategory: true, scopeSummary: true, outcome: true, journeyStage: true, selectedQuoteId: true, outcomeMeasurementConsentedAt: true, outcomeMeasurementConsentRevokedAt: true };
  // The most recent comparison by default; a declared "Open" on one of the others (FRD v1.464) shows that one instead, with its own stage, outcome and controls.
  const latest = await prisma.quoteComparisonWorkspace.findFirst({
    where: requestedWorkspaceId ? { id: requestedWorkspaceId, propertyId } : { propertyId }, orderBy: { updatedAt: 'desc' }, select: reviewSelect,
  });
  // A question naming a scope ("kitchen quotes") is answered with the comparison for that scope, not just the latest one; when none of them is, the latest is shown and the answer says so.
  const qualifier = requestedWorkspaceId ? [] : quoteQualifierWords(message);
  let shown = latest;
  let scopeNotRecorded = false;
  if (latest && qualifier.length) {
    const recent = await prisma.quoteComparisonWorkspace.findMany({ where: { propertyId }, orderBy: { updatedAt: 'desc' }, take: 10, select: reviewSelect });
    const named = recent.find((workspace: { serviceCategory?: unknown; scopeSummary?: string | null }) => {
      const text = `${String(workspace.serviceCategory ?? '').replace(/_/g, ' ')} ${workspace.scopeSummary ?? ''}`.toLowerCase();
      return qualifier.every((word) => text.includes(word));
    });
    if (named) shown = named; else scopeNotRecorded = true;
  }
  if (requestedWorkspaceId && !shown) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'QUOTE_WORKSPACE_NOT_FOUND',
      blocks: [{ type: 'SUMMARY', id: 'quote-review-workspace-missing', title: 'That comparison is no longer available', body: 'Ask could not find that quote comparison for this home. It may have been removed. Nothing has changed.', tone: 'DEFAULT',
        actions: [{ id: QUOTE_OPEN_WORKSPACE_ACTION_ID, label: 'Show my latest comparison', interactionType: 'START_WORKFLOW' as const, message: 'Compare my service quotes', operationId: 'QUOTE_COMPARISON_REVIEW' as const, style: 'SECONDARY' as const }] }],
      suggestions: [],
    };
  }
  if (!shown) return {
    status: 'READY_WITH_LIMITATIONS', reasonCode: 'QUOTE_COMPARISON_NOT_STARTED',
    blocks: [{ type: 'SUMMARY', id: 'quote-review-empty', title: 'No quote comparison is recorded yet', body: canChange
      ? 'Create a workspace, then record at least two proposals. Ask will not compare unrecorded prices or infer missing scope and terms.'
      : 'No workspace has been started. A contributor or owner can create one and record proposals; Ask will not compare unrecorded prices or infer missing scope and terms.', tone: 'CAUTION', actions: canChange ? [{ id: 'create-comparison', label: 'Create comparison workspace', interactionType: 'START_WORKFLOW', message: 'Start a quote comparison workspace', operationId: 'QUOTE_COMPARISON_CREATE', style: 'PRIMARY' }] : [] }],
    suggestions: [],
  };
  const [workspace, comparability] = await Promise.all([
    getQuoteComparisonWorkspace(propertyId, shown.id), getWorkspaceComparability(propertyId, shown.id),
  ]);
  if (!workspace) throw new Error('Quote comparison workspace is unavailable.');
  const quotes = (workspace.quotes ?? []) as Array<any>;
  const comparisonReady = new Set(comparability.eligibleQuoteIds);
  const amounts = quotes.map((quote) => Number(quote.quoteAmount)).filter(Number.isFinite);
  const lowest = amounts.length ? Math.min(...amounts) : null;
  const highest = amounts.length ? Math.max(...amounts) : null;
  // The other comparisons on this home (FRD v1.464): a decision started earlier stays reachable, and a viewed earlier one can return to the latest.
  const [others, mostRecent] = await Promise.all([
    prisma.quoteComparisonWorkspace.findMany({
      where: { propertyId, id: { not: shown.id } }, orderBy: { updatedAt: 'desc' }, take: 6,
      select: { id: true, serviceCategory: true, journeyStage: true, outcome: true, updatedAt: true, scopeSummary: true, _count: { select: { quotes: true } } },
    }),
    requestedWorkspaceId ? prisma.quoteComparisonWorkspace.findFirst({ where: { propertyId }, orderBy: { updatedAt: 'desc' }, select: { id: true } }) : Promise.resolve(null),
  ]);
  const viewingEarlier = Boolean(requestedWorkspaceId && mostRecent && mostRecent.id !== shown.id);
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'quote-review-summary', title: quotes.length < 2 ? 'Add another proposal before comparing' : comparability.status === 'COMPARABLE' ? `${quotes.length} proposals are ready for a scope-aligned review` : 'The recorded proposals are not safely comparable yet',
    // Says which comparison this is, so a question naming a scope ("kitchen quotes") can be checked against what is shown.
    body: `${viewingEarlier ? 'This is an earlier comparison, not your most recent one. ' : ''}${scopeNotRecorded ? `None of your recorded comparisons is for ${qualifier.join(' ')}, so this is the most recent one. ` : ''}${quoteScopeSentence(shown)}${comparability.reasons.join(' ')}${lowest != null && highest != null ? ` Recorded prices range from ${money(lowest)} to ${money(highest)}.` : ''} A lower total is not automatically a better fit; scope, exclusions, warranty, licensing, insurance, payment terms, and homeowner-confirmed facts remain material.`,
    tone: comparability.status === 'COMPARABLE' ? 'DEFAULT' : 'CAUTION',
    // A contributor or owner can record another proposal while the decision is open; a viewer is offered nothing it would refuse.
    actions: canChange && shown.outcome === 'OPEN' ? [{
      id: QUOTE_COMMAND_ACTION_IDS.ADD, label: 'Add a proposal', interactionType: 'START_WORKFLOW' as const, message: QUOTE_COMMAND_MESSAGES.ADD,
      operationId: 'QUOTE_COMPARISON_COMMAND' as const, entityType: QUOTE_WORKSPACE_ENTITY_TYPE, entityId: shown.id, style: 'PRIMARY' as const,
    }, {
      id: QUOTE_COMMAND_ACTION_IDS.IMPORT, label: 'Add one from a document', interactionType: 'START_WORKFLOW' as const, message: QUOTE_COMMAND_MESSAGES.IMPORT,
      operationId: 'QUOTE_COMPARISON_COMMAND' as const, entityType: QUOTE_WORKSPACE_ENTITY_TYPE, entityId: shown.id, style: 'SECONDARY' as const,
    }, {
      id: QUOTE_COMMAND_ACTION_IDS.CLOSE, label: 'Close this decision', interactionType: 'START_WORKFLOW' as const, message: QUOTE_COMMAND_MESSAGES.CLOSE,
      operationId: 'QUOTE_COMPARISON_COMMAND' as const, entityType: QUOTE_WORKSPACE_ENTITY_TYPE, entityId: shown.id, style: 'QUIET' as const,
    }, ...(shown.selectedQuoteId ? [{
      // A selected proposal continues into final terms (Price Finalization), the page's own next step.
      id: PRICE_COMMAND_ACTION_IDS.START_QUOTE, label: 'Record the final price', interactionType: 'START_WORKFLOW' as const, message: PRICE_COMMAND_MESSAGES.START_QUOTE,
      operationId: 'PRICE_FINALIZATION_COMMAND' as const, entityType: QUOTE_WORKSPACE_ENTITY_TYPE, entityId: shown.id, style: 'SECONDARY' as const,
    }] : [])] : [],
  }];
  // Desktop's "Continue this decision": once a proposal is selected, negotiation is prepared for it (or, once prepared, reviewed). Its own block, because the summary holds three actions.
  const selected = workspace.selectedQuote as { vendorName?: string } | null;
  if (canChange && shown.outcome === 'OPEN' && selected) {
    const linked = workspace.negotiationCase as { id: string; title: string; status: string } | null;
    blocks.push({
      type: 'SUMMARY', id: 'quote-review-continue', title: `Continue with ${selected.vendorName ?? 'the selected proposal'}`, tone: 'DEFAULT',
      body: linked ? `Negotiation is prepared: "${linked.title}".` : 'Prepare a negotiation review for this proposal. It is saved as a draft, linked to this decision, and nothing is sent to anyone.',
      actions: [linked
        ? { id: 'negotiation-shield-review', label: 'Review the negotiation', interactionType: 'START_WORKFLOW' as const, message: 'Review this negotiation case.', operationId: 'NEGOTIATION_SHIELD_CASES' as const, entityType: 'NEGOTIATION_SHIELD_CASE', entityId: linked.id, style: 'SECONDARY' as const }
        : { id: NEGOTIATION_QUOTE_WORKSPACE_ACTION_ID, label: 'Prepare negotiation', interactionType: 'START_WORKFLOW' as const, message: NEGOTIATION_QUOTE_WORKSPACE_MESSAGE, operationId: 'NEGOTIATION_SHIELD_CASE_START' as const, entityType: QUOTE_WORKSPACE_ENTITY_TYPE, entityId: shown.id, style: 'SECONDARY' as const }],
    });
  }
  // Outcome sharing is the owner's voluntary choice (FRD v1.460): offered only to the owner, never preselected, and unrelated to using the comparison.
  if (isOwner) {
    const sharing = Boolean(shown.outcomeMeasurementConsentedAt && !shown.outcomeMeasurementConsentRevokedAt);
    blocks.push({
      type: 'SUMMARY', id: 'quote-review-outcome-sharing', title: SERVICE_QUOTE_OUTCOME_CONSENT_COPY.title, tone: 'DEFAULT',
      body: `${SERVICE_QUOTE_OUTCOME_CONSENT_COPY.scope} ${SERVICE_QUOTE_OUTCOME_CONSENT_COPY.exclusions} ${SERVICE_QUOTE_OUTCOME_CONSENT_COPY.revocation} ${sharing ? 'Sharing is on.' : 'Sharing is off.'}`,
      actions: [{
        id: QUOTE_COMMAND_ACTION_IDS.CONSENT, label: sharing ? 'Stop sharing outcomes' : 'Share outcomes', interactionType: 'START_WORKFLOW' as const, message: QUOTE_COMMAND_MESSAGES.CONSENT,
        operationId: 'QUOTE_COMPARISON_COMMAND' as const, entityType: QUOTE_WORKSPACE_ENTITY_TYPE, entityId: shown.id, style: 'QUIET' as const,
      }],
    });
  }
  // IW-PRES-016 (FRD v1.76): two to four quotes still in play render as a comparison strip; one quote, or five and
  // more, keep the table below with every quote.
  const strip = quoteReviewComparison(quotes, comparability);
  if (strip) blocks.push(strip);
  else if (quotes.length) blocks.push({
    type: 'TABLE', id: 'quote-review-table', title: 'Recorded proposals', description: `Ask preserves the canonical readiness state and does not select a provider.${quotes.some((quote) => quote.providerLicenseNumber?.trim()) ? QUOTE_LICENSE_NOTE : ''}`,
    columns: [{ key: 'vendor', label: 'Provider' }, { key: 'amount', label: 'Price' }, { key: 'readiness', label: 'Readiness' }, { key: 'scope', label: 'Scope' }, { key: 'license', label: 'Licence' }],
    rows: quotes.map((quote) => ({ id: quote.id, values: { vendor: quote.vendorName, amount: `${quote.currency ?? 'USD'} ${Number(quote.quoteAmount).toLocaleString(undefined, { maximumFractionDigits: 2 })}`, readiness: comparisonReady.has(quote.id) ? 'Comparison ready' : String(quote.readinessStage ?? 'Needs review').toLowerCase().replace(/_/g, ' '), scope: quote.scopeSummary ?? quote.serviceLabelRaw ?? 'Scope not confirmed', license: quoteLicenseLabel(quote) } })), actions: [],
  });
  const locked = shown.outcome !== 'OPEN' || ['FINALIZATION', 'BOOKING', 'SCHEDULED', 'COMPLETED', 'CLOSED'].includes(String(shown.journeyStage));
  if (canChange && !locked && quotes.length) {
    const item = (quote: any) => {
      const rejected = quote.decision === 'REJECTED';
      const ready = comparisonReady.has(quote.id);
      const open = ((quote.clarifications ?? []) as Array<{ status: string }>).filter((entry) => entry.status === 'OPEN').length;
      const act = (id: string, label: string, message: string, style: 'PRIMARY' | 'SECONDARY' | 'QUIET' = 'SECONDARY') =>
        ({ id, label, message, operationId: 'QUOTE_COMPARISON_COMMAND', interactionType: 'MUTATE_RECORD' as const, style });
      return {
        id: quote.id, title: quote.vendorName, description: null,
        meta: [
          `${quote.currency ?? 'USD'} ${Number(quote.quoteAmount).toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
          rejected ? 'Rejected' : quote.isSelected ? 'Selected' : ready ? 'Comparison ready' : quote.homeownerConfirmedAt ? 'Facts confirmed, not yet comparable' : 'Facts not confirmed',
          ...(open ? [`${open} open question${open === 1 ? '' : 's'}`] : []),
        ],
        status: null, href: null, entityType: QUOTE_ENTITY_TYPE,
        actions: [
          ...(ready && !rejected && !quote.isSelected ? [act(QUOTE_COMMAND_ACTION_IDS.SELECT, 'Select', QUOTE_COMMAND_MESSAGES.SELECT, 'PRIMARY')] : []),
          ...(!quote.homeownerConfirmedAt && !rejected ? [act(QUOTE_COMMAND_ACTION_IDS.CONFIRM, 'Confirm the facts', QUOTE_COMMAND_MESSAGES.CONFIRM, ready ? 'SECONDARY' : 'PRIMARY')] : []),
          act(QUOTE_COMMAND_ACTION_IDS.EDIT, 'Change details', QUOTE_COMMAND_MESSAGES.EDIT),
          act(QUOTE_COMMAND_ACTION_IDS.CLARIFY, 'Ask a question', QUOTE_COMMAND_MESSAGES.CLARIFY),
          ...(open ? [act(QUOTE_COMMAND_ACTION_IDS.RESOLVE, 'Record the answer', QUOTE_COMMAND_MESSAGES.RESOLVE)] : []),
          rejected ? act(QUOTE_COMMAND_ACTION_IDS.RESTORE, 'Return to consideration', QUOTE_COMMAND_MESSAGES.RESTORE) : act(QUOTE_COMMAND_ACTION_IDS.REJECT, 'Reject', QUOTE_COMMAND_MESSAGES.REJECT),
          act(QUOTE_COMMAND_ACTION_IDS.REMOVE, 'Remove', QUOTE_COMMAND_MESSAGES.REMOVE, 'QUIET'),
        ],
      };
    };
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'quote-review-manage', title: 'Manage proposals',
      description: 'Confirm a proposal\u2019s facts, change them, record a question or the provider\u2019s answer, select the one you prefer, reject one you have ruled out, or remove one. Each change is reviewed before it is saved, and nothing is accepted or sent to a provider.',
      sections: [{ id: 'quote-review-manage-all', title: 'Proposals', count: quotes.length, items: quotes.slice(0, 25).map(item) }], actions: [],
    });
  }
  blocks.push({ type: 'GROUPED_LIST', filters: [], id: 'quote-review-gaps', title: 'Comparison controls', description: 'These are the scope or fact gaps the recorded proposals still have. Use Confirm the facts, or Change details, on the proposal.', sections: [{ id: 'controls', title: comparability.status === 'COMPARABLE' ? 'Aligned comparison' : 'What still needs attention', count: Math.max(1, comparability.reasons.length), items: comparability.reasons.map((reason, index) => ({ id: `quote-reason-${index}`, title: reason, description: null, meta: [], status: comparability.status, href: null })) }], actions: [] });
  blocks.push({ type: 'EVIDENCE', id: 'quote-review-evidence', title: 'Proposal freshness', items: quotes.slice(0, 20).map((quote) => ({ label: quote.vendorName, source: quote.sourceType ? `Quote · ${String(quote.sourceType).toLowerCase()}` : 'Recorded quote', observedAt: quote.updatedAt?.toISOString?.() ?? quote.createdAt?.toISOString?.() ?? null })) });
  if (others.length) {
    const open = { id: QUOTE_OPEN_WORKSPACE_ACTION_ID, label: 'Open', message: 'Compare my service quotes', operationId: 'QUOTE_COMPARISON_REVIEW' as const, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const };
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'quote-review-other-comparisons', title: viewingEarlier ? 'Your other comparisons' : 'Earlier comparisons',
      description: 'Open one to review its proposals. Each keeps its own decision.',
      sections: [{ id: 'quote-other-comparisons', title: 'Comparisons', count: others.length, items: others.map((other) => ({
        id: other.id, title: `${titleCase(String(other.serviceCategory ?? 'Service'))} comparison`, description: other.scopeSummary ?? null,
        meta: [
          titleCase(String(other.journeyStage)), other.outcome !== 'OPEN' ? titleCase(String(other.outcome)) : null,
          `${other._count.quotes} proposal${other._count.quotes === 1 ? '' : 's'}`, `Updated ${humanDate(other.updatedAt)}`, mostRecent && mostRecent.id === other.id ? 'Most recent' : null,
        ].filter((value): value is string => Boolean(value)),
        status: null, href: null, entityType: QUOTE_WORKSPACE_ENTITY_TYPE, actions: [open],
      })) }],
      actions: [],
    });
  }
  blocks.push({ type: 'BOUNDARY', id: 'quote-review-boundary', title: 'Comparison support—not provider endorsement', body: 'Verify scope, credentials, insurance, references, permits, warranties, payment milestones, and final terms. Ask does not accept a quote, rank provider trust, or guarantee workmanship.', severity: 'INFO', suggestions: [] });
  return { status: comparability.status === 'COMPARABLE' ? 'ANSWERED' : 'READY_WITH_LIMITATIONS', reasonCode: comparability.status === 'COMPARABLE' ? undefined : `QUOTE_${comparability.status}`, contextVersion: workspace.updatedAt?.toISOString?.() ?? null, blocks, suggestions: [] };
}

registerCapabilityHandler('quote-comparison.create', async (envelope) => quoteComparisonCreateResult(envelope.propertyId!, envelope.message));

registerCapabilityHandler('quote-comparison.review', async (envelope, deps) => {
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, envelope.propertyId!);
  // A focused read: the declared Open on one comparison carries its workspace as the entity, and a refresh keeps that focus.
  const launch = envelope.launchContext;
  const requested = launch?.entityType === QUOTE_WORKSPACE_ENTITY_TYPE && typeof launch.entityId === 'string' && launch.entityId.trim() ? launch.entityId : null;
  return quoteComparisonReviewResult(envelope.propertyId!, access.role !== 'VIEWER', access.role === 'OWNER', requested, envelope.message ?? '');
});
