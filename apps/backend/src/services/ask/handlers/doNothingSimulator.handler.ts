// Moved out of askOrchestrator.service.ts unchanged (decomposition phase 1, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { sourceRef, withSources } from '../composition/sourceAuthorization';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { ensurePropertyAccess } from '../askHandlerSupport';
import {
  DEDUCTIBLE_LABELS, DO_NOTHING_PROPERTY_ENTITY_TYPE, DO_NOTHING_SCENARIO_ACTION_IDS, DO_NOTHING_SCENARIO_ENTITY_TYPE, DO_NOTHING_SCENARIO_MESSAGES,
} from '../support/doNothingScenarioCommand';
import { DoNothingSimulatorService } from '../../doNothingSimulator.service';
import { humanDate } from '../askFormatting';
import { DO_NOTHING_RUN_ACTION_ID, DO_NOTHING_RUN_MESSAGE } from '../support/homeToolRunConstants';
import { collectionDescriptor } from '../support/collectionDescriptor';

// Do-Nothing Simulator capability-card slice (FRD v1.68): the nineteenth new operation for a capability with none (the
// v1.47 "needs a product decision" label did not hold: runs and scenarios are stored and no model is called). Reads
// DoNothingSimulatorService.getLatestRun and listScenarios with no filter, the two GETs the page makes on load (the
// latest-run route also builds a financial-context envelope and emits TOOL_USED analytics; Ask does neither). OWNER
// floor: the routes admit any member, but assertPropertyForUser only admits the primary homeowner profile and throws a
// plain Error, which the page turns into a 500; Ask says who can see it. getLatestRun refuses while coverage records
// conflict (also a 500 on the page); Ask says to resolve them first. A stale, failed or low-confidence run is disclosed,
// not presented as current. Reading never runs a simulation. Saving, changing and deleting a scenario are the confirmed DO_NOTHING_SCENARIO_COMMAND (FRD v1.336).
type DoNothingRunView = Extract<Awaited<ReturnType<DoNothingSimulatorService['getLatestRun']>>, { exists: true }>['run'];
type DoNothingScenarioView = Awaited<ReturnType<DoNothingSimulatorService['listScenarios']>>['scenarios'][number];
const doNothingMoney = (cents: number | null | undefined) => (cents == null ? null : `$${Math.round(cents / 100).toLocaleString('en-US')}`);
const DO_NOTHING_SEVERITY_LABELS: Record<string, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' };
const DO_NOTHING_SECTION_ITEM_LIMIT = 100;
const formatUsdRanges = (text: string): string =>
  text
    .replace(/\b(\d[\d,]*)\s*[-–]\s*(\d[\d,]*)\s*USD\b/gi, (_, a: string, b: string) => `$${Number(a.replace(/,/g, '')).toLocaleString('en-US')}–$${Number(b.replace(/,/g, '')).toLocaleString('en-US')}`)
    .replace(/\b(\d[\d,]*)\s*USD\b/gi, (_, a: string) => `$${Number(a.replace(/,/g, '')).toLocaleString('en-US')}`);
