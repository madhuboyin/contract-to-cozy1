const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const {
  deriveEnvironmentInsights,
  deriveEnvironmentQuestions,
  attachRelatedWeatherIncidents,
} = require('../../src/services/environment/environmentInsights.service.ts');

const property = {
  id: 'property-1',
  address: '123 Main St',
  city: 'Princeton',
  state: 'NJ',
  zipCode: '08540',
  hasDrainageIssues: false,
  hasSumpPump: true,
  hasSumpPumpBackup: true,
  isResilienceVerified: false,
  coolingType: 'CENTRAL_AIR',
  heatingType: 'FURNACE',
  hvacInstallYear: 2018,
  roofType: 'SHINGLE',
  roofReplacementYear: 2015,
  foundationType: 'BASEMENT',
  plumbingResponsibility: 'OWNER',
  sharedSystemsResponsibility: 'OWNER',
  hasIrrigation: false,
  hasSecondaryHeat: false,
  hvacFilterLastCompletedDate: '2026-06-15T12:00:00.000Z',
};

function sections(overrides = {}) {
  return {
    weather: {
      status: 'ok',
      fetchedAt: '2026-07-12T12:00:00Z',
      data: {
        current: {
          temperatureF: 80,
          apparentTemperatureF: 82,
          humidityPercent: 60,
          windSpeedMph: 5,
          precipitationIn: 0,
          weatherCode: 0,
          isDay: true,
          observedAt: '2026-07-12T12:00:00Z',
        },
        hourly: [],
        tenDayForecast: [],
        thirtyDayHistory: [],
      },
    },
    airQuality: {
      status: 'ok',
      fetchedAt: '2026-07-12T12:00:00Z',
      data: { current: { aqi: 42, pm2_5: 5, pm10: 9, observedAt: '2026-07-12T12:00:00Z' }, history: [] },
    },
    drought: { status: 'ok', fetchedAt: '2026-07-12T12:00:00Z', data: { current: null, history: [] } },
    floodElevation: {
      status: 'ok',
      fetchedAt: '2026-07-12T12:00:00Z',
      data: { femaFloodZone: 'X', femaZoneSubtype: null, elevationFeet: 100 },
    },
    ...overrides,
  };
}

test('returns no insights when conditions do not cross an action threshold', () => {
  assert.deepEqual(deriveEnvironmentInsights(property, sections()), []);
});

test('turns heavy rain into a property-aware action when flood exposure is present', () => {
  const input = sections();
  input.weather.data.tenDayForecast.push({
    date: '2026-07-14',
    tempMaxF: 78,
    tempMinF: 66,
    precipitationSumIn: 1.4,
    weatherCode: 65,
  });
  input.floodElevation.data.femaFloodZone = 'AE';

  const insights = deriveEnvironmentInsights(property, input);
  assert.equal(insights[0].category, 'rain');
  assert.equal(insights[0].severity, 'action');
  assert.match(insights[0].homeImplication, /FEMA flood zone AE/);
  assert.equal(
    insights[0].actions[0].href,
    '/dashboard/properties/property-1/environment-report/preparation?insightId=heavy-rain-active-window',
  );
  assert.equal(insights[0].actions[1].label, 'Check weather coverage');
});

test('combines multiple heavy-rain forecast days into one stable rolling preparation window', () => {
  const input = sections();
  input.floodElevation.data.femaFloodZone = 'AE';
  input.weather.data.tenDayForecast.push(
    { date: '2026-07-14', tempMaxF: 78, tempMinF: 66, precipitationSumIn: 1.4, weatherCode: 65 },
    { date: '2026-07-15', tempMaxF: 76, tempMinF: 64, precipitationSumIn: 1.2, weatherCode: 65 },
  );

  const rain = deriveEnvironmentInsights(property, input).filter((insight) => insight.category === 'rain');
  assert.equal(rain.length, 1);
  assert.equal(rain[0].id, 'heavy-rain-active-window');
  assert.equal(rain[0].effectiveFrom, '2026-07-14');
  assert.equal(rain[0].effectiveTo, '2026-07-15');
  assert.match(rain[0].summary, /2\.6 inches.*across 2 days/i);
});

