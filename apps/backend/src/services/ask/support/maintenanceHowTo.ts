// Ask support: the written how-to for an ordinary maintenance task. PURE. The words come only from the authored general-guidance catalog; nothing is
// written here or by a model. A task gets steps only when its title is plainly one routine job the catalog describes. Anything else (a repair, a leak,
// a job for a professional, two jobs in one title, a system the entry does not cover) gets none: no steps is better than the wrong ones.
import { ASK_GENERAL_GUIDANCE_CATALOG } from '../askGeneralGuidanceCatalog';

export interface MaintenanceHowTo { steps: Array<{ label: string; body: string }>; boundary: string }

const CARE = /\b(?:clean(?:ing|ed)?|clear(?:ing)?|check(?:s|ing)?|inspect(?:ion|ing)?|test(?:s|ing)?|flush(?:ing)?|drain(?:ing)?|vacuum(?:ing)?|change|replace|monitor|insulat(?:e|ion|ing)|winteri[sz]e|disconnect|shut off)\b/i;
const NOT_ROUTINE = /\b(?:repair\w*|fix\w*|install\w*|leaking|broken|fail(?:ed|ing|ure)|damaged|burst|thaw\w*|remov(?:e|al)|schedule|book|hire|pro|professional\w*|contractor|plumber|electrician|technician|roofer|quote|tune-?up)\b/i;

const TOPICS: ReadonlyArray<{ id: string; is: RegExp; not?: RegExp }> = [
  { id: 'gutter-inspection-frequency', is: /\b(?:gutters?|downspouts?)\b/i, not: /\bguards?\b/i },
  { id: 'hvac-filter-frequency', is: /\b(?:hvac|furnace|air handler|air conditioner|a\/?c)\b.*\bfilters?\b|\bair filters?\b/i, not: /\b(?:car|vehicle|mower|generator|purifier|refrigerator|fridge|water|range|hood)\b/i },
  { id: 'smoke-co-alarm-care', is: /\b(?:smoke|carbon[ -]monoxide|co)\b.*\b(?:alarms?|detectors?)\b/i },
  { id: 'water-heater-maintenance', is: /\bwater[ -]?heater\b/i, not: /\b(?:tankless|heat pump|solar|filter|element|valve)\b/i },
  { id: 'roof-observation', is: /\broof\b(?=.*\b(?:inspect|check))|\b(?:inspect\w*|check)\b.*\broof\b/i, not: /\b(?:snow|ice|clean\w*|vents?|hatch|deck)\b/i },
  { id: 'sump-pump-check', is: /\bsump\b/i },
  { id: 'electrical-breaker-safety', is: /\bgfcis?\b(?=.*\b(?:test|check))|\b(?:test|check)\w*\b.*\bgfcis?\b/i },
  // Spring's "inspect outdoor faucets" is another job: only getting pipes ready for cold.
  { id: 'winter-pipe-freeze-prevention', is: /\b(?:hose bibs?|spigots?|outdoor faucets?|exterior faucets?)\b(?=.*\bwinter)|\b(?:drain|shut off|winteri[sz]e|insulate)\b.*\b(?:hose bibs?|spigots?|(?:outdoor|exterior) faucets?|pipes)\b|\bfrozen pipes\b|\binsulation\b.*\bpipes\b/i, not: /\b(?:sprinklers?|irrigation|pool)\b/i },
  { id: 'dryer-vent-fire-prevention', is: /\bdryer\b.*\b(?:vents?|ducts?|lint|exhaust)\b|\blint\b.*\bdryer\b/i },
  { id: 'refrigerator-coil-maintenance', is: /\b(?:refrigerator|fridge)\b.*\b(?:coils?|gaskets?|door seals?)\b/i },
];

/** "Replace" is routine for a filter or a battery, and a different job for everything else. */
const REPLACES = /\breplace\b(?!.*\b(?:filters?|batter(?:y|ies))\b)/i;

export function maintenanceHowTo(title: string | null | undefined): MaintenanceHowTo | null {
  const text = title?.trim();
  if (!text || !CARE.test(text) || NOT_ROUTINE.test(text) || REPLACES.test(text)) return null;
  const topics = TOPICS.filter((topic) => topic.is.test(text));
  if (topics.length !== 1 || topics[0].not?.test(text)) return null;
  const entry = ASK_GENERAL_GUIDANCE_CATALOG.find((candidate) => candidate.id === topics[0].id);
  if (!entry?.steps?.length || !entry.governance?.boundary) return null;
  return { steps: entry.steps.map((step) => ({ label: step.label.replace(/^\d+\.\s*/, ''), body: step.body })), boundary: entry.governance.boundary };
}
