import type { IconName } from '../ui/Icon';
import type { AskTargetSelection } from '../api/endpoints';
import type { ConciergeHomeView } from './contracts';
import type { Tool } from './buying';
import type { AskRequest } from './decode';

export type Topic = ConciergeHomeView['discoveryTopics'][number];
export type Starter = Topic['starters'][number];
export type IdeaGroup = ConciergeHomeView['capabilityGroups'][number];
export type Idea = IdeaGroup['prompts'][number];

export const TOPIC_ICONS: Record<Topic['id'], IconName> = { HOME_CARE: 'leaf', DIY_PROJECTS: 'wrench', HOME_RECORD: 'document' };
export const GROUP_ICONS: Record<IdeaGroup['id'], IconName> = { UNDERSTAND: 'home', MAINTAIN: 'wrench', PROTECT: 'shield', SAVE: 'money', DECIDE: 'compare', PLAN_MONITOR: 'calendar' };

/** What a homeowner would otherwise type. The server knows each by its words, so these are there even when the ideas can't be read. */
export const SHORTCUTS: ReadonlyArray<{ message: string; label: string; icon: IconName; aliases: string[] }> = [
  { message: 'What needs me?', label: 'What needs me', icon: 'bell', aliases: ['to do', 'attention', 'urgent'] },
  { message: 'Browse my home record', label: 'Browse my home record', icon: 'home', aliases: ['home details', 'everything about my home'] },
  { message: 'Show my documents', label: 'Find a document', icon: 'document', aliases: ['documents', 'files', 'papers', 'paperwork', 'pdf', 'manual', 'receipt', 'records'] },
  { message: 'Show my saved results', label: 'Find something saved', icon: 'pin', aliases: ['saved results', 'pinned'] },
  { message: 'Export my home record', label: 'Export my home record', icon: 'share', aliases: ['download', 'share my records'] },
];

/** Looking after rooms and what is in them. Adding one is an idea of its own here; the server lists only the two lists. */
const RECORD_IDEAS: Array<Pick<Idea, 'question' | 'operationId'> & { id: string; label: string; aliases: string[] }> = [
  { id: 'understand-rooms', label: 'My rooms', question: 'Show my rooms', operationId: 'PROPERTY_SUMMARY', aliases: ['rooms', 'edit room', 'rename room'] },
  { id: 'understand-inventory', label: 'My appliances and belongings', question: 'Show my home inventory', operationId: 'INVENTORY_LOOKUP', aliases: ['inventory', 'items', 'edit item'] },
  { id: 'add-room', label: 'Add a room', question: 'Add a room to my home record.', operationId: 'ROOM_CREATE', aliases: ['new room'] },
  { id: 'add-item', label: 'Add an item', question: 'Add an item to my home inventory.', operationId: 'INVENTORY_ITEM_CREATE', aliases: ['new item', 'add an appliance', 'add appliance'] },
];
export const RECORD_TITLE = 'Rooms and belongings';
export function recordGroup(groups: IdeaGroup[]): IdeaGroup {
  const known = groups.flatMap(group => group.prompts);
  const prompts = RECORD_IDEAS.map(mine => {
    const theirs = known.find(idea => idea.id === mine.id);
    return { ...(theirs ?? { categoryId: 'UNDERSTAND' }), ...mine, aliases: [...mine.aliases, ...(theirs?.aliases ?? [])] } as Idea;
  });
  return { id: 'UNDERSTAND', label: RECORD_TITLE, description: 'Rooms, appliances and belongings.', prompts } as IdeaGroup;
}
/** The shortcuts, so a search finds them like any other idea. */
const SHORTCUT_GROUP = { id: 'UNDERSTAND', label: 'Shortcuts', description: '', prompts: SHORTCUTS.map(s => ({ id: `shortcut:${s.message}`, categoryId: 'UNDERSTAND', label: s.label, question: s.message, aliases: s.aliases })) } as unknown as IdeaGroup;
export const shortcutIcon = (id: string) => SHORTCUTS.find(s => id === `shortcut:${s.message}`)?.icon;
/** Every idea once, with the shortcuts, then rooms and belongings first. */
export const searchable = (groups: IdeaGroup[]): IdeaGroup[] => {
  const mine = recordGroup(groups);
  return [SHORTCUT_GROUP, mine, ...groups.map(group => ({ ...group, prompts: group.prompts.filter(idea => !mine.prompts.some(m => m.id === idea.id)) }))];
};

/** What a purchase has, so a search finds it like any other idea. */
export const purchaseGroup = (label: string, tools: Tool[]) => ({ id: 'PLAN_MONITOR', label, description: 'Buying a home.',
  prompts: tools.map(t => ({ id: t.id, categoryId: 'PLAN_MONITOR', label: t.label, question: t.message, operationId: t.operationId, aliases: t.aliases ?? [] })) }) as unknown as IdeaGroup;

/** Help after a home emergency. It is offered first in Explore, not at the bottom of a long list. */
export const EMERGENCY_OPERATION_ID = 'INCIDENT_CONTINUATION';

export const inOrder = (topics: Topic[] | undefined) => [...(topics ?? [])].sort((a, b) => a.order - b.order);

