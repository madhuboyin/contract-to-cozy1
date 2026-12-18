import { formatAskDateOnly, formatAskObservedDate } from '../dateFormatting';

test('formats UTC-midnight calendar dates without shifting the day', () => {
  expect(formatAskDateOnly('2026-10-31T00:00:00.000Z', 'en-US')).toBe('10/31/2026');
});

test('returns null for absent or invalid dates', () => {
  expect(formatAskDateOnly(null, 'en-US')).toBeNull();
  expect(formatAskDateOnly('not-a-date', 'en-US')).toBeNull();
});

// Production re-run 2026-12-17: "oldest fact Dec 18, 2026" on the evening of Dec 17 in New York. The zone is passed explicitly so the test
// does not depend on the machine's own zone (the default is the browser's).
describe('formatAskObservedDate', () => {
  const opts = (timeZone: string) => ({ month: 'short', day: 'numeric', year: 'numeric', timeZone } as const);

  test('a timestamp is read in the given (by default, the browser\'s) time zone, not UTC', () => {
    expect(formatAskObservedDate('2026-12-18T02:00:00.000Z', opts('America/New_York'))).toBe('Dec 17, 2026');
    expect(formatAskObservedDate('2026-12-17T20:00:00.000Z', opts('Asia/Tokyo'))).toBe('Dec 18, 2026');
    const instant = new Date('2026-12-18T02:00:00.000Z');
    expect(formatAskObservedDate(instant)).toBe(instant.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }));
  });

  test('a calendar-only date (UTC midnight) never shifts a day in any time zone', () => {
    for (const tz of ['America/Los_Angeles', 'Asia/Tokyo', 'UTC']) expect(formatAskObservedDate('2026-10-31T00:00:00.000Z', opts(tz))).toBe('Oct 31, 2026');
    expect(formatAskObservedDate('2026-10-31T00:00:00.000Z')).toBe('Oct 31, 2026');
  });

  test('absent or invalid values give no date', () => {
    expect(formatAskObservedDate(null)).toBeNull();
    expect(formatAskObservedDate('not-a-date')).toBeNull();
  });
});
