// BICC-1D.n (PROPERTY_PURCHASE_DATE_SET write family): the narrow typed grammar for recording the home's purchase date, and the form seed read from it. Pure text apart from the date helper, shared by the routing rule and the handler.
// A typed request only ever opens the purchase-date form with the stated date filled in; the date is saved after the form is submitted and the review card is confirmed. A date is seeded only when it is a real calendar
// day that is not in the future; otherwise the form opens blank. The home's own purchase date is the only target: "the purchase date of my dishwasher" and "my closing date" (the buyer-journey date) are other requests.
import { isoDayFromText } from './warrantyUpdateSeed';

const HOME_NOUN = '(?:home|house|property|place)';
// "Set my purchase date to ...", "Add my home purchase date", "Correct the purchase date to ..." (not "the purchase date of my dishwasher").
const VERB_PURCHASE_DATE = new RegExp(
  `^\\s*(?:please\\s+)?(?:(?:can|could|would)\\s+you\\s+(?:please\\s+)?)?(?:set|record|add|enter|save|change|update|correct|fix)\\s+(?:(?:my|the|our|this)\\s+)?(?:${HOME_NOUN}\\s+)?purchase\\s+date\\b(?!\\s+(?:of|for|on)\\s+(?:my|the|our|this|a)\\s+(?!${HOME_NOUN}\\b)\\w+)`,
  'i',
);
// "The purchase date of my home is wrong, it is 2019-08-20", "My purchase date should be 2012-06-30".
const PURCHASE_DATE_STATEMENT = new RegExp(`\\b(?:${HOME_NOUN}\\s+)?purchase\\s+date\\b(?:\\s+(?:of|for)\\s+(?:my|the|our|this)\\s+${HOME_NOUN})?.{0,30}?\\b(?:is\\s+(?:wrong|incorrect|off|actually|really)|should\\s+be|was)\\b`, 'i');
// "I bought the house on ...", "We closed on our home on ...": a purchase statement that carries a real date.
const BOUGHT_HOME = new RegExp(`\\b(?:i|we)\\s+(?:bought|purchased|closed\\s+on)\\s+(?:the|our|my|this)\\s+${HOME_NOUN}\\b`, 'i');

export type PurchaseDateSeed = { purchaseDate?: string };

const todayIso = (today: Date): string => today.toISOString().slice(0, 10);

/** The seed for a typed purchase-date request, or null when the message is not in the narrow grammar. An empty seed opens the blank form. */
export function purchaseDateSeedFromMessage(message: string, today: Date = new Date()): PurchaseDateSeed | null {
  const text = message.trim();
  const day = isoDayFromText(text);
  const usable = day && day <= todayIso(today) ? day : null;
  if (VERB_PURCHASE_DATE.test(text) || PURCHASE_DATE_STATEMENT.test(text)) return usable ? { purchaseDate: usable } : {};
  // A purchase statement counts only with a real date: "I bought the house last year" is not enough to open anything.
  if (BOUGHT_HOME.test(text) && usable) return { purchaseDate: usable };
  return null;
}
export const isPurchaseDateRequest = (message: string): boolean => purchaseDateSeedFromMessage(message) !== null;
