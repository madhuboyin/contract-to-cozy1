// Insurance policies inside Ask (register "Insurance policies"; FRD v1.475). Desktop's Insurance page lists, adds, edits and deletes the policies a homeowner
// records for a home; Ask had no policy list at all. Pure: the routing pattern, the declared messages, the form and its validation, and the review text.
//
// The list lives on the existing COVERAGE_GAPS answer and the writes are extra declared messages of the existing COVERAGE_COMMAND (no new operation). A policy
// belongs to the homeowner profile that recorded it, as on Desktop, so Ask lists, edits and deletes only the caller's own policies for the home.
import { humanDate, maskedPolicyNumber } from '../askFormatting';
import { z } from 'zod';

export const INSURANCE_POLICY_MESSAGES = {
  ADD: 'Add an insurance policy.',
  EDIT: 'Edit this insurance policy.',
  DELETE: 'Delete this insurance policy.',
} as const;
export type InsurancePolicyKind = keyof typeof INSURANCE_POLICY_MESSAGES;
export const INSURANCE_POLICY_ACTION_IDS = { ADD: 'insurance-policy-add', EDIT: 'insurance-policy-edit', DELETE: 'insurance-policy-delete' } as const;
export const insurancePolicyKindFromMessage = (message: string): InsurancePolicyKind | null =>
  ((Object.entries(INSURANCE_POLICY_MESSAGES) as Array<[InsurancePolicyKind, string]>).find(([, value]) => value === message.trim())?.[0]) ?? null;
export const INSURANCE_POLICY_CAPTURE_KEY = 'INSURANCE_POLICY_INPUTS';
export const INSURANCE_POLICY_ENTITY_TYPE = 'INSURANCE_POLICY';

// IP-22: the carrier may sit between "my" and "policy" ("Change my State Farm policy expiration"): up to three words, none of them a warranty, claim or quote word.
// Browser run 2026-12-16: "Update my State Farm premium to $2,100" names the policy by its premium.
const INSURANCE_POLICY_NOUN = /\b(?:homeowners?|insurance|renters?|flood)\s+polic(?:y|ies)\b|\binsurance\s+premium\b|\b(?:my|our|the)\s+(?:(?!(?:warrant\w*|claims?|quotes?|hoa|mortgage)\b)[a-z0-9&'.-]+\s+){0,3}premium\b|\b(?:auto|car|vehicle|life|health|pet|travel|boat|motorcycle)\s+insurance\s+polic(?:y|ies)\b|\b(?:my|our|the)\s+(?:(?!(?:warrant\w*|claims?|quotes?|return|privacy|cancellation|refund)\b)[a-z0-9&'.-]+\s+){0,3}polic(?:y|ies)\b/i;
const POLICY_WRITE_VERB = /\b(add|record|save|enter|create|edit|update|change|correct|delete|remove)\b/i;

/**
 * Typed policy commands use the same governed form and confirmation as row actions. Keep this
 * deliberately narrower than general insurance language: it requires a policy noun and an
 * explicit write verb, so comparisons, claims, reminders and coverage questions stay reads.
 */
export function insurancePolicyKindFromTypedMessage(message: string): InsurancePolicyKind | null {
  const exact = insurancePolicyKindFromMessage(message);
  if (exact) return exact;
  if (!INSURANCE_POLICY_NOUN.test(message)) return null;
  const verb = message.match(POLICY_WRITE_VERB)?.[1]?.toLowerCase();
  if (!verb) return null;
  if (verb === 'delete' || verb === 'remove') return 'DELETE';
  if (verb === 'edit' || verb === 'update' || verb === 'change' || verb === 'correct') return 'EDIT';
  return 'ADD';
}

const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export const isoDate = (text: string): string | undefined => {
  const direct = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1];
  if (direct) return direct;
  const named = text.match(/\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/);
  if (!named) return undefined;
  const month = monthNames.findIndex((value) => value === named[1].toLowerCase() || value.startsWith(named[1].toLowerCase()));
  if (month < 0) return undefined;
  const date = new Date(Date.UTC(Number(named[3]), month, Number(named[2])));
  return date.getUTCFullYear() === Number(named[3]) && date.getUTCMonth() === month && date.getUTCDate() === Number(named[2]) ? date.toISOString().slice(0, 10) : undefined;
};