test('heat at a home with no cooling is about where to cool down, not about a cooling system', () => {
  const input = sections();
  input.weather.data.tenDayForecast.push({ date: '2026-07-14', tempMaxF: 99, tempMinF: 76, precipitationSumIn: 0, weatherCode: 1 });
  const insight = deriveEnvironmentInsights({ ...property, coolingType: 'NONE' }, input).find((entry) => entry.category === 'heat');
  assert.match(insight.homeImplication, /no cooling/);
  assert.deepEqual(insight.actions.map((action) => action.label), ['Prepare for the heat']);
  assert.doesNotMatch(JSON.stringify(insight), /condenser|HVAC|Cooling system/);
});

test('turns owner work into coordination steps when exterior responsibility is managed elsewhere', () => {
  const input = sections();
  input.weather.data.tenDayForecast.push({
    date: '2026-07-14',
    tempMaxF: 78,
    tempMinF: 66,
    precipitationSumIn: 1.4,
    weatherCode: 65,
  });

  const insight = deriveEnvironmentInsights(
    {
      ...property,
      roofResponsibility: 'ASSOCIATION',
      buildingExteriorResponsibility: 'ASSOCIATION',
    },
    input,
  )[0];

  assert.match(insight.recommendedActions[0], /responsible party/i);
  assert.doesNotMatch(insight.recommendedActions[0], /^Clear gutters/i);
});

test('detects multi-day heat and recommends cooling-system preparation', () => {
  const input = sections();
  input.weather.data.tenDayForecast.push(
    { date: '2026-07-14', tempMaxF: 96, tempMinF: 75, precipitationSumIn: 0, weatherCode: 0 },
    { date: '2026-07-15', tempMaxF: 98, tempMinF: 76, precipitationSumIn: 0, weatherCode: 1 }
  );

  const insights = deriveEnvironmentInsights(property, input);
  assert.equal(insights[0].category, 'heat');
  assert.equal(insights[0].severity, 'action');
  assert.match(insights[0].title, /Multi-day heat/);
  assert.equal(insights[0].actions[1].label, 'Find an HVAC professional');
});

test('grounds heat guidance in recent area history and labels out-of-season anomalies', () => {
  const input = sections();
  input.weather.data.current.observedAt = '2026-01-12T12:00:00Z';
  input.weather.data.thirtyDayHistory = [
    { date: '2026-01-09', tempMaxF: 92, tempMinF: 70, precipitationSumIn: 0 },
    { date: '2026-01-10', tempMaxF: 94, tempMinF: 71, precipitationSumIn: 0 },
    { date: '2026-01-11', tempMaxF: 93, tempMinF: 72, precipitationSumIn: 0 },
  ];
  input.weather.data.tenDayForecast.push(
    { date: '2026-01-13', tempMaxF: 96, tempMinF: 73, precipitationSumIn: 0, weatherCode: 0 },
    { date: '2026-01-14', tempMaxF: 97, tempMinF: 74, precipitationSumIn: 0, weatherCode: 0 },
  );

  const insight = deriveEnvironmentInsights(property, input)[0];
  assert.match(insight.title, /Unseasonable multi-day heat risk/i);
  assert.match(insight.summary, /3 of the previous 3 days reached 90°F/i);
  assert.match(insight.source, /recent history/i);
});

test('uses substantial recent area rainfall for a property-specific post-event insight', () => {
  const input = sections();
  input.weather.data.current.observedAt = '2026-07-18T12:00:00Z';
  input.weather.data.thirtyDayHistory = [
    { date: '2026-07-15', tempMaxF: 80, tempMinF: 68, precipitationSumIn: 1.4 },
    { date: '2026-07-16', tempMaxF: 79, tempMinF: 67, precipitationSumIn: 1.1 },
    { date: '2026-07-17', tempMaxF: 81, tempMinF: 69, precipitationSumIn: 0.8 },
  ];

  const insight = deriveEnvironmentInsights({ ...property, hasDrainageIssues: true }, input)[0];
  assert.equal(insight.category, 'rain');
  assert.equal(insight.severity, 'action');
  assert.match(insight.title, /Recent heavy rain/i);
  assert.match(insight.summary, /3.3 inches/i);
  assert.match(insight.source, /recent history and property profile/i);
});

