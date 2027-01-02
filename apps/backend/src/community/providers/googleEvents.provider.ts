// apps/backend/src/community/providers/googleEvents.provider.ts

import { createHash } from 'node:crypto';
import { CommunityEvent } from '../types/community.types';
import { categorizeEvent } from '../utils/categorizeEvent';
import { assertSafeUrl } from '../../utils/ssrfGuard';
import { eventCity } from './ticketmaster.provider';

export const SERPAPI_SEARCH_URL = 'https://serpapi.com/search.json';
const DEFAULT_TIMEOUT_MS = 8_000;
const PAGE_SIZE = 10;

const MONTHS: Readonly<Record<string, number>> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export interface GoogleEventRaw {
  title?: string;
  date?: {
    start_date?: string;
    when?: string;
  };
  address?: string[];
  link?: string;
  description?: string;
  venue?: {
    name?: string;
  };
  ticket_info?: Array<{
    link?: string;
    source?: string;
  }>;
}

export function isGoogleEventsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.SERPAPI_API_KEY?.trim());
}

function parseTimeOfDay(text: string): { hours: number; minutes: number } | null {
  const match = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3].toUpperCase();
  if (hours < 1 || hours > 12 || minutes < 0 || minutes > 59) return null;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  if (meridiem === 'PM' && hours !== 12) hours += 12;
  return { hours, minutes };
}

/**
 * Parses Google Events date strings such as:
 * - { start_date: "Oct 31", when: "Sat, Oct 31, 9:00 AM – 2:00 PM" }
 * - { start_date: "Dec 15, 2026", when: "Tue, Dec 15, 7 PM" }
 * - { when: "Today, 6:30 PM" } / { when: "Tomorrow, 10 AM" }
 */
export function parseGoogleEventStartTime(
  dateObj: GoogleEventRaw['date'] | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!dateObj) return null;
  const startDate = (dateObj.start_date ?? '').trim();
  const when = (dateObj.when ?? '').trim();
  const combined = `${startDate} ${when}`.trim();
  if (!combined) return null;

  const time = parseTimeOfDay(when) ?? parseTimeOfDay(startDate);
  const hours = time?.hours ?? 9;
  const minutes = time?.minutes ?? 0;

  if (/\btoday\b/i.test(combined)) {
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hours, minutes, 0));
    return dt.toISOString();
  }
  if (/\btomorrow\b/i.test(combined)) {
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, hours, minutes, 0));
    return dt.toISOString();
  }

  // Match "Oct 31", "Oct 31, 2026", "October 31 2026", etc.
  const dateSource = startDate || when;
  const mdMatch = dateSource.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/);
  if (mdMatch) {
    const month = MONTHS[mdMatch[1].toLowerCase()];
    const day = Number(mdMatch[2]);
    if (month !== undefined && day >= 1 && day <= 31) {
      let year = mdMatch[3] ? Number(mdMatch[3]) : now.getUTCFullYear();
      let candidate = new Date(Date.UTC(year, month, day, hours, minutes, 0));
      // If no explicit year was given and the date is more than 7 days in the past, assume next year.
      if (!mdMatch[3] && candidate.getTime() < now.getTime() - 7 * 24 * 60 * 60 * 1000) {
        year += 1;
        candidate = new Date(Date.UTC(year, month, day, hours, minutes, 0));
      }
      if (!Number.isNaN(candidate.getTime())) return candidate.toISOString();
    }
  }

  // Fallback for ISO or standard parseable date strings
  const fallback = new Date(startDate || when);
  if (!Number.isNaN(fallback.getTime())) return fallback.toISOString();
  return null;
}

function stableExternalId(title: string, startTime: string, venueOrUrl: string): string {
  return createHash('sha256')
    .update(`${title.toLowerCase()}|${startTime}|${venueOrUrl.toLowerCase()}`)
    .digest('hex')
    .slice(0, 24);
}

export function mapGoogleEventResult(
  raw: GoogleEventRaw,
  city: string,
  state: string,
  now: Date = new Date(),
): CommunityEvent | null {
  const title = raw.title?.trim();
  if (!title) return null;

  const externalUrl = raw.link?.trim() || raw.ticket_info?.find((t) => t.link?.trim())?.link?.trim();
  if (!externalUrl) return null;

  const startTime = parseGoogleEventStartTime(raw.date, now);
  if (!startTime) return null;

  const venueName = raw.venue?.name?.trim() || raw.address?.[0]?.trim() || null;
  const description = raw.description?.trim() || null;
  const category = categorizeEvent(title, description);

  return {
    source: 'google_events',
    externalId: stableExternalId(title, startTime, venueName ?? externalUrl),
    title,
    description,
    category,
    startTime,
    endTime: null,
    externalUrl,
    venueName,
    city,
    state,
  };
}

export async function fetchGoogleEvents(params: {
  city: string;
  state: string;
  limit: number;
  keyword?: string;
  fetchImpl?: typeof fetch;
  assertUrl?: (url: string) => Promise<void>;
  now?: Date;
}): Promise<CommunityEvent[]> {
  const apiKey = process.env.SERPAPI_API_KEY?.trim();
  if (!apiKey) throw new Error('Missing env var: SERPAPI_API_KEY');

  const baseUrl = process.env.GOOGLE_EVENTS_API_URL?.trim() || SERPAPI_SEARCH_URL;
  const fetchFn = params.fetchImpl ?? fetch;
  const verifyUrl = params.assertUrl ?? assertSafeUrl;
  const now = params.now ?? new Date();
  const cleanCity = eventCity(params.city);
  const query = params.keyword
    ? `${params.keyword.trim()} events in ${cleanCity}, ${params.state}`
    : `Events in ${cleanCity}, ${params.state}`;

  const out: CommunityEvent[] = [];
  const maxPages = Math.min(3, Math.max(1, Math.ceil(params.limit / PAGE_SIZE)));

  for (let page = 0; page < maxPages && out.length < params.limit; page += 1) {
    const url = new URL(baseUrl);
    url.searchParams.set('engine', 'google_events');
    url.searchParams.set('q', query);
    url.searchParams.set('hl', 'en');
    url.searchParams.set('gl', 'us');
    url.searchParams.set('api_key', apiKey);
    if (page > 0) url.searchParams.set('start', String(page * PAGE_SIZE));

    const requestUrl = url.toString();
    await verifyUrl(requestUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let resp: Response;
    try {
      resp = await fetchFn(requestUrl, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`Google Events error ${resp.status}: ${text.slice(0, 200)}`);
    }

    const data: any = await resp.json();
    const results: GoogleEventRaw[] = Array.isArray(data?.events_results) ? data.events_results : [];
    if (!results.length) break;

    for (const raw of results) {
      const mapped = mapGoogleEventResult(raw, params.city, params.state, now);
      if (!mapped) continue;
      out.push(mapped);
      if (out.length >= params.limit) break;
    }

    if (results.length < PAGE_SIZE) break;
  }

  return out.slice(0, params.limit);
}