/** The model adds up points, which have no scale a homeowner could read; the size of the change is what they can use. */
export const riskChangeWords = (points: number | null | undefined): string => (points == null ? 'Not estimated' : points <= 0 ? 'About the same' : points < 10 ? 'A little higher' : points < 22 ? 'Higher' : 'Much higher');
/** What the model's own notes mean, by their code or name: stored runs keep the words they were written with. */
const PLAIN_DRIVERS: Record<string, { title: string; detail: string }> = {
  MAINT_ADHERENCE_SIGNAL: { title: 'Few recorded tasks are marked done', detail: 'This lowers how well-kept the home looks. If you’ve done upkeep that isn’t recorded, mark it done for a closer estimate.' },
  RISK_ACCUMULATION_PATTERN: { title: 'Several jobs are being put off at once', detail: 'Problems left together tend to cost more than each would alone.' },
  COVERAGE_GAP_SIGNAL: { title: 'Some repairs may not be covered', detail: 'Gaps in insurance or warranty cover would leave you paying more of the bill.' },
};
const PLAIN_TRACE: Record<string, { label: string; detail?: string }> = {
  'Shared coverage gap signal applied': { label: 'Some repairs may not be covered', detail: PLAIN_DRIVERS.COVERAGE_GAP_SIGNAL.detail },
  'Shared maintenance adherence signal applied': { label: 'Your recorded upkeep', detail: PLAIN_DRIVERS.MAINT_ADHERENCE_SIGNAL.detail },
  'Shared savings realization signal applied': { label: 'Savings you’ve already made' },
  'Claims recurrence sensitivity applied': { label: 'Your past insurance claims' },
  'Home event maintenance history included': { label: 'Repairs in your home’s history' },
  'Deductible strategy impact modeled': { label: 'Your insurance deductible' },
  'Warranty posture applied': { label: 'Whether warranties are kept up' },
  'Avoidable major-loss scenario included': { label: 'One large repair that could be avoided' },
  'Minimum intervention path identified': { label: 'A few actions could lower this' },
};
const displayText = (value: unknown): string | null => typeof value === 'string' && value.trim() ? formatUsdRanges(value.trim()) : null;

