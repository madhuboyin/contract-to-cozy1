// Moved out of askOrchestrator.service.ts unchanged (decomposition phase 1, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { HouseholdRole } from '@prisma/client';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { DIY_NOTE_ACTION_ID, DIY_NOTE_MESSAGE, DIY_PROFILE_ACTION_ID, DIY_PROFILE_MESSAGE, diyProjectTakesNote } from '../support/diyCommand';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { readableCode } from '../askFormatting';
import { diyService } from '../../diy.service';
import { DIY_SEASONAL_CARE_ACTION, DIY_TEMPLATE_BROWSE_ACTION, isPublishableTemplate } from '../../diy/projectGuide';
import { diyProjectGuideCandidate } from '../suggestedActions/diyProjectCandidates';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { PROJECT_TRACKER_CREATE_DIY_ACTION } from '../support/projectTrackerConstants';
import { countOwnDiyProjects, listOwnDiyProjects } from '../support/activeDiyProjects';

// DIY Project Center capability-card slice (FRD v1.58): the tenth new operation for a capability with none. Reads
// diyService.listProjects with the page's own filter (planning and in progress) --
// the call GET /properties/:id/diy/projects makes for the page's "Active Projects" list. The page shows only the
// first 20; Ask lists as many as one section can hold, and says when there are more. Read-only: starting, stepping through, completing and abandoning a project, and
// the AI guide, stay on the page.
export const DIY_ACTIVE_STATUSES = ['PLANNING', 'IN_PROGRESS'];
/** The most one section of a list can hold (ask.contract). */
const DIY_LIST_MAX = 100;
/** A tracked project the household is doing itself. It has milestones rather than guide steps, and opens in the project tracker. */
export type OwnTrackedProject = { id: string; name: string; status: string };
const OWN_STATUS_LABELS: Record<string, string> = { DRAFT: 'Planning', PLANNING: 'Planning', IN_PROGRESS: 'In Progress', PAUSED: 'Paused', DISPUTED: 'Disputed' };
type DiyProjectListView = Awaited<ReturnType<typeof diyService.listProjects>>;
// The page's own labels (components/features/diy/DiyUtils).
const DIY_STATUS_LABELS: Record<string, string> = { PLANNING: 'Planning', IN_PROGRESS: 'In Progress', COMPLETED: 'Completed', ABANDONED: 'Abandoned', HIRED_OUT: 'Hired Out' };
const DIY_CATEGORY_LABELS: Record<string, string> = {
  HVAC: 'HVAC', PLUMBING: 'Plumbing', ELECTRICAL: 'Electrical', PAINTING: 'Painting', GENERAL: 'General', EXTERIOR: 'Exterior',
  FLOORING: 'Flooring', APPLIANCE: 'Appliances', LANDSCAPING: 'Landscaping', OTHER: 'Other',
};
const DIY_VERDICT_LABELS: Record<string, string> = { DIY_RECOMMENDED: 'DIY Recommended', BORDERLINE: 'Borderline', HIRE_RECOMMENDED: 'Hire Recommended', HIRE_REQUIRED: 'Hire Required' };

