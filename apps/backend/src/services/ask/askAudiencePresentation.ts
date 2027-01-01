import type { HouseholdRole, OnboardingOwnershipState } from '@prisma/client';
import type { AskPresentationBlock } from '../../productFramework/ask/ask.contract';
import type { PropertyJourneyContext } from '../skills/context/propertyJourneyContext.contract';
import { getAskOperationDefinition, type AskOperationId, type AskOperationResult } from './askOperationRegistry';
import { HOME_JOURNEY_SET_MESSAGE } from './support/homeSettingsConstants';
import { QUOTE_COMMAND_ACTION_IDS } from './support/quoteComparisonCommand';
import { GUIDANCE_JOURNEY_RESTORE_ACTION_ID } from './support/guidanceJourneyRestore';
import { INSURANCE_POLICY_ACTION_IDS } from './support/insurancePolicyCommand';
import { COVERAGE_COMMAND_ACTION_IDS, COVERAGE_COMMAND_KIND_ROLE_FLOORS, type CoverageCommandKind } from './support/coverageCommand';

type AskAction = Extract<AskPresentationBlock, { type: 'SUMMARY' }>['actions'][number];

// A second layer only (defense in depth): producers must not emit a mutation action to a viewer, and every write re-checks the role itself (for a DIY step, inside the service
// transaction). `skip` and `reopen` were missing before the DIY step commands (docs/architecture/ASK_COZY_DIY_STEP_COMMANDS_PLAN.md section 3.6).
const MUTATION_ACTION_PATTERN = /^(?:abandon|add|archive|cancel|change|check (?:a|another) quote|complete|confirm|create|delete|disable|edit|enable|finish|forget|generate|hand|invite|mark|monitor|notify|recalculate|record|remove|reopen|report|reschedule|run|save|schedule|send|set|skip|start|stop|submit|suggest habits|unlink|update|upload)\b/i;
const MUTATION_SUGGESTION_PATTERN = /^(?:(?:can|could|would) you |please |help me |i want to )?(?:add|archive|cancel|change|complete|confirm|create|delete|disable|edit|enable|forget|invite|mark|monitor|notify|recalculate|record|remove|report|reschedule|run|save|schedule|send|set|start|submit|unlink|update|upload)\b/i;
const OWNER_ONLY_ACTION_PATTERN = /^(?:invite|manage household|add member|remove member|change owner|update shared profile)\b/i;

const ROLE_RANK: Record<HouseholdRole, number> = { VIEWER: 0, CONTRIBUTOR: 1, OWNER: 2 };

/**
 * Action-level role floors, for an action whose floor is higher than its operation's. Derived from the command's own declared floors, never
 * restated: recording the final coverage decision is OWNER although the comparison operation that offers it is CONTRIBUTOR. The label-pattern
 * checks below cannot express that, and the handler and command enforce it independently; this keeps the policy layer in agreement.
 */
