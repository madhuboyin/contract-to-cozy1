// apps/backend/src/services/environmentReport.service.ts
//
// Aggregates the 7 Environment-report sections (weather, air quality,
// drought, flood & elevation, radon, hazards, climate) for a property.
// Runs every sub-service in parallel via Promise.allSettled — each
// sub-service already never throws, but allSettled is defense in depth in
// case a future sub-service regresses that contract, and it guarantees one
// slow/dead external API degrades only its own section, not the whole
// report.

import { prisma } from '../lib/prisma';
import type { FoundationType } from '@prisma/client';
import { logger } from '../lib/logger';
import { reevaluateActiveWeatherIncidentsForProperty } from './incidents/incident.evaluator';
import { requestRadarPropertyReconciliation } from '../modules/homeEventRadar/services/radarPropertyReconciliation.service';
import { resolveCountyFips } from './environment/fipsResolver.service';
import { getWeatherReport, WeatherReportData } from './environment/weatherReport.service';
import { getAirQuality, AirQualityData } from './environment/airQuality.service';
import { getFloodElevation, FloodElevationData } from './environment/floodElevation.service';
import { getDrought, DroughtData } from './environment/drought.service';
import { getRadonZone, RadonData } from './environment/radonZone.service';
import { getHardinessZone, HardinessZoneData } from './environment/hardinessZone.service';
import { getClimateNormals, ClimateNormalsData } from './environment/climateNormals.service';
import { getEnvironmentalHazards, EnvironmentalHazardsData } from './environment/environmentalHazards.service';
import { SectionResult } from './environment/types';
import { placeKey, readOnce } from './environment/readOnce';
import {
  deriveEnvironmentInsights,
  deriveEnvironmentQuestions,
  attachRelatedWeatherIncidents,
  EnvironmentInsight,
  EnvironmentQuestion,
} from './environment/environmentInsights.service';
import {
  getPlantAdvisorWeatherModules,
  PlantAdvisorWeatherModule,
} from './environment/plantAdvisorWeather.service';
import {
  getPropertyContext,
  type FeatureDecision,
  type PropertyContextSnapshot,
} from '../modules/propertyContext';
import { knownContextValue } from './propertyContextDecision';
import { evaluateEnvironmentApplicability } from './environment/applicabilityPolicy';
import { getPastHazardExposure } from '../propertyIntelligence/pastHazardExposure.service';

export interface ClimateSectionData {
  normals: SectionResult<ClimateNormalsData>;
  hardinessZone: SectionResult<HardinessZoneData>;
}

type PastHazardExposureResult = Awaited<ReturnType<typeof getPastHazardExposure>>;
type EnvironmentLongTermHazardContext = {
  coverage: Omit<PastHazardExposureResult['coverage'], 'checkedThrough'> & {
    checkedThrough: Date | null;
  };
  hazards: PastHazardExposureResult['longTermContext'];
  emptyState: string | null;
  pastHazardHref: string;
};

export interface EnvironmentReportDTO {
  propertyId: string;
  property: {
    name: string | null;
    address: string;
    city: string;
    state: string;
    zipCode: string;
  };
  location: {
    latitude: number | null;
    longitude: number | null;
    countyFips: string | null;
    zipCode: string | null;
  };
  generatedAt: string;
  applicability: {
    feature: FeatureDecision;
    hvacFilterMaintenance: FeatureDecision;
  };
  insights: EnvironmentInsight[];
  questions: EnvironmentQuestion[];
  plantAdvisorModules: PlantAdvisorWeatherModule[];
  longTermHazardContext: EnvironmentLongTermHazardContext;
  sections: {
    weather: SectionResult<WeatherReportData>;
    airQuality: SectionResult<AirQualityData>;
    drought: SectionResult<DroughtData>;
    floodElevation: SectionResult<FloodElevationData>;
    radon: SectionResult<RadonData>;
    hazards: SectionResult<EnvironmentalHazardsData>;
    climate: SectionResult<ClimateSectionData>;
  };
}