export function doNothingSimulationFromView(
  view: { run: DoNothingRunView | null; scenarios: readonly DoNothingScenarioView[] } | 'PRIMARY_OWNER_ONLY' | 'COVERAGE_CONFLICT',
  propertyId: string,
  canChange = false,
): AskOperationResult {
  // FRD v1.336: saving and changing scenarios is a contributor's step on the primary owner's record.
  const addScenario = canChange ? [{
    id: DO_NOTHING_SCENARIO_ACTION_IDS.CREATE, label: 'Add a scenario', interactionType: 'START_WORKFLOW' as const, message: DO_NOTHING_SCENARIO_MESSAGES.CREATE,
    operationId: 'DO_NOTHING_SCENARIO_COMMAND' as const, entityType: DO_NOTHING_PROPERTY_ENTITY_TYPE, entityId: propertyId, style: 'SECONDARY' as const,
  }] : [];
  // The answer reaches only the home's primary account holder, who can run the simulation from it, inside Ask.
  const runAction = (label: string) => ({ id: DO_NOTHING_RUN_ACTION_ID, label, interactionType: 'START_WORKFLOW' as const, message: DO_NOTHING_RUN_MESSAGE, operationId: 'DO_NOTHING_SIMULATION_RUN', style: 'PRIMARY' as const });
  const boundary: AskPresentationBlock = {
    type: 'BOUNDARY', id: 'do-nothing-boundary', title: 'An estimate, not a prediction',
    body: 'The simulation models likely costs and risks from what is recorded for this home. Actual outcomes depend on weather, wear and prices, so treat the ranges as a guide to what to act on first.',
    severity: 'INFO', suggestions: [],
  };
  if (view === 'PRIMARY_OWNER_ONLY') {
    return {
      status: 'BLOCKED', reasonCode: 'DO_NOTHING_PRIMARY_OWNER_ONLY',
      blocks: [{
        type: 'SUMMARY', id: 'do-nothing-summary', title: 'Only the home\'s primary owner can see this estimate',
        body: 'It is kept for the home\'s primary account holder, so it can\'t be shown here.',
        tone: 'CAUTION', actions: [],
      }],
      suggestions: [],
    };
  }
  if (view === 'COVERAGE_CONFLICT') {
    return {
      status: 'BLOCKED', reasonCode: 'DO_NOTHING_COVERAGE_CONFLICT',
      blocks: [{
        type: 'SUMMARY', id: 'do-nothing-summary', title: 'Resolve conflicting coverage records first',
        body: 'Some insurance records for this home disagree with each other, and the simulation depends on them. Once the conflicting coverage is resolved, the latest simulation can be shown.',
        tone: 'CAUTION', actions: [],
      }, boundary],
      suggestions: [],
    };
  }
  const { run, scenarios } = view;
  const scenarioItems = scenarios.slice(0, DO_NOTHING_SECTION_ITEM_LIMIT).map((scenario) => ({
    id: scenario.id,
    title: scenario.name,
    description: `${scenario.horizonMonths} months`,
    meta: [
      scenario.inputOverrides.skipMaintenance ? 'Skips maintenance' : null,
      scenario.inputOverrides.skipWarranty ? 'Skips warranty' : null,
      scenario.inputOverrides.riskTolerance ? `${DO_NOTHING_SEVERITY_LABELS[scenario.inputOverrides.riskTolerance] ?? scenario.inputOverrides.riskTolerance} risk tolerance` : null,
      scenario.inputOverrides.deductibleStrategy && scenario.inputOverrides.deductibleStrategy !== 'UNCHANGED' ? `Deductible: ${DEDUCTIBLE_LABELS[scenario.inputOverrides.deductibleStrategy] ?? scenario.inputOverrides.deductibleStrategy}` : null,
      scenario.inputOverrides.cashBufferCents != null ? `Cash buffer ${doNothingMoney(scenario.inputOverrides.cashBufferCents)}` : null,
    ].filter((value): value is string => Boolean(value)),
    status: 'Saved',
    entityType: DO_NOTHING_SCENARIO_ENTITY_TYPE,
    actions: canChange ? (['EDIT', 'DELETE'] as const).map((kind) => ({
      id: DO_NOTHING_SCENARIO_ACTION_IDS[kind], label: kind === 'EDIT' ? 'Change' : 'Delete', message: DO_NOTHING_SCENARIO_MESSAGES[kind],
      operationId: 'DO_NOTHING_SCENARIO_COMMAND' as const, interactionType: 'MUTATE_RECORD' as const, style: kind === 'EDIT' ? 'SECONDARY' as const : 'QUIET' as const,
    })) : [],
  }));
  if (!run) {
    const blocks: AskPresentationBlock[] = [{
      type: 'SUMMARY', id: 'do-nothing-summary', title: 'No estimate yet',
      body: `See what putting off upkeep across your whole home could cost over 6 to 36 months.${scenarios.length ? ` ${scenarios.length} scenario${scenarios.length === 1 ? ' is' : 's are'} saved.` : ''} Run one below; nothing runs until you confirm.`,
      tone: 'DEFAULT', actions: [runAction('Estimate it'), ...addScenario],
    }];
    if (scenarioItems.length) {
      const sections = [{ id: 'do-nothing-scenarios', title: 'Saved scenarios', count: scenarioItems.length, items: scenarioItems }];
      blocks.push({ type: 'GROUPED_LIST', filters: [], id: 'do-nothing-items', title: 'Saved scenarios', description: 'Saved with their assumptions; none has been run yet.', sections, collection: collectionDescriptor({ sourceTotal: scenarioItems.length, fetchedCount: scenarioItems.length, sections, nextPageAvailable: false }), actions: [] });
    }
    blocks.push(boundary);
    return { status: 'ANSWERED', reasonCode: 'DO_NOTHING_NO_RUN', blocks, suggestions: [] };
  }
  const scenarioName = run.scenarioId ? scenarios.find((scenario) => scenario.id === run.scenarioId)?.name ?? null : null;
  const low = doNothingMoney(run.expectedCostDeltaCentsMin);
  const high = doNothingMoney(run.expectedCostDeltaCentsMax);
  const likelihood = run.incidentLikelihood ? DO_NOTHING_SEVERITY_LABELS[run.incidentLikelihood] ?? run.incidentLikelihood : null;
  const confidence = DO_NOTHING_SEVERITY_LABELS[run.confidence] ?? run.confidence;
  const costRange = low && high ? (low === high ? low : `${low} to ${high}`) : null;
  const ranAt = humanDate(new Date(run.computedAt));
  // FRD v1.404: the lead is the service's own summary sentence (the page's result card), with the figures as chips and a key-figures row.
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'do-nothing-summary',
    title: `If upkeep across your home is put off for ${run.horizonMonths} months`,
    body: [
      run.status === 'STALE' ? `Out of date: something recorded for the home has changed since this ran on ${ranAt}. Run it again for current figures; these are the old ones.` : null,
      displayText(run.summary)?.replace(/\bFocus first on\s+/i, 'First step: ') ?? (costRange ? `Estimated extra cost: ${costRange}.` : 'The simulation finished.'),
      scenarioName ? `Run for \u201C${scenarioName}\u201D.` : null,
    ].filter(Boolean).join(' '),
    tone: run.status === 'STALE' || run.incidentLikelihood === 'HIGH' ? 'CAUTION' : 'DEFAULT',
    chips: [
      ...(run.status === 'STALE' ? [{ label: 'Out of date', tone: 'CAUTION' as const }] : []),
      { label: `${confidence} confidence`, tone: run.confidence === 'LOW' ? 'CAUTION' : 'DEFAULT' },
      ...(likelihood ? [{ label: `${likelihood} incident likelihood`, tone: run.incidentLikelihood === 'HIGH' ? 'CAUTION' as const : 'DEFAULT' as const }] : []),
      // A summary holds four chips: an out-of-date run gives this one up (the title already says how many months).
      ...(run.status === 'STALE' ? [] : [{ label: `${run.horizonMonths}-month horizon`, tone: 'DEFAULT' as const }]),
      { label: `Run ${ranAt}`, tone: 'DEFAULT' as const },
    ],
    actions: [runAction(run.status === 'STALE' ? 'Update my estimate' : 'Run it again'), ...addScenario],
  }, {
    type: 'METRIC_ROW', id: 'do-nothing-metrics', title: run.status === 'STALE' ? `Figures from ${ranAt}` : 'Key figures',
    metrics: [
      { label: 'Horizon', value: `${run.horizonMonths} months`, tone: 'DEFAULT' },
      { label: 'Extra cost if delayed', value: costRange ?? 'Not estimated', tone: costRange ? 'CAUTION' : 'DEFAULT' },
      { label: 'Chance of problems', value: riskChangeWords(run.riskScoreDelta), detail: run.riskScoreDelta ? 'Compared with keeping up with upkeep' : null, tone: run.riskScoreDelta ? 'CAUTION' : 'DEFAULT' },
      { label: 'Incident likelihood', value: likelihood ?? 'Not estimated', tone: run.incidentLikelihood === 'HIGH' ? 'CAUTION' : 'DEFAULT' },
      { label: 'Confidence', value: confidence, tone: run.confidence === 'LOW' ? 'CAUTION' : 'DEFAULT' },
    ],
  }];
  // An out-of-date run says so in its opening line, before any figure.
  if (run.status !== 'READY' && run.status !== 'STALE') {
    blocks.push({
      type: 'LIMITATION', id: 'do-nothing-status', title: 'This run did not finish cleanly',
      body: 'The last simulation ended with an error, so these figures may be incomplete. Run it again.',
      severity: 'CAUTION',
    });
  } else if (run.confidence === 'LOW') {
    blocks.push({
      type: 'LIMITATION', id: 'do-nothing-status', title: 'Low-data run',
      body: 'Key history was limited, so this run is directional. Adding policy, claims and maintenance history makes it stronger.',
      severity: 'INFO',
    });
  }
  // FRD v1.405: the findings are one visual board (cost bars, tone-accented driver cards, numbered steps, a collapsed trace) instead of four plain lists.
  type Tone = 'DEFAULT' | 'POSITIVE' | 'CAUTION' | 'CRITICAL';
  const severityBadge = (value: string | null | undefined, suffix: string): { label: string; tone: Tone } => ({
    label: `${DO_NOTHING_SEVERITY_LABELS[value ?? ''] ?? displayText(value) ?? 'Unknown'} ${suffix}`,
    tone: value === 'HIGH' ? 'CRITICAL' : value === 'MEDIUM' ? 'CAUTION' : 'DEFAULT',
  });
  const nextStepOperationIds = new Set(run.nextSteps.map((step) => step.action?.operationId).filter(Boolean));
  const driverAction = (code: string) => {
    const action = code === 'AGING_SYSTEMS' || code === 'AGING_REPAIR_COST'
      ? { id: 'review-aging-items', label: 'Review aging items', message: 'Show my appliance failure risks', operationId: 'APPLIANCE_FAILURE_RISK' }
      : code === 'COVERAGE_GAP_SIGNAL' || code === 'COVERAGE_GAP_COST' || code === 'DEDUCTIBLE_PRESSURE'
        ? { id: 'review-coverage-gaps', label: 'Review coverage gaps', message: 'Show my current coverage gaps', operationId: 'COVERAGE_GAPS' }
        : code === 'MAINTENANCE_DEFERRAL' || code === 'MAINT_ADHERENCE_SIGNAL' || code === 'DEFERRED_MAINTENANCE_COST'
          ? { id: 'review-overdue-maintenance', label: 'Review maintenance', message: 'Show my overdue maintenance tasks', operationId: 'MAINTENANCE_STATUS' }
          : null;
    if (!action || nextStepOperationIds.has(action.operationId)) return [];
    return [{ ...action, interactionType: 'CONVERSATION_CONTINUE' as const, entityType: 'PROPERTY', entityId: propertyId, style: 'SECONDARY' as const }];
  };
  const driverCards = (drivers: readonly { code: string; title: string; detail: string; severity: string }[], prefix: string) => drivers.flatMap((driver, index) => {
    const plain = PLAIN_DRIVERS[driver?.code];
    const title = plain?.title ?? displayText(driver?.title);
    const actions = canChange ? driverAction(driver.code) : [];
    return title ? [{ id: `${prefix}-${index}`, title, detail: plain?.detail ?? displayText(driver.detail), badge: severityBadge(driver.severity, 'severity'), entityType: actions.length ? 'PROPERTY' : undefined, actions: actions.length ? actions : undefined }] : [];
  }).slice(0, DO_NOTHING_SECTION_ITEM_LIMIT);
  const lossBars = run.outputs.biggestAvoidableLosses.flatMap((loss, index) => {
    const title = displayText(loss?.title);
    if (!title) return [];
    const min = doNothingMoney(loss.estCostCentsMin);
    const max = doNothingMoney(loss.estCostCentsMax);
    const lowCents = loss.estCostCentsMin ?? loss.estCostCentsMax;
    const highCents = loss.estCostCentsMax ?? loss.estCostCentsMin;
    return [{
      id: `loss-${index}`, title, detail: displayText(loss.detail),
      valueLabel: min && max ? (min === max ? min : `${min} to ${max}`) : null,
      range: lowCents != null && highCents != null ? { min: lowCents / 100, max: highCents / 100 } : null,
    }];
  }).slice(0, DO_NOTHING_SECTION_ITEM_LIMIT);
  const stepItems = run.nextSteps.flatMap((step, index) => {
    const title = displayText(step?.title);
    const action = step.action;
    return title ? [{
      id: `step-${index}`, title, detail: displayText(step.detail), badge: severityBadge(step.priority, 'priority'),
      ...(action && canChange ? {
        entityType: action.entityType,
        actions: [{
          id: action.id, label: action.label, message: action.message, operationId: action.operationId,
          interactionType: action.interactionType, entityType: action.entityType, entityId: action.entityId, style: 'SECONDARY' as const,
        }],
      } : {}),
    }] : [];
  }).slice(0, DO_NOTHING_SECTION_ITEM_LIMIT);
  // The trace lists every input the model looked at; only the steps that moved the estimate are shown, and the rest are counted.
  const traceEntries = run.decisionTrace.flatMap((entry, index) => {
    const label = displayText(entry?.label);
    const plain = label ? PLAIN_TRACE[label] : undefined;
    return label ? [{ index, label: plain?.label ?? label, detail: plain?.detail ?? displayText(entry.detail), impact: entry.impact }] : [];
  });
  const traceMoved = traceEntries.filter((entry) => entry.impact === 'POSITIVE' || entry.impact === 'NEGATIVE').slice(0, DO_NOTHING_SECTION_ITEM_LIMIT);
  const traceNeutral = traceEntries.length - traceEntries.filter((entry) => entry.impact === 'POSITIVE' || entry.impact === 'NEGATIVE').length;
  // What to do comes before what it was worked out from.
  const boardSections = [
    ...(stepItems.length ? [{ id: 'do-nothing-next', title: 'Start with these', layout: 'STEPS' as const, items: stepItems }] : []),
    ...(lossBars.length ? [{ id: 'do-nothing-losses', title: 'What could cost you most', layout: 'BARS' as const, items: lossBars }] : []),
    ...(driverCards(run.outputs.topRiskDrivers, 'risk').length ? [{ id: 'do-nothing-risks', title: 'What makes problems likelier', layout: 'CARDS' as const, items: driverCards(run.outputs.topRiskDrivers, 'risk') }] : []),
    ...(driverCards(run.outputs.topCostDrivers, 'cost').length ? [{ id: 'do-nothing-costs', title: 'What pushes the cost up', layout: 'CARDS' as const, items: driverCards(run.outputs.topCostDrivers, 'cost') }] : []),
    ...(traceMoved.length ? [{
      id: 'do-nothing-trace', title: 'How this was worked out', layout: 'DISCLOSURE' as const,
      summary: `${traceMoved.length} ${traceMoved.length === 1 ? 'step moved' : 'steps moved'} the estimate${traceNeutral ? `; ${traceNeutral} more had no effect` : ''}.`,
      items: traceMoved.map((entry) => ({
        id: `trace-${entry.index}`, title: entry.label, detail: entry.detail,
        badge: { label: entry.impact === 'POSITIVE' ? 'Lowers the estimate' : 'Raises the estimate', tone: entry.impact === 'POSITIVE' ? 'POSITIVE' as const : 'CAUTION' as const },
      })),
    }] : []),
  ];
  if (boardSections.length) {
    blocks.push({ type: 'INSIGHT_BOARD', id: 'do-nothing-board', title: run.status === 'STALE' ? `What to do, and what drove the ${ranAt} estimate` : 'What to do, and why', description: run.status === 'STALE' ? 'These are the old figures. Update the estimate for current ones.' : 'From the latest run. Run it again to change the horizon or use a saved scenario.', sections: boardSections });
  }
  if (scenarioItems.length) {
    const scenarioSections = [{ id: 'do-nothing-scenarios', title: 'Saved scenarios', count: scenarioItems.length, items: scenarioItems }];
    blocks.push({ type: 'GROUPED_LIST', filters: [], id: 'do-nothing-items', title: 'Saved scenarios', description: 'Change or delete a scenario, or run one again.', listDensity: 'DENSE', sections: scenarioSections, collection: collectionDescriptor({ sourceTotal: scenarioItems.length, fetchedCount: scenarioItems.length, sections: scenarioSections, nextPageAvailable: false }), actions: [] });
  }
  blocks.push(boundary);
  return { status: 'ANSWERED', reasonCode: 'DO_NOTHING_READY', blocks, suggestions: [] };
}

