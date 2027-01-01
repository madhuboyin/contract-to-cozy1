import type { BuyerPlanContext } from '../skills/context/buyerPlanContext.contract';
import type { AskOperationResult } from './askOperationRegistry';

function dateLabel(value: string | null): string | null {
  if (!value) return null;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(value));
}

// IW-PRES-014 (FRD v1.84): the shelf-card facts for one Buyer Plan task. A task due now is a caution; the timing is its
// due date. The plan records no cost per task.
export function buyerPlanShelfFacts(task: { priority: string; dueAt: string | null }): { tone: 'DEFAULT' | 'CAUTION'; timingLabel: string | null } {
  const due = dateLabel(task.dueAt);
  return { tone: task.priority === 'NOW' ? 'CAUTION' : 'DEFAULT', timingLabel: due ? `Due ${due}` : null };
}

export function buyerSetupPrompt(overview: NonNullable<BuyerPlanContext['overview']>) {
  if (overview.journey.status === 'PAUSED') return {
    title: 'Your closing plan is paused',
    body: 'Reminders are paused. Your saved dates and tasks are still available for review.',
  };
  if (overview.personalization?.setupStatus !== 'NEEDS_INPUT') return null;
  const count = overview.personalization.questionsRemaining;
  return {
    title: 'Make this plan fit your home',
    body: `Answer ${count === 1 ? 'one remaining question' : `${count} remaining questions`} in your Buyer Plan so the checklist reflects this purchase. Keep tracking recorded deadlines while you finish setup.`,
  };
}

export function buildBuyerPlanHomeActionsResult(context: BuyerPlanContext): AskOperationResult | null {
  if (
    context.presentationMode === 'HOMEOWNER'
    || context.presentationMode === 'RECENT_OWNER'
    || context.presentationMode === 'NEW_HOME'
  ) return null;

  if (context.presentationMode === 'CANDIDATE' || !context.overview) {
    return {
      status: 'READY_WITH_LIMITATIONS',
      reasonCode: 'BUYER_PLAN_NOT_ACTIVE',
      contextVersion: context.contextVersion,
      blocks: [{
        type: 'SUMMARY',
        id: 'buyer-plan-not-active',
        title: 'No active Buyer Plan to get a closing next step from',
        body: 'This purchase property does not have an active Buyer Plan yet. Ask will not substitute homeowner recommendations before the purchase journey is established.',
        tone: 'CAUTION',
        actions: [],
      }],
      // Pre-close buyer answer: the HOME_ACTIONS -> MAINTENANCE_STATUS handoff is about a home they own.
      suppressSkillHandoff: true,
      suggestions: [],
    };
  }

  const { overview } = context;
  const setup = buyerSetupPrompt(overview);
  const nextAction = setup ? null : overview.nextAction;
  const dueLabel = nextAction ? dateLabel(nextAction.dueAt) : null;
  const remaining = Math.max(overview.journey.progress.total - overview.journey.progress.completed, 0);
  const distinctBlockers = overview.blockers.filter((task) => task.id !== nextAction?.id);
  const sections = [];

  if (nextAction) {
    sections.push({
      id: 'next',
      title: 'Do this next',
      count: 1,
      items: [{
        id: nextAction.id,
        title: nextAction.title,
        description: nextAction.description,
        meta: [nextAction.priority === 'NOW' ? 'Now' : nextAction.priority, dueLabel ? `Due ${dueLabel}` : null, nextAction.phase.toLowerCase().replace(/_/g, ' ')].filter((value): value is string => Boolean(value)),
        status: nextAction.status,
        href: null,
        ...buyerPlanShelfFacts(nextAction),
      }],
    });
  }
  if (distinctBlockers.length) {
    sections.push({
      id: 'blockers',
      title: 'Also watch before closing',
      count: distinctBlockers.length,
      items: distinctBlockers.map((task) => ({
        id: task.id,
        title: task.title,
        description: task.description,
        meta: [task.priority === 'NOW' ? 'Now' : task.priority, dateLabel(task.dueAt) ? `Due ${dateLabel(task.dueAt)}` : null].filter((value): value is string => Boolean(value)),
        status: task.status,
        href: null,
        ...buyerPlanShelfFacts(task),
      })),
    });
  }

  const blocks: AskOperationResult['blocks'] = [{
    type: 'SUMMARY',
    id: 'buyer-plan-summary',
    title: setup?.title ?? (nextAction ? `Next before closing: ${nextAction.title}` : 'No open next task is currently recorded'),
    body: setup?.body ?? (nextAction
      ? `This comes directly from the canonical Buyer Plan. ${remaining} of ${overview.journey.progress.total} applicable pre-close tasks remain, and the plan is ${overview.journey.progress.percent}% complete.`
      : `The canonical Buyer Plan has no executable pre-close task right now. It is ${overview.journey.progress.percent}% complete; review any blocked work with the responsible professional.`),
    tone: distinctBlockers.length ? 'CAUTION' : 'DEFAULT',
    actions: [],
  }];
  if (sections.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [],
      id: 'buyer-plan-actions',
      title: 'Buyer Plan guidance',
      // IW-PRES-014 / IW-PRES-022: the guidance renders as shelves (FRD v1.84); the cards are read-only.
      presentation: { pattern: 'SHELVES' },
      description: 'Task order, status, and deadlines come from this home’s Buyer Plan.',
      sections,
      actions: [],
    });
  }
  blocks.push({
    type: 'BOUNDARY',
    id: 'buyer-plan-professional-boundary',
    title: 'Confirm transaction decisions with your professionals',
    body: 'Ask is summarizing recorded plan state. Confirm legal, lending, title, insurance, inspection, funds, and settlement decisions with the responsible licensed or transaction professional.',
    severity: 'INFO',
    suggestions: [],
  });

  return {
    status: distinctBlockers.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED',
    reasonCode: distinctBlockers.length ? 'BUYER_PLAN_HAS_BLOCKERS' : undefined,
    contextVersion: context.contextVersion,
    blocks,
    // Pre-close buyer answer: the HOME_ACTIONS -> MAINTENANCE_STATUS handoff is about a home they own.
    suppressSkillHandoff: true,
    suggestions: [],
  };
}
