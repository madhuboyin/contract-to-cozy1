import { ApiError } from '../api/errors';

/**
 * The homes someone might buy: their own list, kept apart from their home records. The rules are the website's (features/ask/candidateHomes.ts): dollars are kept
 * as whole cents and years as months, and a blank means "not entered". Nothing is filled in for anyone, because the costs and comparison rely on that.
 */
export interface ConsideredHome {
  id: string; label: string; addressLine?: string | null; city?: string | null; state?: string | null; postalCode?: string | null; listingUrl?: string | null; notes?: string | null;
  listPriceCents?: number | null; bedrooms?: number | null; bathrooms?: number | null; livingAreaSqFt?: number | null; yearBuilt?: number | null;
  annualPropertyTaxCents?: number | null; annualInsuranceCents?: number | null; hoaMonthlyCents?: number | null; monthlyUtilitiesCents?: number | null; oneTimeWorkEstimateCents?: number | null;
  downPaymentPercent?: number | null; mortgageRatePercent?: number | null; mortgageTermMonths?: number | null; closingCostPercent?: number | null;
  /** The home it became, once it was moved to the person's homes. */
  promotedPropertyId?: string | null;
}

/** What a home would cost, worked out by the server from the person's own numbers; null until `missing` is filled in. */
export interface HomeCost { cashToCloseCents: number | null; monthlyCents: number | null; missing: string[] }
export interface Scenario { id: string; label: string; notes?: string | null; inputs?: Record<string, unknown> | null; /** An older server does not work it out. */ cost?: HomeCost }
export type ScenarioBody = { label: string; inputs: Record<string, unknown>; notes: string | null };
/** What moving a home to "my homes" would create (candidatePromotion.service). Reading it changes nothing. */
export interface MoveReview {
  proposal: { fields: Array<{ field: string; value: string | number; source: string | null; asOf: string | null }>; missingRequired: string[]; notCarriedOver: string[] };
  token: string; existingHome: { propertyId: string; name: string | null; address: string; linkable: boolean } | null; blockedReason: string | null; canPromote: boolean;
}
export interface Comparison { candidateIds: string[]; dimensions: string[] }
export type HomeKey = keyof Omit<ConsideredHome, 'id' | 'promotedPropertyId'>;
export type HomeBody = Partial<Record<HomeKey, string | number | null>>;
export type HomeValues = Partial<Record<HomeKey, string>>;
export type HomeGroup = 'HOME' | 'LISTING' | 'COSTS' | 'FINANCING' | 'NOTES';

export interface HomeField {
  key: HomeKey; label: string; kind: 'text' | 'dollars' | 'percent' | 'whole' | 'decimal' | 'years'; group: HomeGroup;
  note?: string; min?: number; max?: number;
  /** Asked for straight away; the others wait until they are wanted or filled in. */
  first?: boolean;
}

/** A price above this does not fit where the server keeps it. */
const MOST_DOLLARS = 20_000_000;

