// Ask handler support: the text of a clarification option. Normally the operation's first supported job; where that line does not say what the
// homeowner would get (so two options look alike), the label is stated here. Facts only: each must be true of the operation's answer.
import { getAskOperationDefinition, type AskOperationId } from '../askOperationRegistry';
import { ASK_DEFAULT_LANGUAGE, type AskLanguageCode } from '../askLanguageRegistry';

const LABEL_OVERRIDES: Readonly<Partial<Record<AskOperationId, string>>> = Object.freeze({
  GUIDANCE_JOURNEY_CONTINUE: 'View current guided journey steps',
  // Short, comparable choices: the operation's long capability sentence would dominate the card.
  PERMIT_TRACKER_STATUS: 'Review permit records',
  PROJECT_TRACKER_PROJECTS: 'Review contractor projects',
  // Homeowner-friendly wording (F10): never expose internal developer job descriptions in clarification options.
  OPERATIONAL_WORK_UPDATE: 'Update or complete a tracked home task',
  INTELLIGENCE_ENVELOPE_QUERY: 'Review home intelligence updates',
  HOME_EVENT_RADAR_FEED: 'Review monitored home events and radar alerts',
  INSPECTION_FINDINGS: 'Review inspection findings for this home',
  INSPECTION_FINDING_UPDATE: 'Update or resolve an inspection finding',
  DOCUMENT_PROMOTION_REVIEW: 'Review items extracted from uploaded documents',
  DOCUMENT_PROMOTION_CONFIRM: 'Confirm or reject an extracted document item',
  INCIDENT_CONTINUATION: 'Follow up on a home incident or insurance claim',
  CLAIM_FILE: 'Start an insurance or warranty claim',
  CLAIM_TRANSITION: 'Update the status of a recorded claim',
  PROPERTY_SUMMARY: 'Review my home record and what is missing',
  HOME_RECORD_EXPORT: 'Export my home record as a PDF',
  HOME_DIGITAL_WILL: 'Review my home continuity plan',
  HOME_STATUS_BOARD: 'Check the condition of appliances and systems',
  HOME_ACTIONS: 'See what needs attention first',
  COVERAGE_COMPARISON_STATUS: 'Compare my policy with other quotes',
  COVERAGE_REVIEW_STATUS: 'Questions to ask about my policy',
  COVERAGE_GAPS: 'Review insurance and warranty gaps',
  // The capital timeline accepts a 5-year or 10-year horizon (parseCapitalTimelineHorizonRequest); the upkeep budget is a yearly view.
  SELLER_PREP_CHECKLIST: 'Get the home ready to sell (seller-prep checklist)',
  HOME_UPGRADE_SCENARIOS: 'See saved upgrade options, costs, and savings',
  CAPITAL_RESERVE_PLAN: 'Plan reserves for major future home expenses',
  ROOM_PLANT_RECOMMENDATIONS: 'Get plant recommendations for my rooms',
  PLANT_CARE_OUTLOOK: 'Check plant care tips for this home',
});

export function clarificationLabelFor(operationId: AskOperationId, language: AskLanguageCode = ASK_DEFAULT_LANGUAGE): string {
  const override = LABEL_OVERRIDES[operationId];
  if (override) return override;
  const definition = getAskOperationDefinition(operationId);
  const raw = definition.semantic.languagePacks[language]?.supportedJobs[0] ?? definition.semantic.supportedJobs[0];
  const capitalized = raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
  return withinOptionLabelLimit(capitalized);
}

/** Keep clarification chips concise and scannable. */
const OPTION_LABEL_LIMIT = 88;
function withinOptionLabelLimit(label: string): string {
  if (label.length <= OPTION_LABEL_LIMIT) return label;
  const cut = label.slice(0, OPTION_LABEL_LIMIT - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length).replace(/[,;:]$/, '')}…`;
}

export const UPGRADE_OBJECTIVE_REASON = 'UPGRADE_OBJECTIVE_UNKNOWN';

// When the homeowner asks which upgrades are worth doing without saying why, each option names the goal it serves. Facts only: each is what the operation answers.
const UPGRADE_OBJECTIVE_LABELS: Readonly<Partial<Record<AskOperationId, string>>> = Object.freeze({
  SELLER_PREP_CHECKLIST: 'Resale value: what to fix or improve before selling (seller-prep checklist)',
  HOME_UPGRADE_SCENARIOS: 'Comfort or energy savings: my saved upgrade options and what they would cost and save',
  APPLIANCE_FAILURE_RISK: 'Maintenance risk: which appliances and systems are old enough to be likely to fail',
});

export function upgradeObjectiveLabelFor(operationId: AskOperationId, language: AskLanguageCode = ASK_DEFAULT_LANGUAGE): string {
  return UPGRADE_OBJECTIVE_LABELS[operationId] ?? clarificationLabelFor(operationId, language);
}
