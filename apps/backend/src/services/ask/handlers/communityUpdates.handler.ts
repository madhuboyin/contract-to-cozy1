// Community in Ask (register "Community"; FRD v1.479): what is happening near the home, the city's alerts, and trash and recycling, read from the same
// providers Desktop's Community page reads. Read-only, deterministic, no model: Desktop's AI-extracted trash schedule is deliberately not mirrored, so where a
// city publishes no feed the answer names the city's official source and says so. Each section says WHY it has nothing (no event found, no feed for this city,
// the source did not answer), because an unreachable source is never the same as "nothing is happening". Source links are not shown: Ask keeps its links in
// the conversation, so each item names its source instead. Public feeds, as published; never a substitute for the city's own emergency notifications.
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { humanDate } from '../askFormatting';
import { prisma } from '../../../lib/prisma';
import { CommunityService } from '../../../community/community.service';
import { getCategoryDisplayName } from '../../../community/utils/categorizeEvent';
import { readCityAlerts, readCityTrash, readCommunityEvents, type CommunityEventsSource, type CommunityNotice, type CommunitySection } from '../../../community/communityAskReader';
import type { CommunityEvent } from '../../../community/types/community.types';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { COMMUNITY_ACTION_IDS, COMMUNITY_MESSAGES, COMMUNITY_VIEW_LABELS, communityDateWindow, communityViewFor, type CommunityView } from '../support/communityUpdates';
import { getAskPropertyTimezone } from '../askExecutionContext';
import { ENVIRONMENT_REPORT_ACTION_IDS, ENVIRONMENT_REPORT_COMMAND_MESSAGES, PICKUP_SCHEDULE_ENTITY_TYPE } from '../support/environmentReportCommand';
import { homeDay, loadPickup, pickupRows, type PickupSchedule } from '../support/pickupSchedule';

const OVERVIEW_LIMIT = 5;
const VIEW_LIMIT = 20;

const BOUNDARY: AskPresentationBlock = {
  type: 'BOUNDARY', id: 'community-boundary', title: 'Public feeds, as published',
  body: 'Events, alerts and trash information come from public sources for your city and can be late or incomplete. They are not a substitute for your city\'s own emergency notifications or its official pickup calendar.',
  severity: 'INFO', suggestions: [],
};

const clip = (value: string | null | undefined, max: number) => (value && value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value ?? null);
const when = (iso: string | null | undefined) => (iso ? humanDate(new Date(iso)) : null);
const asOf = (iso: string) => humanDate(new Date(iso));

type SectionKey = 'EVENTS' | 'ALERTS' | 'TRASH';
const SECTION_TITLES: Record<SectionKey, string> = { EVENTS: 'Community events', ALERTS: 'City alerts', TRASH: 'Trash and recycling' };

