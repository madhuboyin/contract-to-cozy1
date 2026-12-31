// Seasonal home care (exact-four starter source, inventory D-O4/D-O16). A launch-only read (SEASONAL_HOME_CARE is non-routable): it
// registers the canonical call the operation resolves to and delegates to the pure builders in support/seasonalHomeCare.ts. It reads the
// property's zip code and any saved climate region for the general tasks, and (only to decide which next steps to offer) whether the
// homeowner may set up the season's checklist and whether it already exists. For the home's own holder it also asks the checklist rules which tasks
// fit this home, so the list is the one the setup would add; when they cannot be read, the general list for the climate is shown instead.
import { HouseholdRole, type Season } from '@prisma/client';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { prisma } from '../../../lib/prisma';
import { type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { logger } from '../../../lib/logger';
import { SeasonalChecklistService } from '../../seasonalChecklist.service';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { supportsOwnershipCare } from '../../entryContextPolicy';
import {
  buildSeasonalHomeCareResult, buildSeasonalTaskWalkthrough, parseSeasonalTaskEntityId, SEASONAL_HOME_CARE_NEXT_SEASON_MESSAGE,
  SEASONAL_HOME_CARE_THIS_SEASON_MESSAGE, SEASONAL_TASK_ENTITY_TYPE, seasonalPlanWindow, seasonalTemplateByKey, type SeasonalPersonalPlan, type SeasonalTemplate,
  type SeasonalClimateRegion, type SeasonalHomeCareFocus, type SeasonalSetupContext,
} from '../support/seasonalHomeCare';

export { SEASONAL_HOME_CARE_NEXT_SEASON_MESSAGE, SEASONAL_HOME_CARE_THIS_SEASON_MESSAGE };

const NEXT_SEASON_PATTERN = /\bnext season\b|\bget(?:ting)? ready for (?:the )?(?:next|coming|upcoming)\b|\bupcoming season\b/i;

export function seasonalHomeCareFocus(message: string): SeasonalHomeCareFocus {
  return NEXT_SEASON_PATTERN.test(message) ? 'NEXT_SEASON' : 'THIS_SEASON';
}

// Who may set up the season's checklist, and whether it already exists. Mirrors what the generator itself requires (an owner of an
// existing home with automatic checklists on); the setup command re-checks all of it, this only decides which buttons are offered.
async function seasonalSetupContext(
  userId: string,
  propertyId: string,
  property: { onboarding?: { entryPath?: string | null; ownershipState?: string | null } | null; climateSetting?: { autoGenerateChecklists?: boolean | null } | null; homeownerProfile?: { userId: string } | null },
  plan: { season: Season; year: number },
): Promise<SeasonalSetupContext> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const checklist = await prisma.seasonalChecklist.findUnique({
    where: { propertyId_season_year: { propertyId, season: plan.season, year: plan.year } },
    select: {
      totalTasks: true, tasksAdded: true,
      items: { select: { id: true, taskKey: true, status: true, priority: true, maintenanceTask: { select: { id: true, status: true } } } },
    },
  });
  const ownershipCare = supportsOwnershipCare({ entryPath: property.onboarding?.entryPath, ownershipState: property.onboarding?.ownershipState });
  return {
    canSetUp: access.role === HouseholdRole.OWNER && ownershipCare && property.climateSetting?.autoGenerateChecklists !== false,
    checklist: checklist ? {
      totalTasks: checklist.totalTasks,
      tasksAdded: checklist.tasksAdded,
      items: (checklist.items ?? []).map((item) => ({
        id: item.id, taskKey: item.taskKey, status: item.status, priority: item.priority,
        maintenanceTaskId: item.maintenanceTask?.id ?? null,
        completed: item.status === 'COMPLETED' || item.maintenanceTask?.status === 'COMPLETED',
      })),
    } : null,
    canManage: access.role !== HouseholdRole.VIEWER,
    isPrimaryHolder: property.homeownerProfile?.userId === userId,
  };
}

const amount = (value: unknown): number | null => (value == null ? null : Number(value));
const asTemplate = (row: Record<string, unknown>): SeasonalTemplate => ({
  ...(row as unknown as SeasonalTemplate),
  typicalCostMin: amount(row.typicalCostMin), typicalCostMax: amount(row.typicalCostMax), estimatedHours: amount(row.estimatedHours), timingOffsetDays: amount(row.timingOffsetDays),
});
const RANK: Record<string, number> = { CRITICAL: 0, RECOMMENDED: 1, OPTIONAL: 2 };

