/**
 * The homes someone might buy: their own list, kept apart from their home records. The rules are the website's (features/ask/candidateHomes.ts): dollars are kept
 * as whole cents and years as months, and a blank means "not entered". Nothing is filled in for anyone, because the costs and comparison rely on that.
 */
export interface ConsideredHome {
  id: string; label: string; addressLine?: string | null; city?: string | null; state?: string | null; postalCode?: string | null; listingUrl?: string | null; notes?: string | null;
  listPriceCents?: number | null; bedrooms?: number | null; bathrooms?: number | null; livingAreaSqFt?: number | null; yearBuilt?: number | null;
  annualPropertyTaxCents?: number | null; annualInsuranceCents?: number | null; hoaMonthlyCents?: number | null; monthlyUtilitiesCents?: number | null; oneTimeWorkEstimateCents?: number | null;
  downPaymentPercent?: number | null; mortgageRatePercent?: number | null; mortgageTermMonths?: number | null; closingCostPercent?: number | null;
}
export type HomeKey = keyof Omit<ConsideredHome, 'id'>;
export type HomeBody = Partial<Record<HomeKey, string | number | null>>;
export type HomeValues = Partial<Record<HomeKey, string>>;
export type HomeGroup = 'HOME' | 'LISTING' | 'COSTS' | 'FINANCING' | 'NOTES';

export interface HomeField {
  key: HomeKey; label: string; kind: 'text' | 'dollars' | 'percent' | 'whole' | 'decimal' | 'years'; group: HomeGroup;
  required?: boolean; note?: string; min?: number; max?: number;
  /** Asked for straight away; the others wait until they are wanted or filled in. */
  first?: boolean;
}

/** A price above this does not fit where the server keeps it. */
const MOST_DOLLARS = 20_000_000;

export const HOME_FIELDS: readonly HomeField[] = [
  { key: 'label', label: 'Name', kind: 'text', group: 'HOME', required: true, first: true, note: 'Whatever you call it, such as “Maple Street”.' },
  { key: 'addressLine', label: 'Address', kind: 'text', group: 'HOME', first: true },
  { key: 'listPriceCents', label: 'Price ($)', kind: 'dollars', group: 'HOME', first: true },
  { key: 'bedrooms', label: 'Bedrooms', kind: 'whole', group: 'HOME', max: 50, first: true },
  { key: 'bathrooms', label: 'Bathrooms', kind: 'decimal', group: 'HOME', max: 50, first: true },
  { key: 'annualPropertyTaxCents', label: 'Property tax a year ($)', kind: 'dollars', group: 'COSTS' },
  { key: 'annualInsuranceCents', label: 'Insurance a year ($)', kind: 'dollars', group: 'COSTS' },
  { key: 'hoaMonthlyCents', label: 'HOA a month ($)', kind: 'dollars', group: 'COSTS', note: 'Enter 0 if there is none.' },
  { key: 'monthlyUtilitiesCents', label: 'Utilities a month ($)', kind: 'dollars', group: 'COSTS' },
  { key: 'oneTimeWorkEstimateCents', label: 'One-time work ($)', kind: 'dollars', group: 'COSTS', note: 'Repairs or updates you expect to pay for.' },
  { key: 'downPaymentPercent', label: 'Down payment (%)', kind: 'percent', group: 'FINANCING', max: 100 },
  { key: 'mortgageRatePercent', label: 'Mortgage rate (%)', kind: 'percent', group: 'FINANCING', max: 30 },
  { key: 'mortgageTermMonths', label: 'Loan term (years)', kind: 'years', group: 'FINANCING', min: 1, max: 50 },
  { key: 'closingCostPercent', label: 'Closing costs (%)', kind: 'percent', group: 'FINANCING', max: 30, note: 'As a share of the price.' },
  { key: 'city', label: 'City', kind: 'text', group: 'LISTING' },
  { key: 'state', label: 'State', kind: 'text', group: 'LISTING' },
  { key: 'postalCode', label: 'ZIP code', kind: 'text', group: 'LISTING' },
  { key: 'livingAreaSqFt', label: 'Size (sq ft)', kind: 'whole', group: 'LISTING', min: 1, max: 200_000 },
  { key: 'yearBuilt', label: 'Year built', kind: 'whole', group: 'LISTING', min: 1600, max: 2200 },
  { key: 'listingUrl', label: 'Listing link', kind: 'text', group: 'LISTING', note: 'Starts with http:// or https://' },
  { key: 'notes', label: 'Notes', kind: 'text', group: 'NOTES' },
];
export const HOME_GROUPS: ReadonlyArray<{ id: HomeGroup; title: string }> = [
  { id: 'HOME', title: 'The home' }, { id: 'COSTS', title: 'Costs you know or expect' }, { id: 'FINANCING', title: 'Your loan for this home' },
  { id: 'LISTING', title: 'More about it' }, { id: 'NOTES', title: 'Notes' },
];

