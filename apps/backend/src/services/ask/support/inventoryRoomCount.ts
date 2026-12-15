// "How many inventory items are in the kitchen?" One definition for the data-point handler that answers it and the grounded check that delivers it
// (browser run 2026-12-15, RI-08: the handler's own template was not one the query planner knows, so every correct count was withheld).
export const INVENTORY_ROOM_COUNT_TEMPLATE = 'inventory-room-count';
export const INVENTORY_ROOM_COUNT_QUESTION = /\bhow many\b.{0,45}\b(?:inventory items?|appliances?|items?)\b.{0,25}\b(?:in|inside)\b.{0,20}\b(kitchen|bedroom|bathroom|garage|basement|attic|office|laundry|pantry|living room|dining room)\b/i;

/** The room a room-count question names, lower case, or null when the question is not one. */
export function roomNamedByCountQuestion(question: string): string | null {
  return question.match(INVENTORY_ROOM_COUNT_QUESTION)?.[1]?.toLowerCase() ?? null;
}
