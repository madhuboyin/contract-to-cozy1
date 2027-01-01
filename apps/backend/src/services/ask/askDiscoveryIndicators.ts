// Explore with Cozy, Phase 3 (docs/product/ASK_COZY_LIGHTWEIGHT_CAPABILITY_DISCOVERY_IMPLEMENTATION_PLAN.md): one owning-domain indicator per
// topic, read from the service that owns the meaning. None of them substitutes an adjacent metric:
//   HOME_CARE    "N now or soon"     the actions the Home Actions list counts under Now and Soon, minus the ones set aside or done, so opening
//                                    the topic never shows a different number. Not a raw maintenance-task count.
//   DIY_PROJECTS "N active"          guided DIY projects under way plus the tracked ones the household does itself, as the DIY list holds them. Contractor projects and
//                                    closed ones are out.
//   HOME_RECORD  "N% complete"       Property Context completeness (getContextCompleteness), the meaning PROPERTY_SUMMARY exposes. Not the
//                                    Suggested Next Actions actionable-profile completeness.
// A value that cannot be computed now (an error, no access) is omitted: the indicator is null and the topic and its starters are unaffected.
// Every value returned here was computed during this request, so its freshness is CURRENT; anything else is omitted rather than labelled.
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';
import { getContextCompleteness } from '../../modules/propertyContext/application/getContextCompleteness';
import { getPropertyContext } from '../../modules/propertyContext/application/getPropertyContext';
import type { AskDiscoveryTopic, AskDiscoveryTopicId, ConciergeHomeView } from '../../productFramework/conciergeHome.contract';
import { countActiveDiyProjects } from './support/activeDiyProjects';
import { derivePriorityListItemState } from '../decisionPlatform/priorityListPolicy';
import { getSuppressedHomeActionIds } from '../decisionPlatform/homeActionUsefulnessFeedback.service';
import type { RankedHomeAction } from '../homeActions.service';
import { OWNERSHIP_COST_LENS_CATEGORIES } from '../ownershipCosts/ownershipCostSnapshot';
import { visibleInventoryItemWhere } from '../riskAssetApplicability';
import { PROPERTY_RECORD_CONTEXT_SCOPES } from '../propertyRecordOverview.service';

export type AskDiscoveryIndicator = NonNullable<AskDiscoveryTopic['indicator']>;
export type AskDiscoveryIndicators = Record<AskDiscoveryTopicId, AskDiscoveryIndicator | null>;

export const HOME_CARE_INDICATOR_SOURCE = 'home-actions-attention-v1';
export const DIY_INDICATOR_SOURCE = 'diy-open-projects-v2';

/** The home's actions by when to handle them, exactly as the Home Actions list counts them. Home, Explore and the list all state these. */
export function countActionsByTiming(actions: RankedHomeAction[], suppressedHomeActionIds: ReadonlySet<string> = new Set()): { now: number; soon: number } {
  const shown = actions.filter((action) => {
    const state = derivePriorityListItemState(action, suppressedHomeActionIds.has(action.id));
    return !state.suppressed && !state.completed;
  });
  return { now: shown.filter((action) => action.priority === 'NOW').length, soon: shown.filter((action) => action.priority === 'SOON').length };
}

/** Now and soon together: the Home care topic's number. */
export function countAttentionActions(actions: RankedHomeAction[], suppressedHomeActionIds: ReadonlySet<string> = new Set()): number {
  const { now, soon } = countActionsByTiming(actions, suppressedHomeActionIds);
  return now + soon;
}

export interface AskDiscoveryIndicatorSources {
  /** Resolves to the Home Actions feed Concierge Home already fetched; rejecting omits only the Home care indicator. */
  feed: Promise<{ actions: RankedHomeAction[]; generatedAt: string }>;
}

