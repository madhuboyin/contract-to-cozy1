// What FEMA's flood map shows at a street address, as a suggestion for the homeowner to answer from. Never saved by itself.
// Property.latitude/longitude is the middle of the ZIP code, which is too rough for this, so the address is located first
// (Census geocoder; both services are free and need no key).
import { logger } from '../../lib/logger';
import { TtlCache } from './ttlCache';

const CENSUS_URL = 'https://geocoding.geo.census.gov/geocoder/locations/address';
const FEMA_URL = 'https://msc.fema.gov/arcgis/rest/services/NFHL_Print/NFHLQuery/MapServer/28/query';
/** Census places a house by its number along the street, so it can be a few houses off: everything this close counts. */
const NEAR_METERS = 60;
const REQUEST_TIMEOUT_MS = 8_000;
/** How long a form waits. A slower answer is kept for the next time it opens. */
export const FLOOD_WAIT_MS = 3_000;

/** HIGH_RISK: all of it is. EDGE: part of it is. NOT_HIGH_RISK: mapped, and none of it is. */
export type AddressFlood = { finding: 'HIGH_RISK' | 'EDGE' | 'NOT_HIGH_RISK'; zone: string | null };
export type StreetAddress = { address?: string | null; city?: string | null; state?: string | null; zipCode?: string | null };

const cache = new TtlCache<{ flood: AddressFlood | null }>(30 * 24 * 60 * 60 * 1000);

async function getJson(url: URL): Promise<any> {
  const response = await fetch(url.toString(), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), redirect: 'error' });
  if (!response.ok) throw new Error(`${url.hostname} returned ${response.status}`);
  return response.json();
}

async function locate(place: { street: string; city: string; state: string; zip: string }): Promise<{ x: number; y: number } | null> {
  const url = new URL(CENSUS_URL);
  Object.entries({ ...place, benchmark: 'Public_AR_Current', format: 'json' }).forEach(([key, value]) => url.searchParams.set(key, value));
  const matches = (await getJson(url))?.result?.addressMatches;
  // Two candidates, or one in another ZIP code, may be someone else's house.
  if (!Array.isArray(matches) || matches.length !== 1 || matches[0]?.addressComponents?.zip !== place.zip) return null;
  const { x, y } = matches[0].coordinates ?? {};
  return typeof x === 'number' && typeof y === 'number' ? { x, y } : null;
}

export function readFloodZones(zones: Array<{ FLD_ZONE?: string | null; SFHA_TF?: string | null }>): AddressFlood | null {
  const high = zones.filter((zone) => zone.SFHA_TF === 'T');
  if (high.length) {
    const names = new Set(high.map((zone) => zone.FLD_ZONE));
    return { finding: high.length === zones.length ? 'HIGH_RISK' : 'EDGE', zone: names.size === 1 ? high[0].FLD_ZONE ?? null : null };
  }
  // Unmapped, undetermined (D) and open water say nothing about this home.
  return zones.length && zones.every((zone) => zone.FLD_ZONE === 'X') ? { finding: 'NOT_HIGH_RISK', zone: 'X' } : null;
}

async function lookUp(place: { street: string; city: string; state: string; zip: string }): Promise<AddressFlood | null> {
  const point = await locate(place);
  if (!point) return null;
  const url = new URL(FEMA_URL);
  Object.entries({
    geometry: `${point.x},${point.y}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    distance: String(NEAR_METERS), units: 'esriSRUnit_Meter', outFields: 'FLD_ZONE,SFHA_TF', returnGeometry: 'false', f: 'json',
  }).forEach(([key, value]) => url.searchParams.set(key, value));
  const data = await getJson(url);
  // An ArcGIS error arrives as a 200.
  if (!Array.isArray(data?.features)) throw new Error('FEMA returned no feature list');
  return readFloodZones(data.features.map((feature: any) => feature?.attributes ?? {}));
}

/** Null when it isn't known, for any reason: no match, not mapped, a service that is down or slow. Never throws. */
export async function floodAtAddress(property: StreetAddress | null, waitMs = FLOOD_WAIT_MS): Promise<AddressFlood | null> {
  const [street, city, state, zip] = [property?.address, property?.city, property?.state, property?.zipCode?.slice(0, 5)].map((part) => part?.trim() ?? '');
  if (!street || !city || !state || !/^\d{5}$/.test(zip)) return null;
  const key = [street, city, state, zip].join('|').toLowerCase();
  const known = cache.get(key);
  if (known) return known.flood;
  const answer = lookUp({ street, city, state, zip }).then((flood) => { cache.set(key, { flood }); return flood; }, (error) => {
    // Not remembered, so the next form tries again. The address stays out of the log.
    logger.warn({ reason: error instanceof Error ? error.message : 'unknown' }, '[ADDRESS_FLOOD] lookup failed');
    return null;
  });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/** The note under "Flood zone". It suggests; the homeowner answers. */
export function floodNote(flood: AddressFlood | null): string | null {
  if (!flood) return null;
  if (flood.finding === 'HIGH_RISK') return `FEMA’s flood map shows this address in a high-risk flood zone${flood.zone ? ` (${flood.zone})` : ''}, so this is likely Yes.`;
  if (flood.finding === 'EDGE') return 'FEMA’s flood map shows the edge of a high-risk flood zone at or near this address. Check the map at msc.fema.gov before you answer.';
  return 'FEMA’s flood map doesn’t show a high-risk flood zone at this address, so this is likely No. Floods can still happen outside one.';
}
