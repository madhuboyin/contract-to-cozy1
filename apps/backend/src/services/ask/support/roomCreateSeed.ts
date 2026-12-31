// BICC-1D.n (ROOM_CREATE write family): the narrow typed grammar for "add a room", and the form seed read from it. Pure text, no imports: the routing rule and the handler share it, so the
// operation is only chosen for a request the seed builder understands. A typed request only ever opens the "Add a room" form with what the person said filled in; the room is added after the form is
// submitted and the review card is confirmed. Nothing is invented: a name is seeded only when the request gives one ("called Office"), a type only when it is named, a floor only when it is stated.

export type RoomCreateSeed = { type?: string; name?: string; floorLevel?: number };

// The verb, up to two articles/adjectives that are not prepositions, then "room" as the object: "add a room", "create a new room called Den", "add a spare room", "add a basement room", "add a new bedroom".
// "add a dishwasher to the room" (the object is the dishwasher) and "add a task for the room" do not match.
const NOT_PREPOSITION = '(?!(?:to|in|for|of|on|at|from|with|about|into|inside|under|near)\\b)';
export const ROOM_CREATE_REQUEST = new RegExp(
  `^\\s*(?:please\\s+)?(?:(?:i\\s+(?:need|want|would\\s+like)\\s+to|let'?s|can\\s+you|could\\s+you|would\\s+you)\\s+(?:please\\s+)?)?(?:add|create|make|set\\s+up|record)\\s+(?:(?:a|an|another|one|my|the|new)\\s+){0,2}(?:${NOT_PREPOSITION}[a-z]+\\s+){0,2}(?:[a-z]*room|nursery)\\b(?!\\s+(?:temperature|humidity|air|inventory|item|plan|task|insight|score|condition)\\b)`,
  'i',
);

const TYPE_WORDS: Array<[RegExp, string]> = [
  [/\bliving\s*room\b|\bfamily\s*room\b|\blounge\b/i, 'LIVING_ROOM'], [/\bkitchen\b/i, 'KITCHEN'], [/\bbed\s*room\b|\bnursery\b|\bguest\s*room\b/i, 'BEDROOM'], [/\bbath\s*room\b|\bpowder\s*room\b/i, 'BATHROOM'],
  [/\bdining\b/i, 'DINING'], [/\blaundry\b/i, 'LAUNDRY'], [/\bgarage\b/i, 'GARAGE'], [/\boffice\b|\bstudy\b/i, 'OFFICE'], [/\bbasement\b/i, 'BASEMENT'],
];
const ORDINAL_FLOORS: Array<[RegExp, number]> = [
  [/\b(?:ground|main|first|1st)\s+(?:floor|level)\b/i, 0], [/\b(?:second|2nd)\s+(?:floor|level)\b|\bupstairs\b/i, 1], [/\b(?:third|3rd)\s+(?:floor|level)\b/i, 2], [/\b(?:fourth|4th)\s+(?:floor|level)\b/i, 3],
  [/\b(?:lower|basement)\s+level\b/i, -1],
];

const cleanName = (value: string): string => value.replace(/\s+/g, ' ').trim().replace(/^the\s+/i, '').replace(/[.!?,;:]+$/, '').trim();
const titleCase = (value: string): string => value.replace(/\b([a-z])([a-z']*)/g, (_m, first: string, rest: string) => first.toUpperCase() + rest);

/** The seed for a typed add-a-room request, or null when the message is not in the narrow grammar. An empty seed (`{}`) is a valid, explicit "add a room" that opens the blank form. */
export function roomCreateSeedFromMessage(message: string): RoomCreateSeed | null {
  const text = message.trim();
  if (!ROOM_CREATE_REQUEST.test(text)) return null;
  const seed: RoomCreateSeed = {};
  const named = text.match(/\b(?:called|named|labell?ed|titled)\s+(?:the\s+)?["“']?\s*([A-Za-z0-9][A-Za-z0-9'&\- ]{0,59}?)\s*["”']?(?=\s+(?:on|in|at|for|upstairs|downstairs|to|with|and|that|which)\b|[.!?,;]|$)/i)
    ?? text.match(/\brooms?\s*[:\-]\s*["“']?\s*([A-Za-z0-9][A-Za-z0-9'&\- ]{0,59}?)\s*["”']?(?=\s+(?:on|in|at|for|upstairs|downstairs)\b|[.!?,;]|$)/i);
  const name = named ? cleanName(named[1]) : '';
  if (name && name.length <= 80) seed.name = titleCase(name);
  // The type is read from what precedes the name ("add a living room called Den"), then from the stated name ("called Office"); with no name, from the whole request ("add a basement room").
  const beforeName = named && named.index !== undefined ? text.slice(0, named.index) : text;
  for (const source of [beforeName, seed.name ?? '']) {
    const hit = TYPE_WORDS.find(([pattern]) => pattern.test(source));
    if (hit) { seed.type = hit[1]; break; }
  }
  const explicitFloor = text.match(/\b(?:floor|level)\s*(?:number\s*)?(-?\d{1,2})\b/i);
  if (explicitFloor) {
    // "Floor 2" is the second floor, one storey up; 0 and 1 are both the ground floor.
    const said = Number(explicitFloor[1]); const level = said > 0 ? said - 1 : said;
    if (Number.isInteger(level) && level >= -5 && level <= 50) seed.floorLevel = level;
  } else {
    for (const [pattern, level] of ORDINAL_FLOORS) if (pattern.test(text)) { seed.floorLevel = level; break; }
    if (seed.floorLevel === undefined && seed.type === 'BASEMENT') seed.floorLevel = -1;
  }
  return seed;
}
