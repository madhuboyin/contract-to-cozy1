// Ask routing normalisation (reliability FRD FR-NRM). Routing reads the message as typed, so greeting/politeness framing, trailing punctuation and one-letter typos
// each moved correct prompts to a clarification card. This module produces the text ROUTING reads; handlers, storage and display keep the original message.
// Order: closed misspelling list -> framing strip -> generic one-edit spelling correction toward a versioned vocabulary (routingVocabulary.generated.ts).
// Safety is evaluated on the raw text by the caller before this runs (FR-NRM-9), so normalisation can never remove a safety signal.
import { correctKnownMisspellings } from './commonMisspellings';
import { maskProtectedSpans, type KnownName } from '../privacy/promptMinimizer';
import { ROUTING_VOCABULARY, ROUTING_VOCABULARY_VERSION } from './routingVocabulary.generated';

export { ROUTING_VOCABULARY_VERSION };

const GREETING = /^\s*(?:(?:hey|hi|hello|yo|ok(?:ay)?|so|hmm+)\b[\s,.!:-]*)*(?:cozy\b[\s,.!:-]*)?/i;
const CAN_YOU_TELL_ME = /^\s*(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:just\s+)?tell\s+me\s+(?!when\b|whenever\b)/i;
const POLITE_LEAD = /^\s*(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:just\s+)?(?:quickly\s+)?(?:let\s+me\s+know\s+)?)|^\s*please\s+/i;
// "tell me" is only framing in front of a question word; "tell me about my house" and "tell me when ..." keep it (they are phrasings the rules know).
const TELL_ME_LEAD = /^\s*tell\s+me\s+(?=(?:how|what|which|who|where|why|if|whether)\b)/i;
const POLITE_TAIL = /[\s,.!?;:]*(?:(?:please|pls|thanks|thank\s+you|thx)\b[\s,.!?;:]*)*$/i;

/** Words that are real vocabulary for homes but sit one edit from a registry word; never "corrected" (FR-NRM-10 domain allowlist). */
const DOMAIN_ALLOWLIST = new Set(['boiler', 'heater', 'dryer', 'washer', 'sealer', 'filter', 'gutter', 'gutters', 'shutter', 'shutters', 'planter', 'faucet', 'sewer', 'siding', 'stove', 'oven', 'range', 'roofer', 'plumber', 'painter', 'cooler', 'router', 'heated', 'heats', 'cools', 'costs', 'owner', 'owners', 'fence', 'fences', 'paint', 'tiles', 'floor', 'floors', 'ceiling', 'attic', 'garage',
  // Ordinary request verbs can sit one deletion away from a registry noun.
  // "provide" was being rewritten to "provider", which changed a precise
  // DATA_POINT_READ ("provide details ... without warranty") into the
  // broader COVERAGE_GAPS route before semantic entry could run.
  'provide', 'schedule']);

export function stripFraming(message: string): string {
  // A question mark is kept: the local classifier was calibrated on questions and scores them lower without it (fixture ask-routing-independent-v2-011).
  const asked = /\?\s*(?:(?:please|pls|thanks|thank\s+you|thx)\b[\s,.!?;:]*)*$/i.test(message);
  let text = message.replace(GREETING, '').replace(CAN_YOU_TELL_ME, '').replace(POLITE_LEAD, '').replace(TELL_ME_LEAD, '').replace(POLITE_TAIL, '');
  text = text.replace(/\s{2,}/g, ' ').trim();
  if (asked && text.length && !text.endsWith('?')) text += '?';
  return text.length ? text : message.trim();
}

