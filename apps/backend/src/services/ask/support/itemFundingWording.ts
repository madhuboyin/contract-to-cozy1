// Ask support: reading an item-funding question ("if I replace my roof in 5 years, how much do I need and how much more should I save?"). Shared by the
// router (askOperationRegistry) and the handler, so the words that send a message to the funding goal are the words the handler then reads.
import { INVENTORY_ITEM_ALIASES } from './inventoryItemAliases';
import { containsWholeWord } from './wholeWord';
import { parseTargetDate } from './targetDate';

const HVAC_NAMES = ['hvac', 'furnace', 'heat pump', 'air conditioner', 'air conditioning', 'ac', 'a/c'] as const;
const HVAC_PATTERN = /\b(?:hvac|furnace|heat pump|air conditioner|air conditioning|a\/?c(?: unit)?)\b/i;
const ALL_ITEMS_WORDING = /\b(?:all|every|everything|big[- ]?ticket|major|big|upcoming)\b.{0,30}\b(?:replacements?|repairs?|systems?|projects?|expenses?|items?|capital)\b|\beverything\b.{0,40}\b(?:due|replac\w*|needs?)\b|\b(?:replacements?|capital)\b.{0,15}\b(?:through|by|until|for)\b/i;

/** The words that name the systems and appliances in a message ("roof" gives roof and roofing). */
export function namedFundingTerms(message: string): string[] {
  const terms: string[] = [];
  if (HVAC_PATTERN.test(message)) terms.push(...HVAC_NAMES);
  for (const alias of INVENTORY_ITEM_ALIASES) if (alias.test.test(message)) terms.push(...alias.terms);
  return terms;
}

export function wantsAllFundingItems(message: string): boolean {
  return namedFundingTerms(message).length === 0 && ALL_ITEMS_WORDING.test(message);
}

/** The timeline items the message names, matched by whole word on the item's name and category. */
export function selectFundingItems<T extends { name: string; category: string }>(message: string, items: readonly T[]): T[] {
  const terms = namedFundingTerms(message);
  if (!terms.length) return [];
  return items.filter((item) => {
    const text = `${item.name} ${item.category}`.toLowerCase().replace(/_/g, ' ');
    return terms.some((term) => containsWholeWord(text, term));
  });
}

// Browser run 2026-12-28 (SC-11/12/13): "my furnace" matched both "HVAC Furnace" and "Basement furnace" (every HVAC word counts as the furnace), and the funding
// goal, the replacement cost and the reserve allocation each added the two together as if they were one system. A word the homeowner used that names only
// some of the matched items ("basement furnace") narrows to those items; when a singular request still matches more than one recorded item, the answer asks
// which one instead of combining them.
const MANY_ITEMS_WORDING = /\b(?:both|all|each|every|together|combined|total)\b/i;
const QUALIFIER_STOP_WORDS = new Set(['what', 'which', 'when', 'where', 'much', 'many', 'does', 'will', 'would', 'should', 'could', 'have', 'need', 'from', 'with', 'that', 'this', 'there', 'their', 'your', 'about', 'into', 'over', 'goal', 'cost', 'costs', 'price', 'replace', 'replacing', 'replacement', 'recorded', 'reserve', 'allocation', 'funding', 'saving', 'save', 'show', 'tell', 'years', 'year', 'month', 'months', 'new']);

export interface FundingItemChoice<T> { items: T[]; ambiguous: boolean }

export function chooseFundingItems<T extends { name: string; category: string }>(message: string, matched: readonly T[]): FundingItemChoice<T> {
  if (matched.length <= 1) return { items: [...matched], ambiguous: false };
  const itemWords = new Set(namedFundingTerms(message).flatMap((term) => term.toLowerCase().split(/\s+/)));
  const qualifiers = (message.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? []).filter((word) => !QUALIFIER_STOP_WORDS.has(word) && !itemWords.has(word));
  const named = matched.filter((item) => qualifiers.some((word) => containsWholeWord(item.name, word)));
  const items = named.length && named.length < matched.length ? named : [...matched];
  if (items.length <= 1 || MANY_ITEMS_WORDING.test(message)) return { items, ambiguous: false };
  const terms = namedFundingTerms(message);
  const plural = terms.some((term) => containsWholeWord(message, `${term}s`) || containsWholeWord(message, `${term}es`));
  // Only items named with the word the homeowner used are alternatives: "my HVAC" over a furnace and an AC unit is one system and stays combined.
  const spoken = spokenFundingTerm(message);
  const sameNamed = spoken ? items.filter((item) => containsWholeWord(item.name, spoken)) : [];
  if (plural || sameNamed.length < 2) return { items, ambiguous: false };
  return { items: sameNamed, ambiguous: true };
}

/** The word the homeowner used for the item ("furnace", not the first HVAC synonym), for the "which one?" title. */
export function spokenFundingTerm(message: string): string | null {
  const hvac = message.match(HVAC_PATTERN)?.[0];
  if (hvac) return hvac.toLowerCase();
  const terms = namedFundingTerms(message);
  return terms.find((term) => containsWholeWord(message, term)) ?? terms[0] ?? null;
}

