// Moved out of askOrchestrator.service.ts unchanged (decomposition phase 1, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { HomeEventsService } from '../../homeEvents.service';
import { calendarAwareTimeZone, humanDate, readableCode } from '../askFormatting';
import { getAskPropertyTimezone } from '../askExecutionContext';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { HouseholdRole } from '@prisma/client';
import { HOME_EVENT_EDIT_MESSAGE } from '../support/homeEventCorrection';
import { EVENT_ADD_MESSAGE } from './homeRecordWrites.handler';
import { timelineCount, timelineNarrowing, timelineYears, type TimelineNarrowing } from '../support/timelineNarrowing';
import { enterAskPropertyTimezoneContext } from '../support/propertyContext';

// Home Timeline capability-card slice (FRD v1.61): the thirteenth new operation for a capability with none. Reads
// HomeEventsService.listHomeEvents with the desktop page's supported maximum (200), the call GET /properties/:id/home-events makes
// for the Timeline page (signals stay out of the default view, as on the page). One difference, on purpose: the page
// shows every current event, including another member's PRIVATE ones; Ask applies the privacy rule its other home-event
// reads use (a PRIVATE event only for the person who recorded it). Dates keep the recorded precision (month, year,
// range, unknown) rather than inventing a day. Read-only: logging, correcting, confirming, evidence and visibility stay
// on the page or their own operations.
export const HOME_TIMELINE_ASK_LIMIT = 200;
type TimelineEventView = Awaited<ReturnType<HomeEventsService['listHomeEvents']>>['events'][number];
const TIMELINE_LABEL = (value: string | null | undefined) => (value ? readableCode(value).replace(/\b\w/g, (c) => c.toUpperCase()) : '');

function timelineEventDate(event: TimelineEventView): string {
  const occurred = new Date(event.occurredAt);
  if (Number.isNaN(occurred.getTime())) return 'Date unknown';
  // A recorded calendar day is stored as midnight UTC: read in the home's zone it would be the day before, and a month or a year could be the one before.
  const timeZone = calendarAwareTimeZone(occurred, getAskPropertyTimezone());
  const monthYear = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone });
  const year = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone });
  switch (event.datePrecision) {
    case 'MONTH': return monthYear.format(occurred);
    case 'YEAR': return year.format(occurred);
    case 'RANGE': return event.dateRangeStart && event.dateRangeEnd
      ? `${humanDate(new Date(event.dateRangeStart))} – ${humanDate(new Date(event.dateRangeEnd))}`
      : `Around ${humanDate(occurred)}`;
    case 'UNKNOWN': return 'Date unknown';
    default: return humanDate(occurred) ?? 'Date unknown';
  }
}

const EVIDENCE_LIMIT = 12;
function moneyLabel(value: unknown, currency: unknown): string | null {
  const amount = Number(String(value ?? ''));
  if (value == null || !Number.isFinite(amount)) return null;
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: typeof currency === 'string' && currency ? currency : 'USD', maximumFractionDigits: 0 }).format(amount); } catch { return null; }
}
/**
 * The record's own facts and the evidence behind it, for the in-Ask detail (the homeowner never has to leave Ask to see how an event is known).
 * Built only from the event this answer already read, after the privacy rule, and only from labelled fields: no file names, URLs or free-form
 * notes by other people beyond the evidence note the household recorded.
 */