const ACTION_ROLE_FLOORS: Readonly<Record<string, HouseholdRole>> = Object.freeze(Object.fromEntries(
  [
    ...(Object.keys(COVERAGE_COMMAND_KIND_ROLE_FLOORS) as CoverageCommandKind[]).map((kind): [string, HouseholdRole] => [COVERAGE_COMMAND_ACTION_IDS[kind], COVERAGE_COMMAND_KIND_ROLE_FLOORS[kind]]),
    // Sharing a quote decision's outcome is a data-sharing consent: the owner's choice, as on Desktop (FRD v1.460).
    [QUOTE_COMMAND_ACTION_IDS.CONSENT, 'OWNER'],
    // Bringing a dismissed journey back is a contributor's write, like dismissing it (FRD v1.462).
    [GUIDANCE_JOURNEY_RESTORE_ACTION_ID, 'CONTRIBUTOR'],
    // Adding an insurance policy is a contributor's write, as the coverage command's own floor (FRD v1.475).
    [INSURANCE_POLICY_ACTION_IDS.ADD, 'CONTRIBUTOR'],
    // Restoring a trashed Home Record from the Trash view is a contributor's write, as the command's own floor (FRD v1.463).
    ['home-record-restore', 'CONTRIBUTOR'],
    // A repair or replace what-if is a contributor's re-run, as Desktop's run route (FRD v1.466).
    ['repair-replace-what-if', 'CONTRIBUTOR'],
    // Keeping a repair or replace analysis, and starting an HVAC decision, are contributor writes (reliability FRD D17).
    ['repair-replace-save-analysis', 'CONTRIBUTOR'], ['repair-replace-start-hvac-decision', 'CONTRIBUTOR'],
    // Recording, changing and deleting an expense are contributor writes (FRD v1.467).
    ...['ownership-cost-expense-add', 'ownership-cost-expense-edit', 'ownership-cost-expense-delete'].map((id): [string, HouseholdRole] => [id, 'CONTRIBUTOR']),
    // The household's savings target for upkeep (FRD v1.696).
    ...['ownership-cost-savings-target-set', 'ownership-cost-savings-target-clear'].map((id): [string, HouseholdRole] => [id, 'CONTRIBUTOR']),
    // HOA dues, and saying there is no HOA, from the missing-cost list (FRD v1.683).
    ...['hoa-association', 'hoa-none'].map((id): [string, HouseholdRole] => [id, 'CONTRIBUTOR']),
    // Material state controls and the materials export are contributor writes, as the page's own routes (FRD v1.465).
    ...['material-spec-archive', 'material-spec-restore', 'material-spec-delete', 'material-spec-export'].map((id): [string, HouseholdRole] => [id, 'CONTRIBUTOR']),
  ],
) as Record<string, HouseholdRole>);

export function isAskActionAllowedForHouseholdRole(action: AskAction, householdRole: HouseholdRole): boolean {
  const floor = ACTION_ROLE_FLOORS[action.id];
  if (floor && ROLE_RANK[householdRole] < ROLE_RANK[floor]) return false;
  const actionId = action.id.replace(/[-_]/g, ' ');
  if (householdRole === 'VIEWER' && (MUTATION_ACTION_PATTERN.test(actionId) || MUTATION_ACTION_PATTERN.test(action.label))) return false;
  if (householdRole === 'CONTRIBUTOR' && (OWNER_ONLY_ACTION_PATTERN.test(actionId) || OWNER_ONLY_ACTION_PATTERN.test(action.label))) return false;
  return true;
}

function filterActions(actions: AskAction[], householdRole: HouseholdRole): AskAction[] {
  return actions.filter((action) => isAskActionAllowedForHouseholdRole(action, householdRole));
}

function filterBlockActions(block: AskPresentationBlock, householdRole: HouseholdRole): AskPresentationBlock {
  switch (block.type) {
    case 'SUMMARY':
    case 'GROUPED_LIST':
    case 'TABLE':
    case 'MONITOR':
    case 'WORKFLOW_PROGRESS':
    case 'COMPARISON':
    case 'DECISION_PROGRESS':
    case 'SCENARIO_COMPARISON':
    case 'EMPTY_STATE':
    case 'ERROR_STATE':
    case 'PROGRESS':
    case 'TASK_GUIDE':
    case 'ENVIRONMENT_REPORT':
      return { ...block, actions: filterActions(block.actions, householdRole) } as AskPresentationBlock;
    case 'BOUNDARY':
      return { ...block, actions: filterActions(block.actions ?? [], householdRole) } as AskPresentationBlock;
    case 'PRIORITY_LIST':
      return {
        ...block,
        items: block.items.map((item) => ({
          ...item,
          cta: item.cta && isAskActionAllowedForHouseholdRole(item.cta, householdRole) ? item.cta : null,
        })),
      };
    default:
      return block;
  }
}