/** The "which one?" answer for a singular request that matches more than one recorded item. */
export function fundingItemAmbiguityBody(names: readonly string[]): string {
  const shown = names.slice(0, 6);
  const listed = shown.length <= 2 ? shown.join(' and ') : `${shown.slice(0, -1).join(', ')}, and ${shown[shown.length - 1]}`;
  return `You have ${names.length} recorded items this could mean: ${listed}. They are separate items, so I won’t add them together. Ask again with the one you mean, for example “…for my ${shown[shown.length - 1]}”.`;
}

// Words that ask for an amount to put aside. "Capital", "reserve", "fund" and "budget" also name the plan read ("show my capital plan"), so they count only
// when the homeowner has named a date.
const STRONG_SAVING_WORDING = /\b(?:funding goals?|sav(?:e|ed|ing|ings)|set(?:ting)? aside|put(?:ting)? aside|afford|contribut\w+|how much (?:do|would|will|should) (?:i|we) need|how much (?:money|cash) (?:do|would|will) (?:i|we) need)\b|\benough\b.{0,40}\b(?:reserves?|fund|saved|savings)\b/i;
const WEAK_SAVING_WORDING = /\b(?:capital|fund(?:ing|ed)?|reserves?|budget(?:ing)?)\b/i;
const COST_WORDING = /\b(?:cost|price|how much|run (?:me|us))\b/i;
const REPLACE_WORDING = /\b(?:replac\w*|new|install\w*|rebuild|re-?roof\w*|enough|cover|afford)\b/i;
// A different money question (savings tips, insurance, a loan, a sale) is not "how much to put aside for this item".
const OTHER_INTENT = /\b(?:save money|savings opportunit\w+|rebates?|discounts?|cheaper|refinanc\w*|mortgage|loan|sell(?:ing)?|insurance|premium|warranty|warranties|claim|property tax)\b/i;

/**
 * Funding goal for named item(s) or all big replacements: a saving or capital word, a replacement cue, and either a named system or "all my big replacements".
 * A homeowner who only asks what something costs, or how old it is, has no saving word and stays with the item and inventory answers.
 */
export function isItemFundingGoalMessage(message: string): boolean {
  if (OTHER_INTENT.test(message)) return false;
  const dated = parseTargetDate(message) != null;
  if (!STRONG_SAVING_WORDING.test(message) && !(dated && WEAK_SAVING_WORDING.test(message))) return false;
  const named = namedFundingTerms(message).length > 0;
  const everything = wantsAllFundingItems(message);
  if (!named && !everything) return false;
  // "How much should I save for major replacements?" names no item and no date: that is the whole-home plan read.
  if (!named && !dated) return false;
  return REPLACE_WORDING.test(message) || dated;
}

const WRITE_INTENT = /\b(?:change|update|edit|correct|fix|set|add|record|enter|rename)\b/i;
// A verdict or a how-old question about the item is a different read.
const OTHER_ITEM_QUESTION = /\b(?:repair|repairs|repairing|or replace|should i|worth (?:repairing|replacing)|how old|how long|lifespan|life expectancy|condition|leak\w*|equity|afford|pay for|paying for|finance|financing|loan|mortgage|heloc|insurance|warranty)\b/i;

/**
 * "How much does a new roof cost" / "cost of a new dishwasher": a named system or appliance and a cost word with a replacement cue, and no saving goal.
 * A saving goal goes to `isItemFundingGoalMessage` first. A date is allowed: the cost is then shown grown to that date (ITEM_REPLACEMENT_COST).
 */
export function isItemCostMessage(message: string): boolean {
  if (OTHER_INTENT.test(message) || WRITE_INTENT.test(message) || OTHER_ITEM_QUESTION.test(message)) return false;
  if (STRONG_SAVING_WORDING.test(message)) return false;
  if (!COST_WORDING.test(message) || !/\b(?:new|replacement|replac\w*|install\w*)\b/i.test(message)) return false;
  return namedFundingTerms(message).length > 0;
}

// "How much of my reserve is set aside for the roof": what is already set aside for a named item, a fact the reserve fund holds. A question that asks how
// much to save, or what is needed, is the funding goal instead.
const ALLOCATION_WORDING = /\b(?:how much|what(?:'s| is| has been| have i)?)\b.{0,40}\b(?:set aside|allocated|earmarked|reserved|funded|saved up|put (?:aside|toward|towards))\b/i;
const WOULD_NEED = /\b(?:should|need(?:s|ed)? to|have to|must|would|will need|more|additional|per month|each month|monthly|afford)\b/i;

export function isItemReserveAllocationMessage(message: string): boolean {
  // "set aside" is the subject here, not a verb that sets something.
  const withoutSetAside = message.replace(/\bset aside\b/gi, 'allocated');
  if (OTHER_INTENT.test(message) || WRITE_INTENT.test(withoutSetAside) || WOULD_NEED.test(message) || parseTargetDate(message) != null) return false;
  return (ALLOCATION_WORDING.test(message) || /\b(?:reserve|fund) allocations?\b/i.test(message)) && namedFundingTerms(message).length > 0;
}