interface GeocodableProperty {
  id: string;
  name: string | null;
  address: string;
  city: string;
  state: string;
  zipCode: string;
  latitude: number | null;
  longitude: number | null;
  geocodedZipCode: string | null;
  hasDrainageIssues: boolean | null;
  hasSumpPump: boolean | null;
  hasSumpPumpBackup: boolean | null;
  isResilienceVerified: boolean;
  coolingType: string | null;
  heatingType: string | null;
  hvacInstallYear: number | null;
  roofType: string | null;
  roofReplacementYear: number | null;
  foundationType: FoundationType | null;
  roofResponsibility?: string | null;
  buildingExteriorResponsibility?: string | null;
  plumbingResponsibility?: string | null;
  snowIceResponsibility?: string | null;
  sharedSystemsResponsibility?: string | null;
  hasIrrigation: boolean | null;
  hasSecondaryHeat: boolean | null;
}

export async function getEnvironmentReportForProperty(
  propertyId: string,
  userId: string,
): Promise<EnvironmentReportDTO | null> {
  const property = await prisma.property.findUnique({
    where: { id: propertyId },
    select: {
      id: true, name: true, address: true, city: true, state: true, zipCode: true,
      latitude: true, longitude: true, geocodedZipCode: true,
      hasDrainageIssues: true, hasSumpPump: true, hasSumpPumpBackup: true,
      isResilienceVerified: true, coolingType: true, heatingType: true,
      hvacInstallYear: true, roofType: true, roofReplacementYear: true,
      foundationType: true, hasIrrigation: true, hasSecondaryHeat: true,
    },
  });
  if (!property) return null;

  const context = await getPropertyContext(
    propertyId,
    { userId },
    { scopes: ['LOCATION', 'STRUCTURE', 'EXTERIOR', 'RESPONSIBILITY', 'SYSTEMS', 'SAFETY', 'MAINTENANCE'] },
  );
  return getEnvironmentReport(property, context);
}

const OPEN_METEO_GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const GEOCODING_TIMEOUT_MS = 8_000;

/**
 * Resolves lat/lon for a property, preferring the value already cached on
 * the Property row (populated by the workers' periodic geocoding job — see
 * apps/workers/src/lib/propertyGeo.ts) over calling the geocoding API again.
 * Falls back to an on-demand geocode + persist for properties the worker
 * job hasn't reached yet. Deliberately duplicated (not imported) from
 * apps/workers/src/lib/geocodeZip.ts — backend and workers don't share a
 * lib today, and adding that coupling is out of scope for this feature.
 */
async function resolvePropertyGeo(property: GeocodableProperty): Promise<{ lat: number; lon: number } | null> {
  const zip = (property.zipCode ?? '').trim();

  if (
    property.geocodedZipCode === zip &&
    zip &&
    typeof property.latitude === 'number' &&
    typeof property.longitude === 'number'
  ) {
    return { lat: property.latitude, lon: property.longitude };
  }

  if (!zip) return null;

  try {
    const url = `${OPEN_METEO_GEOCODING_URL}?name=${encodeURIComponent(zip)}&count=1&language=en&format=json&country_code=US`;
    const res = await fetch(url, { signal: AbortSignal.timeout(GEOCODING_TIMEOUT_MS) });
    if (!res.ok) return null;
    const json: any = await res.json();
    const r = json?.results?.[0];
    if (!r || typeof r.latitude !== 'number' || typeof r.longitude !== 'number') return null;

    prisma.property
      .update({ where: { id: property.id }, data: { latitude: r.latitude, longitude: r.longitude, geocodedZipCode: zip } })
      .catch(err => logger.error({ err }, '[ENV_REPORT] Failed to persist on-demand geocode'));

    return { lat: r.latitude, lon: r.longitude };
  } catch (error) {
    logger.error({ err: error }, `[ENV_REPORT] On-demand geocode failed for zip=${zip}`);
    return null;
  }
}

function unavailable<T>(reason: string): SectionResult<T> {
  return { status: 'unavailable', reason };
}

