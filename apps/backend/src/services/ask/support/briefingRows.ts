// The rows of a home briefing. Every count of updates and every "Mark seen" works from these, so they agree with the list.
import type { getHomeBriefingView } from '../../../homeBriefing/homeBriefing.service';
import { factName } from '../../../modules/propertyContext/catalog/captureRegistry';

type BriefingView = Awaited<ReturnType<typeof getHomeBriefingView>>;
export type BriefingItem = NonNullable<BriefingView['current']>['items'][number];

export interface BriefingRow {
  /** The first of its updates; the row is acted on by its id. */
  item: BriefingItem;
  items: BriefingItem[];
  title: string;
  summary: string;
  unread: boolean;
  /** Several filled-in home details told as one update. */
  isDetails: boolean;
}

export const isUnread = (item: BriefingItem) => !item.seenAt && !item.actedAt && !item.dismissedAt && !item.notUsefulAt;
export const briefingItemState = (item: BriefingItem) => (item.actedAt ? 'ACTED' : item.dismissedAt ? 'DISMISSED' : item.notUsefulAt ? 'NOT_USEFUL' : item.seenAt ? 'SEEN' : 'NEW');

const DETAILS_NAMED = 6;

/** What a filled-in detail is called on its form. Who looks after what is one subject, however many parts of the home it covers. */
function detailName(item: BriefingItem): string {
  const display = (item.sourceLineage as { display?: { semanticKey?: unknown } } | null)?.display;
  const key = typeof display?.semanticKey === 'string' && display.semanticKey.startsWith('PROPERTY_FACT:') ? display.semanticKey.slice('PROPERTY_FACT:'.length) : null;
  if (!key) return item.title.replace(/ was (?:confirmed|updated)$/, '');
  return key.startsWith('responsibility.') ? 'Who looks after what' : factName(key);
}

/** Updates that say the same thing are one row, and so are the home details filled in: setting up a home is one piece of news, not one for each answer. */
export function briefingRows(items: readonly BriefingItem[]): BriefingRow[] {
  const rows = new Map<string, BriefingItem[]>();
  for (const item of items) {
    // Details already read stay apart from the ones added since.
    const key = item.topic === 'PROPERTY_FACT' ? `details:${briefingItemState(item)}` : `${item.title.trim().toLowerCase()}::${item.summary.trim().toLowerCase()}`;
    const row = rows.get(key);
    if (row) row.push(item); else rows.set(key, [item]);
  }
  // Details the homeowner filled in are not news to them, whatever they were filed as: they come after the rest.
  const ordered = [...rows.values()].sort((left, right) => Number(left[0].topic === 'PROPERTY_FACT') - Number(right[0].topic === 'PROPERTY_FACT'));
  return ordered.map((same) => {
    const [item] = same;
    const row = { item, items: same, unread: same.some(isUnread) };
    if (item.topic !== 'PROPERTY_FACT' || same.length === 1) {
      return { ...row, title: same.length > 1 ? `${item.title} (${same.length} similar updates)` : item.title, summary: item.summary, isDetails: false };
    }
    const names = [...new Set(same.map(detailName))];
    const more = names.length - DETAILS_NAMED;
    return { ...row, isDetails: true, title: `${same.length} home details were updated`, summary: `${names.slice(0, DETAILS_NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}.` };
  });
}
