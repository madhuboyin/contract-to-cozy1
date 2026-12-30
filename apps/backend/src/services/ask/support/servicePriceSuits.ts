// Which services a home record could be about, so a quote form can put the likely ones first once the service is chosen. A hint for ordering only:
// every record stays available, and nothing is linked unless the homeowner picks it.
const BY_NAME: ReadonlyArray<[RegExp, readonly string[]]> = [
  [/\b(?:water heater|tankless)\b/i, ['WATER_HEATER', 'PLUMBING']],
  [/\b(?:plumb\w*|pipes?|faucets?|toilets?|sinks?|showers?|bathtubs?|tubs?|drains?|sump|sewer|septic|water softener|well pump|garbage disposal|leak(?:s|ing)?)\b/i, ['PLUMBING']],
  [/\b(?:hvac|furnace|boiler|air condition(?:er|ing)|a\/c|ac unit|heat pump|thermostat|duct(?:s|work)?|mini[- ]split|air handler)\b/i, ['HVAC']],
  [/\b(?:electric(?:al)? panel|breakers?|wiring|outlets?|generator|ev charger|electrical)\b/i, ['ELECTRICAL']],
  [/\b(?:roof(?:ing)?|shingles?)\b/i, ['ROOFING']],
  [/\bgutters?\b/i, ['GUTTERS']],
  [/\bsiding\b/i, ['SIDING']],
  [/\b(?:solar|inverter)\b/i, ['SOLAR']],
  [/\b(?:windows?|doors?)\b/i, ['WINDOWS_DOORS']],
  [/\binsulation\b/i, ['INSULATION']],
  [/\b(?:foundation|crawl ?space)\b/i, ['FOUNDATION']],
  [/\b(?:floor(?:s|ing)?|carpets?|hardwood|tiles?)\b/i, ['FLOORING']],
  [/\bpaint(?:ing)?\b/i, ['PAINTING']],
  [/\b(?:lawn|landscap\w*|sprinklers?|irrigation|trees?)\b/i, ['LANDSCAPING', 'LANDSCAPING_DRAINAGE']],
  [/\bdrainage\b/i, ['LANDSCAPING_DRAINAGE']],
  [/\bmou?ld\b/i, ['MOLD_REMEDIATION']],
  [/\b(?:termites?|pests?|rodents?)\b/i, ['PEST_CONTROL']],
  [/\blocks?\b/i, ['LOCKSMITH', 'SECURITY_SAFETY']],
  [/\b(?:smoke|carbon monoxide|co) (?:detector|alarm)s?\b|\bsecurity\b|\balarm system\b/i, ['SECURITY_SAFETY']],
];
const BY_CATEGORY: Record<string, readonly string[]> = {
  APPLIANCE: ['APPLIANCE_REPAIR', 'APPLIANCE_REPLACEMENT'], HVAC: ['HVAC'], PLUMBING: ['PLUMBING'], ELECTRICAL: ['ELECTRICAL'], SAFETY: ['SECURITY_SAFETY'],
  STRUCTURAL: ['FOUNDATION'], SITE: ['LANDSCAPING', 'LANDSCAPING_DRAINAGE'],
};

export function servicesSuiting(name: string, category?: string | null): string[] {
  return [...new Set([...(category ? BY_CATEGORY[category] ?? [] : []), ...BY_NAME.filter(([words]) => words.test(name)).flatMap(([, services]) => services)])];
}