function eventDetail(event: TimelineEventView, canManage = false) {
  const facts: Array<{ label: string; value: string }> = [];
  const add = (label: string, value: string | null | undefined) => { if (value && value.trim()) facts.push({ label, value: value.trim().slice(0, 200) }); };
  add('Type', [TIMELINE_LABEL(event.type), event.subtype && event.subtype !== event.type ? TIMELINE_LABEL(event.subtype) : ''].filter(Boolean).join(' · '));
  add('Date', timelineEventDate(event));
  add('Verification', TIMELINE_LABEL(event.verificationStatus));
  add('Provider', event.providerName);
  add('Amount', moneyLabel(event.amount, event.currency));
  add('Value change', moneyLabel(event.valueDelta, event.currency));
  add('Importance', event.importance === 'HIGHLIGHT' ? 'Highlight' : null);
  add('Visible to', event.visibility === 'PRIVATE' ? 'Only the person who recorded it' : null);
  add('Recorded', event.createdAt ? humanDate(new Date(event.createdAt)) : null);
  const evidence = [
    ...((event.evidence ?? []) as Array<{ evidenceType?: string; note?: string | null; observedAt?: Date | string | null }>).map((row) => ({
      label: TIMELINE_LABEL(row.evidenceType) || 'Evidence',
      meta: [row.observedAt ? humanDate(new Date(row.observedAt)) : null, row.note?.trim() || null].filter(Boolean).join(' · ') || null,
    })),
    ...((event.documents ?? []) as Array<{ kind?: string; caption?: string | null }>).map((row) => ({
      label: `Document · ${TIMELINE_LABEL(row.kind) || 'Other'}`, meta: row.caption?.trim() || null,
    })),
  ].slice(0, EVIDENCE_LIMIT).map((row) => ({ label: row.label.slice(0, 120), meta: row.meta ? row.meta.slice(0, 160) : null }));
  const isCanonical = event.meta?.synthetic !== true;
  return { facts, evidence, canReviewVerification: canManage && isCanonical, canAttachEvidence: canManage && isCanonical };
}

// FRD v1.77 (homeowner decision): five colour categories for the timeline track instead of the twelve event types.
const HOME_TIMELINE_CATEGORIES: Record<string, { id: string; label: string }> = {
  REPAIR: { id: 'work', label: 'Work done' }, MAINTENANCE: { id: 'work', label: 'Work done' },
  IMPROVEMENT: { id: 'work', label: 'Work done' }, VERIFIED_RESOLUTION: { id: 'work', label: 'Work done' },
  INSPECTION: { id: 'inspections', label: 'Inspections' },
  CLAIM: { id: 'claims', label: 'Claims' },
  PURCHASE: { id: 'purchases', label: 'Purchases and value' }, VALUE_UPDATE: { id: 'purchases', label: 'Purchases and value' },
};
export function homeTimelineCategory(type: string | null | undefined): { id: string; label: string } {
  return HOME_TIMELINE_CATEGORIES[type ?? ''] ?? { id: 'records', label: 'Records and notes' };
}

type HomeTimelinePlacement = { date: string; precision: 'DAY' | 'MONTH' | 'YEAR' };
/**
 * Where an event sits on the track, in the property's time zone, at no more precision than was recorded: YYYY-MM-DD,
 * YYYY-MM or YYYY. A range sits at its start (its own start date, or the recorded date when the start is missing).
 * An unknown or unreadable date returns null, and the event is listed under the track instead. Exported for tests.
 */
export function homeTimelinePlacement(event: { occurredAt: Date | string; datePrecision: string | null; dateRangeStart?: Date | string | null }): HomeTimelinePlacement | null {
  if (event.datePrecision === 'UNKNOWN') return null;
  const source = event.datePrecision === 'RANGE' && event.dateRangeStart ? new Date(event.dateRangeStart) : new Date(event.occurredAt);
  if (Number.isNaN(source.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: calendarAwareTimeZone(source, getAskPropertyTimezone()) })
    .formatToParts(source).map((part) => [part.type, part.value]));
  if (event.datePrecision === 'YEAR') return { date: parts.year, precision: 'YEAR' };
  if (event.datePrecision === 'MONTH') return { date: `${parts.year}-${parts.month}`, precision: 'MONTH' };
  return { date: `${parts.year}-${parts.month}-${parts.day}`, precision: 'DAY' };
}

