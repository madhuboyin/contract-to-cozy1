const COMMON_ROOM_NAMES = [
  'living room', 'dining room', 'laundry room', 'family room', 'bedroom', 'bathroom',
  'kitchen', 'garage', 'basement', 'attic', 'office', 'pantry', 'closet', 'foyer',
  'entry', 'hallway', 'hall', 'nursery', 'porch', 'deck',
] as const;

const normalized = (value: string): string => value.toLowerCase()
  .replace(/\bcellar\b/g, 'basement')
  .replace(/\bbed\s+room\b/g, 'bedroom')
  .replace(/\bbath\s+room\b/g, 'bathroom')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

/** A room explicitly named in a question. Recorded names win; common room words also preserve an empty, honest scope. */
export function requestedRoomName(message: string, recordedNames: readonly (string | null | undefined)[]): string | null {
  const text = ` ${normalized(message)} `;
  const recorded = [...new Set(recordedNames.filter((name): name is string => Boolean(name?.trim())))]
    .sort((a, b) => b.length - a.length);
  for (const name of recorded) if (text.includes(` ${normalized(name)} `)) return name;
  for (const name of COMMON_ROOM_NAMES) if (text.includes(` ${name} `)) return name;
  return null;
}

/** The words of a room name or phrase, normalized the same way room names are matched ("cellar" reads as "basement"). */
export function roomScopeWords(value: string): string[] {
  return normalized(value).split(' ').filter(Boolean);
}

/**
 * The room phrase after "in"/"inside" at the end of a question ("everything in the guest bedroom" → "guest bedroom"), when it ends with the given room word.
 * Used when the home has no room of that name, so the answer can say which room is not recorded instead of a bare room word.
 */
export function statedRoomPhrase(message: string, roomWord: string): string | null {
  const phrase = message.match(/\b(?:in|inside)\s+(?:the\s+|my\s+|our\s+)?([a-z][a-z' ]{1,40}?)\s*[?.!]*\s*$/i)?.[1]?.trim().toLowerCase() ?? null;
  if (!phrase || !normalized(phrase).endsWith(normalized(roomWord)) || phrase.split(/\s+/).length > 3) return null;
  // Use the canonical homeowner-facing room word for an exact synonym. Otherwise
  // "What's in the cellar?" offers to create a separate Cellar even though every
  // other room surface treats cellar as Basement.
  return normalized(phrase) === 'basement' ? 'basement' : phrase;
}

export function roomNameMatches(actual: string | null | undefined, requested: string): boolean {
  return Boolean(actual) && normalized(actual!) === normalized(requested);
}
