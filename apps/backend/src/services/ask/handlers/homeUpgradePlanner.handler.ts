// Moved out of askOrchestrator.service.ts unchanged (decomposition phase 1, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { sourceRef, withSources } from '../composition/sourceAuthorization';
import { prisma } from '../../../lib/prisma';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { readableCode } from '../askFormatting';
import { HomeDigitalTwinScenarioService } from '../../homeDigitalTwinScenario.service';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { UPGRADE_COMMAND_ACTION_IDS, UPGRADE_COMMAND_MESSAGES, UPGRADE_ALL_SYSTEMS, UPGRADE_SCENARIO_ENTITY_TYPE, UPGRADE_SYSTEM_ENTITY_TYPE } from '../support/homeUpgradeCommand';
import { collectionDescriptor } from '../support/collectionDescriptor';

// Home Upgrade Planner (home-digital-twin) capability-card slice (FRD v1.57): the ninth new operation for a capability
// with none. Reads HomeDigitalTwinScenarioService.listScenarios, the call GET
// /properties/:id/home-digital-twin/scenarios makes, for the property's twin (found the way that route's controller finds
// it, without creating one). The page itself renders the twin read's recentScenarios, which stops at five and carries no
// component or run, so the page labels every group "Whole-home plans" and never shows a calculation in progress; this
// read has both, and all saved (non-archived) options. Grouped and ordered the way the page groups them. Cost, savings
// and payback are shown only when computed, never homeowner-typed, as on the page. Read-only: creating, calculating and
// recording a decision stay on the page.
type UpgradeScenarioView = Awaited<ReturnType<HomeDigitalTwinScenarioService['listScenarios']>>[number];
const UPGRADE_ACTIVE_RUN_WINDOW_MS = 5 * 60 * 1000;
// The page's own labels (HomeDigitalTwinClient).
const UPGRADE_SCENARIO_TYPE_LABELS: Record<string, string> = {
  MAINTAIN_COMPONENT: 'Maintain', REPAIR_COMPONENT: 'Repair', REPLACE_COMPONENT: 'Replace Component', UPGRADE_COMPONENT: 'Upgrade Component',
  WAIT_MONITOR: 'Wait & Monitor', ENERGY_IMPROVEMENT: 'Energy Improvement', RESILIENCE_IMPROVEMENT: 'Resilience Improvement',
  ADD_FEATURE: 'Add Feature', RENOVATION: 'Renovation', REMOVE_FEATURE: 'Remove Feature', CUSTOM: 'Custom',
};
const UPGRADE_SCENARIO_STATUS_LABELS: Record<string, string> = { DRAFT: 'Draft', READY: 'Ready', COMPUTED: 'Results Ready', FAILED: 'Compute Failed', ARCHIVED: 'Archived' };
const UPGRADE_DECISION_LABELS: Record<string, string> = { SELECTED: 'Selected', DEFERRED: 'Deferred', REJECTED: 'Rejected', CLOSED: 'Closed' };
const UPGRADE_COMPONENT_LABELS: Record<string, string> = {
  HVAC: 'HVAC System', WATER_HEATER: 'Water Heater', ROOF: 'Roof', PLUMBING: 'Plumbing', ELECTRICAL: 'Electrical Panel', INSULATION: 'Insulation',
  WINDOWS: 'Windows', SOLAR: 'Solar', APPLIANCE: 'Appliance', FLOORING: 'Flooring', EXTERIOR: 'Exterior', FOUNDATION: 'Foundation', OTHER: 'Other',
};

function upgradeImpactDisplay(scenario: UpgradeScenarioView, impactType: string): string | null {
  const impact = scenario.impacts.find((row) => row.impactType === impactType && !row.isUserSupplied);
  if (!impact) return null;
  const format = (value: number) => (impact.unit === 'USD'
    ? `$${Math.round(value).toLocaleString('en-US')}`
    : impact.unit === 'PERCENT' ? `${value}%` : `${value}${impact.unit ? ` ${impact.unit.toLowerCase()}` : ''}`);
  if (impact.valueLow != null && impact.valueHigh != null && impact.valueLow !== impact.valueHigh) return `${format(impact.valueLow)}–${format(impact.valueHigh)}`;
  if (impact.valueNumeric != null) return format(impact.valueNumeric);
  return impact.valueText ?? null;
}

