// The one definition of "show me my rooms" (review 2026-12-16). The router sends a matching question to PROPERTY_SUMMARY and the
// Property Summary handler answers it with the focused room map; both read this module so they can never disagree again ("What rooms do
// I have?" was routed here but answered with the generic home summary because the handler kept its own, narrower pattern).
// Leaf module: no imports.

/** Questions the router claims for the room collection. Exclusions (counts, empty rooms) are applied by the router before it routes. */
export const ROOM_SUMMARY_PATTERN = /\b(?:show|list|view|see|review)\b.{0,30}\b(?:my|our|the|this)?\s*rooms?\b|\b(?:what|which)\s+rooms?\s+(?:do\s+(?:i|we)\s+have|are\s+(?:in|recorded\s+(?:in|for))\s+(?:my|our|this|the)\s+(?:home|house|property))\b|\bhow many rooms?\b.{0,35}\b(?:my|our|the|this)?\s*(?:home|house|property)?\b/i;

// Wording that reaches the handler without the router's rule: the home record index's own "Show me my home by room." direction and
// other declared follow-ups.
const ROOM_SUMMARY_FOLLOW_UP_PATTERN = /\b(?:show|list|view|see|review)\b.{0,35}\b(?:my|our|the|this)?\s*(?:home|house|property)?\b.{0,20}\brooms?\b|\b(?:home|house|property)\b.{0,20}\bby room\b/i;

/** True when the Property Summary answer should be the focused room map. A superset of what the router routes as a room question. */
export function isRoomSummaryRequest(message: string): boolean {
  return ROOM_SUMMARY_PATTERN.test(message) || ROOM_SUMMARY_FOLLOW_UP_PATTERN.test(message);
}
