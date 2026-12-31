// "Fill in the missing structure details": which area of the home record a message asks to fill in. The router and the form's handler
// both read this, so what is routed can always be opened. Leaf module: no imports.
const AREAS = {
  CORE: '(?:core|basic)(?: property)?', LOCATION: 'location', STRUCTURE: '(?:structure|structural)', EXTERIOR: 'exterior',
  RESPONSIBILITY: '(?:maintenance )?responsibilit(?:y|ies)', SYSTEMS: '(?:home )?systems?', SAFETY: '(?:home )?safety',
} as const;
export type AreaIntentScope = keyof typeof AREAS;

const ASKS = '^\\s*(?:please\\s+)?(?:fill in|fill out|complete|add|answer|finish)\\s+(?:the |my |our )?missing\\s+';
const REST = '\\s+(?:details|information|info|questions)(?:\\s+(?:for|about|on|in|to)\\s+(?:my|our|the|this)\\s+(?:home|house|property)(?:\\s+(?:record|profile))?)?\\s*[.!]?\\s*$';
const PATTERNS = (Object.keys(AREAS) as AreaIntentScope[]).map((scope) => ({ scope, pattern: new RegExp(`${ASKS}${AREAS[scope]}${REST}`, 'i') }));

export function areaFillScope(message: string): AreaIntentScope | null {
  return PATTERNS.find(({ pattern }) => pattern.test(message))?.scope ?? null;
}
