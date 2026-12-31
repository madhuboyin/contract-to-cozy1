// How the per-area home-details form is laid out, which questions depend on another, and how an answer reads on the review.
// What may be asked and what is written stay in Property Context (captureRegistry, captureFeatureContext).
import type { AskCaptureRequest } from '../../../productFramework/ask/ask.contract';
import type { PropertyAreaCaptureScope } from '../../../modules/propertyContext/catalog/featureRequirementRegistry';
import { getCaptureDefinition } from '../../../modules/propertyContext/catalog/captureRegistry';
import { getFactDefinition } from '../../../modules/propertyContext/catalog/factCatalog';
import type { evaluateFeatureContext } from '../../../modules/propertyContext/application/evaluateFeatureContext';

export type AreaRequirement = Awaited<ReturnType<typeof evaluateFeatureContext>>['requirements'][number];
type Schema = { type: string; [key: string]: unknown };

const SECTIONS: Record<PropertyAreaCaptureScope, Array<{ id: string; title: string; description?: string; facts: string[] }>> = {
  CORE: [
    { id: 'type', title: 'The home', facts: ['core.dwellingType', 'core.ownershipForm', 'core.yearBuilt', 'core.propertySizeSqFt', 'core.bedrooms', 'core.bathrooms'] },
    { id: 'use', title: 'Who lives there', facts: ['core.isPrimary', 'core.propertyUse', 'core.occupancyStatus'] },
  ],
  LOCATION: [
    { id: 'address', title: 'Address', facts: ['location.city', 'location.state', 'location.zipCode', 'location.timezone'] },
    { id: 'risks', title: 'Local risks', description: 'These shape the upkeep and coverage advice you get. Leave one blank if you’re not sure: a blank is never treated as “no risk”.', facts: ['location.inFloodZone', 'location.inHurricaneZone', 'location.inWildfireZone', 'location.isCoastal', 'location.inHistoricDistrict'] },
  ],
  STRUCTURE: [
    { id: 'roof', title: 'Roof', facts: ['structure.roofType', 'structure.roofReplacementYear'] },
    { id: 'build', title: 'Foundation and walls', facts: ['structure.foundationType', 'structure.basementConfiguration', 'structure.sidingType'] },
    { id: 'panel', title: 'Electrical panel', facts: ['structure.electricalPanelAgeYears'] },
  ],
  EXTERIOR: [
    { id: 'space', title: 'Outdoor space', facts: ['exterior.hasPrivateOutdoorSpace', 'exterior.outdoorSpaceTypes', 'exterior.hasLawn', 'exterior.hasTreesOrShrubs', 'exterior.hasFence', 'exterior.hasPoolOrSpa', 'exterior.hasIrrigation', 'exterior.hasOutdoorFaucets'] },
    { id: 'lot', title: 'Lot and driveway', facts: ['exterior.lotSizeSqFt', 'exterior.hasDriveway', 'exterior.hasDrainageIssues'] },
  ],
  RESPONSIBILITY: [{
    id: 'who', title: 'Who takes care of what', description: 'Choose “Doesn’t apply” for anything your home doesn’t have.',
    facts: ['responsibility.roof', 'responsibility.buildingExterior', 'responsibility.plumbing', 'responsibility.hvac', 'responsibility.landscaping', 'responsibility.treesShrubs', 'responsibility.drivewayWalkways', 'responsibility.deckPatioBalcony', 'responsibility.snowIce', 'responsibility.pestControl', 'responsibility.commonSafety', 'responsibility.sharedSystems'],
  }],
  SYSTEMS: [
    { id: 'hvac', title: 'Heating and cooling', facts: ['systems.heatingType', 'systems.coolingType', 'systems.hvacInstallYear'] },
    { id: 'heater', title: 'Water heater', facts: ['systems.waterHeaterType', 'systems.waterHeaterInstallYear'] },
    { id: 'water', title: 'Water and sewer', facts: ['systems.waterSource', 'systems.sewerSystem'] },
    { id: 'other', title: 'Solar and fireplace', facts: ['systems.hasSolar', 'systems.hasFireplace'] },
  ],
  SAFETY: [
    { id: 'alarms', title: 'Alarms', facts: ['safety.hasSmokeDetectors', 'safety.hasCoDetectors', 'safety.hasSecuritySystem', 'safety.hasFireExtinguisher'] },
    { id: 'sump', title: 'Sump pump', facts: ['safety.hasSumpPump', 'safety.hasSumpPumpBackup'] },
  ],
};