export async function loadAskDiscoveryIndicators(
  input: { userId: string; propertyId: string } & AskDiscoveryIndicatorSources,
): Promise<AskDiscoveryIndicators> {
  const { userId, propertyId } = input;
  const omit = async (topic: AskDiscoveryTopicId, read: () => Promise<AskDiscoveryIndicator>): Promise<AskDiscoveryIndicator | null> => {
    try {
      return await read();
    } catch (error) {
      logger.warn({ err: error, propertyId, userId, topic }, 'Explore with Cozy indicator omitted');
      return null;
    }
  };
  const [homeCare, diy, homeRecord] = await Promise.all([
    omit('HOME_CARE', async () => {
      const feed = await input.feed;
      const ids = feed.actions.filter((action) => action.priority === 'NOW' || action.priority === 'SOON').map((action) => action.id);
      const suppressed = ids.length ? await getSuppressedHomeActionIds({ userId, propertyId, homeActionIds: ids }) : new Set<string>();
      return { label: 'now or soon', value: countAttentionActions(feed.actions, suppressed), sourceVersion: `${HOME_CARE_INDICATOR_SOURCE}@${feed.generatedAt}`, freshness: 'CURRENT' as const };
    }),
    omit('DIY_PROJECTS', async () => ({
      label: 'active', value: await countActiveDiyProjects(propertyId), sourceVersion: DIY_INDICATOR_SOURCE, freshness: 'CURRENT' as const,
    })),
    omit('HOME_RECORD', async () => {
      const snapshot = await getPropertyContext(propertyId, { userId }, { scopes: PROPERTY_RECORD_CONTEXT_SCOPES });
      const completeness = getContextCompleteness(snapshot);
      return { label: 'complete', value: `${completeness.completenessPercent}%`, sourceVersion: completeness.contextVersion, freshness: 'CURRENT' as const };
    }),
  ]);
  return { HOME_CARE: homeCare, DIY_PROJECTS: diy, HOME_RECORD: homeRecord };
}

/** How much the home's lists hold, and the next date in them (conciergeHome.contract). */
export type HomeRecordCounts = NonNullable<ConciergeHomeView['recordCounts']>;

const ACTIVE_PROJECT_STATUSES = ['DRAFT', 'PLANNING', 'IN_PROGRESS', 'PAUSED', 'DISPUTED'] as const;
/** A day on record as the menu states it. Days are kept as midnight UTC. A day that is over counts as overdue, never the day itself. */
export const nextDate = (title: string, date: Date, now = new Date()) => {
  const day = date.toISOString().slice(0, 10);
  // A day behind everywhere in the US before it is called late, so nothing due today is.
  return { title, date: day, overdue: day < new Date(now.getTime() - 12 * 3_600_000).toISOString().slice(0, 10) };
};

/** Work under way and the next date in it. Each is left out on its own when it can't be read. */
async function loadPlanCounts(propertyId: string): Promise<Pick<HomeRecordCounts, 'projects' | 'projectDate' | 'diyProjects' | 'openFindings' | 'hoaDues'>> {
  const project = { propertyId, status: { in: [...ACTIVE_PROJECT_STATUSES] } };
  const read = async <T,>(query: () => Promise<T>) => { try { return await query(); } catch { return undefined; } };
  const [projects, milestone, diyProjects, openFindings, hoa] = await Promise.all([
    read(() => prisma.projectRecord.count({ where: project })),
    read(() => prisma.projectMilestone.findFirst({
      where: { project: { ...project, status: { in: ['PLANNING', 'IN_PROGRESS', 'DISPUTED'] } }, status: { not: 'COMPLETE' }, scheduledDate: { not: null } },
      orderBy: { scheduledDate: 'asc' }, select: { name: true, scheduledDate: true },
    })),
    read(() => countActiveDiyProjects(propertyId)),
    read(() => prisma.inspectionFinding.count({ where: { propertyId, status: { in: ['OPEN', 'ACCEPTED_AS_IS'] }, report: { status: 'CONFIRMED' } } })),
    read(() => prisma.hoaAssociation.findUnique({ where: { propertyId }, select: { nextDueDate: true } })),
  ]);
  return {
    projects, diyProjects, openFindings,
    ...(milestone?.scheduledDate ? { projectDate: nextDate(milestone.name, milestone.scheduledDate) } : {}),
    ...(hoa?.nextDueDate ? { hoaDues: nextDate('HOA dues', hoa.nextDueDate) } : {}),
  };
}

