import type { ConciergeHomeView } from './contracts';
import type { Idea, IdeaGroup } from './exploreIdeas';
import { iconFor, type IconName } from '../ui/Icon';

/** What an idea does, in a homeowner's words. The server's own name for it (often a tool's name) still finds it in a search. */
const NAMES: Record<string, string> = {
  'understand-continuity-plan': 'Plan for someone else to run my home',
  'understand-material-specs': 'My paint colors and materials',
  'understand-inventory': 'My appliances and belongings',
  'understand-rooms': 'My rooms',
  'maintain-forecast': 'Maintenance to expect soon',
  'maintain-diy': 'My DIY projects',
  'maintain-diy-start': 'Find a DIY project to start',
  'protect-coverage-review': 'Questions to ask my insurer',
  'protect-warranties': 'My warranties',
  'protect-insurance-policies': 'My insurance policies',
  'protect-coverage-compare': 'Compare my insurance options',
  'tool-maintenance': 'My maintenance tasks',
  'tool-home-event-radar': 'Events that could affect my home',
  'tool-claims': 'My insurance claims',
  'tool-inspection-hub': 'Open inspection findings',
  'tool-seller-prep': 'Am I ready to sell?',
  'tool-mortgage-refinance-radar': 'Should I refinance?',
  'tool-buyer-closing': 'What’s due before closing?',
  'tool-home-renovation-risk-advisor': 'Is my renovation ready to start?',
  'tool-break-even': 'When will I break even?',
  'tool-neighborhood-change-radar': 'What’s changing around my home?',
  'tool-home-risk-replay': 'Past hazards at my address',
  'tool-status-board': 'How my systems and appliances are doing',
  'tool-home-habit-coach': 'My home habits',
  'tool-plant-advisor': 'Care for my plants',
  'tool-negotiation-shield': 'Negotiate a quote or premium',
  'tool-home-digital-twin': 'Compare home upgrades',
  'tool-emergency': 'Emergency follow-up',
  'tool-project-tracker': 'Track my home projects',
  'tool-service-price-radar': 'Check a contractor’s quote',
  'tool-home-timeline': 'My home’s history',
  'tool-property-brief': 'Home reports I can share',
  'tool-guidance-overview': 'My step-by-step guides',
  'tool-hoa-compliance': 'My HOA records',
  'tool-price-finalization': 'Prices I’ve agreed to',
  'tool-do-nothing-simulator': 'What if I put off repairs?',
  'tool-oracle': 'Which appliances may fail next?',
  'tool-budget': 'Plan my maintenance budget',
  'tool-environment-report': 'Weather, air quality and drought at my home',
  'protect-changes': 'What changed recently?',
  'protect-community-events': 'Events near me',
  'protect-community-alerts': 'City alerts',
  'protect-community-trash': 'Trash and recycling pickup',
  'tool-property-tax': 'Should I appeal my property tax?',
  'tool-sell-hold-rent': 'Should I sell, keep or rent?',
  'save-costs': 'What my home costs',
  'save-expenses': 'My home expenses',
};

/** Rows that would otherwise all wear the same shield. */
const ICONS: Record<string, IconName> = {
  'understand-completeness': 'check', 'understand-material-specs': 'paint', 'tool-home-timeline': 'history', 'tool-home-risk-replay': 'alert',
  'understand-continuity-plan': 'shield', 'tool-property-brief': 'share',
  'maintain-attention': 'bell', 'maintain-forecast': 'calendar', 'maintain-create-task': 'plus', 'maintain-next-season': 'calendar',
  'tool-home-habit-coach': 'check', 'tool-oracle': 'alert',
  'protect-coverage': 'search', 'protect-coverage-review': 'chat', 'protect-insurance-policies': 'document', 'protect-coverage-compare': 'compare', 'tool-claims': 'money',
  'protect-changes': 'history', 'tool-home-event-radar': 'alert', 'tool-neighborhood-change-radar': 'home', 'tool-environment-report': 'leaf', 'tool-guidance-overview': 'check',
  'protect-community-events': 'calendar', 'protect-community-alerts': 'bell', 'protect-community-trash': 'trash',
  'save-costs': 'chart', 'save-expenses': 'receipt', 'save-opportunities': 'search', 'tool-mortgage-refinance-radar': 'compare', 'tool-property-tax': 'document',
  'tool-service-price-radar': 'search', 'tool-negotiation-shield': 'chat', 'tool-price-finalization': 'check', 'tool-home-digital-twin': 'compare', 'tool-do-nothing-simulator': 'wrench', 'tool-break-even': 'chart', 'tool-sell-hold-rent': 'home',
  'maintain-diy': 'wrench', 'maintain-diy-start': 'plus', 'tool-project-tracker': 'check', 'tool-inspection-hub': 'search', 'tool-hoa-compliance': 'document', 'tool-budget': 'chart',
};
export const ideaIcon = (id: string, label: string, fallback: IconName): IconName => ICONS[id] ?? iconFor(label, fallback);