/** A question that only makes sense after a particular answer to another one. */
const ASKED_WHEN: Record<string, { factKey: string; value: string | boolean }> = {
  'safety.hasSumpPumpBackup': { factKey: 'safety.hasSumpPump', value: true },
  'structure.basementConfiguration': { factKey: 'structure.foundationType', value: 'BASEMENT' },
  ...Object.fromEntries(['exterior.outdoorSpaceTypes', 'exterior.hasLawn', 'exterior.hasTreesOrShrubs', 'exterior.hasFence', 'exterior.hasPoolOrSpa', 'exterior.hasIrrigation', 'exterior.hasOutdoorFaucets']
    .map((key) => [key, { factKey: 'exterior.hasPrivateOutdoorSpace', value: true }])),
};

const HELP: Record<string, string> = {
  'core.ownershipForm': 'Fee simple: you own the home and its land. Leasehold: you own the home but lease the land.',
  'core.bathrooms': 'Count a half bath as 0.5.',
  'structure.roofReplacementYear': 'For the original roof, use the year the home was built.',
  'structure.electricalPanelAgeYears': 'An estimate is fine.',
  'exterior.outdoorSpaceTypes': 'Choose all that apply.',
  'responsibility.sharedSystems': 'Equipment that serves more than one home, such as a shared boiler.',
};

/** Things that can't be older than the home they are in. */
export const NOT_BEFORE_THE_HOME: ReadonlySet<string> = new Set(['structure.roofReplacementYear', 'systems.hvacInstallYear', 'systems.waterHeaterInstallYear']);

/** What is known about this home that its form uses. `notes`: what was found out for one question, by fact, shown under it. */
export interface AreaHome { notes: Record<string, string>; yearBuilt: number | null }

const slotted = (index: number) => `c${index}__value`;
const scalar = (requirement: AreaRequirement) => {
  const definition = getCaptureDefinition(requirement.capture.captureKey);
  return { factKey: definition.factKeys[0], title: definition.title, question: definition.question, schema: definition.inputSchema as Schema };
};

export function areaFormFields(scope: PropertyAreaCaptureScope, requirements: AreaRequirement[], { notes, yearBuilt }: AreaHome = { notes: {}, yearBuilt: null }) {
  const asked = requirements.map((requirement, index) => ({ ...scalar(requirement), key: slotted(index) }));
  const keyOf = (factKey: string) => asked.find((entry) => entry.factKey === factKey)?.key;
  const known = new Set(SECTIONS[scope].flatMap((section) => section.facts));
  const sections = [...SECTIONS[scope], { id: 'more', title: 'Other details', facts: asked.map((entry) => entry.factKey).filter((key) => !known.has(key)) }];
  const groups = sections.map((section) => ({
    id: section.id, title: section.title, ...('description' in section && section.description ? { description: section.description } : {}),
    fieldKeys: section.facts.map(keyOf).filter((key): key is string => Boolean(key)),
  })).filter((group) => group.fieldKeys.length);
  const order = groups.flatMap((group) => group.fieldKeys);
  const fields = [...asked].sort((left, right) => order.indexOf(left.key) - order.indexOf(right.key)).map((entry) => {
    const when = ASKED_WHEN[entry.factKey];
    const parent = when ? keyOf(when.factKey) : undefined;
    return {
      key: entry.key, label: entry.title, prompt: entry.question, required: false, inputSchema: yearBuilt && NOT_BEFORE_THE_HOME.has(entry.factKey) ? { ...entry.schema, min: yearBuilt } : entry.schema,
      ...(notes[entry.factKey] ?? HELP[entry.factKey] ? { helpText: notes[entry.factKey] ?? HELP[entry.factKey] } : {}),
      ...(when && parent ? { when: { fieldKey: parent, operator: 'EQUALS' as const, value: when.value } } : {}),
    };
  });
  return { fields, groups };
}

/** Whether this area holds details about how the home is protected, which need their own agreement. */
export const areaSensitivity = (scope: PropertyAreaCaptureScope, requirements: AreaRequirement[]): AskCaptureRequest['sensitivity'] =>
  scope === 'SAFETY' || requirements.some((entry) => entry.capture.sensitivity === 'SECURITY') ? 'SECURITY'
    : requirements.some((entry) => entry.capture.sensitivity === 'FINANCIAL') ? 'FINANCIAL' : 'STANDARD';

const isBlank = (value: unknown) => value === undefined || value === '' || (Array.isArray(value) && value.length === 0);

/**
 * Sorts a sent form into what was answered, what was left blank, and which blanks are not asked again in this session. A question
 * hidden by another answer is not "left blank": it is asked later if it turns out to apply.
 */