test('prioritizes action insights above watch insights', () => {
  const input = sections();
  input.weather.data.tenDayForecast.push({
    date: '2026-07-14',
    tempMaxF: 70,
    tempMinF: 18,
    precipitationSumIn: 0,
    weatherCode: 0,
  });
  input.airQuality.data.current.aqi = 110;

  const insights = deriveEnvironmentInsights(property, input);
  assert.equal(insights[0].category, 'freeze');
  assert.equal(insights[0].severity, 'action');
  assert.equal(insights[1].category, 'air_quality');
  assert.equal(insights[1].severity, 'watch');
});

test('asks for sump-pump presence before asking about backup power', () => {
  const rainInsight = {
    id: 'heavy-rain-2026-07-14',
    category: 'rain',
  };
  const missingProperty = {
    ...property,
    hasDrainageIssues: null,
    hasSumpPump: null,
    hasSumpPumpBackup: null,
  };
  const questions = deriveEnvironmentQuestions(missingProperty, [rainInsight]);

  assert.equal(questions.length, 2);
  assert.deepEqual(questions.map(question => question.field), ['hasDrainageIssues', 'hasSumpPump']);
  assert.deepEqual(
    deriveEnvironmentQuestions(
      { ...property, hasSumpPump: true, hasSumpPumpBackup: null },
      [rainInsight],
    ).map(question => question.field),
    ['hasSumpPumpBackup'],
  );
  assert.equal(deriveEnvironmentQuestions(property, [rainInsight]).length, 0);
  assert.equal(
    deriveEnvironmentQuestions(
      {
        ...property,
        hasDrainageIssues: false,
        hasSumpPump: null,
        hasSumpPumpBackup: null,
        isResilienceVerified: true,
      },
      [rainInsight],
    ).some(question => question.field === 'hasSumpPump'),
    false,
  );
});

test('suppresses sump questions and owner actions when they do not apply', () => {
  const rainInsight = { id: 'heavy-rain-2026-07-14', category: 'rain' };
  assert.equal(
    deriveEnvironmentQuestions(
      { ...property, foundationType: 'SLAB', hasSumpPump: null, hasSumpPumpBackup: null },
      [rainInsight],
    ).some(question => question.field === 'hasSumpPump'),
    false,
  );
  assert.equal(
    deriveEnvironmentQuestions(
      {
        ...property,
        hasSumpPump: null,
        hasSumpPumpBackup: null,
        plumbingResponsibility: 'ASSOCIATION',
      },
      [rainInsight],
    ).some(question => question.field === 'hasSumpPump'),
    false,
  );

  const input = sections();
  input.weather.data.tenDayForecast.push({
    date: '2026-07-14',
    tempMaxF: 78,
    tempMinF: 66,
    precipitationSumIn: 1.4,
    weatherCode: 65,
  });
  const insight = deriveEnvironmentInsights(
    {
      ...property,
      hasSumpPump: true,
      hasSumpPumpBackup: null,
      plumbingResponsibility: 'ASSOCIATION',
    },
    input,
  )[0];
  assert.match(insight.recommendedActions[1], /responsible party/i);
});

test('tailors heavy-rain language to the known foundation', () => {
  const input = sections();
  input.weather.data.tenDayForecast.push({
    date: '2026-07-14',
    tempMaxF: 78,
    tempMinF: 66,
    precipitationSumIn: 1.4,
    weatherCode: 65,
  });
  const insight = deriveEnvironmentInsights(
    { ...property, foundationType: 'SLAB', hasSumpPump: false, hasSumpPumpBackup: null },
    input,
  )[0];
  assert.ok(insight.affectedSystems.includes('Foundation / exterior drainage'));
  assert.doesNotMatch(insight.homeImplication, /basement/i);
  assert.doesNotMatch(insight.recommendedActions.join(' '), /sump pump/i);
});

test('persists unknown enum choices conceptually by not asking when UNKNOWN is already stored', () => {
  const heatInsight = { id: 'heat-2026-07-14', category: 'heat' };
  const questions = deriveEnvironmentQuestions(
    { ...property, coolingType: 'UNKNOWN', hvacInstallYear: null },
    [heatInsight]
  );

  assert.deepEqual(questions.map(question => question.field), ['hvacInstallYear']);
});