export function diyProjectsFromView(view: DiyProjectListView, propertyId: string, canChange = false, sourceTotal: number | null = null, anyToStart = true, tracked: OwnTrackedProject[] = [], ownTotal = tracked.length): AskOperationResult {
  // A project of one's own is a tracked project: it needs no reviewed guide, and only someone who can change the home is offered it.
  const ownAction = canChange ? [PROJECT_TRACKER_CREATE_DIY_ACTION] : [];
  const ownSections = tracked.length ? [{
    id: 'diy-own', title: 'Your own projects', count: ownTotal,
    items: tracked.map((project) => ({
      id: project.id, title: project.name, description: null, meta: [], status: OWN_STATUS_LABELS[project.status] ?? readableCode(project.status), entityType: 'PROJECT_RECORD' as const,
      actions: [{ id: 'project-tracker-review', label: 'Review project', interactionType: 'CONVERSATION_CONTINUE' as const, message: 'Review this tracked project.', operationId: 'PROJECT_TRACKER_PROJECTS' as const, style: 'SECONDARY' as const }],
    })),
  }] : [];
  // The caller's own skill levels (FRD v1.344): any member may set their own profile.
  const profileAction = {
    id: DIY_PROFILE_ACTION_ID, label: 'Set my skill levels', interactionType: 'START_WORKFLOW' as const, message: DIY_PROFILE_MESSAGE,
    operationId: 'DIY_SKILL_PROFILE_COMMAND' as const, style: 'QUIET' as const,
  };
  // Step 8: the declared launch of the read-only browse of reviewed templates this home can start (viewers may browse; only a contributor or owner is offered Start inside it).
  const browseAction = {
    id: DIY_TEMPLATE_BROWSE_ACTION.id, label: DIY_TEMPLATE_BROWSE_ACTION.label, interactionType: 'START_WORKFLOW' as const, message: DIY_TEMPLATE_BROWSE_ACTION.message,
    operationId: 'DIY_TEMPLATE_BROWSE', style: 'PRIMARY' as const,
  };
  const boundary: AskPresentationBlock = {
    type: 'BOUNDARY', id: 'diy-boundary', title: 'Only for reviewed low-risk projects',
    // The five exclusions the DIY eligibility policy enforces (diy/eligibilityPolicy EXCLUDED_*).
    body: 'DIY guidance covers reviewed, low-risk projects. Electrical panel or wiring work, gas lines, structural work, active leaks or flooding, and hazardous materials such as asbestos, lead paint or mold are for a licensed professional. Stop if anything feels unsafe.',
    severity: 'INFO', suggestions: [],
  };
  const items = view.items;
  // Nothing in the reviewed catalogue fits this home: offering to show it would open an empty list.
  if (!items.length && !tracked.length && !anyToStart) {
    return {
      status: 'ANSWERED', reasonCode: 'DIY_NO_ACTIVE_PROJECTS',
      blocks: [{
        type: 'SUMMARY', id: 'diy-summary', title: 'No DIY projects in progress',
        body: 'You have no DIY projects in planning or in progress, and there are no step-by-step DIY guides for this home yet. ' + (canChange ? 'You can plan and track a project of your own, or start with seasonal care.' : 'Seasonal care is the hands-on work to start with.'),
        tone: 'DEFAULT', actions: [...ownAction.map((action) => ({ ...action, style: 'PRIMARY' as const })), { ...DIY_SEASONAL_CARE_ACTION, style: canChange ? 'SECONDARY' as const : 'PRIMARY' as const }, profileAction],
      }, boundary],
      suggestions: [],
    };
  }
  if (!items.length && !tracked.length) {
    return {
      status: 'ANSWERED', reasonCode: 'DIY_NO_ACTIVE_PROJECTS',
      blocks: [{
        type: 'SUMMARY', id: 'diy-summary', title: 'No DIY projects in progress',
        body: 'You have no DIY projects in planning or in progress. See the reviewed low-risk projects you can start' + (canChange ? ', or track one of your own.' : '.'),
        tone: 'DEFAULT', actions: [{ ...browseAction, style: 'PRIMARY' as const }, ...ownAction, profileAction],
      }, boundary],
      suggestions: [],
    };
  }
  // More guided projects than are listed, and how many there are couldn't be said.
  const guidedUnknown = Boolean(view.nextCursor) && sourceTotal === null;
  const guidedTotal = Math.max(sourceTotal ?? 0, items.length);
  const total = guidedTotal + ownTotal;
  const shortened = Boolean(view.nextCursor) || ownTotal > tracked.length;
  const inProgress = items.filter((item) => item.status === 'IN_PROGRESS').length;
  const planning = items.filter((item) => item.status === 'PLANNING').length;
  const hireFlagged = items.filter((item) => item.decisionVerdict === 'HIRE_RECOMMENDED' || item.decisionVerdict === 'HIRE_REQUIRED').length;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'diy-summary',
    title: `${total}${guidedUnknown ? '+' : ''} active DIY project${total === 1 && !guidedUnknown ? '' : 's'}`,
    body: [
      [inProgress ? `${inProgress} in progress` : null, planning ? `${planning} in planning` : null, ownTotal ? `${ownTotal} of your own` : null].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase()) + '.',
      hireFlagged ? `${hireFlagged} ${hireFlagged === 1 ? 'was' : 'were'} assessed as better hired out.` : null,
    ].filter(Boolean).join(' '),
    tone: hireFlagged ? 'CAUTION' : 'DEFAULT',
    actions: [...ownAction, profileAction],
  }];
  if (shortened) {
    blocks.push({
      type: 'LIMITATION', id: 'diy-limit', title: `Showing ${items.length + tracked.length}${guidedUnknown ? '' : ` of ${total}`} active projects, newest first`,
      body: ownTotal > tracked.length ? 'The project tracker lists every project of your own.' : 'The rest appear here as you finish or close the ones shown.', severity: 'CAUTION',
    });
  }
  const sections = [...(items.length ? [{
    id: 'diy-active', title: tracked.length ? 'With step-by-step guides' : 'Active projects', count: guidedTotal,
    items: items.map((item) => ({
      id: item.id,
      title: item.title,
      description: null,
      meta: [
        DIY_CATEGORY_LABELS[item.category] ?? readableCode(item.category),
        `${item.completedStepCount}/${item.requiredStepCount} steps`,
        ...(item.decisionVerdict ? [DIY_VERDICT_LABELS[item.decisionVerdict] ?? readableCode(item.decisionVerdict)] : []),
      ],
      status: DIY_STATUS_LABELS[item.status] ?? readableCode(item.status),
      ...((item.templateId && !item.aiGuideId && item.templateRevisionId) || canChange ? {
        entityType: 'DIY_PROJECT' as const,
        actions: [
          ...(item.templateId && !item.aiGuideId && item.templateRevisionId ? [{
            id: 'guide-diy-project', label: 'Guide me through this project', message: 'Guide me through this project.', style: 'SECONDARY' as const,
            interactionType: 'CONVERSATION_CONTINUE' as const, operationId: 'DIY_PROJECT_GUIDE' as const, outcomeKey: 'CONTINUE_REVIEWED_PROJECT',
          }] : []),
          ...(canChange && diyProjectTakesNote(item.status) ? [{
            id: DIY_NOTE_ACTION_ID, label: 'Add a note', message: DIY_NOTE_MESSAGE, style: 'QUIET' as const,
            interactionType: 'MUTATE_RECORD' as const, operationId: 'DIY_PROJECT_NOTE_COMMAND' as const,
          }] : []),
        ],
      } : {}),
    })),
  }] : []), ...ownSections];
  blocks.push({
    type: 'GROUPED_LIST', filters: [], id: 'diy-projects', title: 'Active DIY projects', description: 'Newest first.',
    sections,
    collection: collectionDescriptor({ sourceTotal: guidedUnknown ? null : total, fetchedCount: items.length + tracked.length, sections, nextPageAvailable: false }),
    actions: [
      ...(ownTotal > tracked.length ? [{ id: 'diy-see-all-projects', label: 'See all my projects', interactionType: 'START_WORKFLOW' as const, message: 'Show my project tracker', operationId: 'PROJECT_TRACKER_PROJECTS' as const, style: 'SECONDARY' as const }] : []),
      ...(anyToStart ? [{ ...browseAction, style: 'SECONDARY' as const }] : []),
    ],
  });
  blocks.push(boundary);
  const suggestedNextActionCandidates = items
    .filter((item) => item.templateId && !item.aiGuideId && item.templateRevisionId)
    .slice(0, 4)
    .map((item) => diyProjectGuideCandidate({
      propertyId, projectId: item.id, title: item.title, contextVersion: item.updatedAt, sourceOperationId: 'DIY_PROJECTS',
    }));
  return { status: 'ANSWERED', reasonCode: 'DIY_PROJECTS_READY', blocks, suggestions: [], suggestedNextActionCandidates };
}

// The framework resolves the caller's access for the operation's floor and hands it to the handler; a viewer sees the list without the note controls.
async function diyProjectsResult(userId: string, propertyId: string, role: HouseholdRole | undefined): Promise<AskOperationResult> {
  const [view, sourceTotal, anyToStart, tracked, ownTotal] = await Promise.all([
    diyService.listProjects(propertyId, { status: DIY_ACTIVE_STATUSES, limit: DIY_LIST_MAX }),
    diyService.countActiveProjects(propertyId),
    // Not knowing is not the same as none: the button stays when the catalogue could not be read.
    diyService.listStartableTemplates(propertyId, userId, { limit: 200 }).then(({ items }) => items.some(isPublishableTemplate)).catch(() => true),
    listOwnDiyProjects(propertyId, DIY_LIST_MAX),
    countOwnDiyProjects(propertyId),
  ]);
  return diyProjectsFromView(view, propertyId, role !== undefined && role !== HouseholdRole.VIEWER, sourceTotal, anyToStart, tracked, Math.max(ownTotal, tracked.length));
}

registerCapabilityHandler('diy.projects', async (envelope, deps) => diyProjectsResult(envelope.userId, envelope.propertyId!, (await deps?.propertyAccess)?.role));
