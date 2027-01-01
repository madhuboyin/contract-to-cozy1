import { createHash } from 'node:crypto';
import {
  normalizeRentCastRecordAddress,
} from './addressMatcher';
import type {
  MappedPublicRecordFact,
  RentCastPropertyRecord,
  RentCastPropertyType,
  SupportedDwellingType,
  SupportedCoolingType,
  SupportedFoundationType,
  SupportedHeatingType,
  SupportedRoofType,
  SupportedSewerSystemType,
  SupportedWaterSourceType,
} from './contracts';

const DWELLING_TYPE_MAP: Readonly<Record<RentCastPropertyType, SupportedDwellingType | null>> = {
  'Single Family': 'DETACHED_SINGLE_FAMILY',
  Townhouse: 'TOWNHOUSE',
  Condo: 'CONDO_UNIT',
  Apartment: 'APARTMENT_UNIT',
  'Multi-Family': 'MULTI_FAMILY',
  Manufactured: 'MANUFACTURED_HOME',
  Land: null,
};

const LOT_SIZE_NOT_APPLICABLE = new Set<SupportedDwellingType>([
  'TOWNHOUSE',
  'CONDO_UNIT',
  'APARTMENT_UNIT',
  'MULTI_FAMILY',
]);

const PRIVATE_EXTERIOR_APPLICABLE = new Set<SupportedDwellingType>([
  'DETACHED_SINGLE_FAMILY',
  'MANUFACTURED_HOME',
]);

const SHARED_POOL_TYPES = new Set(['community', 'public', 'municipal']);

const HEATING_TYPE_MAP: Readonly<Record<string, SupportedHeatingType>> = {
  'central': 'HVAC',
  'central heating': 'HVAC',
  'forced air': 'HVAC',
  'furnace': 'FURNACE',
  'heat pump': 'HEAT_PUMP',
  'radiant': 'RADIATORS',
  'radiator': 'RADIATORS',
  'radiators': 'RADIATORS',
};

const COOLING_TYPE_MAP: Readonly<Record<string, SupportedCoolingType>> = {
  'central': 'CENTRAL_AC',
  'central air': 'CENTRAL_AC',
  'central a/c': 'CENTRAL_AC',
  'window unit': 'WINDOW_AC',
  'window units': 'WINDOW_AC',
  'window a/c': 'WINDOW_AC',
};

const ROOF_TYPE_MAP: Readonly<Record<string, SupportedRoofType>> = {
  'asphalt': 'SHINGLE',
  'asphalt shingle': 'SHINGLE',
  'asphalt shingles': 'SHINGLE',
  'composition': 'SHINGLE',
  'composition shingle': 'SHINGLE',
  'shingle': 'SHINGLE',
  'shingles': 'SHINGLE',
  'tile': 'TILE',
  'clay tile': 'TILE',
  'concrete tile': 'TILE',
  'flat': 'FLAT',
  'metal': 'METAL',
  'steel': 'METAL',
};

const FOUNDATION_TYPE_MAP: Readonly<Record<string, SupportedFoundationType>> = {
  'basement': 'BASEMENT',
  'crawl space': 'CRAWL_SPACE',
  'crawlspace': 'CRAWL_SPACE',
  'slab': 'SLAB',
  'slab on grade': 'SLAB',
  'pier and beam': 'PIER_AND_BEAM',
  'pier & beam': 'PIER_AND_BEAM',
  'raised': 'RAISED',
  'mixed': 'MIXED',
  'other': 'OTHER',
};

const WATER_SOURCE_MAP: Readonly<Record<string, SupportedWaterSourceType>> = {
  'public': 'PUBLIC',
  'municipal': 'PUBLIC',
  'city': 'PUBLIC',
  'city water': 'PUBLIC',
  'county': 'PUBLIC',
  'well': 'PRIVATE_WELL',
  'private well': 'PRIVATE_WELL',
  'shared well': 'SHARED_WELL',
};

const SEWER_SYSTEM_MAP: Readonly<Record<string, SupportedSewerSystemType>> = {
  'public': 'PUBLIC_SEWER',
  'public sewer': 'PUBLIC_SEWER',
  'municipal': 'PUBLIC_SEWER',
  'city': 'PUBLIC_SEWER',
  'sewer': 'PUBLIC_SEWER',
  'septic': 'SEPTIC',
  'septic tank': 'SEPTIC',
};

