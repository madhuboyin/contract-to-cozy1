import { titleOf, type WalkItem } from '../intake/labelWalk';
import type { ConciergeHomeView } from './contracts';
import type { AskRequest } from './decode';
import { CONTINUE_OPERATION_ID } from './journeys';
import { iconFor, type IconName } from '../ui/Icon';

/** One unfinished thing to go back to. `open: 'labels'` is the scan sheet; anything else is asked. */
export interface PickUp { icon: IconName; title: string; detail: string | null; open: 'labels' | AskRequest; /** What it is about, so nothing else on the screen offers the same. */ entityId?: string }

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** What the server says when a project or journey has no next step recorded; it adds nothing to the title. */
const NO_NEXT_STEP = new Set(['Review project status', 'Continue the current decision']);

function labelsLeft(items: WalkItem[]): PickUp | null {
  const left = items.filter(i => i.stage !== 'added');
  if (!left.length) return null;
  const ready = left.filter(i => i.stage === 'ready');
  const stuck = left.filter(i => i.stage === 'unsure' || i.stage === 'failed').length;
  const names = ready.map(titleOf).filter(Boolean);
  const more = left.length - 1;
  return {
    icon: 'camera', open: 'labels',
    title: ready.length ? `${count(ready.length, 'label', 'labels')} ready to check` : stuck ? `${count(stuck, 'label needs', 'labels need')} another look` : `Reading ${count(left.length, 'label', 'labels')}`,
    detail: names[0] ? names[0] + (more ? ` and ${more} more` : '') : null,
  };
}

/**
 * The one thing to carry on with, most finished first: labels already photographed, then the project or guided journey
 * under way, then a decision left open. Only what is known to exist; a part the server could not check is left out.
 */
export function pickUp(home: ConciergeHomeView | undefined, labels: WalkItem[]): PickUp | null {
  const scan = labelsLeft(labels);
  if (scan) return scan;
  const moment = home?.homeContinuity?.activeMajorMoment;
  if (moment) {
    const project = moment.kind === 'PROJECT';
    return {
      icon: project ? 'wrench' : iconFor(moment.title), title: moment.title, entityId: moment.id,
      detail: moment.blocker ? `Held up: ${moment.blocker}` : NO_NEXT_STEP.has(moment.nextMilestone) ? null : `Next: ${moment.nextMilestone}`,
      open: {
        message: project ? 'Review this tracked project.' : 'Continue this guided journey.',
        launchContext: { surface: 'MOBILE_ASK', operationId: project ? 'PROJECT_TRACKER_PROJECTS' : CONTINUE_OPERATION_ID, entityType: project ? 'PROJECT_RECORD' : 'GUIDANCE_JOURNEY', entityId: moment.id },
      },
    };
  }
  const decision = home?.decisions?.state === 'AVAILABLE' ? home.decisions.items[0] : undefined;
  return decision ? {
    icon: iconFor(decision.title), title: decision.title, detail: 'A decision you haven’t settled yet', entityId: decision.decisionThreadId,
    open: { message: `Help me continue this decision: ${decision.title}`, launchContext: { surface: 'MOBILE_ASK', entityType: 'DECISION_THREAD', entityId: decision.decisionThreadId } },
  } : null;
}