/** How many rooms, items and materials the home's lists hold, counted as those lists count them. Null, never zero, when it can't be read. */
export async function loadHomeRecordCounts(propertyId: string, userId?: string): Promise<HomeRecordCounts | null> {
  try {
    const [rooms, items, materials] = await Promise.all([
      prisma.inventoryRoom.count({ where: { propertyId } }),
      prisma.inventoryItem.count({ where: { propertyId, ...visibleInventoryItemWhere() } }),
      prisma.materialSpec.count({ where: { propertyId } }),
    ]);
    // What is being looked after. One that can't be read is left out, so it is never shown as none and never hides the others.
    const known = async (count: () => Promise<number>) => { try { return await count(); } catch { return undefined; } };
    const [openTasks, habits, plants, warranties, policies, claims, upgradeOptions] = await Promise.all([
      known(() => prisma.propertyMaintenanceTask.count({ where: { propertyId, status: { notIn: ['COMPLETED', 'CANCELLED'] } } })),
      known(() => prisma.propertyHabit.count({ where: { propertyId, status: { in: ['ACTIVE', 'SNOOZED'] } } })),
      known(() => prisma.homePlant.count({ where: { propertyId, isActive: true } })),
      known(() => prisma.warranty.count({ where: { propertyId } })),
      known(() => prisma.insurancePolicy.count({ where: { propertyId } })),
      known(() => prisma.claim.count({ where: { propertyId, status: { notIn: ['DRAFT', 'CLOSED'] } } })),
      known(() => prisma.homeTwinScenario.count({ where: { digitalTwin: { propertyId }, isArchived: false } })),
    ]);
    const [costs, expenses, assessment] = await Promise.all([
      prisma.ownershipCostSnapshot.findFirst({ where: { propertyId, supersededAt: null }, orderBy: { computedAt: 'desc' }, select: { missingCategories: true } }).catch(() => null),
      userId ? known(() => prisma.expense.count({ where: { propertyId, homeownerProfile: { userId } } })) : undefined,
      known(() => prisma.propertyTaxAssessmentRecord.count({ where: { propertyId, sourceType: 'OFFICIAL_SOURCE', status: { in: ['ACTIVE', 'CONFLICTED'] } } })),
    ]);
    const costsMissing = costs?.missingCategories.filter((category) => OWNERSHIP_COST_LENS_CATEGORIES.OPERATING_EXPENSE.includes(category)).length;
    const taxAssessment = assessment === undefined ? undefined : assessment ? 'MATCHED' as const : 'NOT_MATCHED' as const;
    // These answers are for the primary account holder alone, so nobody else is told how many there are.
    const primary = userId ? await prisma.property.findFirst({ where: { id: propertyId, homeownerProfile: { userId } }, select: { id: true } }).catch(() => null) : null;
    const [quoteChecks, agreedPrices, repairEstimate] = primary ? await Promise.all([
      known(() => prisma.serviceRadarCheck.count({ where: { propertyId } })),
      known(() => prisma.priceFinalization.count({ where: { propertyId, status: { not: 'ARCHIVED' } } })),
      prisma.doNothingSimulationRun.findFirst({ where: { propertyId }, orderBy: [{ computedAt: 'desc' }, { createdAt: 'desc' }], select: { status: true } })
        .then((run) => (!run ? 'NONE' as const : run.status === 'READY' ? 'CURRENT' as const : 'OUT_OF_DATE' as const)).catch(() => undefined),
    ]) : [];
    const plans = await loadPlanCounts(propertyId);
    return { ...plans, rooms, items, materials, openTasks, habits, plants, warranties, policies, claims, upgradeOptions, quoteChecks, agreedPrices, repairEstimate, costsMissing, expenses, taxAssessment };
  } catch (error) {
    logger.warn({ err: error, propertyId }, 'Explore record counts omitted');
    return null;
  }
}
