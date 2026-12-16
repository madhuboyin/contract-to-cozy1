// Ask handler support: capabilityDiscovery. Moved out of askHandlerSupport.ts unchanged (FRD v1.110); that file re-exports these modules.
import { ASK_ADVERTISED_CARD_READ_CAPABILITY_IDS, CARD_ENTRY_BINDINGS } from '../askCapabilityBindings';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { buildCapabilityCatalog, canonicalCapabilityRegistry, matchCapabilityGoal, type CapabilityCatalogItem } from '../../../productFramework/capabilities';
import { createToolDiscoveryCapabilityAvailabilityAdapter } from '../../toolDiscoveryAvailability.service';
import { getCapabilityDiscoveryReadiness, getRelatedCapabilities } from '../../capabilityRelated.service';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { capabilityCardLaunch } from '../askCapabilityCardLaunch';
import type { CapabilityAvailabilityAdapter } from '../../../productFramework/capabilities/capabilityAvailability';

const normalizeGoalText = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * True when the message says the capability by name: its label or one of its reviewed intent aliases appears in it. A tool that only scored highest on
 * keywords was not asked for, so "Quick Document Scan is not available here" for "record my bedroom color" told the homeowner about a tool they never
 * named and hid the ones that were available (review screenshot, 2026-11-07).
 */
export function messageNamesCapability(message: string, capability: { presentation: { label: string; intentAliases: readonly string[] } }): boolean {
  const goal = normalizeGoalText(message);
  return [capability.presentation.label, ...capability.presentation.intentAliases].some((phrase) => {
    const normalized = normalizeGoalText(phrase);
    return normalized.length >= 4 && goal.includes(normalized);
  });
}

const ROOM_SCAN_GUIDANCE_PATTERN = /\bscan\b.{0,35}\b(?:room|kitchen|basement|bedroom|living room|garage|laundry|bathroom)\b.{0,35}\b(?:photo|picture|image|detect|appliances?|items?)\b|\b(?:room|kitchen|basement|bedroom)\s+scan\b|^\s*(?:please\s+)?scan\s+(?:my|the|this|a)\s+(?:room|kitchen|basement|bedroom|living room|garage|laundry(?: room)?|bathroom|office|attic)\s*[.!?]?\s*$/i;
const LABEL_SCAN_GUIDANCE_PATTERN = /^\s*(?:please\s+)?(?:how (?:do|can) i\s+|can i\s+|help me\s+)?scan\s+(?:an?|my|the|this)\s+(?:appliance\s+|product\s+|rating\s+|model\s+)?(?:label|rating plate|data plate|nameplate)\b/i;
const UPLOAD_OR_SCAN_GUIDANCE_PATTERN = /\b(?:how (?:do|can) i|want to|need to|can i|help me)\s+(?:upload|attach|scan|add)\b.{0,50}\b(?:receipt|invoice|warrant(?:y|ies)|manual|document|pdf|photo|picture|appliance label|product label|file)\b|\bscan\s+(?:a|my|the|this)\s+(?:receipt|invoice|warrant(?:y|ies)|manual|appliance label|product label)\b/i;