/** "16 now or soon", "100% of home details". Only what the server vouches for; a count of none is left out, and missing never means none. */
export function indicatorText(indicator: Topic['indicator']): string | null {
  if (!indicator || indicator.freshness !== 'CURRENT' || indicator.value === 0) return null;
  // The record's percentage is about the home itself: its items can still be missing dates and labels.
  if (indicator.label.trim().toLowerCase() === 'complete' && /^\d+%$/.test(String(indicator.value))) return `Home details ${indicator.value} filled in`;
  if (typeof indicator.value === 'number' && indicator.label.trim().toLowerCase() === 'complete') return `${indicator.value}% of home details`;
  return `${indicator.value} ${indicator.value === 1 && indicator.label === 'need attention' ? 'needs attention' : indicator.label}`.trim();
}

const REASONS: Record<string, string> = {
  ASK_PERMISSION_REQUIRED: 'Needs more access to this home.',
  GUIDE_SUPERSEDED: 'The reviewed guide for this project has changed.',
  GUIDE_WITHDRAWN: 'The reviewed guide for this project was withdrawn.',
};
/** Why something offered can't be chosen, or null when it can. */
export function whyNot(item: { availability: string; reasonCodes: string[] }): string | null {
  if (item.availability === 'AVAILABLE') return null;
  if (item.availability === 'NEEDS_CONTEXT') return 'Needs a little more information first.';
  return item.reasonCodes.map(code => REASONS[code]).find(Boolean) ?? 'Not available right now.';
}

// Every launch names the operation the server declared and the idea it came from, as the web does.
export const starterRequest = (topic: Topic, starter: Starter): AskRequest => ({
  message: starter.message, launchContext: { surface: 'MOBILE_ASK', operationId: starter.operationId, discovery: { entryId: starter.entryId, surface: 'TOPIC', topicId: topic.id } },
});
export const targetRequest = (topic: Topic, starter: Starter, { launch }: AskTargetSelection['options'][number]): AskRequest => ({
  message: launch.message,
  launchContext: { surface: 'MOBILE_ASK', operationId: launch.operationId, entityType: launch.entityType, entityId: launch.entityId, discovery: { entryId: starter.entryId, surface: 'TOPIC', topicId: topic.id } },
});
/** The server does not list these, so there is nothing to count them against. */
const APP_ONLY = new Set(['add-room', 'add-item']);
export const ideaRequest = (idea: Idea): AskRequest => ({
  message: idea.question,
  ...(idea.operationId || idea.context ? { launchContext: { surface: 'MOBILE_ASK', ...idea.context, ...(idea.operationId ? { operationId: idea.operationId, ...(APP_ONLY.has(idea.id) ? {} : { discovery: { entryId: idea.id, surface: 'EXPLORER' } }) } : {}) } } : {}),
});

/** When there is nothing to choose: what that means, and an idea that does lead somewhere, by the operation it asks. */
export const NOTHING_TO_CHOOSE: Record<string, { icon: IconName; title: string; body: string; next: Array<{ operationId: string; label: string }> }> = {
  PROPERTY_AREA: { icon: 'check', title: 'Your home’s details are filled in', body: 'Every question about the home itself is answered. Appliances and systems can still be missing dates or labels.',
    next: [{ operationId: 'HOME_STATUS_BOARD', label: 'Check appliances and systems' }, { operationId: 'INVENTORY_LOOKUP', label: 'See your appliances and systems' }] },
  DIY_PROJECT: { icon: 'wrench', title: 'No guided project to continue', body: 'Step-by-step guides work with projects started from a reviewed plan, and none is under way.',
    next: [{ operationId: 'PROJECT_TRACKER_PROJECTS', label: 'See your tracked projects' }, { operationId: 'SEASONAL_HOME_CARE', label: 'See this season’s jobs' }, { operationId: 'MAINTENANCE_STATUS', label: 'See your home’s tasks' }] },
};
export const nextIdeas = (selectorId: string | null | undefined, groups: IdeaGroup[]) => {
  const ideas = groups.flatMap(g => g.prompts);
  return (NOTHING_TO_CHOOSE[selectorId ?? '']?.next ?? []).flatMap(n => { const idea = ideas.find(i => i.operationId === n.operationId); return idea ? [{ idea, label: n.label }] : []; }).slice(0, 2);
};

const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
export const isSearch = (typed: string) => plain(typed).length >= 2;

/** Ideas matching what was typed, best first: the exact words, then how they start, then every word somewhere in the idea, then in its group (web explorerSearch). */
export function searchIdeas(groups: IdeaGroup[], typed: string): Array<{ idea: Idea; group: IdeaGroup }> {
  const query = plain(typed);
  if (!isSearch(typed)) return [];
  const words = query.split(' ');
  const rank = (idea: Idea, group: IdeaGroup) => {
    const phrases = [idea.label, idea.question, ...(idea.aliases ?? [])].filter((p): p is string => !!p).map(plain);
    if (phrases.includes(query)) return 0;
    if (phrases.some(p => p.startsWith(query))) return 1;
    const inside = (pool: string[]) => words.every(word => pool.some(candidate => candidate.startsWith(word)));
    const own = phrases.flatMap(p => p.split(' '));
    if (inside(own)) return 2;
    return inside([...own, ...plain(`${group.label} ${group.description}`).split(' ')]) ? 3 : 4;
  };
  return groups.flatMap(group => group.prompts.map(idea => ({ idea, group, rank: rank(idea, group) }))).filter(found => found.rank < 4)
    .sort((a, b) => a.rank - b.rank).map(({ idea, group }) => ({ idea, group }));
}