/** Where someone would look for it, when that isn't where the server files it. */
const PLACES: Record<string, IdeaGroup['id']> = {
  'protect-coverage': 'PROTECT', 'protect-coverage-review': 'PROTECT', 'protect-warranties': 'PROTECT', 'protect-insurance-policies': 'PROTECT', 'protect-coverage-compare': 'PROTECT',
  'tool-status-board': 'MAINTAIN', 'tool-oracle': 'MAINTAIN', 'tool-sell-hold-rent': 'DECIDE', 'tool-break-even': 'DECIDE',
};

const ABOUT: Partial<Record<IdeaGroup['id'], string>> = { DECIDE: 'Weigh up a quote, an upgrade, or selling.', PROTECT: 'Insurance, warranties, and what’s happening nearby.' };

/** Two ideas that open the same thing are one row. The words of the one left out still find the one kept. */
const SAME_AS: Record<string, string> = {
  'understand-complete-record': 'understand-summary', 'maintain-due': 'tool-maintenance', 'maintain-diy-continue': 'maintain-diy',
};

/** The server's ideas, named and grouped for reading. What each one asks is unchanged, and an idea this app doesn't know keeps the server's name and place. */
export function plainGroups(groups: IdeaGroup[]): IdeaGroup[] {
  const all = groups.flatMap(group => group.prompts.map(idea => ({ idea, home: group.id })));
  const has = (id: string) => all.some(({ idea }) => idea.id === id);
  const placed = all.filter(({ idea }) => !(SAME_AS[idea.id] && has(SAME_AS[idea.id]))).map(({ idea, home }) => {
    const folded = all.filter(other => SAME_AS[other.idea.id] === idea.id).map(other => other.idea);
    const label = NAMES[idea.id] ?? idea.label;
    const words = [idea, ...folded].flatMap(i => [i.label, i.question, ...(i.aliases ?? [])]).filter((w): w is string => !!w && w !== label);
    const wanted = PLACES[idea.id];
    const place = wanted && groups.some(g => g.id === wanted) ? wanted : home;
    return { place, moved: place !== home, idea: { ...idea, label, categoryId: place, aliases: [...new Set(words)] } as Idea };
  });
  return groups.map(group => {
    const here = placed.filter(p => p.place === group.id);
    // What a group was made for comes before what was moved into it, except coverage, which "Protect your home" is mostly about.
    const prompts = [...here].sort((a, b) => Number(group.id === 'PROTECT' ? !a.moved : a.moved) - Number(group.id === 'PROTECT' ? !b.moved : b.moved)).map(p => p.idea);
    return { ...group, description: ABOUT[group.id] ?? group.description, prompts };
  }).filter(group => group.prompts.length);
}

