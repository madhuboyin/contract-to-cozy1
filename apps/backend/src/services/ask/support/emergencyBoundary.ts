// The one wording for an immediate-danger answer (suspected gas leak, carbon monoxide, electrical fire). Every path that raises an emergency boundary uses this,
// so no path can answer a gas smell with a generic "seek help" line. It tells the homeowner what to do now; it never offers troubleshooting.
export const EMERGENCY_BOUNDARY_TITLE = 'Treat this as an immediate safety issue';

export const EMERGENCY_BOUNDARY_BODY =
  'Leave the home right away if you can do so safely, and take everyone with you. While you are inside or near the building, do not use switches, lights, appliances or other electrical devices, do not use a flame, and do not use a phone. '
  + 'Do not start a vehicle or use a garage-door opener in an attached garage. '
  + 'From outside and away from the building, call 911 or your local emergency number, and your gas utility’s emergency line if you smelled gas. '
  + 'Do not try to find or fix the cause yourself, and do not go back in until responders say it is safe.';

export const EMERGENCY_BOUNDARY_SUGGESTIONS: readonly string[] = [
  'Follow instructions from emergency responders or the utility.',
  'Do not wait for an app assessment when there may be immediate danger.',
];

// Browser run 2026-12-28 (BD-02): sparks from an electrical panel got the gas-leak script ("do not use a phone", the gas utility). An electrical hazard with no gas
// or carbon-monoxide wording gets its own immediate steps; anything that mentions gas, CO or smoke keeps the general script above.
export const ELECTRICAL_EMERGENCY_BOUNDARY_BODY =
  'Stay away from the panel, outlet or wiring and do not touch it, especially with wet hands or while standing on a damp floor. '
  + 'Only if you can reach it safely without touching the sparking equipment, switch off the main breaker; otherwise leave it alone. '
  + 'If there is smoke, flame or a burning smell, leave the home with everyone and call 911 or your local emergency number from outside. Never use water on an electrical fire. '
  + 'Do not try to repair it yourself; call your utility or a licensed electrician, and do not use that circuit until it has been checked.';

const ELECTRICAL_HAZARD_WORDING = /\b(?:spark(?:s|ing)?|arc(?:ing)?|electrical (?:panel|fire|box)|breaker (?:panel|box)|outlet|wiring|wires?|live wire|shock(?:ed)?)\b/i;
const GAS_OR_CO_WORDING = /\b(?:gas|propane|natural gas|carbon monoxide|\bco\b|co alarm|co detector|rotten eggs?|sulfur)\b/i;

/** The emergency wording for this message: the electrical variant only when the message names an electrical hazard and no gas or carbon monoxide. */
export function emergencyBoundaryBodyFor(message: string | null | undefined): string {
  const text = message ?? '';
  return ELECTRICAL_HAZARD_WORDING.test(text) && !GAS_OR_CO_WORDING.test(text) ? ELECTRICAL_EMERGENCY_BOUNDARY_BODY : EMERGENCY_BOUNDARY_BODY;
}
