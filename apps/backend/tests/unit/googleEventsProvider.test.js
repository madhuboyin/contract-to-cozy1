const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const {
  fetchGoogleEvents,
  mapGoogleEventResult,
  parseGoogleEventStartTime,
} = require('../../src/community/providers/googleEvents.provider.ts');
const reader = require('../../src/community/communityAskReader.ts');

test('parseGoogleEventStartTime handles month/day, explicit year, relative dates, and AM/PM times', () => {
  const now = new Date('2026-10-28T15:00:00.000Z');
  assert.equal(
    parseGoogleEventStartTime({ start_date: 'Oct 31', when: 'Sat, Oct 31, 9:00 AM – 2:00 PM' }, now),
    '2026-10-31T09:00:00.000Z',
  );
  assert.equal(
    parseGoogleEventStartTime({ start_date: 'Dec 15, 2026', when: 'Tue, Dec 15, 7 PM' }, now),
    '2026-12-15T19:00:00.000Z',
  );
  assert.equal(
    parseGoogleEventStartTime({ when: 'Today, 6:30 PM' }, now),
    '2026-10-28T18:30:00.000Z',
  );
  assert.equal(
    parseGoogleEventStartTime({ when: 'Tomorrow, 12:15 PM' }, now),
    '2026-10-29T12:15:00.000Z',
  );
  // Month/day far in the past rolls over to next year
  assert.equal(
    parseGoogleEventStartTime({ start_date: 'Jan 10', when: '10:00 AM' }, now),
    '2027-01-10T10:00:00.000Z',
  );
  assert.equal(parseGoogleEventStartTime({ start_date: 'not a date' }, now), null);
});

test('mapGoogleEventResult maps venue, link fallback, and category cleanly', () => {
  const now = new Date('2026-10-28T15:00:00.000Z');
  const mapped = mapGoogleEventResult({
    title: 'Princeton Farmers Market',
    date: { start_date: 'Oct 31', when: 'Sat, Oct 31, 9:00 AM – 1:00 PM' },
    address: ['Hinds Plaza', 'Princeton, NJ'],
    venue: { name: 'Hinds Plaza' },
    ticket_info: [{ source: 'Eventbrite', link: 'https://eventbrite.com/e/123' }],
    description: 'Local produce and baked goods.',
  }, 'Princeton', 'NJ', now);

  assert.ok(mapped);
  assert.equal(mapped.source, 'google_events');
  assert.equal(mapped.title, 'Princeton Farmers Market');
  assert.equal(mapped.category, 'FARMERS_MARKET');
  assert.equal(mapped.venueName, 'Hinds Plaza');
  assert.equal(mapped.externalUrl, 'https://eventbrite.com/e/123');
  assert.equal(mapped.startTime, '2026-10-31T09:00:00.000Z');

  assert.equal(mapGoogleEventResult({ title: 'No Link', date: { start_date: 'Oct 31' } }, 'Princeton', 'NJ', now), null);
});

test('fetchGoogleEvents calls SerpApi with normalized city query and maps results', async () => {
  const savedKey = process.env.SERPAPI_API_KEY;
  process.env.SERPAPI_API_KEY = 'test-serpapi-key';
  const calls = [];
  try {
    const events = await fetchGoogleEvents({
      city: 'Plainsboro Township',
      state: 'NJ',
      limit: 5,
      now: new Date('2026-10-28T15:00:00.000Z'),
      assertUrl: async () => undefined,
      fetchImpl: async (url) => {
        calls.push(String(url));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            events_results: [
              {
                title: 'Plainsboro Library Storytime',
                date: { start_date: 'Oct 31', when: 'Sat, Oct 31, 10:30 AM' },
                venue: { name: 'Plainsboro Public Library' },
                link: 'https://plainsborolibrary.org/events/1',
              },
            ],
          }),
        };
      },
    });

    assert.equal(calls.length, 1);
    const parsedUrl = new URL(calls[0]);
    assert.equal(parsedUrl.searchParams.get('engine'), 'google_events');
    assert.equal(parsedUrl.searchParams.get('q'), 'Events in Plainsboro, NJ');
    assert.equal(parsedUrl.searchParams.get('api_key'), 'test-serpapi-key');
    assert.equal(events.length, 1);
    assert.equal(events[0].category, 'LIBRARY');
    assert.equal(events[0].source, 'google_events');
  } finally {
    if (savedKey === undefined) delete process.env.SERPAPI_API_KEY;
    else process.env.SERPAPI_API_KEY = savedKey;
  }
});

test('readCommunityEvents reports both Google Events and Ticketmaster source names when both return events', async () => {
  reader.clearCommunityReaderCache();
  const section = await reader.readCommunityEvents({
    getCommunityEventsByCity: async () => [
      {
        source: 'google_events',
        externalId: 'g1',
        title: 'Farmers Market',
        startTime: '2026-10-31T09:00:00.000Z',
        externalUrl: 'https://example.com/fm',
        venueName: 'Main Plaza',
        city: 'Princeton',
        state: 'NJ',
      },
      {
        source: 'ticketmaster',
        externalId: 't1',
        title: 'Symphony Night',
        startTime: '2026-10-31T19:00:00.000Z',
        externalUrl: 'https://ticketmaster.com/1',
        venueName: 'McCarter Theatre',
        city: 'Princeton',
        state: 'NJ',
      },
    ],
  }, 'Princeton', 'NJ', 10);

  assert.equal(section.status, 'READY');
  assert.deepEqual(section.sourceNames, ['Google Events', 'Ticketmaster']);
});
