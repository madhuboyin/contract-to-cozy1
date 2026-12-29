/**
 * Telemetry redaction (plan Phase 1 step 3, Observability). Everything leaving the device passes through
 * redact(): tokens, emails, URLs, IDs that point at homes or people, money, addresses, prompts and file
 * contents are removed. Only allowlisted keys keep their values, and those values are scrubbed too.
 */
const ALLOWED_KEYS = new Set([
  'event', 'platform', 'osVersion', 'build', 'appVersion', 'correlationId', 'code', 'status', 'durationMs',
  'blockType', 'pendingKind', 'actionKind', 'count', 'reason', 'outcome', 'route', 'stage',
]);

const PATTERNS: Array<[RegExp, string]> = [
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, '[token]'],                  // JWTs
  [/\bBearer\s+\S+/gi, 'Bearer [token]'],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]'],
  [/\b(?:https?|file|content|ph|assets-library):\/\/\S+/gi, '[url]'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]'],
  [/\bc[a-z0-9]{24,}\b/g, '[id]'],                                  // cuid
  [/[$€£]\s?\d[\d,]*(?:\.\d+)?/g, '[amount]'],
  [/\b\d{1,6}\s+[A-Za-z0-9.' -]{2,40}\s(?:st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|ct|court|way|pl|place)\b\.?/gi, '[address]'],
  [/\b\d{5}(?:-\d{4})?\b/g, '[zip]'],
  [/\b\d{7,}\b/g, '[number]'],
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function scrub(value: string): string {
  let out = value;
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out.length > 200 ? out.slice(0, 200) + '…' : out;
}

export type TelemetryValue = string | number | boolean | null;

export function redact(fields: Record<string, unknown>): Record<string, TelemetryValue> {
  const out: Record<string, TelemetryValue> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!ALLOWED_KEYS.has(key)) continue;
    if (key === 'correlationId') {
      // Kept only in its own random-UUID shape; anything else is dropped.
      if (typeof value === 'string' && UUID.test(value)) out[key] = value.toLowerCase();
      continue;
    }
    if (typeof value === 'number' || typeof value === 'boolean' || value === null) out[key] = value;
    else if (typeof value === 'string') out[key] = scrub(value);
  }
  return out;
}