const eventActions = (canManage: boolean) => canManage ? [
  { id: 'edit-event', label: 'Edit event', message: HOME_EVENT_EDIT_MESSAGE, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'HOME_EVENT_UPDATE' },
] : undefined;

const logEventAction = {
  id: 'home-timeline-log-event', label: 'Log an event', interactionType: 'START_WORKFLOW' as const,
  message: EVENT_ADD_MESSAGE, operationId: 'CAPTURE_EVENT_CONFIRM', style: 'SECONDARY' as const,
};
const logEventItemAction = {
  id: 'home-timeline-log-event', label: 'Log an event', interactionType: 'MUTATE_RECORD' as const,
  message: EVENT_ADD_MESSAGE, operationId: 'CAPTURE_EVENT_CONFIRM', style: 'PRIMARY' as const,
};

const logEventBlock = (propertyId: string): AskPresentationBlock => ({
  type: 'GROUPED_LIST', id: 'home-timeline-actions', title: 'Add to this history', description: 'Record something that happened at this home without leaving the conversation.', filters: [],
  sections: [{ id: 'home-timeline-add-actions', title: 'Timeline actions', count: 1, items: [{
    id: propertyId, entityType: 'PROPERTY', title: 'Log an event', description: 'Add a repair, maintenance visit, improvement, inspection, purchase, claim, milestone or note.', meta: [],
    actions: [logEventItemAction],
  }] }], actions: [],
});

// A quoted title in the question ("Show me the timeline entry “QA test event - gutter check”") names one event.
export function quotedTimelineTitle(message: string | undefined | null): string | null {
  const match = /[“"‘']([^”"’']{3,120})[”"’']/.exec(message ?? '');
  return match ? match[1].trim() : null;
}
const normalizeTitle = (value: string) => value.toLowerCase().replace(/[\s\p{P}]+/gu, ' ').trim();