const HEATING_FUEL_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:natural\s+)?gas\b/i, 'Gas'],
  [/\belectric(?:ity)?\b/i, 'Electric'],
  [/\bpropane\b/i, 'Propane'],
  [/\boil\b/i, 'Oil'],
];

const MAX_DOLLARS_FOR_CENTS = 20_000_000; // $20M fits safely in signed 32-bit Int cents

function dollarsToCents(value: unknown, { allowZero = false }: { allowZero?: boolean } = {}): number | null {
  if (!finiteNumber(value)) return null;
  if (allowZero ? value < 0 : value <= 0) return null;
  if (value > MAX_DOLLARS_FOR_CENTS) return null;
  return Math.round(value * 100);
}

function isoDateOnly(value: unknown, currentYear: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getUTCFullYear();
  if (year < 1800 || year > currentYear + 1) return null;
  return parsed.toISOString().slice(0, 10);
}

function extractHeatingFuel(value: unknown): string | null {
  const normalized = normalizedProviderText(value);
  if (!normalized) return null;
  const matched = HEATING_FUEL_PATTERNS.filter(([pattern]) => pattern.test(normalized));
  return matched.length === 1 ? matched[0][1] : null;
}

function latestYearEntry<T extends { year?: number | null }>(
  entries: Record<string, T> | null | undefined,
  currentYear: number,
  getAmount: (entry: T) => unknown,
): { year: number; cents: number } | null {
  if (!entries || typeof entries !== 'object') return null;
  let best: { year: number; cents: number } | null = null;
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || typeof entry !== 'object') continue;
    const rawYear = finiteNumber(entry.year) ? entry.year : Number(key);
    if (!Number.isInteger(rawYear) || rawYear < 1900 || rawYear > currentYear + 1) continue;
    const cents = dollarsToCents(getAmount(entry));
    if (cents === null) continue;
    if (!best || rawYear > best.year) best = { year: rawYear, cents };
  }
  return best;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function positiveInteger(value: unknown): value is number {
  return finiteNumber(value) && Number.isInteger(value) && value > 0;
}

function nonNegativeInteger(value: unknown): value is number {
  return finiteNumber(value) && Number.isInteger(value) && value >= 0;
}

function normalizedCounty(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized || null;
}

function normalizedProviderText(value: unknown, maxLength = 100): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized && normalized.length <= maxLength ? normalized : null;
}

/**
 * RentCast strings may contain multiple values separated by `/`. Accept an
 * enum only when every component is recognized and resolves to one canonical
 * value; mixed systems remain unknown rather than being guessed.
 */
function mappedProviderEnum<T extends string>(
  value: unknown,
  mapping: Readonly<Record<string, T>>,
): T | null {
  const normalized = normalizedProviderText(value);
  if (!normalized) return null;
  const mapped = normalized
    .split('/')
    .map((part) => mapping[part.trim().toLowerCase()])
    .filter((item): item is T => Boolean(item));
  const componentCount = normalized.split('/').length;
  if (mapped.length !== componentCount || new Set(mapped).size !== 1) return null;
  return mapped[0] ?? null;
}

function privatePoolPresence(record: RentCastPropertyRecord): boolean | null {
  if (record.features?.pool === false) return false;
  if (record.features?.pool !== true) return null;
  const poolType = normalizedProviderText(record.features.poolType);
  if (!poolType) return null;
  const components = poolType.split('/').map((part) => part.trim().toLowerCase());
  return components.some((part) => SHARED_POOL_TYPES.has(part)) ? null : true;
}

/** RentCast documents state and county FIPS as separate 2- and 3-digit fields. */
export function fullCountyFips(
  stateFips: string | null | undefined,
  countyFips: string | null | undefined,
): string | null {
  const state = stateFips?.trim() ?? '';
  const county = countyFips?.trim() ?? '';
  if (!/^\d{2}$/.test(state)) return null;
  if (/^\d{3}$/.test(county)) return `${state}${county}`;
  if (/^\d{5}$/.test(county) && county.startsWith(state)) return county;
  return null;
}