async function doNothingSimulationResult(propertyId: string, userId: string, canChange: boolean): Promise<AskOperationResult> {
  const service = new DoNothingSimulatorService();
  try {
    const { scenarios } = await service.listScenarios(propertyId, userId);
    const latest = await service.getLatestRun(propertyId, userId);
    const run = latest.exists ? latest.run : null;
    // FR-AUT-1: the latest run and the saved scenarios that support this answer.
    return withSources(doNothingSimulationFromView({ run, scenarios }, propertyId, canChange), [...(run?.id ? [sourceRef('DoNothingSimulationRun', String(run.id))] : []), ...scenarios.map((scenario) => sourceRef('DoNothingScenario', String(scenario.id)))]);
  } catch (error) {
    if ((error as { code?: string })?.code === 'COVERAGE_CONFLICT_REVIEW_REQUIRED') return withSources(doNothingSimulationFromView('COVERAGE_CONFLICT', propertyId), []);
    if (error instanceof Error && error.message === 'Property not found or access denied.') return withSources(doNothingSimulationFromView('PRIMARY_OWNER_ONLY', propertyId), []);
    throw error;
  }
}

registerCapabilityHandler('do-nothing-simulator.latest', async (envelope, deps) => {
  const access = await (deps.propertyAccess ?? ensurePropertyAccess(envelope.userId, envelope.propertyId!));
  return doNothingSimulationResult(envelope.propertyId!, envelope.userId, access.role !== 'VIEWER');
});