/** What a longer group is asked about, in the order it is looked for. An idea in none of these is listed after them. */
const PARTS: Partial<Record<IdeaGroup['id'], Array<{ title: string; ids: string[] }>>> = {
  UNDERSTAND: [
    { title: 'Your property', ids: ['understand-summary', 'understand-completeness'] },
    { title: 'Rooms and belongings', ids: ['understand-rooms', 'understand-inventory', 'understand-material-specs'] },
    { title: 'History and risks', ids: ['tool-home-timeline', 'tool-home-risk-replay'] },
    { title: 'Prepare and share', ids: ['understand-continuity-plan', 'tool-property-brief'] },
  ],
  MAINTAIN: [
    { title: 'Needs your attention', ids: ['maintain-attention', 'tool-maintenance', 'maintain-due', 'maintain-forecast', 'maintain-create-task'] },
    { title: 'Seasonal care', ids: ['maintain-seasonal', 'maintain-next-season'] },
    { title: 'Build your routine', ids: ['tool-home-habit-coach', 'tool-plant-advisor', 'maintain-diy', 'maintain-diy-start'] },
    { title: 'Equipment health', ids: ['tool-status-board', 'tool-oracle'] },
  ],
  PROTECT: [
    { title: 'Insurance and warranties', ids: ['protect-coverage', 'protect-warranties', 'protect-insurance-policies', 'tool-claims', 'protect-coverage-review', 'protect-coverage-compare'] },
    { title: 'Risks and changes', ids: ['tool-home-event-radar', 'tool-environment-report', 'tool-neighborhood-change-radar', 'protect-changes'] },
    { title: 'Local services', ids: ['protect-community-alerts', 'protect-community-events', 'protect-community-trash'] },
    { title: 'Preparedness', ids: ['tool-guidance-overview'] },
  ],
  SAVE: [
    { title: 'Your home’s costs', ids: ['save-costs', 'save-expenses', 'save-opportunities'] },
    { title: 'Bigger decisions', ids: ['tool-mortgage-refinance-radar', 'tool-property-tax'] },
  ],
  DECIDE: [
    { title: 'Quotes and contractors', ids: ['tool-service-price-radar', 'tool-negotiation-shield', 'tool-price-finalization'] },
    { title: 'Repairs and improvements', ids: ['tool-home-digital-twin', 'tool-do-nothing-simulator'] },
    { title: 'Long-term decisions', ids: ['tool-break-even', 'tool-sell-hold-rent'] },
  ],
  PLAN_MONITOR: [
    { title: 'Projects', ids: ['maintain-diy', 'maintain-diy-start', 'tool-project-tracker', 'tool-home-renovation-risk-advisor'] },
    { title: 'Records and findings', ids: ['tool-inspection-hub', 'tool-hoa-compliance'] },
    { title: 'Budget and safety', ids: ['tool-budget', 'tool-seller-prep', 'tool-buyer-closing'] },
  ],
};
export function partsOf(group: IdeaGroup): Array<{ title?: string; prompts: Idea[] }> {
  const parts = PARTS[group.id];
  if (!parts) return [{ prompts: group.prompts }];
  const placed = parts.map(({ title, ids }) => ({
    title,
    prompts: [
      ...ids.flatMap(id => group.prompts.filter(idea => idea.id === id)),
      ...(group.id === 'PLAN_MONITOR' && title === 'Budget and safety' ? group.prompts.filter(idea => !ids.includes(idea.id) && idea.operationId === 'INCIDENT_CONTINUATION') : []),
    ],
  })).filter(p => p.prompts.length);
  const placedIds = new Set(placed.flatMap(p => p.prompts.map(i => i.id)));
  const rest = group.prompts.filter(idea => !placedIds.has(idea.id));
  return [...placed, ...(rest.length ? [{ title: placed.length ? 'More' : undefined, prompts: rest }] : [])];
}