export async function getEnvironmentReport(
  property: GeocodableProperty,
  context: PropertyContextSnapshot,
): Promise<EnvironmentReportDTO> {
  const longTermHazardContextPromise: Promise<EnvironmentLongTermHazardContext> = getPastHazardExposure(property.id)
    .then((exposure) => ({
      coverage: exposure.coverage,
      hazards: exposure.longTermContext,
      emptyState: exposure.emptyState,
      pastHazardHref: `/dashboard/properties/${property.id}/tools/home-risk-replay`,
    }))
    .catch((error) => {
      logger.error({ err: error }, '[ENV_REPORT] Long-term hazard context unavailable');
      return {
        coverage: {
          state: 'UNAVAILABLE' as const,
          comprehensive: false as const,
          checkedThrough: null,
          sources: [],
          limitations: [
            'Reviewed long-term hazard context could not be loaded. This is not an all-clear.',
          ],
        },
        hazards: [],
        emptyState:
          'Long-term hazard context is temporarily unavailable. Current conditions may still be available below.',
        pastHazardHref: `/dashboard/properties/${property.id}/tools/home-risk-replay`,
      };
    });
  const applicability = evaluateEnvironmentApplicability(context);
  const contextualProperty: GeocodableProperty = {
    ...property,
    hasDrainageIssues: knownContextValue<boolean>(context, 'exterior.hasDrainageIssues') ?? null,
    hasSumpPump: knownContextValue<boolean>(context, 'safety.hasSumpPump') ?? null,
    hasSumpPumpBackup: knownContextValue<boolean>(context, 'safety.hasSumpPumpBackup') ?? null,
    coolingType: knownContextValue<string>(context, 'systems.coolingType') ?? null,
    heatingType: knownContextValue<string>(context, 'systems.heatingType') ?? null,
    roofType: knownContextValue<string>(context, 'structure.roofType') ?? null,
    roofReplacementYear: knownContextValue<number>(context, 'structure.roofReplacementYear') ?? null,
    foundationType: (knownContextValue<string>(context, 'structure.foundationType') as FoundationType | undefined) ?? null,
    roofResponsibility: knownContextValue<string>(context, 'responsibility.roof') ?? null,
    buildingExteriorResponsibility: knownContextValue<string>(context, 'responsibility.buildingExterior') ?? null,
    plumbingResponsibility: knownContextValue<string>(context, 'responsibility.plumbing') ?? null,
    snowIceResponsibility: knownContextValue<string>(context, 'responsibility.snowIce') ?? null,
    sharedSystemsResponsibility: knownContextValue<string>(context, 'responsibility.sharedSystems') ?? null,
    hasIrrigation: knownContextValue<boolean>(context, 'exterior.hasIrrigation') ?? null,
  };
  const geo = await readOnce(`geocode:${property.id}:${property.zipCode ?? ''}`, () => resolvePropertyGeo(contextualProperty), (value) => value === null && Boolean(property.zipCode));
  const zipCode = property.zipCode ?? null;

  if (!geo) {
    const reason = 'property_not_geocoded';
    return {
      propertyId: property.id,
      property: { name: property.name, address: property.address, city: property.city, state: property.state, zipCode: property.zipCode },
      location: { latitude: null, longitude: null, countyFips: null, zipCode },
      generatedAt: new Date().toISOString(),
      applicability,
      insights: [],
      questions: [],
      plantAdvisorModules: [],
      longTermHazardContext: await longTermHazardContextPromise,
      sections: {
        weather: unavailable<WeatherReportData>(reason),
        airQuality: unavailable<AirQualityData>(reason),
        drought: unavailable<DroughtData>(reason),
        floodElevation: unavailable<FloodElevationData>(reason),
        radon: unavailable<RadonData>(reason),
        hazards: unavailable<EnvironmentalHazardsData>(reason),
        climate: {
          status: 'ok',
          data: { normals: unavailable<ClimateNormalsData>(reason), hardinessZone: await getHardinessZone(zipCode) },
          fetchedAt: new Date().toISOString(),
        },
      },
    };
  }

  const { lat, lon } = geo;
  // Only Drought needs a resolved county FIPS (US Drought Monitor's API is
  // FIPS-keyed, not lat/lon) — Radon queries EPA's own service directly by
  // point, same as Flood & Elevation.
  const fipsPromise = readOnce(placeKey('fips', lat, lon), () => resolveCountyFips(lat, lon), (value) => value === null);
  // A source that has just failed is not asked again for a few minutes, so one service being down cannot hold up every reader of this report.
  const section = <T>(source: string, load: () => Promise<SectionResult<T>>) =>
    readOnce(placeKey(source, lat, lon), load, (value) => value.status === 'unavailable');

  const [weatherR, airQualityR, droughtR, floodElevationR, radonR, hazardsR, normalsR, hardinessZoneR, countyFipsR] =
    await Promise.allSettled([
      section('weather', () => getWeatherReport(lat, lon)),
      section('air', () => getAirQuality(lat, lon)),
      section('drought', () => fipsPromise.then(fips => getDrought(fips))),
      section('flood', () => getFloodElevation(lat, lon)),
      section('radon', () => getRadonZone(lat, lon)),
      section('hazards', () => getEnvironmentalHazards(lat, lon)),
      section('normals', () => getClimateNormals(lat, lon)),
      section(`hardiness:${zipCode ?? ''}`, () => getHardinessZone(zipCode)),
      fipsPromise,
    ]);

  const weather = weatherR.status === 'fulfilled' ? weatherR.value : unavailable<WeatherReportData>('section_rejected');
  const airQuality = airQualityR.status === 'fulfilled' ? airQualityR.value : unavailable<AirQualityData>('section_rejected');
  const drought = droughtR.status === 'fulfilled' ? droughtR.value : unavailable<DroughtData>('section_rejected');
  const floodElevation =
    floodElevationR.status === 'fulfilled' ? floodElevationR.value : unavailable<FloodElevationData>('section_rejected');
  const radon = radonR.status === 'fulfilled' ? radonR.value : unavailable<RadonData>('section_rejected');
  const hazards =
    hazardsR.status === 'fulfilled' ? hazardsR.value : unavailable<EnvironmentalHazardsData>('section_rejected');
  const normals = normalsR.status === 'fulfilled' ? normalsR.value : unavailable<ClimateNormalsData>('section_rejected');
  const hardinessZone =
    hardinessZoneR.status === 'fulfilled' ? hardinessZoneR.value : unavailable<HardinessZoneData>('section_rejected');
  const countyFips = countyFipsR.status === 'fulfilled' ? countyFipsR.value : null;

  const sections = {
    weather,
    airQuality,
    drought,
    floodElevation,
    radon,
    hazards,
    climate: {
      status: 'ok' as const,
      data: { normals, hardinessZone },
      fetchedAt: new Date().toISOString(),
    },
  };
  const latestHvacFilterTask = await prisma.propertyMaintenanceTask.findFirst({
    where: {
      propertyId: property.id,
      lastCompletedDate: { not: null },
      OR: [
        { actionKey: `${property.id}:ENVIRONMENT_CAPTURE:HVAC_FILTER` },
        { assetType: { in: ['HVAC_FILTER', 'HVAC_FILTER_CHECK', 'HVAC_FURNACE_FILTER'] } },
        { AND: [{ title: { contains: 'HVAC', mode: 'insensitive' } }, { title: { contains: 'filter', mode: 'insensitive' } }] },
        { title: { contains: 'air filter', mode: 'insensitive' } },
        { title: { contains: 'furnace filter', mode: 'insensitive' } },
      ],
    },
    orderBy: { lastCompletedDate: 'desc' },
    select: { lastCompletedDate: true },
  });
  const insightProperty = {
    ...contextualProperty,
    hvacFilterLastCompletedDate: latestHvacFilterTask?.lastCompletedDate?.toISOString() ?? null,
  };
  const derivedInsights = deriveEnvironmentInsights(insightProperty, sections);
  const activeWeatherIncidents = await prisma.incident.findMany({
    where: {
      propertyId: property.id,
      sourceType: 'WEATHER',
      isSuppressed: false,
      status: { in: ['DETECTED', 'EVALUATED', 'ACTIVE', 'ACTIONED', 'MITIGATED'] },
    },
    orderBy: [{ severityScore: 'desc' }, { updatedAt: 'desc' }],
    select: { id: true, title: true, severity: true, status: true, typeKey: true, details: true },
  });
  const insights = attachRelatedWeatherIncidents(
    property.id,
    derivedInsights,
    activeWeatherIncidents.map(incident => {
      const details = (incident.details as Record<string, unknown> | null) ?? {};
      return {
        id: incident.id,
        title: incident.title,
        severity: incident.severity,
        status: incident.status,
        typeKey: incident.typeKey,
        hazardFamily: typeof details.hazardFamily === 'string' ? details.hazardFamily : null,
        isOfficialAlert: incident.typeKey === 'SEVERE_WEATHER_ALERT',
      };
    })
  );
  const questions = deriveEnvironmentQuestions(insightProperty, insights).filter((question) => (
    question.field !== 'hvacFilterLastCompletedDate'
    || applicability.hvacFilterMaintenance.status === 'APPLICABLE'
  ));
  const plantAdvisorModules = await getPlantAdvisorWeatherModules(contextualProperty, sections, insights).catch(error => {
    logger.error({ err: error }, '[ENV_REPORT] Failed to build Plant Advisor weather modules');
    return [];
  });

  return {
    propertyId: property.id,
    property: { name: property.name, address: property.address, city: property.city, state: property.state, zipCode: property.zipCode },
    location: { latitude: lat, longitude: lon, countyFips: countyFips ?? null, zipCode },
    generatedAt: new Date().toISOString(),
    applicability,
    insights,
    questions,
    plantAdvisorModules,
    longTermHazardContext: await longTermHazardContextPromise,
    sections,
  };
}