export function readAreaAnswers(requirements: AreaRequirement[], answer: Record<string, unknown>) {
  const asked = requirements.map((requirement, index) => ({ requirement, index, ...scalar(requirement), value: answer[slotted(index)] }));
  const valueOf = (factKey: string) => asked.find((entry) => entry.factKey === factKey);
  const hiddenBy = (factKey: string) => {
    const when = ASKED_WHEN[factKey];
    const parent = when ? valueOf(when.factKey) : undefined;
    return when && parent && parent.value !== when.value ? parent : null;
  };
  const answered = asked.filter((entry) => !isBlank(entry.value) && !hiddenBy(entry.factKey));
  const blank = asked.filter((entry) => !answered.includes(entry));
  const notSure = answered.filter((entry) => entry.value === null || entry.value === 'UNKNOWN');
  return {
    answered,
    unanswered: blank.map((entry) => entry.factKey),
    // Shown on the review, so nothing left out looks as if it was saved.
    leftBlank: blank.filter((entry) => !hiddenBy(entry.factKey)).map((entry) => entry.title),
    later: [...blank.filter((entry) => { const parent = hiddenBy(entry.factKey); return !parent || isBlank(parent.value) || parent.value === null; }), ...notSure].map((entry) => entry.factKey),
  };
}

const recordedOf = (requirement: AreaRequirement): unknown => {
  const value = (requirement.currentAnswer as { value?: unknown } | null | undefined)?.value ?? null;
  return value === 'UNKNOWN' ? null : value;
};
/** What is recorded for one fact an edit form asks about, or null. */
export const recordedAreaValue = (requirements: AreaRequirement[], factKey: string): unknown => {
  const found = requirements.find((entry) => scalar(entry).factKey === factKey);
  return found ? recordedOf(found) : null;
};
/** The edit form as it opens: every recorded value in place. */
export const recordedAreaAnswers = (requirements: AreaRequirement[]): Record<string, unknown> =>
  Object.fromEntries(requirements.map((requirement, index) => [slotted(index), recordedOf(requirement)]));

const sameValue = (left: unknown, right: unknown) => {
  const key = (value: unknown) => (Array.isArray(value) ? JSON.stringify([...value].map(String).sort()) : value === null || value === undefined ? '' : String(value));
  return key(left) === key(right);
};

/** A sent edit form as what changed. A recorded value can be replaced but not blanked here, so an emptied one keeps its value. */
export function readAreaChanges(requirements: AreaRequirement[], answer: Record<string, unknown>) {
  const read = readAreaAnswers(requirements, answer);
  const answered = read.answered.filter((entry) => entry.value !== null && !sameValue(entry.value, recordedOf(entry.requirement)));
  return {
    answered,
    unanswered: requirements.map((requirement) => scalar(requirement).factKey).filter((factKey) => !answered.some((entry) => entry.factKey === factKey)),
    leftBlank: requirements.filter((requirement) => {
      const { factKey, title } = scalar(requirement);
      const emptied = read.leftBlank.includes(title) || read.answered.some((entry) => entry.factKey === factKey && entry.value === null);
      return emptied && recordedOf(requirement) !== null;
    }).map((requirement) => scalar(requirement).title),
    later: [] as string[],
  };
}

/** Units the label already says. */
const SAID_BY_LABEL = new Set(['year', 'bedrooms', 'bathrooms']);

export function areaValueDisplay(schema: Schema, value: unknown): string {
  if (value === null || value === undefined || value === 'UNKNOWN') return 'Not sure';
  if (schema.type === 'BOOLEAN') return value === true ? String(schema.trueLabel ?? 'Yes') : String(schema.falseLabel ?? 'No');
  const options = Array.isArray(schema.options) ? schema.options as Array<{ label: string; value: string }> : [];
  if (schema.type === 'SINGLE_SELECT') return options.find((option) => option.value === value)?.label ?? String(value);
  if (schema.type === 'MULTI_SELECT') {
    const values = Array.isArray(value) ? value : [];
    return values.length ? values.map((entry) => options.find((option) => option.value === entry)?.label ?? String(entry)).join(', ') : 'None';
  }
  if ((schema.type === 'INTEGER' || schema.type === 'DECIMAL') && typeof value === 'number') {
    const unit = typeof schema.unit === 'string' ? schema.unit : '';
    const number = unit === 'year' ? String(value) : new Intl.NumberFormat('en-US').format(value);
    return !unit || SAID_BY_LABEL.has(unit) ? number : `${number} ${value === 1 ? unit.replace(/s$/, '') : unit}`;
  }
  return String(value);
}

export const areaOf = (factKey: string): string => getFactDefinition(factKey).scope;
