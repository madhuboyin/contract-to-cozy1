// Typed warranty add (FRD 1.605). "Record a warranty in my home record", "Add a warranty for my dishwasher", "Add my Acme home warranty plan expiring
// December 31, 2027" start the same add form the "Record home warranty plan" and item "Record warranty" actions open (CAPTURE_WARRANTY_CONFIRM). Nothing is
// saved before the review is confirmed. A claim, a reminder, a change to a recorded warranty, or a warranty document to link ("Add the warranty card to my
// dishwasher", INVENTORY_ITEM_RECORD_LINK) is not an add: those keep their own commands.
import { isoDate } from './insurancePolicyCommand';

const ADD_VERB = String.raw`(?:add|record|enter|save|log|create|register)`;
const LEAD = String.raw`^\s*(?:please\s+)?(?:(?:can|could|would)\s+you\s+|i\s+(?:want|need|would\s+like)\s+to\s+|let'?s\s+|help\s+me\s+)?`;
const NOT_AN_ADD = /\b(?:documents?|docs?|files?|pdfs?|scans?|photos?|pictures?|cards?|certificates?|paperwork|receipts?|manuals?|claims?|reminders?|remind|alerts?|notify|expir(?:y|ation)\s+dates?|start\s+dates?|policy\s+numbers?|cost|price|delete|remove|keep|edit|change|update|correct|fix)\b/i;

/** The typed request to record a new warranty, before any "Clarification:" line a resumed question carries. */
export const WARRANTY_ADD_REQUEST = new RegExp(
  `${LEAD}${ADD_VERB}\\s+(?:a|an|my|our|the|another|one)?\\s*(?:new\\s+)?(?:[\\w&'.-]+\\s+){0,4}?(?:home\\s+)?warrant(?:y|ies)(?:\\s+plan)?\\b`,
  'i',
);

const firstLine = (message: string): string => message.split('\n')[0] ?? '';
const clarificationAnswer = (message: string): string | null => message.match(/\nClarification:\s*(.+)\s*$/i)?.[1]?.trim() || null;

export function isWarrantyAddRequest(message: string): boolean {
  const line = firstLine(message);
  if (!WARRANTY_ADD_REQUEST.test(line)) return false;
  // "Add a warranty claim", "Record my warranty's expiry date": the words after the add are about another command.
  return !NOT_AN_ADD.test(line.replace(new RegExp(`${LEAD}${ADD_VERB}\\b`, 'i'), ''));
}

export type WarrantyAddSeed = { providerName?: string; startDate?: string; expiryDate?: string; homePlan?: boolean };

const DATE_TEXT = String.raw`((?:20\d{2}-\d{2}-\d{2})|(?:[A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2}))`;

/** Values that can be read safely from the typed request. Anything not stated stays blank for the person to fill in. */
export function warrantyAddSeedFromMessage(message: string): WarrantyAddSeed {
  const line = firstLine(message);
  const seed: WarrantyAddSeed = {};
  const from = line.match(/\bfrom\s+((?:[A-Z][\w&'.-]*\s+){0,4}[A-Z][\w&'.-]*)/)?.[1];
  // "Add my Acme home warranty plan": the capitalised words before "home warranty" name the provider; "my", "a" or an item word do not.
  const named = line.match(new RegExp(`${ADD_VERB}\\s+(?:a|an|my|our|the|another|new\\s+)*\\s*((?:[A-Z][\\w&'.-]*\\s+){1,4})home\\s+warranty`, 'i'))?.[1]?.trim();
  const provider = from ?? (named && /^[A-Z]/.test(named) ? named : undefined);
  if (provider) seed.providerName = /home\s+warranty$/i.test(provider) ? provider : provider.replace(/\s+(?:warranty|plan)$/i, '');
  const expiry = line.match(new RegExp(String.raw`\b(?:expir(?:e|es|ing|ation)|expiry|ends?|ending|runs?\s+out|through|until)\b.{0,20}?${DATE_TEXT}`, 'i'))?.[1];
  const start = line.match(new RegExp(String.raw`\b(?:start(?:s|ing|ed)?|begin(?:s|ning)?|began|from|effective|bought|purchased)\b.{0,20}?${DATE_TEXT}`, 'i'))?.[1];
  const expiryDate = expiry ? isoDate(expiry) : undefined;
  const startDate = start ? isoDate(start) : undefined;
  if (expiryDate) seed.expiryDate = expiryDate;
  if (startDate && startDate !== expiryDate) seed.startDate = startDate;
  if (/\bhome\s+warranty(?:\s+plan)?\b|\bwhole[-\s]home\b/i.test(line)) seed.homePlan = true;
  return seed;
}

/**
 * The item the warranty is for, as typed ("for my dishwasher", "on the basement furnace"), or the answer to "Which item?". Null when the request names no
 * item: then the form records a whole-home plan, as the list's own add action does (FRD §13 ruling 5).
 */
export function warrantyAddItemPhrase(message: string): string | null {
  const answer = clarificationAnswer(message);
  if (answer) return answer.replace(/^(?:the|my|our)\s+/i, '').replace(/[.?!]+$/, '').trim() || null;
  const phrase = firstLine(message).match(/\b(?:for|on|covering|that\s+covers)\s+(?:my|our|the)\s+(.+?)(?:\s+(?:from|expir\w*|that|which|starting|ending|until|through|in\s+my|to\s+my)\b|[.?!,]|$)/i)?.[1]?.trim();
  if (!phrase || /^(?:home|house|property|home\s+record|records?)$/i.test(phrase)) return null;
  return phrase;
}

/** Inventory items whose name contains every word of the phrase (whole words, case ignored). An exact name match wins outright. */
export function matchItemsForWarranty<T extends { id: string; name: string }>(phrase: string, items: readonly T[]): T[] {
  const wanted = phrase.toLowerCase().trim();
  const exact = items.filter((item) => item.name.toLowerCase().trim() === wanted);
  if (exact.length) return exact;
  const words = wanted.split(/\s+/).filter(Boolean).map((word) => word.replace(/(?:ies)$/, 'y').replace(/(?<=[a-z]{3})s$/, ''));
  return items.filter((item) => {
    const nameWords = item.name.toLowerCase().split(/[^a-z0-9&'-]+/).map((word) => word.replace(/(?:ies)$/, 'y').replace(/(?<=[a-z]{3})s$/, ''));
    return words.length > 0 && words.every((word) => nameWords.includes(word));
  });
}