export const HOME_FIELDS: readonly HomeField[] = [
  { key: 'addressLine', label: 'Street address', kind: 'text', group: 'HOME', first: true },
  { key: 'city', label: 'City', kind: 'text', group: 'HOME' },
  { key: 'state', label: 'State', kind: 'text', group: 'HOME' },
  { key: 'postalCode', label: 'ZIP code', kind: 'text', group: 'HOME' },
  { key: 'label', label: 'Name', kind: 'text', group: 'HOME', first: true, note: 'What you call it. Left blank, it is the address.' },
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

/** The digits of a number typed the way people type one, or null. Commas only between thousands, $ only for money and % only for a percentage: anything else may be a slip. */
function plainNumber(raw: string, kind: HomeField['kind']): string | null {
  const bare = kind === 'dollars' ? raw.replace(/^\$\s*/, '') : kind === 'percent' ? raw.replace(/\s*%$/, '') : raw;
  return /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$|^\.\d+$/.test(bare) ? bare.replace(/,/g, '') : null;
}

/** What to send, or what is wrong and where. A value that is not a sensible number is refused, never adjusted. */
export function readHome(values: HomeValues): { body: HomeBody; problems: Partial<Record<HomeKey, string>> } {
  const body: HomeBody = {};
  const problems: Partial<Record<HomeKey, string>> = {};
  for (const field of HOME_FIELDS) {
    const { key, kind } = field;
    const name = field.label.replace(/ \([^)]*\)$/, '');
    const raw = (values[key] ?? '').trim();
    if (!raw) { body[key] = null; continue; }
    if (kind === 'text') {
      if (raw.length > limitOf(key)) problems[key] = `Use at most ${limitOf(key)} characters.`;
      else if (key === 'listingUrl' && !/^https?:\/\//i.test(raw)) problems[key] = 'Start the link with http:// or https://.';
      else body[key] = raw;
      continue;
    }
    const digits = plainNumber(raw, kind);
    const value = Number(digits ?? NaN);
    const min = field.min ?? 0;
    const max = field.max ?? MOST_DOLLARS;
    if (digits === null) problems[key] = `${name} must be a number.`;
    else if (value < min) problems[key] = `${name} must be at least ${min}.`;
    else if (value > max) problems[key] = `${name} must be at most ${max.toLocaleString('en-US')}.`;
    else if (kind === 'whole' && !Number.isInteger(value)) problems[key] = `${name} must be a whole number.`;
    else if (kind === 'years' && !Number.isInteger(value * 12)) problems[key] = 'Enter whole years or months, such as 30 or 7.5.';
    else body[key] = kind === 'dollars' ? Math.round(value * 100) : kind === 'years' ? Math.round(value * 12) : value;
  }
  if (!body.label && !problems.label) {
    // The address says which home it is when nothing else does.
    if (typeof body.addressLine === 'string') body.label = body.addressLine.slice(0, limitOf('label'));
    else if (!problems.addressLine) problems.label = 'Enter the address or a name.';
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

/** "$425,000 · 3 bed · 2 bath · 1,800 sq ft · Durham, NC". */
export function homeLine(home: ConsideredHome): string {
  const price = typeof home.listPriceCents === 'number' ? '$' + Math.round(home.listPriceCents / 100).toLocaleString('en-US') : 'Price not entered';
  const place = [home.city, home.state].map(part => part?.trim()).filter(Boolean).join(', ') || home.addressLine?.trim();
  return [price, typeof home.bedrooms === 'number' ? `${home.bedrooms} bed` : null, typeof home.bathrooms === 'number' ? `${home.bathrooms} bath` : null, typeof home.livingAreaSqFt === 'number' ? `${home.livingAreaSqFt.toLocaleString('en-US')} sq ft` : null, place].filter(Boolean).join(' · ');
}

const dollars = (cents: number) => '$' + Math.round(cents / 100).toLocaleString('en-US');
/** "$92,000 to close · $3,140 a month", or what is still needed for it. */
export function costLine(cost: HomeCost): string {
  const known = [cost.cashToCloseCents === null ? null : `${dollars(cost.cashToCloseCents)} to close`, cost.monthlyCents === null ? null : `${dollars(cost.monthlyCents)} a month`].filter(Boolean).join(' · ');
  const needed = HOME_FIELDS.filter(f => cost.missing.includes(f.key) && (f.key !== 'hoaMonthlyCents' && f.key !== 'monthlyUtilitiesCents')).map(f => f.label.replace(/ \([^)]*\)$/, '').toLowerCase());
  const left = needed.length ? `${known ? 'For the rest, add' : 'Add'} ${needed.join(', ').replace(/, ([^,]*)$/, ' and $1')}${known ? '' : ' to work it out'}` : null;
  return [known, left].filter(Boolean).join('. ') || 'Not worked out yet';
}

/** The numbers a scenario can change; the keys are the website's (CandidateEvidencePanel). */
export const SCENARIO_FIELDS = [
  { key: 'offerPriceUsd', label: 'Offer ($)', kind: 'dollars', max: MOST_DOLLARS }, { key: 'downPaymentPercent', label: 'Down payment (%)', kind: 'percent', max: 100 }, { key: 'interestRatePercent', label: 'Mortgage rate (%)', kind: 'percent', max: 30 },
] as const;
export type ScenarioKey = typeof SCENARIO_FIELDS[number]['key'] | 'label' | 'notes';
export type ScenarioValues = Record<ScenarioKey, string>;
export const scenarioValues = (s: Scenario | null): ScenarioValues => {
  const number = (key: string) => (typeof s?.inputs?.[key] === 'number' ? String(s.inputs[key]) : '');
  return { label: s && s.label !== scenarioLine(s.inputs) ? s.label : '', notes: s?.notes ?? '', offerPriceUsd: number('offerPriceUsd'), downPaymentPercent: number('downPaymentPercent'), interestRatePercent: number('interestRatePercent') };
};
/** "$410,000 offer · 20% down · 6.25% rate". */
export const scenarioLine = (inputs: Scenario['inputs']) => [
  typeof inputs?.offerPriceUsd === 'number' ? `$${inputs.offerPriceUsd.toLocaleString('en-US')} offer` : null, typeof inputs?.downPaymentPercent === 'number' ? `${inputs.downPaymentPercent}% down` : null,
  typeof inputs?.interestRatePercent === 'number' ? `${inputs.interestRatePercent}% rate` : null].filter(Boolean).join(' · ');
export function readScenario(values: ScenarioValues, before: Scenario | null): { body: ScenarioBody; problems: Partial<Record<ScenarioKey, string>> } {
  const problems: Partial<Record<ScenarioKey, string>> = {};
  const inputs: Record<string, unknown> = { ...before?.inputs };
  for (const { key, label, kind, max } of SCENARIO_FIELDS) {
    const raw = values[key].trim();
    delete inputs[key];
    if (!raw) continue;
    const digits = plainNumber(raw, kind);
    const name = label.replace(/ \([^)]*\)$/, '');
    if (digits === null) problems[key] = `${name} must be a number.`;
    else if (Number(digits) > max) problems[key] = `${name} must be at most ${max.toLocaleString('en-US')}.`;
    else inputs[key] = Number(digits);
  }
  if (!Object.keys(problems).length && !SCENARIO_FIELDS.some(f => f.key in inputs)) problems.offerPriceUsd = 'Change at least one of the three numbers.';
  // Named by its numbers when nothing else was typed.
  return { body: { label: (values.label.trim() || scenarioLine(inputs)).slice(0, 120), inputs, notes: values.notes.trim() || null }, problems };
}

const CARRIED: Record<string, string> = { address: 'Street address', city: 'City', state: 'State', zipCode: 'ZIP code', bedrooms: 'Bedrooms', bathrooms: 'Bathrooms', propertySize: 'Size (sq ft)', yearBuilt: 'Year built' };
export const carriedName = (field: string) => CARRIED[field] ?? field;
/** What moving it does, or why it can't be moved yet. */
export function moveWords(review: MoveReview): string {
  if (review.blockedReason) return review.blockedReason;
  if (!review.canPromote) return `Add the ${review.proposal.missingRequired.join(', ')} before moving this home.`;
  if (review.existingHome) return `You already have a home at ${review.existingHome.address}. This one can be linked to it, so there are not two.`;
  return 'This adds it to your homes as under contract, with its own closing plan. Check what will be carried over.';
}
/** The reply was lost, so it may have happened. */
export const lostReply = (error: unknown) => !(error instanceof ApiError) || error.isNetwork || (typeof error.status === 'number' && error.status >= 500);

/** The answers that say where homes are added name it like this. */
export const mentionsHomes = (text: string | null | undefined) => !!text && /“Homes I’m considering”/.test(text);