function blockAllowed(block: AskPresentationBlock, householdRole: HouseholdRole): boolean {
  if (block.type !== 'PREFERENCE_REFERENCE') return true;
  if (block.visibility === 'PRIVATE') return false;
  if (block.visibility === 'OWNER_ONLY') return householdRole === 'OWNER';
  return true;
}

function lifecycleFraming(ownershipState: OnboardingOwnershipState | null): string {
  if (ownershipState === 'SHOPPING' || ownershipState === 'UNDER_CONTRACT') {
    return 'For a home you are buying, prioritize verified records, unresolved conditions, and costs that could matter before or shortly after closing.';
  }
  if (ownershipState === 'RECENT_OWNER') {
    return 'For a recently acquired home, prioritize safety, warranties, and recurring maintenance during the first months of ownership.';
  }
  if (ownershipState === 'ESTABLISHED_OWNER') {
    // The usual case. A sentence that would open every answer the same way says nothing, so there is none.
    return '';
  }
  if (ownershipState === 'PREPARING_TRANSFER') {
    return 'For a home being prepared for transfer, prioritize record accuracy, unresolved work, and items that may affect sale readiness.';
  }
  return 'This is general home guidance because the ownership stage has not been confirmed.';
}

// The ownership-stage sentence ("For a recently acquired home, prioritize…") frames advice. A lookup ("what is in my kitchen"), a status read or an
// honest "not recorded" answer is not advice, so it carries no such sentence; nor the unknown-stage notice.
const FRAMED_FAMILIES = new Set(['DECISION_ANALYSIS', 'GENERAL_HOME_GUIDANCE', 'WORKFLOW_GUIDANCE']);
export function isLifecycleFramingAnswer(operationId: AskOperationId | null | undefined, result: AskOperationResult): boolean {
  if (!operationId) return true;
  // The seller-prep checklist is a read of recorded work (even when filtered), not stage-based advice.
  if (result.blocks.some((block) => block.id === 'seller-prep-summary' || block.type === 'EMPTY_STATE')) return false;
  if (!['ANSWERED', 'READY_WITH_LIMITATIONS'].includes(result.status)) return false;
  if (result.reasonCode && /NO_ANSWER|NO_SUPPORTED|UNVERIFIED|NOT_RECORDED|NOT_IN_HOME_RECORD|NO_ITEM|UNAVAILABLE|MISSING|NOT_FOUND/i.test(result.reasonCode)) return false;
  return FRAMED_FAMILIES.has(getAskOperationDefinition(operationId).family);
}

function suggestionAllowed(suggestion: string, householdRole: HouseholdRole): boolean {
  if (householdRole === 'VIEWER' && MUTATION_SUGGESTION_PATTERN.test(suggestion)) return false;
  if (householdRole === 'CONTRIBUTOR' && OWNER_ONLY_ACTION_PATTERN.test(suggestion)) return false;
  return true;
}