/** What a section with no items says, by why it has none. */
function sectionNote(key: SectionKey, section: CommunitySection<unknown>, city: string, windowLabel?: string | null): { title: string; body: string; severity: 'INFO' | 'CAUTION' } | null {
  const sources = section.sourceNames.length ? ` Source: ${section.sourceNames.join(', ')}.` : '';
  switch (section.status) {
    case 'NONE': return { title: key === 'EVENTS' ? `No upcoming events found near ${city}${windowLabel ? ` ${windowLabel}` : ''}` : key === 'ALERTS' ? `No current city alerts for ${city}` : `Nothing recent in the ${city} recycling feed`, body: `Checked ${asOf(section.fetchedAt)}.${sources}`, severity: 'INFO' };
    case 'UNSUPPORTED': return key === 'ALERTS'
      ? { title: `Cozy has no alerts feed for ${city} yet`, body: 'That is not the same as no alerts. Your town’s own website is the place to check, and to sign up for its notices.', severity: 'INFO' }
      : { title: `Cozy has no trash and recycling feed for ${city} yet`, body: 'Your town’s website lists its pickup days. Save yours here and Cozy shows the next one.', severity: 'INFO' };
    case 'NO_FEED': return { title: `${city} publishes no public trash and recycling feed`, body: `Cozy does not guess a pickup schedule.${section.sourceNames.length ? ` The city's official information is at ${section.sourceNames.join(', ')}.` : ''}`, severity: 'INFO' };
    case 'UNAVAILABLE': return { title: `The ${SECTION_TITLES[key].toLowerCase()} source did not answer`, body: `This is not the same as nothing happening. Try again in a few minutes.${sources}`, severity: 'CAUTION' };
    default: return null;
  }
}

const safeExternalUrl = (value: string | null | undefined): string | null => {
  if (!value) return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
};

const SOURCE_LABELS: Readonly<Record<CommunityEvent['source'], string>> = {
  google_events: 'Google Events',
  ticketmaster: 'Ticketmaster',
};

const eventItem = (event: CommunityEvent) => {
  const location = [event.venueName, event.city && event.state ? `${event.city}, ${event.state}` : event.city].filter(Boolean).join(' · ') || null;
  return {
    id: `event:${event.externalId}`,
    title: event.title,
    description: clip(event.description, 320),
    entityType: 'COMMUNITY_EVENT' as string | null,
    href: safeExternalUrl(event.externalUrl),
    status: null as string | null,
    meta: [
      when(event.startTime),
      location,
      event.category ? getCategoryDisplayName(event.category) : null,
      SOURCE_LABELS[event.source] ?? null,
    ].filter((value): value is string => Boolean(value)),
  };
};
const noticeItem = (notice: CommunityNotice, index: number, kind: string) => ({
  id: `${kind}:${index}:${notice.title.slice(0, 40)}`, title: notice.title, description: clip(notice.description, 240), entityType: null, href: null, status: null as string | null,
  meta: [notice.sourceName, when(notice.publishedAt)].filter((value): value is string => Boolean(value)),
});

/** Which days to look at, asked again with the words the question itself understands. */
const EVENT_DATES = [
  { id: 'community-dates-any', label: 'Any date', window: null, message: COMMUNITY_MESSAGES.EVENTS },
  { id: 'community-dates-weekend', label: 'This weekend', window: 'this weekend', message: `${COMMUNITY_MESSAGES.EVENTS} this weekend` },
  { id: 'community-dates-next-week', label: 'Next week', window: 'next week', message: `${COMMUNITY_MESSAGES.EVENTS} next week` },
] as const;

/** The household's own days, and whether this person may set them. `today` is the home's calendar day. */
export interface CommunityPickup { schedule: PickupSchedule | null; today: string; canSet: boolean; propertyId: string }

function listBlock(key: SectionKey, items: ReturnType<typeof eventItem>[], total: number, shownAll: boolean, windowLabel: string | null = null, dated = false): AskPresentationBlock {
  const title = windowLabel ? `${SECTION_TITLES[key]}, ${windowLabel}` : SECTION_TITLES[key];
  const sections = [{ id: `community-${key.toLowerCase()}`, title, count: items.length, items }];
  return {
    type: 'GROUPED_LIST', id: `community-${key.toLowerCase()}-list`,
    filters: dated ? EVENT_DATES.map((date) => ({ id: date.id, label: date.label, message: date.message, active: date.window === windowLabel })) : [], title, sections,
    collection: collectionDescriptor({ sourceTotal: shownAll ? total : null, fetchedCount: items.length, sections, nextPageAvailable: false }), actions: [],
  };
}

export interface CommunityFeeds { events: CommunitySection<CommunityEvent>; alerts: CommunitySection<CommunityNotice>; trash: CommunitySection<CommunityNotice> }

/** Pure: the answer from the sections read, exported for tests. A section that was not asked for is null. */
export function communityFromSections(view: CommunityView, city: string, state: string, feeds: { [K in keyof CommunityFeeds]: CommunityFeeds[K] | null }, windowLabel: string | null = null, pickup: CommunityPickup | null = null): AskOperationResult {
  const limit = view === 'ALL' ? OVERVIEW_LIMIT : VIEW_LIMIT;
  const blocks: AskPresentationBlock[] = [];
  const parts: string[] = [];
  const sections: Array<[SectionKey, CommunitySection<unknown> | null, () => ReturnType<typeof eventItem>[]]> = [
    ['EVENTS', feeds.events, () => (feeds.events?.items ?? []).slice(0, limit).map(eventItem)],
    ['ALERTS', feeds.alerts, () => (feeds.alerts?.items ?? []).slice(0, limit).map((item, index) => noticeItem(item, index, 'alert'))],
    ['TRASH', feeds.trash, () => (feeds.trash?.items ?? []).slice(0, limit).map((item, index) => noticeItem(item, index, 'trash'))],
  ];
  const notes: AskPresentationBlock[] = [];
  const lists: AskPresentationBlock[] = [];
  const reasons: string[] = [];
  const days = pickup?.schedule ? pickupRows(pickup.schedule, pickup.today) : [];
  let only: { title: string; body: string } | null = null;
  let checked = 0;
  let unavailable = 0;
  for (const [key, section, build] of sections) {
    if (!section) continue;
    const items = build();
    if (section.status === 'UNAVAILABLE') unavailable += 1;
    if (section.status !== 'UNSUPPORTED' && section.status !== 'NO_FEED') checked += 1;
    if (items.length) {
      lists.push(listBlock(key, items, section.items.length, section.items.length <= items.length, key === 'EVENTS' ? windowLabel : null, view === 'EVENTS'));
      parts.push(`${section.items.length} ${key === 'EVENTS' ? (section.items.length === 1 ? 'event' : 'events') : key === 'ALERTS' ? (section.items.length === 1 ? 'alert' : 'alerts') : (section.items.length === 1 ? 'recycling update' : 'recycling updates')}`);
      if (section.partial) notes.push({ type: 'LIMITATION', id: `community-${key.toLowerCase()}-partial`, title: `Some ${SECTION_TITLES[key].toLowerCase()} sources did not answer`, body: 'What is listed came from the sources that did. Try again to check the rest.', severity: 'CAUTION' });
    } else {
      const note = sectionNote(key, section, city, key === 'EVENTS' ? windowLabel : null);
      // The household's own days answer what the town's missing feed could not.
      if (key === 'TRASH' && days.length && (section.status === 'UNSUPPORTED' || section.status === 'NO_FEED')) continue;
      if (note) reasons.push(note.title);
      // Asked about one thing, there is one card: why it has nothing is the answer, not a second note under it.
      if (note && view !== 'ALL') only = note;
      else if (note) notes.push({ type: 'LIMITATION', id: `community-${key.toLowerCase()}-note`, title: note.title, body: note.body, severity: note.severity });
    }
  }
  // Alerts and trash come from the same few cities. When this city has neither, only events are worth opening: the other view would say the same thing back.
  const noCityFeeds = [feeds.alerts, feeds.trash].some((section) => section?.status === 'UNSUPPORTED');
  const otherViews = (noCityFeeds ? ['EVENTS'] as CommunityView[] : ['ALL', 'EVENTS', 'ALERTS', 'TRASH'] as CommunityView[]).filter((candidate) => candidate !== view).slice(0, 3);
  const summary: AskPresentationBlock = {
    type: 'SUMMARY', id: 'community-summary',
    // Nothing could be looked up at all, so the title says that: "nothing to show" would read as "nothing is happening".
    title: view === 'TRASH' && days.length ? `Next pickup: ${days[0].label.toLowerCase()}, ${days[0].nextLabel}` : only ? only.title : !checked && reasons.length && !days.length ? reasons[0] : view === 'ALL' ? `Near ${city}, ${state}` : `${COMMUNITY_VIEW_LABELS[view]} near ${city}, ${state}${view === 'EVENTS' && windowLabel ? `, ${windowLabel}` : ''}`,
    body: view === 'TRASH' && days.length ? `From the days you saved. A holiday can move a pickup.${parts.length ? ` ${parts.join(', ')} found for ${city}.` : ''}` : only ? only.body : parts.length ? `${parts.join(', ')} found for ${city}.` : unavailable ? `Some sources did not answer for ${city}. Nothing here means nothing is happening.` : !checked ? view === 'TRASH' ? 'Your city\'s own website lists your pickup days and any holiday changes.' : 'So this can\'t say whether anything is happening. Your city\'s own website or notifications will have it.' : `${reasons.join('. ')}.`,
    tone: unavailable ? 'CAUTION' : 'DEFAULT',
    actions: [
      ...(pickup?.canSet && view !== 'EVENTS' && view !== 'ALERTS' ? [{
        id: ENVIRONMENT_REPORT_ACTION_IDS.SET_PICKUP, label: days.length ? 'Change my pickup days' : 'Set up my pickup days', interactionType: 'START_WORKFLOW' as const, message: ENVIRONMENT_REPORT_COMMAND_MESSAGES.SET_PICKUP,
        operationId: 'ENVIRONMENT_REPORT_COMMAND' as const, entityType: PICKUP_SCHEDULE_ENTITY_TYPE, entityId: pickup.propertyId, style: view === 'TRASH' && !days.length ? 'PRIMARY' as const : 'SECONDARY' as const,
      }] : []),
      ...(view === 'EVENTS' && windowLabel && !lists.length ? [{ id: 'community-events-any', label: 'Any date', interactionType: 'START_WORKFLOW' as const, message: COMMUNITY_MESSAGES.EVENTS, operationId: 'COMMUNITY_UPDATES' as const, style: 'PRIMARY' as const }] : []),
      ...otherViews.map((candidate) => ({ id: COMMUNITY_ACTION_IDS[candidate], label: COMMUNITY_VIEW_LABELS[candidate], interactionType: 'START_WORKFLOW' as const, message: COMMUNITY_MESSAGES[candidate], operationId: 'COMMUNITY_UPDATES' as const, style: 'SECONDARY' as const })),
    ],
  };
  const own: AskPresentationBlock[] = days.length && view !== 'EVENTS' && view !== 'ALERTS' ? [{
    type: 'GROUPED_LIST', filters: [], id: 'community-pickup-list', title: 'Your pickup days',
    sections: [{ id: 'community-pickup', title: 'Your pickup days', count: days.length, items: days.map((day) => ({ id: `pickup:${day.kind}`, title: day.label, description: day.every, entityType: null, href: null, status: null, meta: [`Next: ${day.nextLabel}`] })) }],
    actions: [],
  }] : [];
  blocks.push(summary, ...own, ...lists, ...notes, BOUNDARY);
  const reasonCode = unavailable && !lists.length ? 'COMMUNITY_SOURCES_UNAVAILABLE' : lists.length || own.length ? 'COMMUNITY_READY' : 'COMMUNITY_NOTHING_FOUND';
  return { status: unavailable && !lists.length ? 'READY_WITH_LIMITATIONS' : 'ANSWERED', reasonCode, blocks, suggestions: [] };
}

export async function communityResult(propertyId: string, message: string, events: CommunityEventsSource = new CommunityService(prisma as never), canSet = false): Promise<AskOperationResult> {
  const property = await prisma.property.findFirst({ where: { id: propertyId }, select: { city: true, state: true } });
  const city = property?.city?.trim(); const state = property?.state?.trim();
  if (!city || !state) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'COMMUNITY_LOCATION_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'community-location', title: 'Add the home\'s city first', body: 'Community events, alerts and trash information come from the city, and this home has no city and state recorded. Nothing was looked up.', tone: 'CAUTION', actions: [] }, BOUNDARY],
      suggestions: [],
    };
  }
  const view = communityViewFor(message);
  const limit = view === 'ALL' ? OVERVIEW_LIMIT : VIEW_LIMIT;
  // A span of days ("this weekend") narrows the events only, in the home's own time zone; alerts and trash have no dates to narrow.
  const window = view === 'ALL' || view === 'EVENTS' ? communityDateWindow(message, new Date(), getAskPropertyTimezone()) : null;
  const [eventsSection, alertsSection, trashSection, schedule] = await Promise.all([
    view === 'ALL' || view === 'EVENTS' ? readCommunityEvents(events, city, state, limit, window) : null,
    view === 'ALL' || view === 'ALERTS' ? readCityAlerts(city, state, limit) : null,
    view === 'ALL' || view === 'TRASH' ? readCityTrash(city, state, limit) : null,
    view === 'ALL' || view === 'TRASH' ? loadPickup(propertyId) : null,
  ]);
  return communityFromSections(view, city, state, { events: eventsSection, alerts: alertsSection, trash: trashSection }, window?.label ?? null,
    { schedule, today: homeDay(getAskPropertyTimezone()), canSet, propertyId });
}

registerCapabilityHandler('community.updates', async (envelope, deps) => {
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, envelope.propertyId!);
  return communityResult(envelope.propertyId!, envelope.message, undefined, access.role !== 'VIEWER');
});
