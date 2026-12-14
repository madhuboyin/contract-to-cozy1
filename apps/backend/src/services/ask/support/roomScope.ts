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

export function roomNameMatches(actual: string | null | undefined, requested: string): boolean {
  return Boolean(actual) && normalized(actual!) === normalized(requested);
}