export function applyAskAudiencePresentation(input: {
  result: AskOperationResult;
  householdRole: HouseholdRole;
  journeyContext: PropertyJourneyContext | null;
  propertyId?: string | null;
  lifecycleFramingEnabled?: boolean;
  operationId?: AskOperationId | null;
}): AskOperationResult {
  const ownershipState = input.journeyContext?.ownershipState ?? null;
  // Browser run 2026-12-14 (UH-03): a room list said "This is general home guidance because the ownership stage has not been confirmed". A lookup
  // is not guidance whatever the stage, so the unknown-stage notice follows the same rule as the known-stage sentence.
  const framing = input.lifecycleFramingEnabled === false || !isLifecycleFramingAnswer(input.operationId, input.result) ? '' : lifecycleFraming(ownershipState);
  const filteredBlocks = input.result.blocks
    .filter((block) => blockAllowed(block, input.householdRole))
    .map((block) => filterBlockActions(block, input.householdRole));
  const actionsBefore = input.result.blocks.reduce((count, block) => {
    if ('actions' in block && Array.isArray(block.actions)) return count + block.actions.length;
    if (block.type === 'PRIORITY_LIST') return count + block.items.filter((item) => item.cta).length;
    return count;
  }, 0);
  const actionsAfter = filteredBlocks.reduce((count, block) => {
    if ('actions' in block && Array.isArray(block.actions)) return count + block.actions.length;
    if (block.type === 'PRIORITY_LIST') return count + block.items.filter((item) => item.cta).length;
    return count;
  }, 0);
  const filteredSuggestions = input.result.suggestions.filter((suggestion) => suggestionAllowed(suggestion, input.householdRole));
  const protectedBlocksFiltered = filteredBlocks.length < input.result.blocks.length;
  const permissionFiltered = protectedBlocksFiltered || actionsAfter < actionsBefore
    || filteredSuggestions.length < input.result.suggestions.length
    || (input.householdRole === 'VIEWER' && Boolean(input.result.captureRequests?.length || input.result.confirmation));
  const permissionNotice = permissionFiltered
    ? input.householdRole === 'VIEWER'
      ? ' You can review this information, but a contributor or owner is required to make changes.'
      : ' An owner is required for household-administration changes.'
    : '';
  const framingText = `${framing}${permissionNotice}`.trim();
  const summaryIndex = filteredBlocks.findIndex((block) => block.type === 'SUMMARY');
  const blocks = [...filteredBlocks];
  const journeyCorrectionAction: AskAction | null = !ownershipState
    && input.propertyId
    && input.householdRole !== 'VIEWER'
    && input.lifecycleFramingEnabled !== false
    ? {
      id: 'review-home-journey',
      label: 'Confirm home journey',
      interactionType: 'START_WORKFLOW',
      message: HOME_JOURNEY_SET_MESSAGE,
      operationId: 'HOME_JOURNEY_SET',
      style: 'SECONDARY',
    }
    : null;
  if (summaryIndex >= 0 && framingText) {
    const summary = blocks[summaryIndex] as Extract<AskPresentationBlock, { type: 'SUMMARY' }>;
    const propertyCompletenessBullets = summary.id === 'property-summary' && summary.bullets?.length
      ? [{ label: 'Guidance focus', body: framingText }, ...summary.bullets].slice(0, 4)
      : summary.bullets;
    blocks[summaryIndex] = {
      ...summary,
      body: propertyCompletenessBullets === summary.bullets ? `${framingText} ${summary.body}` : summary.body,
      ...(propertyCompletenessBullets ? { bullets: propertyCompletenessBullets } : {}),
      actions: journeyCorrectionAction && summary.actions.length < 3
        ? [...summary.actions, journeyCorrectionAction]
        : summary.actions,
    };
  } else if (framingText && ((input.lifecycleFramingEnabled !== false && !ownershipState) || permissionNotice)) {
    blocks.push({
      type: 'BOUNDARY',
      id: 'ask-audience-presentation',
      title: ownershipState ? 'Available actions reflect your household role' : 'General guidance',
      body: framingText,
      severity: 'INFO',
      suggestions: [],
      actions: journeyCorrectionAction ? [journeyCorrectionAction] : [],
    });
  }

  return {
    ...input.result,
    blocks,
    captureRequests: input.householdRole === 'VIEWER' ? [] : input.result.captureRequests,
    confirmation: input.householdRole === 'VIEWER' ? null : input.result.confirmation,
    suggestions: filteredSuggestions,
    parameters: {
      ...(input.result.parameters ?? {}),
      audiencePresentation: {
        ownershipState: ownershipState ?? 'UNKNOWN',
        operatingMode: input.journeyContext?.operatingMode ?? 'UNKNOWN',
        householdRole: input.householdRole,
        permissionFiltered,
        lifecycleFramingEnabled: input.lifecycleFramingEnabled !== false,
        journeyCorrectionOffered: Boolean(journeyCorrectionAction),
        framingText,
      },
    },
  };
}