/** Nothing worked out yet, or worked out from records that have changed since. */
export const needsEstimate = (scenario: { status: string; staleAt?: Date | string | null }) => scenario.status !== 'COMPUTED' || Boolean(scenario.staleAt);
/** Under a "Roof" heading, "Replace Roof" is "Replace". */
export const nameUnder = (name: string, system: string) => {
  const [full, end] = [name.trim(), ` ${system.trim()}`];
  return full.toLowerCase().endsWith(end.toLowerCase()) ? full.slice(0, -end.length).trim() || full : full;
};
/** "Repair" under "Repair Roof" says nothing more. */
const typeSays = (name: string, type: string) => name.trim().split(/\s+/)[0]?.toLowerCase() !== type.trim().split(/\s+/)[0]?.toLowerCase();
const hasFigures = (scenario: UpgradeScenarioView) => (['UPFRONT_COST', 'ANNUAL_SAVINGS', 'PAYBACK_PERIOD'] as const).some((type) => upgradeImpactDisplay(scenario, type) != null);

// IW-PRES-016 (FRD v1.89): a system's two to four saved upgrade options as a comparison strip. The only badge is
// "Selected", the homeowner's own recorded decision. There is no lowest-cost or fastest-payback badge (the figures
// are ranges that overlap) and no leading mark. The upfront cost is declared as an amount only when it is a single
// recorded figure in dollars; bars are drawn only when every option has one.
export function homeUpgradeComparison(
  key: string,
  label: string,
  rows: readonly UpgradeScenarioView[],
  isActiveRun: (scenario: UpgradeScenarioView) => boolean,
): Extract<AskPresentationBlock, { type: 'COMPARISON' }> | null {
  if (rows.length < 2 || rows.length > 6) return null;
  // Nothing to compare until at least one has figures; the list below says so once, with the way to work them out.
  if (!rows.some(hasFigures)) return null;
  const amountOf = (scenario: UpgradeScenarioView) => {
    const impact = scenario.impacts.find((row) => row.impactType === 'UPFRONT_COST' && !row.isUserSupplied);
    if (!impact || impact.unit !== 'USD' || impact.valueNumeric == null || !Number.isFinite(Number(impact.valueNumeric)) || Number(impact.valueNumeric) < 0) return null;
    if ((impact.valueLow != null && impact.valueLow !== impact.valueNumeric) || (impact.valueHigh != null && impact.valueHigh !== impact.valueNumeric)) return null;
    return { value: Number(impact.valueNumeric), currency: 'USD' };
  };
  return {
    type: 'COMPARISON', id: `home-upgrade-options-${key.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, title: `${label} options`,
    description: 'Costs, savings and payback are planning ranges, not quotes.',
    options: rows.map((scenario) => {
      const cost = upgradeImpactDisplay(scenario, 'UPFRONT_COST');
      const savings = upgradeImpactDisplay(scenario, 'ANNUAL_SAVINGS');
      const payback = upgradeImpactDisplay(scenario, 'PAYBACK_PERIOD');
      const stale = scenario.status === 'COMPUTED' && Boolean(scenario.staleAt);
      const results = isActiveRun(scenario)
        ? (scenario.latestRun?.status === 'RUNNING' ? 'Calculating' : 'Queued')
        : stale ? 'Results out of date' : UPGRADE_SCENARIO_STATUS_LABELS[scenario.status] ?? readableCode(scenario.status);
      const decision = UPGRADE_DECISION_LABELS[scenario.decisionStatus];
      const amount = amountOf(scenario);
      return {
        id: scenario.id, label: nameUnder(scenario.name, label), summary: [UPGRADE_SCENARIO_TYPE_LABELS[scenario.scenarioType] ?? readableCode(scenario.scenarioType)].find((type) => typeSays(scenario.name, type)) ?? null,
        ...(scenario.decisionStatus === 'SELECTED'
          ? { badges: [{ label: 'Selected', basis: 'You chose this option in the Home Upgrade Planner.', policyCode: 'UPGRADE_SCENARIO_SELECTED' }] }
          : {}),
        ...(amount ? { amount } : {}),
        attributes: [
          { label: 'Upfront cost', value: cost ?? 'Not calculated yet', tone: 'DEFAULT' as const },
          { label: 'Annual savings', value: savings ?? 'Not calculated yet', tone: 'DEFAULT' as const },
          { label: 'Payback', value: payback ?? 'Not calculated yet', tone: 'DEFAULT' as const },
          { label: 'Results', value: results, tone: stale || scenario.status === 'FAILED' ? 'CAUTION' as const : 'DEFAULT' as const },
          ...(decision && scenario.decisionStatus !== 'SELECTED' ? [{ label: 'Your decision', value: decision, tone: 'DEFAULT' as const }] : []),
        ],
        actions: [],
      };
    }),
    actions: [],
  };
}

export function homeUpgradeScenariosFromView(
  scenarios: readonly UpgradeScenarioView[] | null, propertyId: string, now = new Date(), manage: { canChange: boolean; archived: readonly UpgradeScenarioView[] } = { canChange: false, archived: [] },
): AskOperationResult {
  const activeRun = (scenario: UpgradeScenarioView) => Boolean(scenario.latestRun
    && (scenario.latestRun.status === 'QUEUED' || scenario.latestRun.status === 'RUNNING')
    && new Date(scenario.latestRun.startedAt).getTime() >= now.getTime() - UPGRADE_ACTIVE_RUN_WINDOW_MS);
  const safetyNotes = [...new Set((scenarios ?? []).map((scenario) => scenario.safetyBoundary).filter((note): note is string => Boolean(note)))];
  const boundary: AskPresentationBlock = {
    type: 'BOUNDARY', id: 'home-upgrade-boundary', title: 'Planning estimates, not quotes',
    body: ['Costs, savings and payback are planning ranges from your home\'s records and typical figures, not contractor quotes. Get quotes before committing.', ...safetyNotes].join(' '),
    severity: 'INFO', suggestions: [],
  };
  if (!scenarios || !scenarios.length) {
    return {
      status: 'ANSWERED', reasonCode: scenarios ? 'HOME_UPGRADE_NO_SCENARIOS' : 'HOME_UPGRADE_NOT_STARTED',
      blocks: [{
        type: 'SUMMARY', id: 'home-upgrade-summary',
        title: scenarios ? 'No saved upgrade options yet' : 'No upgrade options yet',
        body: scenarios
          ? 'Options to repair, replace, upgrade or wait appear here once they are saved for one of your home’s systems. Until then, ask “should I repair or replace my water heater?” about anything in your home.'
          : 'Your home’s systems have not been set up for comparing upgrades. You can still ask “should I repair or replace my water heater?” about anything in your home.',
        tone: 'DEFAULT', actions: [],
      }, boundary],
      suggestions: [],
    };
  }
  // Group by component and order groups the way the page does: selected, then in progress, then pinned, then newest.
  const groups = new Map<string, UpgradeScenarioView[]>();
  for (const scenario of scenarios) groups.set(scenario.componentId ?? 'WHOLE_HOME', [...(groups.get(scenario.componentId ?? 'WHOLE_HOME') ?? []), scenario]);
  const ordered = [...groups.entries()].map(([key, rows]) => {
    const sorted = [...rows].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    const component = sorted.find((row) => row.component)?.component ?? null;
    const priority = (sorted.some((row) => row.decisionStatus === 'SELECTED') ? 4 : 0) + (sorted.some(activeRun) ? 2 : 0) + (sorted.some((row) => row.isPinned) ? 1 : 0);
    return { key, rows: sorted, priority, updatedAt: new Date(sorted[0].updatedAt).getTime(), label: component ? component.label || UPGRADE_COMPONENT_LABELS[component.componentType] || readableCode(component.componentType) : 'Whole-home plans' };
  }).sort((a, b) => (b.priority - a.priority) || (b.updatedAt - a.updatedAt));
  const selected = scenarios.filter((row) => row.decisionStatus === 'SELECTED').length;
  const ready = scenarios.filter((row) => row.status === 'COMPUTED' && !row.staleAt).length;
  const outOfDate = scenarios.filter((row) => row.status === 'COMPUTED' && row.staleAt).length;
  // Options are chosen between, so they are estimated together: one system at a time, or everything when there are many.
  const waiting = manage.canChange ? ordered.map((group) => ({ ...group, count: group.rows.filter((row) => needsEstimate(row) && !activeRun(row)).length })).filter((group) => group.count > 0) : [];
  const estimate = (entityId: string, label: string, first: boolean) => ({
    id: UPGRADE_COMMAND_ACTION_IDS.COMPUTE_SYSTEM, label, message: UPGRADE_COMMAND_MESSAGES.COMPUTE_SYSTEM, operationId: 'HOME_UPGRADE_COMMAND' as const,
    interactionType: 'START_WORKFLOW' as const, entityType: UPGRADE_SYSTEM_ENTITY_TYPE, entityId, style: first ? 'PRIMARY' as const : 'SECONDARY' as const,
  });
  const estimateActions = [
    ...waiting.slice(0, waiting.length > 3 ? 2 : 3).map((group, index) => estimate(group.key, `Estimate ${group.label} (${group.count})`, index === 0)),
    ...(waiting.length > 3 ? [estimate(UPGRADE_ALL_SYSTEMS, `Estimate all ${waiting.reduce((sum, group) => sum + group.count, 0)}`, false)] : []),
  ];
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'home-upgrade-summary',
    title: `${scenarios.length} saved upgrade option${scenarios.length === 1 ? '' : 's'} across ${ordered.length} ${ordered.length === 1 ? 'system' : 'systems'}`,
    body: [
      ready
        ? `${ready} with results ready${selected ? `, ${selected} selected` : ''}.`
        : outOfDate ? (selected ? `${selected} selected.` : null)
        : `None has figures yet${selected ? `; ${selected} selected` : ''}. ${manage.canChange ? 'Choose a system to estimate all its options together, then compare them side by side.' : 'A contributor or owner can calculate them.'}`,
      outOfDate ? `${outOfDate} ${outOfDate === 1 ? 'has' : 'have'} results that are out of date because the home's records changed; ${manage.canChange ? 'update them for current figures' : 'a contributor or owner can recalculate them'}.` : null,
    ].filter(Boolean).join(' '),
    tone: outOfDate ? 'CAUTION' : 'DEFAULT',
    actions: estimateActions,
  }];
  // IW-PRES-016 (FRD v1.89): a system with two to four saved options gets a comparison strip in the page's order.
  // The canonical planner list remains below it for every system because that is where status and management actions live;
  // unlike the old read-only + Manage options pair, it is one row per saved option, not a second copy of the same list.
  const strips = ordered.map((group) => ({ group, strip: homeUpgradeComparison(group.key, group.label, group.rows, activeRun) }));
  for (const { strip } of strips) if (strip) blocks.push(strip);
  const act = (id: string, label: string, message: string, style: 'PRIMARY' | 'SECONDARY' | 'QUIET' = 'SECONDARY') =>
    ({ id, label, message, operationId: 'HOME_UPGRADE_COMMAND', interactionType: 'MUTATE_RECORD' as const, style });
  const row = (scenario: UpgradeScenarioView, archived: boolean) => {
    const cost = upgradeImpactDisplay(scenario, 'UPFRONT_COST');
    const savings = upgradeImpactDisplay(scenario, 'ANNUAL_SAVINGS');
    const payback = upgradeImpactDisplay(scenario, 'PAYBACK_PERIOD');
    const calculationAction = act(UPGRADE_COMMAND_ACTION_IDS.COMPUTE, scenario.status === 'COMPUTED' && !scenario.staleAt ? 'Update estimate' : scenario.status === 'FAILED' ? 'Try again' : scenario.status === 'COMPUTED' ? 'Update estimate' : 'Estimate', UPGRADE_COMMAND_MESSAGES.COMPUTE,
      scenario.status !== 'COMPUTED' || Boolean(scenario.staleAt) ? 'PRIMARY' : 'SECONDARY');
    return {
      id: scenario.id, title: scenario.name, description: null,
      meta: [...[UPGRADE_SCENARIO_TYPE_LABELS[scenario.scenarioType] ?? readableCode(scenario.scenarioType)].filter((type) => typeSays(scenario.name, type)), ...(UPGRADE_DECISION_LABELS[scenario.decisionStatus] ? [UPGRADE_DECISION_LABELS[scenario.decisionStatus]] : []), ...(scenario.isPinned ? ['Pinned'] : [])],
      // Three "Not calculated" lines say less than the row's own status and its Calculate button.
      ...(hasFigures(scenario) ? { attributes: [
        { label: 'Upfront cost', value: cost ?? 'Not calculated' },
        { label: 'Annual savings', value: savings ? `${savings} / year` : 'Not calculated' },
        { label: 'Payback', value: payback ?? 'Not calculated' },
      ] } : {}),
      status: archived ? 'Archived' : activeRun(scenario) ? 'Calculating' : scenario.status === 'COMPUTED' && scenario.staleAt ? 'Results out of date' : UPGRADE_SCENARIO_STATUS_LABELS[scenario.status] ?? readableCode(scenario.status),
      href: null, entityType: UPGRADE_SCENARIO_ENTITY_TYPE,
      actions: !manage.canChange ? [] : archived
        ? [act(UPGRADE_COMMAND_ACTION_IDS.RESTORE, 'Restore', UPGRADE_COMMAND_MESSAGES.RESTORE, 'PRIMARY'), act(UPGRADE_COMMAND_ACTION_IDS.DELETE, 'Delete', UPGRADE_COMMAND_MESSAGES.DELETE, 'QUIET')]
        : [
          ...(activeRun(scenario) ? [] : [calculationAction]),
          act(UPGRADE_COMMAND_ACTION_IDS.DECIDE, 'Record my decision', UPGRADE_COMMAND_MESSAGES.DECIDE, scenario.status === 'COMPUTED' && !scenario.staleAt ? 'PRIMARY' : 'SECONDARY'),
          act(UPGRADE_COMMAND_ACTION_IDS.RENAME, 'Rename', UPGRADE_COMMAND_MESSAGES.RENAME),
          act(UPGRADE_COMMAND_ACTION_IDS.ARCHIVE, 'Archive', UPGRADE_COMMAND_MESSAGES.ARCHIVE, 'QUIET'),
        ],
    };
  };
  const sections = [
    ...ordered.map((group) => ({
      id: `home-upgrade-${group.key}`, title: group.label, count: group.rows.length,
      items: group.rows.map((scenario) => row(scenario, false)),
    })),
      ...(manage.archived.length ? [{ id: 'home-upgrade-manage-archived', title: 'Archived', count: manage.archived.length, items: manage.archived.slice(0, 20).map((scenario) => row(scenario, true)) }] : []),
  ];
  blocks.push({
    type: 'GROUPED_LIST', filters: [], id: 'home-upgrade-options', title: 'Upgrade planner options',
    listDensity: 'DENSE',
    description: manage.canChange
      ? 'Compare planning results and manage each saved option. Every change is reviewed before it is saved, and a decision does not start any work.'
      : 'Saved options grouped by home system. Costs, savings and payback are planning estimates, not quotes.',
    sections,
    collection: collectionDescriptor({ sourceTotal: scenarios.length + manage.archived.length, fetchedCount: scenarios.length + manage.archived.length, sections, nextPageAvailable: false }),
    actions: [],
  });
  blocks.push(boundary);
  return { status: 'ANSWERED', reasonCode: outOfDate ? 'HOME_UPGRADE_RESULTS_STALE' : 'HOME_UPGRADE_SCENARIOS_READY', blocks, suggestions: [] };
}

