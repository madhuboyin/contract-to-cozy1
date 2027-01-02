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
  note?: string; placeholder?: string; presets?: readonly string[]; min?: number; max?: number;
  /** Asked for straight away; the others wait until they are wanted or filled in. */
  first?: boolean;
}

/** A price above this does not fit where the server keeps it. */
const MOST_DOLLARS = 20_000_000;

export const HOME_FIELDS: readonly HomeField[] = [
  { key: 'addressLine', label: 'Street address', kind: 'text', group: 'HOME', first: true },
  { key: 'label', label: 'Name', kind: 'text', group: 'HOME', first: true, placeholder: 'e.g. Oak Street Craftsman', note: 'What you call it. Left blank, it is the address.' },
  { key: 'listPriceCents', label: 'Price ($)', kind: 'dollars', group: 'HOME', first: true, placeholder: '425,000' },
  { key: 'bedrooms', label: 'Bedrooms', kind: 'whole', group: 'HOME', max: 50, first: true, placeholder: '3' },
  { key: 'bathrooms', label: 'Bathrooms', kind: 'decimal', group: 'HOME', max: 50, first: true, placeholder: '2.5' },
  { key: 'city', label: 'City', kind: 'text', group: 'HOME', placeholder: 'Durham' },
  { key: 'state', label: 'State', kind: 'text', group: 'HOME' },
  { key: 'postalCode', label: 'ZIP code', kind: 'text', group: 'HOME', placeholder: '27701' },
  { key: 'annualPropertyTaxCents', label: 'Property tax a year ($)', kind: 'dollars', group: 'COSTS', placeholder: '5,400' },
  { key: 'annualInsuranceCents', label: 'Insurance a year ($)', kind: 'dollars', group: 'COSTS', placeholder: '1,800' },
  { key: 'hoaMonthlyCents', label: 'HOA a month ($)', kind: 'dollars', group: 'COSTS', placeholder: '0', note: 'Enter 0 if there is none.' },
  { key: 'monthlyUtilitiesCents', label: 'Utilities a month ($)', kind: 'dollars', group: 'COSTS', placeholder: '250' },
  { key: 'oneTimeWorkEstimateCents', label: 'One-time work ($)', kind: 'dollars', group: 'COSTS', placeholder: '5,000', note: 'Repairs or updates you expect to pay for.' },
  { key: 'downPaymentPercent', label: 'Down payment (%)', kind: 'percent', group: 'FINANCING', max: 100, placeholder: '20', presets: ['5', '10', '15', '20'] },
  { key: 'mortgageRatePercent', label: 'Mortgage rate (%)', kind: 'percent', group: 'FINANCING', max: 30, placeholder: '6.5' },
  { key: 'mortgageTermMonths', label: 'Loan term', kind: 'years', group: 'FINANCING', min: 1, max: 50 },
  { key: 'closingCostPercent', label: 'Closing costs (%)', kind: 'percent', group: 'FINANCING', max: 30, placeholder: '3', presets: ['2', '3', '4'], note: 'As a share of the price.' },
  { key: 'livingAreaSqFt', label: 'Size (sq ft)', kind: 'whole', group: 'LISTING', min: 1, max: 200_000, placeholder: '1,850' },
  { key: 'yearBuilt', label: 'Year built', kind: 'whole', group: 'LISTING', min: 1600, max: 2200, placeholder: '1998' },
  { key: 'listingUrl', label: 'Listing link', kind: 'text', group: 'LISTING', placeholder: 'https://...', note: 'The web address of the listing.' },
  { key: 'notes', label: 'Notes', kind: 'text', group: 'NOTES', placeholder: 'Pros, cons, or questions for your agent' },
];
export const HOME_GROUPS: ReadonlyArray<{ id: HomeGroup; title: string }> = [
  { id: 'HOME', title: 'The home' }, { id: 'COSTS', title: 'Costs you know or expect' }, { id: 'FINANCING', title: 'Your loan for this home' },
  { id: 'LISTING', title: 'More about it' }, { id: 'NOTES', title: 'Notes' },
];