export function mapRentCastPropertyRecord(
  record: RentCastPropertyRecord,
  currentYear = new Date().getUTCFullYear(),
): MappedPublicRecordFact[] {
  const facts: MappedPublicRecordFact[] = [];
  const dwellingType = typeof record.propertyType === 'string'
    && Object.prototype.hasOwnProperty.call(DWELLING_TYPE_MAP, record.propertyType)
    ? DWELLING_TYPE_MAP[record.propertyType as RentCastPropertyType]
    : null;

  if (dwellingType) {
    facts.push({
      factKey: 'core.dwellingType',
      propertyField: 'dwellingType',
      value: dwellingType,
    });
  }
  if (
    nonNegativeInteger(record.yearBuilt)
    && record.yearBuilt >= 1700
    && record.yearBuilt <= currentYear + 1
  ) {
    facts.push({ factKey: 'core.yearBuilt', propertyField: 'yearBuilt', value: record.yearBuilt });
  }
  if (positiveInteger(record.squareFootage)) {
    facts.push({
      factKey: 'core.propertySizeSqFt',
      propertyField: 'propertySize',
      value: record.squareFootage,
    });
  }
  if (nonNegativeInteger(record.bedrooms)) {
    facts.push({ factKey: 'core.bedrooms', propertyField: 'bedrooms', value: record.bedrooms });
  }
  if (finiteNumber(record.bathrooms) && record.bathrooms >= 0) {
    facts.push({ factKey: 'core.bathrooms', propertyField: 'bathrooms', value: record.bathrooms });
  }
  if (
    finiteNumber(record.lotSize)
    && record.lotSize > 0
    && (!dwellingType || !LOT_SIZE_NOT_APPLICABLE.has(dwellingType))
  ) {
    facts.push({
      factKey: 'exterior.lotSizeSqFt',
      propertyField: 'lotSizeSqFt',
      value: record.lotSize,
    });
  }

  const county = normalizedCounty(record.county);
  if (county) {
    facts.push({ factKey: 'location.county', propertyField: 'county', value: county });
  }
  const countyFips = fullCountyFips(record.stateFips, record.countyFips);
  if (countyFips) {
    facts.push({
      factKey: 'location.countyFips',
      propertyField: 'countyFips',
      value: countyFips,
    });
  }

  if (
    finiteNumber(record.latitude)
    && record.latitude >= -90
    && record.latitude <= 90
    && finiteNumber(record.longitude)
    && record.longitude >= -180
    && record.longitude <= 180
  ) {
    facts.push({
      factKey: 'location.geocoded',
      propertyField: 'coordinates',
      value: { latitude: record.latitude, longitude: record.longitude },
    });
  }

  const heatingType = mappedProviderEnum(record.features?.heatingType, HEATING_TYPE_MAP);
  if (record.features?.heating !== false && heatingType) {
    facts.push({ factKey: 'systems.heatingType', propertyField: 'heatingType', value: heatingType });
  }
  const coolingType = mappedProviderEnum(record.features?.coolingType, COOLING_TYPE_MAP);
  if (record.features?.cooling !== false && coolingType) {
    facts.push({ factKey: 'systems.coolingType', propertyField: 'coolingType', value: coolingType });
  }
  const roofType = mappedProviderEnum(record.features?.roofType, ROOF_TYPE_MAP);
  if (roofType) {
    facts.push({ factKey: 'structure.roofType', propertyField: 'roofType', value: roofType });
  }
  const foundationType = mappedProviderEnum(record.features?.foundationType, FOUNDATION_TYPE_MAP);
  if (foundationType) {
    facts.push({ factKey: 'structure.foundationType', propertyField: 'foundationType', value: foundationType });
  }
  const sidingType = normalizedProviderText(record.features?.exteriorType);
  if (sidingType) {
    facts.push({ factKey: 'structure.sidingType', propertyField: 'sidingType', value: sidingType });
  }
  if (typeof record.features?.fireplace === 'boolean') {
    facts.push({ factKey: 'systems.hasFireplace', propertyField: 'hasFireplace', value: record.features.fireplace });
  }
  const hasPrivatePoolOrSpa = privatePoolPresence(record);
  if (hasPrivatePoolOrSpa !== null && dwellingType && PRIVATE_EXTERIOR_APPLICABLE.has(dwellingType)) {
    facts.push({ factKey: 'exterior.hasPoolOrSpa', propertyField: 'hasPoolOrSpa', value: hasPrivatePoolOrSpa });
  }

  // Tier 1 additions (existing Property columns)
  if (record.ownerOccupied === true) {
    facts.push({ factKey: 'core.occupancyStatus', propertyField: 'occupancyStatus', value: 'OWNER_OCCUPIED' });
  }
  const waterSource = mappedProviderEnum(record.features?.waterSource, WATER_SOURCE_MAP);
  if (waterSource) {
    facts.push({ factKey: 'systems.waterSource', propertyField: 'waterSource', value: waterSource });
  }
  const sewerSystem = mappedProviderEnum(record.features?.sewerType, SEWER_SYSTEM_MAP);
  if (sewerSystem) {
    facts.push({ factKey: 'systems.sewerSystem', propertyField: 'sewerSystem', value: sewerSystem });
  }
  const primaryHeatingFuel = record.features?.heating !== false ? extractHeatingFuel(record.features?.heatingType) : null;
  if (primaryHeatingFuel) {
    facts.push({ factKey: 'systems.primaryHeatingFuel', propertyField: 'primaryHeatingFuel', value: primaryHeatingFuel });
  }

  // Tier 2 additions (structure, financial, HOA, and latest public tax/assessment baseline)
  if (finiteNumber(record.features?.floorCount) && record.features.floorCount > 0 && record.features.floorCount <= 10) {
    facts.push({ factKey: 'structure.stories', propertyField: 'stories', value: record.features.floorCount });
  }
  if (typeof record.features?.garage === 'boolean') {
    facts.push({ factKey: 'exterior.hasGarage', propertyField: 'hasGarage', value: record.features.garage });
  }
  if (
    record.features?.garage !== false
    && positiveInteger(record.features?.garageSpaces)
    && record.features.garageSpaces <= 20
  ) {
    facts.push({ factKey: 'exterior.garageSpaces', propertyField: 'garageSpaces', value: record.features.garageSpaces });
  }

  const purchasePriceCents = dollarsToCents(record.lastSalePrice);
  if (purchasePriceCents !== null) {
    facts.push({ factKey: 'financial.purchasePriceCents', propertyField: 'purchasePriceCents', value: purchasePriceCents });
  }
  const purchaseDate = isoDateOnly(record.lastSaleDate, currentYear);
  if (purchaseDate) {
    facts.push({ factKey: 'financial.purchaseDate', propertyField: 'purchaseDate', value: purchaseDate });
  }
  const hoaMonthlyCents = dollarsToCents(record.hoa?.fee, { allowZero: true });
  if (hoaMonthlyCents !== null) {
    facts.push({ factKey: 'financial.hoaMonthlyCents', propertyField: 'hoaMonthlyCents', value: hoaMonthlyCents });
  }

  const latestTax = latestYearEntry(record.propertyTaxes, currentYear, (entry) => entry.total);
  const latestAssessment = latestYearEntry(record.taxAssessments, currentYear, (entry) => entry.value);
  const latestTaxYear = latestTax && latestAssessment
    ? Math.max(latestTax.year, latestAssessment.year)
    : latestTax?.year ?? latestAssessment?.year ?? null;
  if (latestTaxYear !== null) {
    facts.push({ factKey: 'tax.latestTaxYear', propertyField: 'latestTaxYear', value: latestTaxYear });
  }
  if (latestTax) {
    facts.push({ factKey: 'tax.annualPropertyTaxCents', propertyField: 'annualPropertyTaxCents', value: latestTax.cents });
  }
  if (latestAssessment) {
    facts.push({ factKey: 'tax.assessedValueCents', propertyField: 'assessedValueCents', value: latestAssessment.cents });
  }

  return facts;
}

function stableValue(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableValue(item)}`).join(',')}}`;
}

export function fingerprintRentCastRecord(
  record: RentCastPropertyRecord,
  facts: readonly MappedPublicRecordFact[] = mapRentCastPropertyRecord(record),
): string {
  const address = normalizeRentCastRecordAddress(record);
  const acceptedFacts = [...facts]
    .sort((left, right) => left.factKey.localeCompare(right.factKey))
    .map(({ factKey, propertyField, value }) => ({ factKey, propertyField, value }));
  const acceptedBoundary = {
    identity: {
      externalId: record.id.trim(),
      assessorId: record.assessorID?.trim() || null,
      ...address,
    },
    facts: acceptedFacts,
  };
  return createHash('sha256').update(stableValue(acceptedBoundary)).digest('hex');
}