// Browser run 2026-12-13: "how much value does a new roof add" and "compare solar vs heat pump upgrades" got the saved-options count with no
// answer. The planner models cost, savings and payback, not resale value; the answer says so first, then what is saved for the systems named.
const UPGRADE_VALUE_SUBJECTS: ReadonlyArray<[RegExp, string]> = [
  [/\broof/i, 'roof'], [/\bsolar/i, 'solar'], [/\bheat pump/i, 'heat pump'], [/\bkitchen/i, 'kitchen'], [/\bbath(?:room)?/i, 'bathroom'],
  [/\bwindows?\b/i, 'window'], [/\binsulat/i, 'insulation'], [/\bfurnace|\bhvac\b/i, 'HVAC'], [/\bwater heater/i, 'water heater'], [/\bsiding/i, 'siding'], [/\bdeck\b/i, 'deck'],
];
export function upgradeValueQuestion(message: string): { subjects: string[]; resale: boolean } | null {
  const subjects = UPGRADE_VALUE_SUBJECTS.filter(([pattern]) => pattern.test(message)).map(([, label]) => label);
  const resale = /\b(?:value|resale|worth|sale price|home price)\b/i.test(message);
  if (!subjects.length && !resale) return null;
  if (!resale && !/\b(?:compare|vs\.?|versus|or)\b/i.test(message)) return null;
  return { subjects, resale };
}
function scenarioMatches(scenario: UpgradeScenarioView, subject: string): boolean {
  return new RegExp(subject.replace(/\s+/g, '\\s*'), 'i').test(`${scenario.name} ${scenario.component?.label ?? ''} ${scenario.component?.componentType ?? ''}`.replace(/_/g, ' '));
}
function valueLeadTitle(scenarios: readonly UpgradeScenarioView[], asked: { subjects: string[]; resale: boolean }): string {
  if (asked.resale) return `I can’t estimate how much ${asked.subjects.length ? `a new ${asked.subjects.join(' or ')}` : 'an upgrade'} adds to your home’s value`;
  const missing = asked.subjects.filter((subject) => !scenarios.some((scenario) => scenarioMatches(scenario, subject)));
  return missing.length ? `No saved ${missing.join(' or ')} option to compare yet` : `Comparing your ${asked.subjects.join(' and ')} options`;
}
function valueLeadBody(scenarios: readonly UpgradeScenarioView[], asked: { subjects: string[]; resale: boolean }): string {
  const found = asked.subjects.filter((subject) => scenarios.some((scenario) => scenarioMatches(scenario, subject)));
  const missing = asked.subjects.filter((subject) => !found.includes(subject));
  return [
    asked.resale ? 'The upgrade planner estimates cost, yearly savings and payback, not resale value; a local agent’s comparable sales are the way to judge that.' : null,
    found.length ? `Your saved ${found.join(' and ')} option${found.length === 1 ? ' is' : 's are'} below.` : null,
    missing.length ? `You have no ${missing.join(' or ')} option saved in the planner.` : null,
  ].filter(Boolean).join(' ');
}

