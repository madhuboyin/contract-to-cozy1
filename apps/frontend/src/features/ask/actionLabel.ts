// BICC-ANS-009: actionEffectDisclosure.ts appends " · <effect>" to action labels so
// generic renderers never omit effect disclosures. Dense list renderers can split the
// primary label from its effect to keep row buttons crisp on one line while preserving
// the full disclosure in accessible text, tooltips, and a single table-level legend.
const EFFECT_MARKER = ' · ';
const KNOWN_ACTION_EFFECT = /^(?:reads current records|starts review; no record change yet|adds a conversation file; no home-record change|selects a target; no record change|opens a view; no record change|(?:creates|updates|removes) a home record after confirmation|effect disclosed during review)$/i;

export interface ParsedActionLabel {
  text: string;
  effect: string | null;
}

export function splitActionEffect(label: string): ParsedActionLabel {
  const index = label.lastIndexOf(EFFECT_MARKER);
  if (index <= 0) return { text: label, effect: null };
  const text = label.slice(0, index).trim();
  const effect = label.slice(index + EFFECT_MARKER.length).trim();
  if (!text || !KNOWN_ACTION_EFFECT.test(effect)) return { text: label, effect: null };
  return { text, effect };
}

export function collectActionEffects(labels: Iterable<string>): Array<{ text: string; effect: string }> {
  const seen = new Map<string, string>();
  for (const raw of labels) {
    const { text, effect } = splitActionEffect(raw);
    if (effect && !seen.has(text)) seen.set(text, effect);
  }
  return Array.from(seen.entries()).map(([text, effect]) => ({ text, effect }));
}