/** A loan's length as its form holds it: "30", or "7y 6m". */
export const termText = (years: number | string, months: number | string) => (Number(months) ? `${years || 0}y ${months}m` : String(years));
/** A web address as people copy or type one, with https:// put in front when it was left off; null when it is not one. */
export function webLink(raw: string): string | null {
  const text = /^[a-z][a-z\d+.-]*:/i.test(raw) && !/^[^/:]+\.[^/:]+:\d/.test(raw) ? raw : `https://${raw}`;
  return /^https?:\/\/(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i.test(text) ? text : null;
}

const limitOf = (key: HomeKey) => (key === 'notes' ? 2000 : key === 'label' ? 120 : 300);

/** A saved home as the text its form shows. Something not entered is empty, never 0. */
export function homeValues(home: ConsideredHome | null): HomeValues {
  const out: HomeValues = {};
  for (const { key, kind } of HOME_FIELDS) {
    const value = home?.[key];
    if (value === null || value === undefined || value === '') out[key] = '';
    else if (kind === 'dollars') out[key] = Number(value) % 100 ? (Number(value) / 100).toFixed(2) : String(Number(value) / 100);
    else out[key] = kind === 'years' ? termText(Math.floor(Number(value) / 12), Number(value) % 12) : String(value);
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
      else if (key === 'listingUrl') {
        const link = webLink(raw);
        if (link) body[key] = link; else problems[key] = 'Enter the whole web address, such as https://example.com/listing.';
      } else body[key] = raw;
      continue;
    }
    const term = kind === 'years' ? /^(\d{1,3})y (\d{1,2})m$/.exec(raw) : null;
    if (term && Number(term[2]) > 11) { problems[key] = 'Months go from 0 to 11.'; continue; }
    const digits = term ? String(Number(term[1]) + Number(term[2]) / 12) : plainNumber(raw, kind);
    const value = Number(digits ?? NaN);
    const min = field.min ?? 0;
    const max = field.max ?? MOST_DOLLARS;
    if (digits === null) problems[key] = `${name} must be a number.`;
    else if (value < min) problems[key] = `${name} must be at least ${min}.`;
    else if (value > max) problems[key] = `${name} must be at most ${max.toLocaleString('en-US')}.`;
    else if (kind === 'whole' && !Number.isInteger(value)) problems[key] = `${name} must be a whole number.`;
    else if (kind === 'years' && Math.abs(value * 12 - Math.round(value * 12)) > 1e-6) problems[key] = 'Enter whole years and months.';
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

/**
 * What the home would cost with what is in the form now, before it is saved. The server's own sums (candidateComparison.ts buyerCostBreakdown), checked against it by the shared cases in
 * homeCostCases.json: nothing missing is filled in, and HOA and utilities are named but don't hold up the total.
 */
export function costSoFar(home: HomeBody | Partial<ConsideredHome>): HomeCost {
  const number = (key: HomeKey) => { const value = home[key]; return typeof value === 'number' && Number.isFinite(value) ? value : null; };
  const [price, down, closing, rate, term, tax, insurance, hoa, utilities] = (['listPriceCents', 'downPaymentPercent', 'closingCostPercent', 'mortgageRatePercent', 'mortgageTermMonths', 'annualPropertyTaxCents',
    'annualInsuranceCents', 'hoaMonthlyCents', 'monthlyUtilitiesCents'] as const).map(number);
  const missing = new Set<string>();
  const need = (key: HomeKey, value: number | null) => { if (value === null) missing.add(key); };
  need('downPaymentPercent', down); need('closingCostPercent', closing); need('listPriceCents', price); need('mortgageRatePercent', rate); need('mortgageTermMonths', term);
  need('annualPropertyTaxCents', tax); need('annualInsuranceCents', insurance); need('hoaMonthlyCents', hoa); need('monthlyUtilitiesCents', utilities);
  const cash = price === null || down === null || closing === null ? null : Math.round((price * down) / 100) + Math.round((price * closing) / 100);
  let monthly: number | null = null;
  if (price !== null && down !== null && rate !== null && term !== null && term >= 1 && tax !== null && insurance !== null) {
    const loan = (price * (1 - down / 100)) / 100;
    const r = rate / 100 / 12;
    const payment = r === 0 ? loan / term : (loan * r) / (1 - Math.pow(1 + r, -term));
    monthly = Math.round(payment * 100) + Math.round(tax / 12) + Math.round(insurance / 12) + Math.round(hoa ?? 0) + Math.round(utilities ?? 0);
  }
  return { cashToCloseCents: cash, monthlyCents: monthly, missing: [...missing] };
}

/** Live cost preview for a scenario overlaid on top of the saved home's numbers. */
export function scenarioCost(home: ConsideredHome, inputs: Record<string, unknown>): HomeCost {
  return costSoFar({
    ...home,
    ...(typeof inputs.offerPriceUsd === 'number' ? { listPriceCents: Math.round(inputs.offerPriceUsd * 100) } : {}),
    ...(typeof inputs.downPaymentPercent === 'number' ? { downPaymentPercent: inputs.downPaymentPercent } : {}),
    ...(typeof inputs.interestRatePercent === 'number' ? { mortgageRatePercent: inputs.interestRatePercent } : {}),
  });
}

/** Exact monthly cost breakdown from the user's entered numbers (never invents missing values). */
export function monthlyParts(home: Partial<ConsideredHome>): Array<{ key: string; label: string; cents: number }> {
  const num = (k: HomeKey) => { const v = home[k]; return typeof v === 'number' && Number.isFinite(v) ? v : null; };
  const [price, down, rate, term, tax, ins, hoa, util] = (['listPriceCents', 'downPaymentPercent', 'mortgageRatePercent', 'mortgageTermMonths', 'annualPropertyTaxCents', 'annualInsuranceCents', 'hoaMonthlyCents', 'monthlyUtilitiesCents'] as const).map(num);
  const parts: Array<{ key: string; label: string; cents: number }> = [];
  if (price !== null && down !== null && rate !== null && term !== null && term >= 1) {
    const loan = (price * (1 - down / 100)) / 100;
    const r = rate / 100 / 12;
    const payment = r === 0 ? loan / term : (loan * r) / (1 - Math.pow(1 + r, -term));
    const piCents = Math.round(payment * 100);
    if (piCents > 0) parts.push({ key: 'pi', label: 'Loan (P&I)', cents: piCents });
  }
  if (tax !== null && tax > 0) parts.push({ key: 'tax', label: 'Tax', cents: Math.round(tax / 12) });
  if (ins !== null && ins > 0) parts.push({ key: 'ins', label: 'Insurance', cents: Math.round(ins / 12) });
  if (hoa !== null && hoa > 0) parts.push({ key: 'hoa', label: 'HOA', cents: Math.round(hoa) });
  if (util !== null && util > 0) parts.push({ key: 'util', label: 'Utilities', cents: Math.round(util) });
  return parts;
}

export const dollars = (cents: number) => '$' + Math.round(cents / 100).toLocaleString('en-US');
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
