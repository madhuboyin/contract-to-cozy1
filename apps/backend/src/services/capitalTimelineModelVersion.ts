/**
 * Version of the capital-timeline model (how inventory maps to timeline categories, lifespans, costs). A saved analysis
 * stamped with an older version is stale even when the home's facts have not changed: the batch 1 water-heater mapping
 * fix (browser run 2026-12-13) never reached prod answers because the saved pre-fix analysis still matched the home's
 * context version. Bump this whenever runTimeline would produce different items from the same home record.
 */
export const CAPITAL_TIMELINE_MODEL_VERSION = '2026-12-13.1';