/** What tells apart ideas that could all be about the same quote or home. */
const SAYS: Record<string, string> = {
  'tool-service-price-radar': 'Against typical local prices', 'tool-negotiation-shield': 'Questions to ask and a draft reply', 'tool-price-finalization': 'Prices and terms you accepted',
  'save-costs': 'What you pay each month and year', 'save-expenses': 'Receipts, repairs and bills', 'save-opportunities': 'Bills, benefits and rebates',
  'tool-mortgage-refinance-radar': 'Your loan against today’s rates', 'tool-property-tax': 'Whether your assessment looks high',
  'tool-do-nothing-simulator': 'The cost of waiting', 'tool-break-even': 'What it costs against what it gains', 'tool-sell-hold-rent': 'All three, side by side',
  'maintain-diy': 'Active and planned DIY work', 'maintain-diy-start': 'Reviewed low-risk home projects', 'tool-project-tracker': 'Milestones, payments and change orders',
  'tool-inspection-hub': 'Findings from your inspection reports', 'tool-hoa-compliance': 'Association, dues and approval notices', 'tool-budget': 'Monthly set-aside and 12-month forecast',
  'tool-emergency': 'What to do once everyone is safe',
};
export const saysOf = (id: string): string | undefined => SAYS[id];

/** "Mar 4", with its year when that isn't this one. */
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC', ...(day.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) });
const soonest = (next: { title: string; date: string; overdue: boolean }) => `${next.title} ${next.overdue ? 'was due' : 'due'} ${shortDay(next.date)}`;

/** How many the home's own list holds. Nothing is said when it isn't known. */
export function countOf(id: string, counts: ConciergeHomeView['recordCounts']): string | undefined {
  if (!counts) return undefined;
  const said = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : 'None yet');
  if (id === 'understand-rooms') return said(counts.rooms, 'room', 'rooms');
  if (id === 'understand-inventory') return said(counts.items, 'item', 'items');
  // Left out by a server that doesn't count these yet.
  if (id === 'tool-maintenance' && counts.openTasks !== undefined) return counts.openTasks ? `${counts.openTasks} open` : 'None open';
  if (id === 'tool-home-habit-coach' && counts.habits !== undefined) return said(counts.habits, 'habit', 'habits');
  if (id === 'tool-plant-advisor' && counts.plants !== undefined) return said(counts.plants, 'plant', 'plants');
  if (id === 'protect-warranties' && counts.warranties !== undefined) return said(counts.warranties, 'warranty', 'warranties');
  if (id === 'protect-insurance-policies' && counts.policies !== undefined) return said(counts.policies, 'policy', 'policies');
  if (id === 'tool-claims' && counts.claims !== undefined) return counts.claims ? `${counts.claims} open` : 'None open';
  if (id === 'tool-home-digital-twin' && counts.upgradeOptions !== undefined) return said(counts.upgradeOptions, 'option', 'options');
  if (id === 'tool-service-price-radar' && counts.quoteChecks !== undefined) return counts.quoteChecks ? `${counts.quoteChecks} checked` : 'None checked yet';
  if (id === 'tool-price-finalization' && counts.agreedPrices !== undefined) return said(counts.agreedPrices, 'price', 'prices');
  if (id === 'tool-do-nothing-simulator' && counts.repairEstimate && counts.repairEstimate !== 'CURRENT') return counts.repairEstimate === 'NONE' ? 'No estimate yet' : 'Estimate needs updating';
  if (id === 'save-costs' && counts.costsMissing) return `${counts.costsMissing} ${counts.costsMissing === 1 ? 'cost' : 'costs'} missing`;
  if (id === 'save-expenses' && counts.expenses !== undefined) return counts.expenses ? `${counts.expenses} recorded` : 'None recorded yet';
  if (id === 'tool-property-tax' && counts.taxAssessment === 'NOT_MATCHED') return 'Assessment not matched yet';
  if (id === 'tool-project-tracker' && counts.projects) return [`${counts.projects} under way`, counts.projectDate && soonest(counts.projectDate)].filter(Boolean).join(' · ');
  if (id === 'maintain-diy' && counts.diyProjects) return `${counts.diyProjects} under way`;
  if (id === 'tool-inspection-hub' && counts.openFindings) return said(counts.openFindings, 'open finding', 'open findings');
  if (id === 'tool-hoa-compliance' && counts.hoaDues) return counts.hoaDues.overdue ? `Dues date passed ${shortDay(counts.hoaDues.date)}` : `Dues due ${shortDay(counts.hoaDues.date)}`;
  if (id === 'understand-material-specs') return said(counts.materials, 'recorded', 'recorded');
  return undefined;
}
