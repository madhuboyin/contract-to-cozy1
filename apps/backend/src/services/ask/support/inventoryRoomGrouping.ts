// Ask handler support: room-by-room inventory. "Give me the item details in each room" is the same inventory answer as any other, grouped by
// the room each item is recorded in. Pure and dependency-free so the router (which decides the question is a room-by-room one) and the inventory
// handler (which groups the rows) share one definition of it.

/** "in each room", "every room", "room by room", "by room", or "what rooms do I have and what is in each one". */
export const EACH_ROOM_PATTERN = /\b(?:in|for|of)\s+(?:each|every|all)\s+(?:of\s+)?(?:the\s+|my\s+|our\s+)?rooms?\b|\b(?:each|every)\s+room\b|\broom[- ]by[- ]room\b|\b(?:by|per)\s+room\b|\bwhat rooms?\b.{0,25}\b(?:do (?:i|we) have|are there)\b.{0,40}\b(?:in (?:each|every)|items?|appliances?)\b/i;

export const NO_ROOM_TITLE = 'No room assigned';
/** RI-03 (browser re-run 2026-12-15): a home system with no room (furnace, water heater, roof, panel) serves the whole home; it is not a room item that lacks a room. */
export const WHOLE_HOME_TITLE = 'Whole home';
export const WHOLE_HOME_CATEGORIES: ReadonlySet<string> = new Set(['HVAC', 'PLUMBING', 'ELECTRICAL', 'ROOF_EXTERIOR', 'STRUCTURAL', 'EXTERIOR', 'SITE', 'SAFETY']);

export interface RoomGroup<Row> { id: string; title: string; count: number; items: Row[] }

/** Groups rows by room name: rooms alphabetical, then whole-home systems, then items with no room. */
export function groupRowsByRoom<Row extends { id: string }>(rows: readonly Row[], roomOf: (row: Row) => string | null | undefined, servesWholeHome: (row: Row) => boolean = () => false): RoomGroup<Row>[] {
  const groups = new Map<string, Row[]>();
  const rank = (title: string): number => (title === NO_ROOM_TITLE ? 2 : title === WHOLE_HOME_TITLE ? 1 : 0);
  for (const row of rows) {
    const room = roomOf(row)?.trim() || (servesWholeHome(row) ? WHOLE_HOME_TITLE : NO_ROOM_TITLE);
    groups.set(room, [...(groups.get(room) ?? []), row]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right))
    .map(([title, items]) => ({ id: `room-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'unassigned'}`, title, count: items.length, items }));
}