async function homeUpgradeScenariosResult(propertyId: string, canChange: boolean, message = ''): Promise<AskOperationResult> {
  // The scenarios route's controller looks the twin up the same way; Ask never creates one (that is the page's init).
  const twin = await prisma.homeDigitalTwin.findUnique({ where: { propertyId }, select: { id: true } });
  if (!twin) return withSources(homeUpgradeScenariosFromView(null, propertyId), []);
  const service = new HomeDigitalTwinScenarioService();
  let active = await service.listScenarios(twin.id, {});
  // Archived options are listed only to a contributor or owner, for the Restore and Delete actions.
  let archived = canChange ? (await service.listScenarios(twin.id, { includeArchived: true })).filter((scenario) => scenario.isArchived) : [];
  const hvacOnly = /\b(?:furnace|hvac|heat pump|air conditioner)\b/i.test(message)
    && !/\b(?:solar|roof|kitchen|bathroom|window|insulation|battery|siding|deck|flooring|remodel)\b/i.test(message);
  if (hvacOnly) {
    const isHvac = (scenario: UpgradeScenarioView) => /\b(?:furnace|hvac|heat pump|air conditioner|heating|cooling)\b/i.test(`${scenario.name} ${scenario.component?.label ?? ''} ${scenario.component?.componentType ?? ''}`);
    active = active.filter(isHvac);
    archived = archived.filter(isHvac);
  }
  // FR-AUT-1: the twin and the saved options listed.
  const result = homeUpgradeScenariosFromView(active, propertyId, new Date(), { canChange, archived });
  // The planner has estimated savings and payback, not a percentage return; say so rather than let payback stand in for ROI unannounced (also when nothing is saved).
  const ROI_NOTE = 'The planner shows each option\'s estimated cost, savings and payback; it does not calculate a percentage return on investment.';
  const asksRoi = /\b(?:roi|return on investment)\b/i.test(message);
  const summary = result.blocks.find((block) => block.type === 'SUMMARY');
  const asksValue = upgradeValueQuestion(message);
  if (hvacOnly && active.length === 0) {
    if (summary?.type === 'SUMMARY') {
      summary.title = 'No saved furnace replacement options';
      summary.body = `You haven't saved any furnace or HVAC options yet, so there is nothing to compare.${asksRoi ? ' Each saved option shows its estimated cost, savings and payback; Cozy does not calculate a percentage return on investment.' : ''}`;
      // The way back is the same read without the filter. The estimates note describes figures that are not shown, so it stays out of an empty answer.
      // A way to create the missing option: the repair-or-replace decision is the same question the homeowner would ask (hvacDecision.handler.ts), owner-only like every start.
      summary.actions = [...(canChange ? [{ id: 'hvac-decision-start', label: 'Compare repair vs replace for my furnace', message: 'Should I repair or replace my furnace?', operationId: 'HVAC_DECISION_START' as const, interactionType: 'START_WORKFLOW' as const, style: 'PRIMARY' as const }] : []), { id: 'home-upgrade-show-all', label: 'Show all saved upgrade options', message: 'Show my saved upgrade options', operationId: 'HOME_UPGRADE_SCENARIOS', interactionType: 'START_WORKFLOW', style: 'SECONDARY' }];
      result.blocks = result.blocks.filter((block) => block.id !== 'home-upgrade-boundary');
    }
  } else if (asksValue && summary?.type === 'SUMMARY') {
    summary.title = valueLeadTitle(active, asksValue);
    summary.body = `${valueLeadBody(active, asksValue)} ${summary.body}`;
  } else if (asksRoi && summary?.type === 'SUMMARY') {
    summary.body = `${summary.body} ${ROI_NOTE}`;
  }
  return withSources(result, [sourceRef('HomeDigitalTwin', twin.id), ...[...active, ...archived].map((scenario) => sourceRef('HomeTwinScenario', String(scenario.id)))]);
}

registerCapabilityHandler('home-digital-twin.scenarios', async (envelope, deps) => {
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, envelope.propertyId!);
  return homeUpgradeScenariosResult(envelope.propertyId!, access.role !== 'VIEWER', envelope.message);
});
