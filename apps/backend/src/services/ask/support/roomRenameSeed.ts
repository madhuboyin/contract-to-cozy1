// BICC-1D.n (ROOM_RENAME write family): typed text for "rename a room", shared by the routing rule and the handler (pure text, no imports). Two things live here:
//  1. a closed grammar for renaming a room by a common room noun when the request does not say the word "room" ("Rename the Garage to Workshop", "Rename my master bedroom to Primary Bedroom"). A custom room
//     name is only reachable when the request says "room" ("Rename the room called Sunroom ..."): the rule never guesses that an arbitrary noun is a room, so "Rename the dishwasher to Bosch" is not a room request;
//  2. the new name a request states, and the part of the request that says WHICH room, so a new name that contains another room's name ("Rename the Bedroom to Primary Bedroom") cannot make the match ambiguous.
// A typed request only ever proposes a rename: the review card pre-fills the stated name, and the room changes after the card is confirmed.

const ROOM_NOUN = '(?:kitchen|garage|bedroom|bathroom|basement|attic|office|den|laundry|pantry|nursery|study|playroom|sunroom|mudroom|foyer|loft|studio|gym|library|hallway|closet)';
// "rename" / "change the name of", then the room noun (up to two words of its own name before it), and the request ends or goes on with "to": "Rename the kitchen faucet to X" does not match.
export const ROOM_NOUN_RENAME_REQUEST = new RegExp(
  `^\\s*(?:please\\s+)?(?:(?:can|could|would)\\s+you\\s+(?:please\\s+)?)?(?:rename|(?:change|update|fix|correct|edit)\\s+the\\s+name\\s+of)\\s+(?:(?:the|my|our)\\s+)?(?:(?!to\\b|as\\b|into\\b)[a-z]+\\s+){0,2}${ROOM_NOUN}(?=\\s+(?:to|as|into)\\b|[\\s.!?,]*$)`,
  'i',
);

// "The name of the Garage room is wrong, fix it": the name is called out as wrong, which is a rename request even though it says no verb for it.
export const ROOM_NAME_WRONG_REQUEST = new RegExp(`\\bname\\s+of\\s+(?:(?:the|my|our)\\s+)?(?:(?!is\\b)[a-z]+\\s+){0,2}(?:room|${ROOM_NOUN.slice(3, -1)})\\s+(?:is|looks|seems)\\s+(?:wrong|incorrect|off|misspelled)\\b`, 'i');

const POLITE_TAIL = /[\s,.!?;:]*(?:(?:please|pls|thanks|thank\s+you|thx)\b[\s,.!?;:]*)*$/i;

export type RoomRenameRequest = { subject: string; newName: string | null };

const hasUpper = (value: string): boolean => /[A-Z]/.test(value);
const titleCase = (value: string): string => value.replace(/\b([a-z])([a-z']*)/g, (_m, first: string, rest: string) => first.toUpperCase() + rest);

/** The part of a typed rename that says which room, and the new name it states (null when none). Names typed all lowercase are written the way rooms are named in the record ("office" -> "Office"). */
export function roomRenameRequestFromMessage(message: string): RoomRenameRequest {
  // Browser run 2026-12-28 (RI-36.2): a typed reply to "What different name would you like?" arrives as "<original>\nClarification: <reply>". The reply is
  // the new name; the original request still says which room. Before, the reply was glued onto the old name ("kitchen. Clarification: Kitchen").
  // Only a request that already stated a new name was asked for a different one; a reply to "Which room?" stays in the message as the room's name.
  const reply = message.match(/\nClarification:\s*(.+)$/s);
  const original = reply ? roomRenameRequestFromMessage(message.slice(0, reply.index)) : null;
  if (reply && original?.newName) {
    const answer = roomRenameRequestFromMessage(`Rename it to ${reply[1].trim()}`).newName;
    return { subject: original.subject, newName: answer ?? original.newName };
  }
  if (reply && original) return original;
  const text = message.replace(POLITE_TAIL, '').trim();
  const callMatch = text.match(/^call\s+((?:(?:the|my|our)\s+)?(?:spare\s+)?(?:bedroom|bathroom|kitchen|garage|basement|attic|office|den|laundry|pantry|nursery|study|playroom|sunroom|mudroom|foyer|loft|studio|gym|library|hallway|closet))\s+([a-z][a-z' -]{0,79}?)\s+from now on$/i);
  if (callMatch) {
    const name = callMatch[2].trim();
    return { subject: callMatch[1].trim(), newName: hasUpper(name) ? name : titleCase(name) };
  }
  // The LAST " to ": a room name never contains it in practice, and the new name follows it.
  const match = text.match(/^(.*)\bto\s+(?:be\s+|read\s+)?["“']?(.+?)["”']?\s*$/is);
  if (!match || !match[1].trim()) return { subject: text, newName: null };
  let name = match[2].replace(/\s+/g, ' ').trim().replace(/^the\s+/i, '').replace(/[.!?,;:]+$/, '').trim();
  // "... to the Den instead" and similar trailing filler.
  name = name.replace(/\s+(?:instead|now|please)$/i, '').trim();
  if (!name || name.length > 80) return { subject: match[1].trim(), newName: null };
  return { subject: match[1].trim(), newName: hasUpper(name) ? name : titleCase(name) };
}
