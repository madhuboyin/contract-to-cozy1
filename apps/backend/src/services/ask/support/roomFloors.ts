// A floor is stored as a whole number of storeys from the ground floor: 0 is the ground floor, -1 the basement (see roomCreateSeed, which reads "second
// floor" as 1). People are shown its name, never the number.
export const ROOM_FLOOR_MIN = -5;
export const ROOM_FLOOR_MAX = 50;

const ORDINALS = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
const ordinal = (n: number): string => ORDINALS[n] ?? `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

export function roomFloorName(level: number): string {
  if (level === 0) return 'Ground floor (first floor)';
  if (level === -1) return 'Basement';
  return level < 0 ? `${-level} levels below ground` : `${ordinal(level + 1)} floor`;
}

/** The floors most homes have come first; the levels under a basement are last. */
export const ROOM_FLOOR_OPTIONS: ReadonlyArray<{ label: string; value: string }> = [
  ...Array.from({ length: ROOM_FLOOR_MAX + 2 }, (_, i) => i - 1), ...Array.from({ length: -1 - ROOM_FLOOR_MIN }, (_, i) => -2 - i),
].map((level) => ({ label: roomFloorName(level), value: String(level) }));