export async function capabilityResult(
  userId: string,
  propertyId: string | null | undefined,
  message: string,
  deps: { availability?: CapabilityAvailabilityAdapter } = {},
): Promise<AskOperationResult> {
  if (ROOM_SCAN_GUIDANCE_PATTERN.test(message)) {
    return {
      status: 'ANSWERED',
      reasonCode: 'CAPABILITY_ROOM_SCAN_GUIDANCE',
      blocks: [{
        type: 'SUMMARY',
        id: 'capability-room-scan-guidance',
        title: 'Room-photo scanning isn’t started from a chat message yet',
        // Browser run 2026-12-16: the label scan has its own + menu entry now; this pointed at "Save a file to Home Records".
        body: 'Ask Cozy can’t scan a whole-room photo. To add appliances one at a time, select the + button in the composer and choose “Scan an appliance label”: photograph the rating plate and Cozy reads the brand, model and serial number. Or tell Cozy what to add (for example, “Add a dishwasher to the kitchen”). Nothing is saved until you review and confirm.',
        tone: 'DEFAULT',
        actions: [],
      }],
      suggestions: [],
    };
  }
  if (LABEL_SCAN_GUIDANCE_PATTERN.test(message)) {
    return {
      status: 'ANSWERED',
      reasonCode: 'CAPABILITY_UPLOAD_SCAN_GUIDANCE',
      blocks: [{
        type: 'SUMMARY',
        id: 'capability-upload-scan-guidance',
        title: 'Scan a label from the + button',
        body: 'Select the + button in the Ask Cozy composer and choose “Scan an appliance label”. Photograph the rating plate (usually inside the door, on the back, or on the side panel); Cozy reads the brand, model and serial number and asks which room it is in. Nothing is added until you confirm.',
        tone: 'DEFAULT',
        actions: [],
      }],
      suggestions: [],
    };
  }
  if (UPLOAD_OR_SCAN_GUIDANCE_PATTERN.test(message)) {
    return {
      status: 'ANSWERED',
      reasonCode: 'CAPABILITY_UPLOAD_SCAN_GUIDANCE',
      blocks: [{
        type: 'SUMMARY',
        id: 'capability-upload-scan-guidance',
        title: 'Use the + button in the composer to scan or upload a file',
        body: 'Select the + button (“Add files or compare homes”) in the Ask Cozy composer, then choose: “Save a file to Home Records” for receipts, warranties, manuals, insurance policies, or inspection reports (PDF, JPEG, PNG, or WebP up to 10 MB — Cozy proposes details and nothing is saved until you review and confirm); “Scan an appliance label” to photograph a rating plate and add the appliance to a room from its brand, model, and serial number (nothing is added until you confirm); or “Ask about a photo or PDF” for temporary 24-hour Q&A in this conversation (PDF, JPEG, or PNG).',
        tone: 'DEFAULT',
        actions: [],
      }],
      suggestions: [],
    };
  }
  const availability = deps.availability ?? createToolDiscoveryCapabilityAvailabilityAdapter(canonicalCapabilityRegistry);
  const catalog = buildCapabilityCatalog({
    registry: canonicalCapabilityRegistry,
    availability,
    userId,
    propertyId: propertyId ?? undefined,
    includeWorkflowContext: false,
  });
  const catalogById = new Map(catalog.capabilities.map((capability) => [capability.id, capability]));
  const availableDefinitions = availability.listAvailable({ userId, includeWorkflowOnly: false });
  const allMatches = matchCapabilityGoal({ registry: canonicalCapabilityRegistry, goal: message, limit: 5 });
  const availableMatches = matchCapabilityGoal({
    registry: canonicalCapabilityRegistry,
    goal: message,
    capabilities: availableDefinitions,
    limit: 5,
  });
  const strongest = allMatches.matches[0];
  const strongestAvailable = availableMatches.matches[0];
  const strongestDefinition = strongest ? canonicalCapabilityRegistry.getById(strongest.capabilityId) : undefined;
  const requestedUnavailable = strongest
    && !catalogById.has(strongest.capabilityId)
    && Boolean(strongestDefinition && messageNamesCapability(message, strongestDefinition))
    && (!strongestAvailable || strongest.score - strongestAvailable.score >= 8);

  if (requestedUnavailable) {
    const capability = canonicalCapabilityRegistry.getById(strongest.capabilityId)!;
    // A tool whose page is not offered may still be answered here in Ask (browser run 2026-12-13: "Budget Planner is not available here" while
    // eight budget questions were answered by it). Say so, with the question that reaches it.
    // Only the reviewed advertised card reads: their Ask operation is that tool (the 'documents' card, for example, lists documents but does not scan).
    const askEquivalent = (ASK_ADVERTISED_CARD_READ_CAPABILITY_IDS as readonly string[]).includes(capability.id)
      ? (CARD_ENTRY_BINDINGS as Record<string, { operationId: string; message: string }>)[capability.id]
      : undefined;
    if (askEquivalent) {
      return {
        status: 'ANSWERED',
        reasonCode: 'CAPABILITY_ANSWERED_IN_ASK',
        contextVersion: catalog.registryVersion,
        blocks: [{
          type: 'SUMMARY',
          id: 'requested-capability-in-ask',
          title: `Yes — I can do the ${capability.presentation.label} here`,
          body: `Ask “${askEquivalent.message}”, or ask your question directly, and I’ll answer it in this conversation from your home record.`,
          tone: 'DEFAULT',
          actions: [],
        }],
        suggestions: [],
      };
    }
    const decision = availability.resolve(capability.id, userId);
    const workflowOnly = capability.destination.workflowOnly;
    return {
      status: 'UNAVAILABLE',
      reasonCode: workflowOnly ? 'CAPABILITY_REQUIRES_WORKFLOW_CONTEXT' : decision.reason ?? 'CAPABILITY_UNAVAILABLE',
      contextVersion: catalog.registryVersion,
      blocks: [{
        type: 'SUMMARY',
        id: 'requested-capability-unavailable',
        title: `${capability.presentation.label} is not available here`,
        body: workflowOnly
          ? 'This tool opens only from inside the home task it belongs to. Ask about that task and I’ll offer it there.'
          : 'This tool isn’t open to your account right now, so I won’t point you to it.',
        tone: 'CAUTION',
        actions: [],
      }],
      suggestions: [],
    };
  }

  const broadDiscoveryAsk = /\bwhat can (?:you|ask|cozy) (?:help(?: me)? with|do)\b|\bhow can (?:you|ask|cozy) help\b|\bshow(?: me)? what (?:you|ask|cozy) can do\b|\b(?:which|what)\s+(?:tools?|features?|capabilities)\b.{0,25}\b(?:do you have|are available|exist|you offer|can i use)\b|\b(?:available|your)\s+(?:tools?|features?|capabilities)\b/i.test(message);

  if (!availableMatches.matches.length && !broadDiscoveryAsk) {
    return {
      status: 'ANSWERED',
      blocks: [{
        type: 'SUMMARY', id: 'no-capability-match', title: 'Tell me what outcome you want',
        body: 'I could not identify one specific tool yet. Describe the decision, task, risk, savings goal, or major home moment you want help with.',
        tone: 'DEFAULT', actions: [],
      }],
      suggestions: [],
    };
  }

  const readiness = propertyId
    ? await getCapabilityDiscoveryReadiness({ propertyId, userId })
    : null;
  const ranked = availableMatches.matches.length > 0
    ? availableMatches.matches
      .slice(0, availableMatches.ambiguous ? 3 : 2)
      .flatMap((match) => {
        const capability = catalogById.get(match.capabilityId);
        return capability ? [{ capability, match }] : [];
      })
    : availableDefinitions
      .flatMap((def) => {
        const capability = catalogById.get(def.id);
        return capability ? [{
          capability,
          match: {
            capabilityId: capability.id,
            score: 1,
            reasons: ['Popular homeowner capability'],
            exactMatch: false,
          },
        }] : [];
      })
      .slice(0, 5);
  const card = (capability: CapabilityCatalogItem) => {
    const requiresProperty = capability.readinessRequirements.some((requirement) => requirement.kind === 'PROPERTY');
    const policyReadiness = readiness?.readinessByCapabilityId[capability.id];
    const state = !propertyId && requiresProperty
      ? 'NEEDS_PROPERTY' as const
      : policyReadiness ?? 'READY' as const;
    const reasons = state === 'NEEDS_PROPERTY'
      ? ['Select a home so the capability can use the correct property context.']
      : readiness?.reasonsByCapabilityId[capability.id] ?? [];
    const readinessLabel = state === 'READY'
      ? 'Ready for this home'
      : state === 'NEEDS_PROPERTY'
        ? 'Home selection required'
        : state === 'NEEDS_CONTEXT'
          ? 'More home details will improve the result'
          : 'Not ready for the current context';
    return {
      id: capability.id,
      label: capability.label,
      description: capability.shortDescription,
      expectedOutput: capability.expectedOutput,
      href: capability.href,
      ...capabilityCardLaunch(capability.id),
      readiness: state,
      readinessLabel,
      readinessReasons: reasons.slice(0, 5),
      releaseStage: capability.releaseStage,
    };
  };
  const isBroadDiscovery = availableMatches.matches.length === 0 && broadDiscoveryAsk;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY',
    id: 'capability-discovery-summary',
    title: isBroadDiscovery
      ? 'Here’s what Ask Cozy can help you with'
      : availableMatches.ambiguous ? 'I found a few tools that could fit' : `The best match is ${ranked[0]?.capability.label ?? 'shown below'}`,
    body: isBroadDiscovery
      ? 'Pick any home area below to start, or ask a specific question about your home record, maintenance, coverage, or costs.'
      : availableMatches.ambiguous
        ? 'Choose the goal that is closest to what you want to accomplish. Every option comes from the live capability registry and remains subject to its current readiness checks.'
        : 'This match comes from reviewed homeowner language, current availability, and canonical readiness policy. Nothing has been started yet.',
    tone: 'DEFAULT',
    actions: [],
  }, {
    type: 'CAPABILITY_LIST',
    id: 'capability-matches',
    title: isBroadDiscovery
      ? 'Popular ways Ask Cozy can help'
      : availableMatches.ambiguous ? 'A few tools could fit—choose the closest goal' : 'Best match for your goal',
    description: availableMatches.ambiguous
      ? 'These are close matches from the live capability registry. Nothing was chosen on your behalf.'
      : 'Ranked from reviewed homeowner language, current availability, and canonical readiness policy.',
    capabilities: ranked.map(({ capability }) => card(capability)),
  }];

  if (propertyId && ranked[0]) {
    try {
      const related = await getRelatedCapabilities({
        propertyId,
        userId,
        currentCapabilityId: ranked[0].capability.id,
        limit: 3,
      });
      const selectedIds = new Set(ranked.map(({ capability }) => capability.id));
      const relatedCards = related.suggestions
        .filter((suggestion) => !selectedIds.has(suggestion.capabilityId))
        .slice(0, 3)
        .flatMap((suggestion) => {
          const capability = catalogById.get(suggestion.capabilityId);
          return capability ? [card(capability)] : [];
        });
      if (relatedCards.length) {
        blocks.push({
          type: 'CAPABILITY_LIST',
          id: 'related-capabilities',
          title: 'Related tools for what comes next',
          description: 'Related through the canonical capability lifecycle and filtered for this home.',
          capabilities: relatedCards,
        });
      }
    } catch {
      // Discovery remains useful if optional continuity context is temporarily unavailable.
    }
  }

  return {
    status: 'ANSWERED',
    contextVersion: readiness?.contextVersion ?? catalog.registryVersion,
    blocks,
    suggestions: [],
  };
}

registerCapabilityHandler('capability.discovery', async (envelope) => capabilityResult(envelope.userId, envelope.propertyId, envelope.message));