const limitOf = (key: HomeKey) => (key === 'notes' ? 2000 : key === 'label' ? 120 : 300);

/** A saved home as the text its form shows. Something not entered is empty, never 0. */
export function homeValues(home: ConsideredHome | null): HomeValues {
  const out: HomeValues = {};
  for (const { key, kind } of HOME_FIELDS) {
    const value = home?.[key];
    if (value === null || value === undefined || value === '') out[key] = '';
    else if (kind === 'dollars') out[key] = Number(value) % 100 ? (Number(value) / 100).toFixed(2) : String(Number(value) / 100);
    else out[key] = String(kind === 'years' ? Number(value) / 12 : value);
  }
  return out;
}

/** What to send, or what is wrong and where. A value that is not a sensible number is refused, never adjusted. */
export function readHome(values: HomeValues): { body: HomeBody; problems: Partial<Record<HomeKey, string>> } {
  const body: HomeBody = {};
  const problems: Partial<Record<HomeKey, string>> = {};
  for (const field of HOME_FIELDS) {
    const { key, kind } = field;
    const name = field.label.replace(/ \([^)]*\)$/, '');
    const raw = (values[key] ?? '').trim();
    if (!raw) {
      if (field.required) problems[key] = `${name} is required.`;
      else body[key] = null;
      continue;
    }
    if (kind === 'text') {
      if (raw.length > limitOf(key)) problems[key] = `Use at most ${limitOf(key)} characters.`;
      else if (key === 'listingUrl' && !/^https?:\/\//i.test(raw)) problems[key] = 'Start the link with http:// or https://.';
      else body[key] = raw;
      continue;
    }
    const digits = raw.replace(/[$,%\s]/g, '');
    const value = Number(digits);
    const min = field.min ?? 0;
    const max = field.max ?? MOST_DOLLARS;
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(digits)) problems[key] = `${name} must be a number.`;
    else if (value < min) problems[key] = `${name} must be at least ${min}.`;
    else if (value > max) problems[key] = `${name} must be at most ${max.toLocaleString('en-US')}.`;
    else if (kind === 'whole' && !Number.isInteger(value)) problems[key] = `${name} must be a whole number.`;
    else if (kind === 'years' && !Number.isInteger(value * 12)) problems[key] = 'Enter whole years or months, such as 30 or 7.5.';
    else body[key] = kind === 'dollars' ? Math.round(value * 100) : kind === 'years' ? Math.round(value * 12) : value;
  }
  return { body, problems };
}

/** Only what differs from what is saved: a fact nobody touched keeps the date it was entered. */
export function homeChanges(saved: ConsideredHome, body: HomeBody): HomeBody {
  return Object.fromEntries(Object.entries(body).filter(([key, value]) => {
    const before = saved[key as HomeKey];
    return (before === undefined || before === '' ? null : before) !== value;
  }));
}

/** After a lost reply: the home just sent, if the list now holds one that was not there before. */
export function arrived(body: HomeBody, before: readonly string[], now: readonly ConsideredHome[]): ConsideredHome | null {
  return now.find(home => !before.includes(home.id) && !Object.keys(homeChanges(home, body)).length) ?? null;
}

/** "$425,000 · 3 bed · 2 bath · Durham, NC". */
export function homeLine(home: ConsideredHome): string {
  const price = typeof home.listPriceCents === 'number' ? '$' + Math.round(home.listPriceCents / 100).toLocaleString('en-US') : 'Price not entered';
  const place = [home.city, home.state].map(part => part?.trim()).filter(Boolean).join(', ') || home.addressLine?.trim();
  return [price, typeof home.bedrooms === 'number' ? `${home.bedrooms} bed` : null, typeof home.bathrooms === 'number' ? `${home.bathrooms} bath` : null, place].filter(Boolean).join(' · ');
}

/** The answers that say where homes are added name it like this. */
export const mentionsHomes = (text: string | null | undefined) => !!text && /“Homes I’m considering”/.test(text);