export function homeTimelineFromView(allEvents: readonly TimelineEventView[], propertyId: string, userId: string, canManage = false, focusTitle: string | null = null, narrowing: TimelineNarrowing | null = null): AskOperationResult {
  const boundary: AskPresentationBlock = {
    type: 'BOUNDARY', id: 'home-timeline-boundary', title: 'History as recorded',
    body: 'Events are shown as they were recorded, with how well each is verified and how precise its date is. Unverified and inferred events have not been confirmed. Private events recorded by other household members are not shown.',
    severity: 'INFO', suggestions: [],
  };
  const visible = allEvents.filter((event) => event.visibility !== 'PRIVATE' || event.createdById === userId);
  // Only narrow when the quoted title matches an event; otherwise show the whole timeline rather than an empty answer.
  const wanted = focusTitle ? normalizeTitle(focusTitle) : '';
  const focused = wanted ? visible.filter((event) => normalizeTitle(event.title ?? '') === wanted) : [];
  const asked = focused.length ? null : narrowing;
  const events = focused.length ? focused : asked ? visible.filter((event) => isAskedFor(event, asked)) : visible;
  const focusLabel = focused.length ? focusTitle : null;
  if (!events.length && asked && visible.length) {
    return {
      status: 'ANSWERED', reasonCode: 'HOME_TIMELINE_NONE_MATCH',
      blocks: [{
        type: 'SUMMARY', id: 'home-timeline-summary', title: `No ${timelineCount(0, asked).slice(2)} recorded${timelineYears(asked)}`,
        body: 'The home timeline has other events. Something that happened then may not have been recorded, or its date may be unknown.', tone: 'DEFAULT', actions: [],
      }, ...(canManage ? [logEventBlock(propertyId)] : []), boundary],
      suggestions: [],
    };
  }
  if (!events.length) {
    return {
      status: 'ANSWERED', reasonCode: 'HOME_TIMELINE_EMPTY',
      blocks: [{
        type: 'SUMMARY', id: 'home-timeline-summary', title: 'No events on the timeline yet',
        body: 'The Home Timeline keeps a history of what happened to this home: repairs, improvements, purchases, inspections and claims. Events you record will appear here.',
        tone: 'DEFAULT', actions: [],
      }, ...(canManage ? [logEventBlock(propertyId)] : []), boundary],
      suggestions: [],
    };
  }
  const verified = events.filter((event) => event.verificationStatus === 'EVIDENCE_VERIFIED' || event.verificationStatus === 'HOMEOWNER_CONFIRMED').length;
  const disputed = events.filter((event) => event.verificationStatus === 'DISPUTED').length;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'home-timeline-summary',
    title: focusLabel ? `${events.length === 1 ? 'Timeline entry' : `${events.length} timeline entries`}: ${focusLabel}` : `${timelineCount(events.length, asked)}${timelineYears(asked)} on the home timeline`,
    body: [
      `${verified} confirmed or verified by evidence.`,
      disputed ? `${disputed} ${disputed === 1 ? 'is' : 'are'} disputed.` : null,
      `Most recent event: ${timelineEventDate(events[0])}.`,
    ].filter(Boolean).join(' '),
    tone: disputed ? 'CAUTION' : 'DEFAULT',
    actions: [],
  }];
  if (allEvents.length >= HOME_TIMELINE_ASK_LIMIT) {
    blocks.push({
      type: 'LIMITATION', id: 'home-timeline-limit', title: `Showing the ${HOME_TIMELINE_ASK_LIMIT} most recent events`,
      body: 'To see older history, ask for a year, such as “Show my home timeline for 2015”.', severity: 'INFO',
    });
  }
  // IW-PRES-017 (FRD v1.77): dated events go on a timeline track; events whose date is unknown are listed under it.
  const dated = events.map((event) => ({ event, placement: homeTimelinePlacement(event) }));
  const onTrack = dated.filter((entry): entry is { event: TimelineEventView; placement: HomeTimelinePlacement } => entry.placement !== null);
  const undated = dated.filter((entry) => entry.placement === null).map((entry) => entry.event);
  const eventMeta = (event: TimelineEventView) => [
    TIMELINE_LABEL(event.type),
    ...(event.subtype && event.subtype !== event.type ? [TIMELINE_LABEL(event.subtype)] : []),
    ...(event.importance === 'HIGHLIGHT' ? ['Highlight'] : []),
    ...(event.visibility === 'PRIVATE' ? ['Private'] : []),
  ];
  if (onTrack.length) {
    blocks.push({
      type: 'TIMELINE', id: 'home-timeline-events', title: 'Home timeline',
      description: 'Each event sits at its recorded date; a month or a year is shown as recorded, and a range at its start. Open an event on the timeline for its details and evidence.',
      actions: canManage ? [logEventAction] : [],
      controls: { search: true, typeFilter: true, dateFilter: true, limitFilter: true, selectionExport: true, annualRecap: true, storyPlayback: true },
      items: onTrack.map(({ event, placement }) => {
        const category = homeTimelineCategory(event.type);
        return {
          id: event.id,
          label: event.title,
          date: placement.date,
          datePrecision: placement.precision,
          description: event.summary ?? null,
          status: TIMELINE_LABEL(event.verificationStatus),
          detail: eventDetail(event, canManage),
          category,
          entityType: 'HOME_EVENT',
          actions: eventActions(canManage && event.meta?.synthetic !== true),
          meta: [...(event.datePrecision === 'RANGE' ? [timelineEventDate(event)] : []), ...eventMeta(event)].slice(0, 6),
        };
      }),
    });
  }
  if (undated.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'home-timeline-undated', title: 'Date unknown', description: 'These events have no recorded date, so they are not placed on the timeline.',
      sections: [{
        id: 'home-timeline-date-unknown', title: 'Date unknown', count: undated.length,
        items: undated.map((event) => ({
          id: event.id, title: event.title, description: event.summary ?? null,
          meta: ['Date unknown', ...eventMeta(event)],
          status: TIMELINE_LABEL(event.verificationStatus), actions: eventActions(canManage && event.meta?.synthetic !== true), entityType: 'HOME_EVENT',
        })),
      }],
      actions: [],
    });
  }
  blocks.push(boundary);
  return { status: 'ANSWERED', reasonCode: 'HOME_TIMELINE_READY', blocks, suggestions: [] };
}