/** 'transposition' | 'deletion' (typo is missing a letter) | 'insertion' (typo has an extra letter) | 'substitution' | null (not one edit apart). */
export function oneEditKind(typo: string, target: string): 'transposition' | 'deletion' | 'insertion' | 'substitution' | null {
  if (typo === target) return null;
  const dl = typo.length - target.length;
  if (Math.abs(dl) > 1) return null;
  if (dl === 0) {
    const diffs: number[] = [];
    for (let i = 0; i < typo.length && diffs.length < 3; i += 1) if (typo[i] !== target[i]) diffs.push(i);
    if (diffs.length === 1) return 'substitution';
    if (diffs.length === 2 && diffs[1] === diffs[0] + 1 && typo[diffs[0]] === target[diffs[1]] && typo[diffs[1]] === target[diffs[0]]) return 'transposition';
    return null;
  }
  const [shorter, longer] = dl < 0 ? [typo, target] : [target, typo];
  let i = 0;
  while (i < shorter.length && shorter[i] === longer[i]) i += 1;
  if (shorter.slice(i) !== longer.slice(i + 1)) return null;
  return dl < 0 ? 'deletion' : 'insertion';
}

function hasDoubledLetterAtExtra(typo: string, target: string): boolean {
  for (let i = 1; i < typo.length; i += 1) if (typo[i] === typo[i - 1] && typo.slice(0, i) + typo.slice(i + 1) === target) return true;
  return false;
}

const MIN_LENGTH = 5;
const MIN_TARGET_COUNT = 2;
const VOCAB_ENTRIES = Object.entries(ROUTING_VOCABULARY);

/** The unique vocabulary word a lowercase token is one safe edit from, or null. Substitutions are only trusted on long words. */
export function correctToken(token: string): string | null {
  if (token.length < MIN_LENGTH || token in ROUTING_VOCABULARY || DOMAIN_ALLOWLIST.has(token)) return null;
  const targets = new Set<string>();
  for (const [word, count] of VOCAB_ENTRIES) {
    if (count < MIN_TARGET_COUNT || word[0] !== token[0] || Math.abs(word.length - token.length) > 1) continue;
    const kind = oneEditKind(token, word);
    if (!kind) continue;
    // Only edits that are typing slips: a swapped pair, a missing letter, or a doubled letter. Substitutions and other extra letters are real words ("insured"/"insurer",
    // "serviced"/"service", plurals) and are never corrected.
    if (kind === 'substitution') continue;
    if (kind === 'insertion' && !hasDoubledLetterAtExtra(token, word)) continue;
    // A missing letter is only trusted on words of 7+ letters: shorter words are usually real words ("plans"/"plants").
    if (kind === 'deletion' && token.length < 7) continue;
    if (kind === 'deletion' && /s$/.test(word) !== /s$/.test(token)) continue;
    targets.add(word);
  }
  return targets.size === 1 ? [...targets][0] : null;
}

/** Spans that must never be edited: tokens touching digits, @, /, _, -, ., or a capitalised word that is not sentence-initial (names, addresses). */
export function correctSpelling(message: string): string {
  let first = true;
  return message.replace(/(?<![\w@./_-])([A-Za-z]+)(?![\w@./_-])/g, (match, word: string, offset: number) => {
    const initial = first && message.slice(0, offset).trim() === ''; first = false;
    if (word[0] !== word[0].toLowerCase() && !initial && word !== word.toUpperCase()) return match;
    if (word === word.toUpperCase() && word.length > 1) return match;
    const fixed = correctToken(word.toLowerCase());
    if (!fixed) return match;
    return word[0] !== word[0].toLowerCase() ? fixed[0].toUpperCase() + fixed.slice(1) : fixed;
  });
}

/**
 * The text routing reads. Never throws; falls back to the raw message. FR-NRM-1: pass-1 identifier protection (FR-PRV-1) runs on the RAW message first, so the misspelling list, framing removal and spelling correction can only
 * touch unprotected text: a contractor, insurer, lender or household member's name, an email, phone, address or typed identifier is never "corrected" into a vocabulary word. The protected spans are restored, so the routing
 * text is otherwise exactly what was typed. `knownNames` are the property's own names (privacy/knownNames.ts), loaded after the property is authorised.
 */
export function normalizeForRouting(rawMessage: string, knownNames: ReadonlyArray<KnownName> = []): string {
  try {
    const { masked, restore } = maskProtectedSpans(rawMessage, knownNames);
    return restore(correctSpelling(stripFraming(correctKnownMisspellings(masked))));
  } catch { return rawMessage; }
}