test('asks for HVAC filter history when heat is forecast and no completed maintenance exists', () => {
  const heatInsight = { id: 'heat-2026-07-14', category: 'heat' };
  const questions = deriveEnvironmentQuestions(
    { ...property, hvacFilterLastCompletedDate: null },
    [heatInsight]
  );

  assert.deepEqual(questions.map(question => question.field), ['hvacFilterLastCompletedDate']);
  assert.equal(questions[0].inputType, 'date');
});

test('does not recommend routine filter replacement when maintenance was recent', () => {
  const input = sections();
  input.weather.data.tenDayForecast.push({ date: '2026-07-14', tempMaxF: 96, tempMinF: 75, precipitationSumIn: 0, weatherCode: 0 });
  const insights = deriveEnvironmentInsights(
    { ...property, hvacFilterLastCompletedDate: new Date(Date.now() - 15 * 86_400_000).toISOString() },
    input
  );

  assert.match(insights[0].recommendedActions[0], /no routine replacement is needed/i);
  assert.match(insights[0].source, /maintenance history/i);
});

test('uses captured roof data to personalize and elevate a snow insight', () => {
  const input = sections();
  input.weather.data.tenDayForecast.push({
    date: '2026-12-18',
    tempMaxF: 32,
    tempMinF: 24,
    precipitationSumIn: 0.4,
    weatherCode: 71,
  });

  const insights = deriveEnvironmentInsights(
    { ...property, roofType: 'FLAT', roofReplacementYear: 2001 },
    input
  );

  assert.equal(insights[0].category, 'snow');
  assert.equal(insights[0].severity, 'action');
  assert.match(insights[0].homeImplication, /flat roof/);
  assert.match(insights[0].homeImplication, /years since replacement/);
});

test('uses canonical foundation enum values for inline drought capture and personalization', () => {
  const droughtInsight = { id: 'drought-2026-07-10', category: 'drought' };
  const questions = deriveEnvironmentQuestions(
    { ...property, foundationType: null },
    [droughtInsight]
  );
  const foundationQuestion = questions.find(question => question.field === 'foundationType');

  assert.ok(foundationQuestion);
  assert.deepEqual(
    foundationQuestion.options.map(option => option.value),
    ['BASEMENT', 'CRAWL_SPACE', 'SLAB', 'PIER_AND_BEAM', 'RAISED', 'MIXED', 'OTHER', 'UNKNOWN']
  );
  assert.equal(
    deriveEnvironmentQuestions({ ...property, foundationType: 'UNKNOWN' }, [droughtInsight]).some(question => question.field === 'foundationType'),
    false
  );

  const input = sections();
  input.drought.data.current = { date: '2026-07-10', dominantCategory: 'D3', percentArea: {} };
  const insights = deriveEnvironmentInsights({ ...property, foundationType: 'PIER_AND_BEAM' }, input);
  assert.match(insights[0].homeImplication, /pier and beam foundation/i);
});

test('links a matching official incident and makes it the primary CTA', () => {
  const input = sections();
  input.weather.data.tenDayForecast.push({
    date: '2026-07-14',
    tempMaxF: 78,
    tempMinF: 66,
    precipitationSumIn: 1.4,
    weatherCode: 65,
  });
  const insights = deriveEnvironmentInsights(property, input);
  const correlated = attachRelatedWeatherIncidents('property-1', insights, [{
    id: 'incident-1',
    title: 'Flood Watch',
    severity: 'WARNING',
    status: 'ACTIVE',
    typeKey: 'SEVERE_WEATHER_ALERT',
    hazardFamily: 'FLOOD',
    isOfficialAlert: true,
  }]);

  assert.equal(correlated[0].relatedIncident.id, 'incident-1');
  assert.equal(correlated[0].relatedIncident.isOfficialAlert, true);
  assert.equal(correlated[0].actions[0].label, 'Review active incident');
  assert.match(correlated[0].actions[0].href, /incidents\/incident-1$/);
  assert.equal(correlated[0].actions[1].kind, 'secondary');
});