/** Whether an event is one the question asked for, by its recorded kind and the years it covers. One with no known date is in no year. */
function isAskedFor(event: TimelineEventView, { fromYear, toYear, type }: TimelineNarrowing): boolean {
  if (type && event.type !== type) return false;
  if (fromYear === null && toYear === null) return true;
  const start = homeTimelinePlacement(event);
  if (!start) return false;
  const first = Number(start.date.slice(0, 4));
  const last = event.datePrecision === 'RANGE' && event.dateRangeEnd ? Math.max(first, new Date(event.dateRangeEnd).getUTCFullYear()) : first;
  return (fromYear === null || last >= fromYear) && (toYear === null || first <= toYear);
}

/** The newest events, or, when there are more than one answer holds, the newest of the ones asked for. */
async function timelineEvents(propertyId: string, role: HouseholdRole, narrowing: TimelineNarrowing | null): Promise<TimelineEventView[]> {
  const service = new HomeEventsService();
  const { events } = await service.listHomeEvents(propertyId, { limit: HOME_TIMELINE_ASK_LIMIT }, role);
  if (!narrowing || events.length < HOME_TIMELINE_ASK_LIMIT) return events;
  const older = await service.listHomeEvents(propertyId, {
    limit: HOME_TIMELINE_ASK_LIMIT, ...(narrowing.type ? { type: narrowing.type } : {}),
    ...(narrowing.fromYear !== null ? { from: `${narrowing.fromYear}-01-01T00:00:00.000Z` } : {}), ...(narrowing.toYear !== null ? { to: `${narrowing.toYear}-12-31T23:59:59.999Z` } : {}),
  }, role);
  // Together: the first list also holds what only exists as an inventory item, and what the first list's dates place differently.
  const known = new Set(older.events.map((event) => event.id));
  return [...older.events, ...events.filter((event) => !known.has(event.id) && isAskedFor(event, narrowing))]
    .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()).slice(0, HOME_TIMELINE_ASK_LIMIT);
}

/** The timeline's events as they are recorded now, for an answer that was given earlier. Reads only. */
export async function homeTimelineItemsNow(userId: string, propertyId: string, role: HouseholdRole, years: { fromYear: number; toYear: number } | null) {
  await enterAskPropertyTimezoneContext(propertyId);
  const narrowing = years ? { ...years, type: null } : null;
  const events = await timelineEvents(propertyId, role, narrowing);
  const { blocks } = homeTimelineFromView(events, propertyId, userId, role !== HouseholdRole.VIEWER, null, narrowing);
  return blocks.flatMap((block) => (block.type === 'TIMELINE' ? block.items : []));
}

async function homeTimelineResult(propertyId: string, userId: string, knownRole?: HouseholdRole, message?: string | null): Promise<AskOperationResult> {
  // The role is resolved first because the listing applies the caller's record visibility to any linked records it returns.
  const access = knownRole ? { role: knownRole } : await ensurePropertyAccess(userId, propertyId);
  const narrowing = timelineNarrowing(message);
  const events = await timelineEvents(propertyId, access.role, narrowing);
  return homeTimelineFromView(events, propertyId, userId, access.role !== HouseholdRole.VIEWER, quotedTimelineTitle(message), narrowing);
}

registerCapabilityHandler('home-timeline.events', async (envelope, deps) => homeTimelineResult(envelope.propertyId!, envelope.userId, deps.propertyAccess?.role, envelope.message));