export const readBackupHeat = async (propertyId: string): Promise<boolean | null> =>
  (await prisma.property.findUniqueOrThrow({ where: { id: propertyId }, select: { hasSecondaryHeat: true } })).hasSecondaryHeat;

/** Backup heat has no Property Context fact; as the property page does, a change has the home's alerts looked at again. */
export async function recordBackupHeat(propertyId: string, hasSecondaryHeat: boolean): Promise<void> {
  const at = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.property.update({ where: { id: propertyId }, data: { hasSecondaryHeat } });
    await requestRadarPropertyReconciliation({ propertyId, reasons: ['property_facts_changed'], changeToken: at.toISOString(), correlationId: `backup-heat:${propertyId}:${at.toISOString()}` }, tx, at);
  });
  await reevaluateActiveWeatherIncidentsForProperty(propertyId)
    .catch((err) => logger.warn({ err, propertyId }, '[ENV_REPORT] Weather incidents were not looked at again after a backup heat change'));
}

export async function recordHvacFilterMaintenance(
  propertyId: string,
  completedDate: string,
  context: PropertyContextSnapshot,
) {
  const decision = evaluateEnvironmentApplicability(context).hvacFilterMaintenance;
  if (decision.status !== 'APPLICABLE') {
    const error = new Error('HVAC filter maintenance is not applicable until the property system and responsibility facts support it.');
    Object.assign(error, { applicability: decision });
    throw error;
  }
  const parsed = new Date(`${completedDate}T12:00:00Z`);
  const now = new Date();
  if (Number.isNaN(parsed.getTime()) || parsed > now || parsed.getUTCFullYear() < 2000) {
    throw new Error('Enter a valid HVAC filter maintenance date.');
  }
  const nextDueDate = new Date(parsed);
  nextDueDate.setUTCDate(nextDueDate.getUTCDate() + 90);
  const actionKey = `${propertyId}:ENVIRONMENT_CAPTURE:HVAC_FILTER`;
  return prisma.propertyMaintenanceTask.upsert({
    where: { propertyId_actionKey: { propertyId, actionKey } },
    create: {
      propertyId,
      title: 'Inspect or replace HVAC air filter',
      description: 'HVAC filter maintenance recorded from the Environment Report.',
      status: 'COMPLETED',
      source: 'USER_CREATED',
      actionKey,
      priority: 'MEDIUM',
      assetType: 'HVAC_FILTER',
      category: 'HVAC',
      isRecurring: true,
      frequency: 'QUARTERLY',
      lastCompletedDate: parsed,
      nextDueDate,
    },
    update: {
      status: 'COMPLETED',
      lastCompletedDate: parsed,
      nextDueDate,
      isRecurring: true,
      frequency: 'QUARTERLY',
    },
  });
}
