// BICC-1D.n (WARRANTY_UPDATE write family): typed text for "edit a warranty", shared by the routing rule and the handler (pure text, no imports). A typed request only ever opens the Edit warranty form for the warranty it names;
// what the request states ("... expiry date to 2027-05-01", "... cost to $450", "... starts on 2026-01-01, not 2025-01-01") pre-fills that field of the form, and the change is saved only after the person submits the form and
// confirms the review card. Nothing is seeded unless it parses cleanly, and category and coverage details are never seeded from free text.

// "Edit the Sears warranty", "Please update my Sears warranty", "Update the warranty for the water heater": an edit verb, the warranty (with up to three words of its own name), and not a claim or a reminder.
export const WARRANTY_EDIT_NAMED_REQUEST = /^\s*(?:please\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?|i\s+(?:need|want|have)\s+to\s+)?(?:edit|update|change|correct|fix|modify)\s+(?:(?:this|the|my|our|a)\s+)?(?:(?!to\b)[a-z0-9&'.-]+\s+){0,3}warrant(?:y|ies)\b(?!\s+(?:claims?|reminders?|alerts?|notifications?|deadlines?|expir\w*\s+alerts?))/i;
// "The expiration date on my HVAC warranty is wrong", "The State Farm warranty starts on 2026-01-01, not 2025-01-01".
export const WARRANTY_FIELD_WRONG_REQUEST = new RegExp(
  '\\b(?:expir\\w*|start\\w*|provider|policy(?:\\s+number)?|cost|price|premium|coverage(?:\\s+\\w+)?)\\b.{0,40}\\bwarrant(?:y|ies)\\b.{0,40}\\b(?:is|are|was)\\s+(?:wrong|incorrect|off)\\b'
  + '|\\bwarrant(?:y|ies)\\b.{0,30}\\b(?:starts?|expires?|expired|begins?)\\s+(?:on|in)\\s+.{3,30}?,?\\s+not\\s+',
  'i',
);

export type WarrantySeedValues = Partial<Record<'providerName' | 'policyNumber' | 'startDate' | 'expiryDate' | 'cost', string>>;
export type WarrantyUpdateRequest = { subject: string; values: WarrantySeedValues };

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DATE_TOKEN = /\b(\d{4}-\d{2}-\d{2})\b|\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b|\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/;

/** An ISO day for a date the way a person types it (2027-05-01, 5/1/2027, May 1, 2027), or null when it is not a real calendar date. */
export function isoDayFromText(text: string): string | null {
  const m = text.match(DATE_TOKEN);
  if (!m) return null;
  let y: number; let mo: number; let d: number;
  if (m[1]) { [y, mo, d] = m[1].split('-').map(Number); }
  else if (m[2]) { mo = Number(m[2]); d = Number(m[3]); y = Number(m[4]); }
  else {
    const index = MONTHS.findIndex((name) => name === m[5].toLowerCase() || (m[5].length === 3 && name.startsWith(m[5].toLowerCase())) || (m[5].length > 3 && name.startsWith(m[5].toLowerCase())));
    if (index < 0) return null;
    mo = index + 1; d = Number(m[6]); y = Number(m[7]);
  }
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

const POLITE_TAIL = /[\s,.!?;:]*(?:(?:please|pls|thanks|thank\s+you|thx)\b[\s,.!?;:]*)*$/i;

/** The part of a typed warranty edit that says WHICH warranty, and the field values it states. */
export function warrantyUpdateRequestFromMessage(message: string): WarrantyUpdateRequest {
  const text = message.replace(POLITE_TAIL, '').trim();
  const values: WarrantySeedValues = {};
  const lastTo = text.match(/^(.*)\bto\s+(?:be\s+)?(.+?)\s*$/is);
  const correction = text.match(/^(.*?\bwarrant(?:y|ies)\b.*?)\b(starts?|begins?|expires?|expired)\s+(?:on|in)\s+(.+?),?\s+not\s+/i);
  if (correction) {
    const day = isoDayFromText(correction[3]);
    if (day) values[/^expir/i.test(correction[2]) ? 'expiryDate' : 'startDate'] = day;
    return { subject: correction[1].trim(), values };
  }
  if (!lastTo || !lastTo[1].trim()) return { subject: text, values };
  const subject = lastTo[1].trim(); const stated = lastTo[2].replace(/^["“']|["”']$/g, '').trim();
  if (/\b(?:expir\w*|end\s+date|end)\b/i.test(subject)) { const day = isoDayFromText(stated); if (day) values.expiryDate = day; }
  else if (/\b(?:start|begin\w*|effective)\b/i.test(subject)) { const day = isoDayFromText(stated); if (day) values.startDate = day; }
  else if (/\b(?:cost|price|premium)\b/i.test(subject)) {
    const money = stated.match(/^\$?\s*(\d{1,3}(?:,\d{3})+|\d{1,8})(\.\d{1,2})?$/);
    if (money) values.cost = Number(`${money[1].replace(/,/g, '')}${money[2] ?? ''}`).toFixed(2);
  } else if (/\bpolicy(?:\s+number)?\b/i.test(subject)) { if (/^[A-Za-z0-9][A-Za-z0-9-]{2,39}$/.test(stated)) values.policyNumber = stated; }
  else if (/\bprovider\b/i.test(subject)) { if (stated.length >= 2 && stated.length <= 120 && !/[\n]/.test(stated)) values.providerName = stated; }
  return { subject, values };
}