/** The tasks the season's checklist holds, or would hold, for this home. Null when that cannot be read: the general list still answers. */
async function seasonalPersonalPlan(userId: string, propertyId: string, plan: { season: Season; year: number }, setup: SeasonalSetupContext): Promise<SeasonalPersonalPlan | null> {
  if (!setup.canSetUp || !setup.isPrimaryHolder) return null;
  try {
    const preview = await SeasonalChecklistService.previewSeasonalChecklist(propertyId, plan.season, plan.year, userId, { saveClimateSettings: false });
    if (!preview.eligible) return null;
    // What is already on the checklist and still open stays on the list, with its own buttons; the rules leave it out as "already a task".
    const open = new Set((setup.checklist?.items ?? []).filter((item) => !item.completed && item.status !== 'DISMISSED').map((item) => item.taskKey));
    const onList = preview.decisions.filter(({ template, decision }) => decision.status === 'APPLICABLE' || open.has(template.taskKey));
    const keys = new Set(onList.map(({ template }) => template.taskKey));
    const kept = [...open].filter((key) => !keys.has(key)).map(seasonalTemplateByKey).filter((task): task is SeasonalTemplate => Boolean(task));
    const tasks = [...onList.map(({ template }) => asTemplate(template as unknown as Record<string, unknown>)), ...kept]
      .sort((a, b) => (RANK[a.priority] ?? 3) - (RANK[b.priority] ?? 3) || a.title.localeCompare(b.title));
    const leftOut = preview.decisions.filter(({ template }) => !keys.has(template.taskKey))
      .map(({ template, decision }) => ({ title: template.title, status: decision.status, reasonCode: decision.reasonCodes[0] ?? '' }));
    // Nothing recorded yet to match against: the general list says more than an empty one.
    if (!tasks.length && leftOut.some((entry) => entry.status === 'UNKNOWN')) return null;
    return { tasks, leftOut };
  } catch (error) {
    logger.warn({ err: error, propertyId }, '[ask] seasonal tasks could not be matched to this home; the general list is shown');
    return null;
  }
}

async function seasonalHomeCareResult(userId: string, propertyId: string, message: string, now: Date, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  const property = await prisma.property.findUnique({
    where: { id: propertyId },
    select: {
      zipCode: true,
      climateSetting: { select: { climateRegion: true, autoGenerateChecklists: true } },
      onboarding: { select: { entryPath: true, ownershipState: true } },
      homeownerProfile: { select: { userId: true } },
    },
  });
  if (!property) {
    return {
      status: 'UNAVAILABLE', reasonCode: 'SEASONAL_HOME_CARE_PROPERTY_NOT_FOUND',
      blocks: [{ type: 'SUMMARY', id: 'seasonal-home-care-unavailable', title: 'This home could not be found', body: 'I could not load the selected home, so I cannot show seasonal care for it.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const base = {
    zipCode: property.zipCode,
    savedClimateRegion: (property.climateSetting?.climateRegion ?? null) as SeasonalClimateRegion | null,
    now,
  };
  // "Walk me through" a task: launched from the plan with the task's own entity id, which also carries which plan it belongs to.
  const task = launchContext?.entityType === SEASONAL_TASK_ENTITY_TYPE ? parseSeasonalTaskEntityId(launchContext.entityId) : null;
  const focus = task?.focus ?? seasonalHomeCareFocus(message);
  const plan = seasonalPlanWindow(now, focus);
  const setup = await seasonalSetupContext(userId, propertyId, property, plan);
  const personal = await seasonalPersonalPlan(userId, propertyId, plan, setup);
  if (task) {
    const walkthrough = buildSeasonalTaskWalkthrough({ ...base, focus: task.focus, taskKey: task.taskKey, setup, personal });
    if (walkthrough) return walkthrough;
  }
  return buildSeasonalHomeCareResult({ ...base, focus, setup, personal });
}

registerCapabilityHandler('seasonal.home-care', async (envelope) => seasonalHomeCareResult(envelope.userId, envelope.propertyId!, envelope.message, new Date(), envelope.launchContext));