/** Values that can be safely prefilled from a typed add/edit request. Missing values stay blank. */
/** A policy that is not for a home (auto, life, health...): the home record has no place for it. Null for a home policy. */
export function nonHomePolicyKind(message: string): string | null {
  return message.match(/\b(auto|car|vehicle|life|health|pet|travel|boat|motorcycle)\s+(?:insurance\s+)?polic(?:y|ies)\b/i)?.[1]?.toLowerCase() ?? null;
}

export function insurancePolicySeedFromMessage(message: string): InsurancePolicyEntry {
  const seed: InsurancePolicyEntry = {};
  const rawCarrier = message.match(/\b(?:add|record|save|enter|create)\s+(?:my\s+)?(.+?)\s+(?:homeowners?|homeowner|renters?|flood|insurance)\s+polic(?:y|ies)\b/i)?.[1]
    ?? message.match(/\b(?:edit|update|change|correct|delete|remove)\s+(?:my\s+|the\s+)?(.+?)\s+(?:homeowners?\s+|insurance\s+)?polic(?:y|ies)\b/i)?.[1];
  // "Add an auto insurance policy from Geico": the company follows "from", "with" or "through" (browser run 2026-12-16).
  const fromCarrier = message.match(/\bpolic(?:y|ies)\s+(?:from|with|through|by)\s+([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*){0,3})/)?.[1];
  const cleanedCarrier = (fromCarrier ?? rawCarrier)?.trim().replace(/\s+(?:homeowners?|homeowner|renters?|flood|insurance)$/i, '').trim();
  if (cleanedCarrier && !/^(?:an?|the|my|our|this|current|existing|new|home|house|property|homeowners?|renters?|flood|insurance|coverage|polic(?:y|ies))$/i.test(cleanedCarrier)) {
    seed.carrierName = cleanedCarrier;
  }
  const number = message.match(/\b(?:ending|number|#)\s*([A-Za-z0-9-]{3,60})\b/i)?.[1];
  if (number) seed.policyNumber = number;
  const deductible = message.match(/\bdeductible\b.{0,20}?\$\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1];
  if (deductible) seed.deductible = Number(deductible.replace(/,/g, ''));
  const percent = message.match(/\b(\d{1,2}(?:\.\d{1,2})?)\s*(?:%|percent)\s+deductible\b|\bdeductible\b[^$%]{0,20}?\b(\d{1,2}(?:\.\d{1,2})?)\s*(?:%|percent)/i);
  if (percent) seed.deductiblePercent = Number(percent[1] ?? percent[2]);
  const premium = /\bdeductible\b/i.test(message) && !percent && !/\bpremium\b/i.test(message) ? undefined
    : (message.match(/\bpremium\b.{0,20}?\$\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1] ?? message.match(/\$\s*([\d,]+(?:\.\d{1,2})?)\s*(?:per\s+year|a\s+year|annually|annual)?/i)?.[1]);
  if (premium) {
    seed.premiumAmount = Number(premium.replace(/,/g, ''));
    if (/\$\s*[\d,.]+\d\s*(?:(?:per|a|each|every)\s+month|\/\s*mo(?:nth)?\b|monthly)|\bmonthly\s+premium\b/i.test(message)) seed.premiumPeriod = 'MONTH';
  }
  const expiryText = message.match(/\b(?:expir(?:e|es|ing|ation)|expiry|ends?)\b.{0,20}?((?:20\d{2}-\d{2}-\d{2})|(?:[A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2}))/i)?.[1];
  const expiryDate = expiryText ? isoDate(expiryText) : undefined;
  if (expiryDate) seed.expiryDate = expiryDate;
  return seed;
}

/**
 * Browser run 2026-12-28 (IP-24): "Change my insurance premium to free dollars" opened the edit form with no word that "free dollars" is not an
 * amount. The value given for the premium or deductible, when it is not a number, is named back so the form's note can say it was not used.
 */
export function unreadableInsuranceAmount(message: string): { label: 'premium' | 'deductible'; text: string } | null {
  const match = message.match(/\b(premium|deductible)\b(?:\s+amount)?\s+(?:to|at|is|of|=)\s+(?:be\s+)?([^.,;!?]{1,40}?)\s*[.,;!?]*\s*$/i);
  if (!match) return null;
  const text = match[2].trim();
  if (/\d/.test(text) || !text) return null;
  return { label: match[1].toLowerCase() as 'premium' | 'deductible', text };
}

/**
 * A question about the homeowner's own insurance policies (as records), not about comparing, claiming, reminding or saving on them. The coverage
 * comparison, review, deadline-monitor, claim and savings patterns are matched earlier in the router; this only has to stay narrow.
 */
export const insurancePoliciesPattern = /\b(?:(?:show|list|view|see|manage|review|open|add|record|enter|save|edit|update|change|delete|remove)\b.{0,40}\b(?:my |our |an? |the |another |new )?(?:home(?:owners?)?|house|property|renters?|flood|insurance) (?:insurance )?polic(?:y|ies)|(?:what|which|do i have|how many)\b.{0,30}\b(?:insurance|homeowners?) polic(?:y|ies)|(?:my|our) (?:home(?:owners?)? )?insurance polic(?:y|ies)\b(?! (?:expires?|renew|quote|claim|cover|saves?|cost)))/i;
export const insurancePoliciesOtherIntentPattern = /\b(?:compar(?:e|ison)|switch|shop|quote|claims?|remind|monitor|notify|alert|savings?|save money|cheaper|lower|renewal|expir(?:e|es|ing|ation)|deductible|cover(?:s|age)? (?:gap|for)|gaps?)\b/i;

const exactDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const dateAnswer = z.union([exactDate, z.object({ precision: z.literal('EXACT_DATE'), value: exactDate }).strict().transform((value) => value.value)]);
const optionalNumber = (min: number, max: number) => z.union([z.literal(''), z.null(), z.coerce.number().min(min).max(max)]).optional();
export const InsurancePolicyFormSchema = z.object({
  carrierName: z.string().trim().min(1).max(120),
  policyNumber: z.string().trim().min(1).max(60),
  coverageType: z.string().trim().max(60).optional().default('Homeowner'),
  premiumAmount: z.coerce.number().positive().max(10_000_000),
  startDate: dateAnswer,
  expiryDate: dateAnswer,
  // Browser run 2026-12-16: "What is my deductible?" had no way to record it. Optional; blank means not recorded.
  deductible: optionalNumber(0, 10_000_000),
  // A bill often gives the premium by the month; the record keeps the year.
  premiumPeriod: z.enum(['YEAR', 'MONTH']).optional(),
  // The deductible is a dollar amount or a share of the dwelling limit. Left out (a stored form): a percentage, when there is one, is what it is.
  deductibleKind: z.enum(['AMOUNT', 'PERCENT']).optional(),
  deductiblePercent: optionalNumber(0.01, 100),
  windHailPercent: optionalNumber(0.01, 100),
  dwellingLimit: optionalNumber(1, 100_000_000),
  personalPropertyLimit: optionalNumber(0, 100_000_000),
  liabilityLimit: optionalNumber(0, 100_000_000),
});
/** `deductible` is dollars. With a percentage it is worked out from the dwelling limit, and stays empty until that limit is recorded. */
export type InsurancePolicyForm = {
  carrierName: string; policyNumber: string; coverageType: string; premiumAmount: number; startDate: string; expiryDate: string; deductible?: number | null;
  deductiblePercent?: number | null; windHailPercent?: number | null; dwellingLimit?: number | null; personalPropertyLimit?: number | null; liabilityLimit?: number | null;
};
/** What fills the form in: some of the policy, and how the premium was said. */
export type InsurancePolicyEntry = Partial<InsurancePolicyForm> & { premiumPeriod?: 'YEAR' | 'MONTH' };
/** Common answers; anything else can be typed. */
export const INSURANCE_COVERAGE_TYPES = ['Homeowner', 'Condo', 'Renters', 'Landlord', 'Flood', 'Earthquake', 'Umbrella'];

const validDay = (day: string) => { const date = new Date(`${day}T00:00:00.000Z`); return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day; };

export function parseInsurancePolicyAnswer(answer: unknown): { success: true; data: InsurancePolicyForm; /** As entered, when it was by the month. */ monthlyPremium?: number } | { success: false; reason: 'INVALID' | 'DATE_ORDER' } {
  const parsed = InsurancePolicyFormSchema.safeParse(answer);
  if (!parsed.success) return { success: false, reason: 'INVALID' };
  const { startDate, expiryDate } = parsed.data as { startDate: string; expiryDate: string };
  if (!validDay(startDate) || !validDay(expiryDate)) return { success: false, reason: 'INVALID' };
  if (expiryDate <= startDate) return { success: false, reason: 'DATE_ORDER' };
  const cents = (value: number) => Math.round(value * 100) / 100;
  const given = (value: number | '' | null | undefined) => (typeof value === 'number' ? cents(value) : null);
  const monthly = parsed.data.premiumPeriod === 'MONTH';
  const dwellingLimit = given(parsed.data.dwellingLimit);
  const deductiblePercent = parsed.data.deductibleKind === 'AMOUNT' ? null : given(parsed.data.deductiblePercent);
  const deductible = deductiblePercent != null ? (dwellingLimit != null ? cents(dwellingLimit * deductiblePercent / 100) : null)
    : parsed.data.deductibleKind === 'PERCENT' ? null : given(parsed.data.deductible);
  return { success: true, data: { carrierName: parsed.data.carrierName, policyNumber: parsed.data.policyNumber, coverageType: parsed.data.coverageType || 'Homeowner', premiumAmount: cents(parsed.data.premiumAmount * (monthly ? 12 : 1)), startDate, expiryDate, deductible,
    deductiblePercent, windHailPercent: given(parsed.data.windHailPercent), dwellingLimit, personalPropertyLimit: given(parsed.data.personalPropertyLimit), liabilityLimit: given(parsed.data.liabilityLimit) },
    ...(monthly ? { monthlyPremium: cents(parsed.data.premiumAmount) } : {}) };
}

export { maskedPolicyNumber };
export const money = (value: number): string => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const dayWords = (day: string): string => humanDate(new Date(`${day}T00:00:00.000Z`)) ?? day;

/** The deductible as the policy states it. Null when it is not recorded. */
export function deductibleWords(form: Pick<InsurancePolicyForm, 'deductible' | 'deductiblePercent'>): string | null {
  if (form.deductiblePercent != null) return `${form.deductiblePercent}% of the dwelling limit${form.deductible != null ? ` (${money(form.deductible)})` : ''}`;
  return form.deductible != null ? money(form.deductible) : null;
}
const NONE = 'Not recorded';
const amountOr = (value: number | null | undefined) => (value != null ? money(value) : NONE);
/** The limits and the separate wind deductible, for a review and for the policy's row. */
export const insurancePolicyTermLines = (form: InsurancePolicyForm): Array<{ field: keyof InsurancePolicyForm; label: string; value: string }> => [
  ...(form.windHailPercent != null ? [{ field: 'windHailPercent' as const, label: 'Wind and hail deductible', value: `${form.windHailPercent}% of the dwelling limit` }] : []),
  ...(form.dwellingLimit != null ? [{ field: 'dwellingLimit' as const, label: 'Dwelling limit', value: money(form.dwellingLimit) }] : []),
  ...(form.personalPropertyLimit != null ? [{ field: 'personalPropertyLimit' as const, label: 'Belongings limit', value: money(form.personalPropertyLimit) }] : []),
  ...(form.liabilityLimit != null ? [{ field: 'liabilityLimit' as const, label: 'Liability limit', value: money(form.liabilityLimit) }] : []),
];

export type PolicyTermFactValue = { amount: number } | { text: string } | null;
/** The form as the facts a policy term keeps: what a coverage review and a comparison read. */
export function insurancePolicyTermFacts(form: InsurancePolicyForm): Record<string, PolicyTermFactValue> {
  const amount = (value: number | null | undefined): PolicyTermFactValue => (value != null ? { amount: value } : null);
  const share = (value: number | null | undefined): PolicyTermFactValue => (value != null ? { text: `${value}%` } : null);
  return {
    ANNUAL_PREMIUM: amount(form.premiumAmount), POLICY_FORM: form.coverageType ? { text: form.coverageType } : null, ALL_PERIL_DEDUCTIBLE: amount(form.deductible),
    ALL_PERIL_DEDUCTIBLE_PERCENT: share(form.deductiblePercent), WIND_HAIL_DEDUCTIBLE_PERCENT: share(form.windHailPercent),
    DWELLING_LIMIT: amount(form.dwellingLimit), PERSONAL_PROPERTY_LIMIT: amount(form.personalPropertyLimit), LIABILITY_LIMIT: amount(form.liabilityLimit),
  };
}
/** Only what an edit changed, so a fact nobody touched keeps its source. */
export function changedPolicyTermFacts(before: InsurancePolicyForm, after: InsurancePolicyForm): Record<string, PolicyTermFactValue> {
  const old = insurancePolicyTermFacts(before);
  return Object.fromEntries(Object.entries(insurancePolicyTermFacts(after)).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(old[key])));
}

export interface InsurancePolicyChange { field: keyof InsurancePolicyForm; label: string; before: string; after: string }
/** What an edit changes, for the review. Empty when the form matches what is recorded. The policy number is shown masked on both sides. */
export function insurancePolicyChanges(before: InsurancePolicyForm, after: InsurancePolicyForm): InsurancePolicyChange[] {
  const changes: InsurancePolicyChange[] = [];
  if (before.carrierName !== after.carrierName) changes.push({ field: 'carrierName', label: 'Insurance company', before: before.carrierName, after: after.carrierName });
  if (before.policyNumber !== after.policyNumber) changes.push({ field: 'policyNumber', label: 'Policy number', before: maskedPolicyNumber(before.policyNumber), after: maskedPolicyNumber(after.policyNumber) });
  if (before.coverageType !== after.coverageType) changes.push({ field: 'coverageType', label: 'Coverage type', before: before.coverageType, after: after.coverageType });
  if (before.premiumAmount !== after.premiumAmount) changes.push({ field: 'premiumAmount', label: 'Annual premium', before: money(before.premiumAmount), after: money(after.premiumAmount) });
  if (before.startDate !== after.startDate) changes.push({ field: 'startDate', label: 'Starts', before: dayWords(before.startDate), after: dayWords(after.startDate) });
  if (before.expiryDate !== after.expiryDate) changes.push({ field: 'expiryDate', label: 'Expires', before: dayWords(before.expiryDate), after: dayWords(after.expiryDate) });
  if (deductibleWords(before) !== deductibleWords(after)) changes.push({ field: 'deductible', label: 'Deductible', before: deductibleWords(before) ?? NONE, after: deductibleWords(after) ?? NONE });
  const share = (value: number | null | undefined) => (value != null ? `${value}% of the dwelling limit` : NONE);
  if ((before.windHailPercent ?? null) !== (after.windHailPercent ?? null)) changes.push({ field: 'windHailPercent', label: 'Wind and hail deductible', before: share(before.windHailPercent), after: share(after.windHailPercent) });
  for (const [field, label] of [['dwellingLimit', 'Dwelling limit'], ['personalPropertyLimit', 'Belongings limit'], ['liabilityLimit', 'Liability limit']] as const) {
    if ((before[field] ?? null) !== (after[field] ?? null)) changes.push({ field, label, before: amountOr(before[field]), after: amountOr(after[field]) });
  }
  return changes;
}

/**
 * A question about what the home's insurance covers ("does my policy cover flood", "am I covered for water damage", "is my home underinsured").
 * Browser run 2026-12-16: these were sent to "which did you mean?" or to the item-level gap audit, never to the policy. A warranty question is not one.
 */
export const insuranceCoverageQuestionPattern = /\b(?:does|do|will|would|is|am|are)\b.{0,40}\b(?:polic(?:y|ies)|insurance|insured|covered|cover)\b.{0,30}\b(?:flood(?:s|ing)?|water damage|burst pipes?|water leaks?|fire|smoke|theft|break-?ins?|wind|hail|storms?|hurricanes?|tornado(?:es)?|earthquakes?|mold|sewer backup|sewage backup)\b|\b(?:under-?insured|over-?insured|enough (?:home |homeowners? )?(?:insurance|coverage)|adequately (?:insured|covered)|insured (?:enough|for enough))\b/i;
export const insuranceCoverageQuestionOtherIntentPattern = /\b(?:warrant\w*|claims?|file|compar\w*|quotes?|shop|switch|cheaper|remind|monitor)\b/i;

export type InsurancePeril = 'FLOOD' | 'WATER' | 'FIRE' | 'THEFT' | 'WIND' | 'EARTHQUAKE' | 'MOLD' | 'SEWER' | 'ADEQUACY';
export function insurancePerilOf(message: string): InsurancePeril | null {
  const text = message.toLowerCase();
  if (/\b(?:under-?insured|over-?insured|enough (?:home |homeowners? )?(?:insurance|coverage)|adequately|insured (?:enough|for enough))\b/.test(text)) return 'ADEQUACY';
  if (/\bflood/.test(text)) return 'FLOOD';
  if (/\b(?:sewer|sewage)\b/.test(text)) return 'SEWER';
  if (/\b(?:water damage|burst pipes?|water leaks?)\b/.test(text)) return 'WATER';
  if (/\b(?:fire|smoke)\b/.test(text)) return 'FIRE';
  if (/\b(?:theft|break-?ins?)\b/.test(text)) return 'THEFT';
  if (/\b(?:wind|hail|storms?|hurricanes?|tornado)/.test(text)) return 'WIND';
  if (/\bearthquakes?\b/.test(text)) return 'EARTHQUAKE';
  if (/\bmold\b/.test(text)) return 'MOLD';
  return null;
}

/** What a standard homeowners policy usually does for each peril: general, authored, never a statement about this policy. */
export const INSURANCE_PERIL_GENERAL: Readonly<Record<InsurancePeril, { noun: string; general: string }>> = Object.freeze({
  FLOOD: { noun: 'flood', general: 'Standard homeowners policies usually exclude flood. Flood cover is a separate policy, through the National Flood Insurance Program or a private insurer, and usually starts 30 days after purchase.' },
  WATER: { noun: 'water damage', general: 'Homeowners policies usually cover sudden, accidental water damage, such as a burst pipe, and usually exclude slow leaks, wear and tear, and flooding.' },
  SEWER: { noun: 'sewer backup', general: 'Sewer and drain backup is usually excluded unless the policy has a sewer backup endorsement.' },
  FIRE: { noun: 'fire and smoke', general: 'Fire and smoke damage are covered by nearly every homeowners policy.' },
  THEFT: { noun: 'theft', general: 'Theft of belongings is usually covered under personal property, up to the policy limit and with lower limits for jewelry, cash and similar items.' },
  WIND: { noun: 'wind and hail', general: 'Wind and hail are usually covered, but some areas exclude windstorm or apply a separate, higher deductible for it.' },
  EARTHQUAKE: { noun: 'earthquake', general: 'Earthquake damage is usually excluded and needs a separate policy or endorsement.' },
  MOLD: { noun: 'mold', general: 'Mold is usually covered only when it results from a covered event such as a burst pipe, and often only up to a small limit.' },
  ADEQUACY: { noun: 'enough coverage', general: 'Whether a home is underinsured depends on its dwelling coverage limit compared with the cost to rebuild it (not its market value). Insurers and agents can estimate the rebuild cost.' },
});

/** "Which policies expire soon?": the policy list answers it (it counts renewals within 60 days and names the next one). Browser run 2026-12-16. */
export const insurancePolicyExpirySoonPattern = /\b(?:which|what|any|show|list)\b.{0,30}\b(?:insurance\s+|homeowners?\s+)?polic(?:y|ies)\b.{0,30}\b(?:expir\w*|renew\w*|ending|due)\b.{0,25}\b(?:soon|next|coming up|this (?:month|year)|upcoming)\b|\b(?:upcoming|next)\s+(?:insurance\s+)?(?:policy\s+)?renewals?\b/i;
