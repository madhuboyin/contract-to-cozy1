import type { HouseholdRole } from '@prisma/client';
import type { AskPresentationBlock } from '../../productFramework/ask/ask.contract';
import type { ComposedSkillContextEntry } from '../skills/context/skillContext.contract';
import { isAskActionAllowedForHouseholdRole } from './askAudiencePresentation';
import { getAskOperationDefinition, type AskOperationId, type AskOperationResult } from './askOperationRegistry';
import type { AskAnswerTrustEvidence, AskAuthoritativeSourceEvidence } from './askTrust.contract';
import { isReceiptFollowUpAction } from './support/receiptFollowUps';
import { isAlsoAnswerAction } from './support/alsoAnswer';
import { PROPERTY_AREA_CAPTURE_SCOPES } from '../../modules/propertyContext/catalog/featureRequirementRegistry';
import { DIY_FILTER_ACTION_IDS } from './support/diyTemplateBrowseFilter';
import { isActionEnrichmentActionDeclared } from './actionEnrichment/actionEnrichmentRegistry';

type AskAction = Extract<AskPresentationBlock, { type: 'SUMMARY' }>['actions'][number];

const OPERATION_BOUNDARIES: Partial<Record<AskOperationId, ReadonlySet<string>>> = {
  MAINTENANCE_STATUS: new Set(['maintenance-purchase-date-missing', 'maintenance-record-boundary']),
  COVERAGE_GAPS: new Set(['coverage-boundary', 'insurance-policy-add']),
  OWNERSHIP_COSTS: new Set(['ownership-cost-lens-boundary', 'ownership-cost-change-boundary', 'ownership-cost-forecast-boundary', 'ownership-cost-buffer-boundary']),
  HOME_ACTIONS: new Set(['home-actions-boundary', 'home-actions-producer-unavailable', 'focused-home-action-boundary']),
  REPLACEMENT_GUIDANCE: new Set(['repair-replace-boundary']),
  REFINANCE_ANALYSIS: new Set(['refinance-boundary']),
  SELL_HOLD_RENT_ANALYSIS: new Set(['sell-hold-rent-boundary']),
  // The checklist's own "preparation guidance, not a listing or disclosure determination" block. Without this entry the gate removed it from every seller-prep answer (INAPPLICABLE_BOUNDARY_REMOVED).
  SELLER_PREP_CHECKLIST: new Set(['seller-prep-boundary']),
  BREAK_EVEN_ANALYSIS: new Set(['break-even-boundary']),
  NEIGHBORHOOD_CHANGE_FEED: new Set(['neighborhood-change-boundary']),
  PAST_HAZARD_EXPOSURE: new Set(['past-hazard-boundary']),
  ENVIRONMENT_REPORT: new Set(['environment-report-boundary']),
  ENVIRONMENT_REPORT_COMMAND: new Set(['environment-report-boundary']),
  HOME_STATUS_BOARD: new Set(['status-board-boundary']),
  HOME_HABITS: new Set(['home-habits-boundary', 'home-habit-review-boundary']),
  HOME_HABIT_UPDATE: new Set(['home-habit-write-boundary']),
  HOME_DIGITAL_WILL: new Set(['digital-will-boundary']),
  PLANT_CARE_OUTLOOK: new Set(['plant-care-boundary']),
  NEGOTIATION_SHIELD_CASES: new Set(['negotiation-shield-boundary']),
  // The analysis receipt is the review, which carries the same boundary.
  NEGOTIATION_SHIELD_CASE_ANALYZE: new Set(['negotiation-shield-boundary']),
  HOME_UPGRADE_SCENARIOS: new Set(['home-upgrade-boundary']),
  DIY_PROJECTS: new Set(['diy-boundary']),
  DIY_PROJECT_GUIDE: new Set(['diy-step-safety', 'diy-guide-withdrawn', 'diy-guide-corrected', 'diy-project-guide-boundary', 'diy-task-link']),
  DIY_STEP_UPDATE: new Set(['diy-step-safety', 'diy-step-boundary']),
  DIY_PROJECT_COMPLETE: new Set(['diy-project-command-boundary']),
  DIY_COMPLETION_RECOVER: new Set(['diy-recover-boundary']),
  DIY_TEMPLATE_BROWSE: new Set(['diy-template-boundary']),
  MAINTENANCE_TEMPLATES_BROWSE: new Set(['maintenance-templates-boundary']),
  DIY_PROJECT_START: new Set(['diy-template-boundary']),
  DIY_PROJECT_ABANDON: new Set(['diy-project-command-boundary']),
  PROJECT_TRACKER_PROJECTS: new Set(['project-tracker-boundary']),
  SERVICE_PRICE_CHECKS: new Set(['service-price-radar-boundary']),
  HOME_TIMELINE_EVENTS: new Set(['home-timeline-boundary']),
  MATERIAL_SPECS_LIST: new Set(['material-specs-boundary']),
  PROPERTY_BRIEFS_LIST: new Set(['property-briefs-boundary', 'property-brief-preview-boundary']),
  GUIDANCE_JOURNEYS_LIST: new Set(['guidance-journeys-boundary']),
  GUIDANCE_JOURNEY_CONTINUE: new Set(['guidance-journey-boundary']),
  SEASONAL_HOME_CARE: new Set(['seasonal-home-care-boundary']),
  SEASONAL_CHECKLIST_SETUP: new Set(['seasonal-setup-boundary']),
  HOME_BASICS_GUIDE: new Set(['home-basics-boundary', 'home-basics-gas-emergency']),
  HIRING_GUIDE: new Set(['hiring-guide-boundary']),
  GUIDANCE_STEP_SKIP: new Set(['guidance-step-boundary']),
  GUIDANCE_STEP_ACKNOWLEDGE: new Set(['guidance-step-boundary']),
  GUIDANCE_JOURNEY_DISMISS: new Set(['guidance-step-boundary']),
  HOA_COMPLIANCE_STATUS: new Set(['hoa-compliance-boundary']),
  PRICE_FINALIZATIONS_LIST: new Set(['price-finalization-boundary']),
  PERMIT_TRACKER_STATUS: new Set(['permit-tracker-boundary']),
  COMMUNITY_UPDATES: new Set(['community-boundary']),
  COVERAGE_REVIEW_STATUS: new Set(['coverage-review-boundary']),
  RISK_MITIGATION_PLAN: new Set(['risk-mitigation-boundary']),
  FINANCING_OVERVIEW: new Set(['financing-boundary']),
  DO_NOTHING_SIMULATION: new Set(['do-nothing-boundary']),
  WARRANTY_LOOKUP: new Set(['warranty-boundary']),
  WORK_OVERVIEW: new Set(['work-overview-boundary', 'work-overview-partial']),
  HOME_RECORD_EXPORT: new Set(['home-record-export-boundary']),
  HOME_RECORD_EXPORT_STATUS: new Set(['home-record-export-boundary']),
  SAVED_RESULTS: new Set(['saved-results-boundary', 'saved-results-partial']),
  NOTIFICATIONS_OVERVIEW: new Set(['notifications-boundary']),
  NOTIFICATION_SETTINGS_OVERVIEW: new Set(['notification-settings-boundary']),
  INCIDENT_CLAIM_STATUS: new Set(['claim-status-boundary']),
  DOCUMENT_LOOKUP: new Set(['document-lookup-boundary']),
  APPLIANCE_FAILURE_RISK: new Set(['appliance-oracle-boundary']),
  MAINTENANCE_BUDGET_FORECAST: new Set(['budget-forecast-boundary']),
  // FRD v1.64: the safety-first boundary was never declared, so the validator removed it and then withheld every
  // INCIDENT_CONTINUATION answer for having no direct answer ("I couldn't verify this answer").
  INCIDENT_CONTINUATION: new Set(['incident-continuation-boundary', 'claim-status-boundary']),
  QUOTE_COMPARISON_REVIEW: new Set(['quote-review-boundary']),
  CAPITAL_RESERVE_PLAN: new Set(['capital-plan-boundary']),
  CAPITAL_ITEM_FUNDING_GOAL: new Set(['item-funding-boundary']),
  ITEM_REPLACEMENT_COST: new Set(['item-cost-boundary']),
  ITEM_RESERVE_ALLOCATION: new Set(['item-reserve-boundary']),
  HOME_EVENT_RADAR_FEED: new Set(['home-event-radar-partial', 'radar-feed-boundary']),
  HOME_EVENT_RADAR_STATE: new Set(['radar-write-boundary']),
  HOME_EVENT_RADAR_MARK_DONE: new Set(['radar-write-boundary']),
  HOME_EVENT_RADAR_FEEDBACK: new Set(['radar-write-boundary']),
  HOME_EVENT_RADAR_TASK: new Set(['radar-write-boundary']),
  HOME_EVENT_RADAR_PREFERENCES: new Set(['radar-write-boundary']),
  PROPERTY_TAX_APPEAL_READINESS: new Set(['tax-coverage-boundary', 'tax-readiness-boundary']),
  RENOVATION_PERMIT_READINESS: new Set(['renovation-empty-boundary', 'renovation-readiness-boundary']),
  MAJOR_EVENT_ENTRY: new Set(['major-event-boundary']),
  EMERGENCY_BOUNDARY: new Set(['emergency-boundary']),
  UNSAFE_RESTRICTED_BOUNDARY: new Set(['unsafe-restricted-boundary']),
  // The unsupported-language and several-homes replies are authored by this operation's handler too; without their ids the trust pass removed them and left a blank card.
  OUT_OF_SCOPE_BOUNDARY: new Set(['out-of-scope-boundary', 'language-boundary', 'portfolio-boundary', 'other-home-boundary']),
  GROUNDED_GUIDANCE: new Set(['grounded-professional-boundary']),
  HVAC_DECISION_START: new Set(['repair-replace-boundary']),
  HVAC_DECISION_SCENARIO: new Set(['repair-replace-boundary']),
  BUYER_PLAN_STATUS: new Set(['buyer-professional-boundary']),
  BUYER_DEADLINES: new Set(['buyer-professional-boundary']),
  BUYER_INSPECTION_REVIEW: new Set(['buyer-professional-boundary']),
  BUYER_FINANCING_READINESS: new Set(['buyer-professional-boundary']),
  BUYER_TITLE_ESCROW_READINESS: new Set(['buyer-professional-boundary']),
  BUYER_WALKTHROUGH_READINESS: new Set(['buyer-walkthrough-boundary']),
  BUYER_DISCLOSURE_FUNDS_READINESS: new Set(['buyer-disclosure-wire-boundary']),
  BUYER_CLOSING_DAY_READINESS: new Set(['buyer-closing-day-wire-boundary']),
  BUYER_CONTRACT_TIMELINE: new Set(['buyer-professional-boundary']),
  BUYER_NEGOTIATION_READINESS: new Set(['buyer-professional-boundary']),
  BUYER_COST_READINESS: new Set(['buyer-cost-boundary']),
};

const OPERATION_ACTION_IDS: Readonly<Partial<Record<AskOperationId, ReadonlySet<string>>>> = {
  // The plan's own steps. Without them a home with no plan had no way to start one, and a saved plan lost its toolbar (FRD 1.665).
  HOME_DIGITAL_WILL: new Set(['home-continuity-create', 'home-continuity-emergency', 'home-continuity-metadata', 'home-continuity-publish', 'home-continuity-add-contact', 'home-continuity-restore-section']),
  // Continuity plan receipts offer "Review my plan".
  HOME_DIGITAL_WILL_CREATE: new Set(['home-digital-will-review']),
  // An own-vs-rent analysis offers "Add comparable rent" / "Adjust assumptions": the governed Sell / Hold / Rent assumptions command (reviewed and confirmed before it saves anything).
  DATA_POINT_READ: new Set(['room-add', 'insurance-policy-edit', 'sell-hold-rent-edit-assumptions', 'repair-replace-check-warranty', 'repair-replace-what-if', 'repair-replace-back-to-recorded', 'repair-replace-save-analysis']),
  // A completed task linked to an open journey step offers to attach evidence; a step with no linked task offers to create one for it.
  MAINTENANCE_TASK_COMPLETE: new Set(['maintenance-attach-evidence']),
  MAINTENANCE_STATUS: new Set(['create-maintenance', 'maintenance-templates-browse', 'add-purchase-date', 'seasonal-retry', 'seasonal-show-pending', 'seasonal-show-completed', 'seasonal-show-dismissed', 'seasonal-show-maintenance', 'seasonal-item-add', 'seasonal-item-snooze', 'seasonal-item-dismiss', 'seasonal-item-restore', 'seasonal-item-remove', 'seasonal-checklist-add-critical', 'seasonal-checklist-dismiss']),
  // + the claim transition item actions (FRD v1.42); the inline claim detail shows only those legal from the live status.
  // FRD v1.43: INSPECTION_FINDINGS had no entry, so even its "Open Inspection Hub" link was stripped; the finding
  // actions are shown in the inline detail only when the live state allows them.
  INSPECTION_FINDINGS: new Set(['finding-accept', 'finding-dismiss', 'finding-resolve', 'inspection-report-upload', 'inspection-reports-open', 'inspection-findings-clear-filters']),
  RECALL_REVIEW: new Set(['recall-confirm', 'recall-dismiss', 'recall-resolve']),
  // The Open Documents link was never declared, so the validator removed it from the answer and from its empty state (found in Documents D-1).
  INCIDENT_CLAIM_STATUS: new Set(['claim-file-start', 'claim-start', 'claim-submit', 'claim-under-review', 'claim-approve', 'claim-deny', 'claim-close', 'claim-checklist']),
  // Plus the row steps (FRD v1.323): save, dismiss, stop pursuing, record the outcome.
  SAVINGS_OPPORTUNITIES: new Set(['review-all-savings', 'review-property-tax-opportunity', 'review-coverage-opportunity', 'review-refinance-opportunity', 'savings-benefit-save', 'savings-benefit-dismiss', 'savings-benefit-stop', 'savings-benefit-outcome', 'savings-benefit-applied', 'savings-benefit-switched', 'savings-benefits-scan', 'savings-recurring-plan', 'savings-recurring-check', 'savings-open-warranties']),
  OWNERSHIP_COSTS: new Set([
    'ownership-cost-view-current', 'ownership-cost-view-changes', 'ownership-cost-view-forecast', 'ownership-cost-view-variability', 'ownership-cost-refresh-sources',
    'ownership-cost-review-property_tax', 'ownership-cost-review-insurance', 'ownership-cost-review-hoa', 'ownership-cost-review-utilities',
    'ownership-cost-review-mortgage_principal', 'ownership-cost-review-mortgage_interest', 'ownership-cost-review-pmi',
    'ownership-cost-review-recurring_home_service', 'ownership-cost-review-routine_maintenance', 'ownership-cost-review-known_repair',
    'ownership-cost-review-capital_project', 'ownership-cost-review-reserve_contribution', 'ownership-cost-monthly-buffer', 'ownership-cost-capital-reserve',
    'ownership-cost-save-forecast', 'ownership-cost-create-scenario', 'ownership-cost-rename-scenario', 'ownership-cost-archive-scenario', 'ownership-cost-delete-scenario',
    'ownership-cost-record-monthly-buffer', 'ownership-cost-record-capital-reserve', 'ownership-cost-change-accept', 'ownership-cost-change-save', 'ownership-cost-change-snooze',
    'ownership-cost-change-no-action', 'ownership-cost-change-resolve', 'ownership-cost-change-dismiss', 'ownership-cost-change-reopen', 'ownership-cost-toggle-notification',
    'ownership-cost-expense-add', 'hoa-association', 'hoa-none', 'expense-receipt-scan', 'ownership-cost-add-service', 'ownership-cost-add-upkeep', 'ownership-cost-records-wider',
  ]),
  OWNERSHIP_COST_COMMAND: new Set(['ownership-cost-show-current', 'savings-target-show-budget']),
  MAINTENANCE_BUDGET_FORECAST: new Set(['budget-expenses-open', 'ownership-cost-savings-target-set', 'ownership-cost-savings-target-clear']),
  INVENTORY_LOOKUP: new Set(['add-inventory', 'show-inventory', 'add-inventory-item', 'add-missing-room']),
  INVENTORY_ITEM_CORRECT: new Set(['view-inventory-item', 'correct-inventory-room', 'show-inventory']),
  ROOM_CREATE: new Set(),
  // RI-14/RI-30: a rename that names a room this home has not recorded offers to add it.
  ROOM_RENAME: new Set(['add-missing-room']),
  PROPERTY_PURCHASE_DATE_SET: new Set(),
  HOME_JOURNEY_SET: new Set(),
  MATERIAL_SPEC_ADD: new Set(),
  MATERIAL_SPEC_UPDATE: new Set(),
  HOME_PLANT_ADD: new Set(['add-room-for-plant']),
  ROOM_PLANT_RECOMMENDATIONS: new Set(['plant-recommendation-save', 'plant-recommendation-dismiss', 'plant-recommendation-add-home', 'find-plants-again']),
  HOME_HABITS_GENERATE: new Set(),
  DO_NOTHING_SIMULATION_RUN: new Set(),
  SERVICE_PRICE_CHECK_RUN: new Set(['service-price-check-negotiate']),
  INVENTORY_ITEM_CREATE: new Set(['open-rooms', 'view-inventory-item', 'add-inventory-item', 'add-inventory-item-to-room']),
  PROPERTY_CONTEXT_AREA_CAPTURE: new Set(['continue-area-capture', ...PROPERTY_AREA_CAPTURE_SCOPES.flatMap((scope) => [`next-area-capture-${scope.toLowerCase()}`, `edit-area-${scope.toLowerCase()}`])]),
  // Every action id PROPERTY_SUMMARY actually emits: the contributor-only inline add workflow actions (Ask links to no desktop page).
  PROPERTY_SUMMARY: new Set(['add-warranty', 'add-timeline-event', 'add-room', 'add-inventory-item', 'items-missing-details', ...PROPERTY_AREA_CAPTURE_SCOPES.map((scope) => `edit-area-${scope.toLowerCase()}`)]),
  CAPTURE_EVENT_CONFIRM: new Set(['open-timeline', 'open-home-timeline']),
  // Typed warranty add (FRD 1.605): when the named item is not recorded, the whole-home plan form is still offered.
  CAPTURE_WARRANTY_CONFIRM: new Set(['warranty-home-plan-instead']),
  CAPABILITY_DISCOVERY: new Set(['explore-available-tools', 'explore-tools']),
  // The composed child runs under the pure variant's own id, so its two explicit persistence actions (D17) are allowlisted here too; its other actions are unchanged.
  ITEM_REPAIR_REPLACE_VERDICT: new Set(['repair-replace-save-analysis', 'repair-replace-start-hvac-decision']),
  REPLACEMENT_GUIDANCE: new Set(['open-inventory', 'open-repair-replace', 'show-inventory', 'add-inventory-item', 'repair-replace-check-warranty', 'repair-replace-what-if', 'repair-replace-back-to-recorded', 'repair-replace-save-analysis', 'repair-replace-start-hvac-decision']),
  // FRD v1.45: the analysis also shows the homeowner's own rate monitors (MONITOR renders its own pause/resume/stop).
  REFINANCE_ANALYSIS: new Set([
    'refinance-test-scenario', 'refinance-start-monitor', 'refinance-compare-offers',
    'refinance-record-decision', 'refinance-adjust-scenario', 'financing-profile-update',
    'refinance-save-scenario', 'refinance-alert-settings', 'refinance-add-comparison',
    'refinance-delete-comparison', 'refinance-record-decision-inline',
    'refinance-retest-scenario', 'refinance-saved-scenarios', 'refinance-saved-comparisons', 'refinance-share-comparison', 'refinance-share-scenario', 'refinance-lender-brief', 'refinance-history-13', 'refinance-history-52',
  ]),
  REFINANCE_COMMAND: new Set(['refinance-command-back']),
  BREAK_EVEN_ANALYSIS: new Set(['rerun-break-even-5', 'rerun-break-even-10', 'break-even-next-sell-hold-rent', 'break-even-next-capital-timeline', 'break-even-add-costs', 'financing-profile-update']),
  SELL_HOLD_RENT_ANALYSIS: new Set(['sell-hold-rent-add-costs', 'sell-hold-rent-horizon-5', 'sell-hold-rent-horizon-10', 'sell-hold-rent-edit-assumptions', 'sell-hold-rent-start-plan', 'sell-hold-rent-stop-plan', 'financing-profile-update']),
  SELL_HOLD_RENT_COMMAND: new Set(['sell-hold-rent-back']),
  // The review's declared actions (each opens a confirmation) and its way back to the list.
  // FRD v1.670: a forecast need opens the task form with its details filled in.
  MAINTENANCE_FORECAST: new Set(['maintenance-forecast-add']),
  HOME_HABITS: new Set(['generate-home-habits', 'habit-adopt', 'habit-complete', 'habit-snooze', 'habit-skip', 'habit-dismiss', 'habits-back-to-list', 'habits-review-first', 'habits-show-maintenance', 'home-habit-coach-settings']),
  HOME_HABIT_UPDATE: new Set(['habits-back-to-list']),
  PLANT_CARE_OUTLOOK: new Set(['find-plants-for-room', 'add-home-plant']),
  DIY_PROJECTS: new Set(['diy-see-all-projects', 'project-tracker-create-diy', 'project-tracker-review', 'diy-template-browse', 'diy-seasonal-home-care', 'diy-skill-profile', 'diy-project-note']),
  DIY_PROJECT_GUIDE: new Set(['diy-step-complete', 'diy-step-skip', 'diy-step-previous', 'diy-step-back', 'diy-step-reopen', 'diy-review-last-step', 'diy-project-finish', 'diy-project-more', 'diy-project-stop', 'diy-project-handoff', 'diy-record-again', 'diy-task-record-again']),
  DIY_TEMPLATE_BROWSE: new Set(['project-tracker-create-diy', 'diy-template-start', 'diy-template-browse', 'diy-seasonal-home-care', ...DIY_FILTER_ACTION_IDS]),
  DIY_PROJECT_START: new Set(['diy-start-guide']),
  DIY_STEP_UPDATE: new Set(['diy-continue-guide']),
  DIY_PROJECT_ABANDON: new Set(['diy-show-projects']),
  DIY_PROJECT_COMPLETE: new Set(['diy-show-projects']),
  DIY_COMPLETION_RECOVER: new Set(['diy-show-projects']),
  PROJECT_TRACKER_PROJECTS: new Set(['project-tracker-create', 'project-tracker-review', 'project-tracker-start', 'project-tracker-pause', 'project-tracker-resume', 'project-tracker-cancel', 'project-tracker-add-milestone', 'project-tracker-complete-milestone', 'project-tracker-mark-payment-paid', 'project-tracker-log-progress', 'project-tracker-log-issue', 'project-tracker-resolve-issue', 'project-tracker-add-payment', 'project-tracker-add-change-order', 'project-tracker-review-change-order', 'project-tracker-approve-change-order', 'project-tracker-reject-change-order', 'project-tracker-void-change-order', 'project-tracker-complete-project', 'project-tracker-share-closeout', 'project-tracker-edit-project', 'project-tracker-edit-milestone', 'project-tracker-delete-milestone', 'project-tracker-edit-payment', 'project-tracker-delete-payment', 'project-tracker-edit-change-order', 'project-tracker-delete-log', 'project-tracker-edit-issue', 'project-tracker-retry-alignment', 'project-tracker-replace-milestone-template', 'project-tracker-add-issue-note', 'project-tracker-escalate-issue', 'project-tracker-generate-dispute-package', 'project-tracker-add-material', 'project-tracker-edit-material', 'project-tracker-advance-material', 'project-tracker-substitute-material']),
  PROJECT_TRACKER_CREATE: new Set(['project-tracker-show-projects']),
  PROJECT_TRACKER_COMMAND: new Set(['project-tracker-show-projects']),
  SERVICE_PRICE_CHECKS: new Set(['check-service-quote', 'service-price-check-negotiate']),
  HOME_TIMELINE_EVENTS: new Set(['home-timeline-log-event', 'correct-title', 'correct-occurredAt', 'correct-summary', 'correct-visibility']),
  HOME_CHANGE_SUMMARY: new Set(['home-change-older-history']),
  MATERIAL_SPECS_LIST: new Set(['add-material-spec', 'material-spec-export', 'material-specs-show-all']),
  GUIDANCE_JOURNEYS_LIST: new Set(['start-guided-plan', 'restore-guided-journey']),
  GUIDANCE_JOURNEY_CONTINUE: new Set(['continue-step-in-ask', 'resolve-missing-context-1', 'resolve-missing-context-2', 'skip-guided-journey-step', 'dismiss-guided-journey', 'restore-guided-journey']),
  // The receipt of a dismissal offers to undo it (FRD v1.462).
  GUIDANCE_JOURNEY_DISMISS: new Set(['restore-guided-journey']),
  // The answer's next steps (each opens a confirmation, an inline answer, or the home-record check) and the walkthrough's way on and back.
  SEASONAL_HOME_CARE: new Set(['seasonal-add-tasks', 'seasonal-walkthrough', 'seasonal-show-checklist', 'seasonal-update-home-details', 'seasonal-next-task', 'seasonal-back-to-plan']),
  SEASONAL_CHECKLIST_SETUP: new Set(['seasonal-show-checklist', 'seasonal-update-home-details']),
  // Home Basics has no local continuation carousel; its monthly routine may launch governed maintenance workflows while the exact-four footer owns onward navigation.
  HOME_BASICS_GUIDE: new Set([
    'home-basics-start-monthly-check',
    'home-basics-make-monthly-routine',
    'home-basics-report-walkthrough',
    'home-basics-report-leaks',
    'home-basics-report-alarm-test',
    'home-basics-report-filters',
    'home-basics-report-outside',
  ]),
  // The attached-document receipt: an inventory item opens inline in Ask; a warranty keeps its page link.
  CAPTURE_EVIDENCE_CONFIRM: new Set(['view-inventory-item', 'open-attached-record']),
  DO_NOTHING_SIMULATION: new Set(['run-do-nothing', 'do-nothing-scenario-create', 'do-nothing-scenario-edit', 'do-nothing-scenario-delete']),
  WARRANTY_LOOKUP: new Set(['add-warranty', 'warranty-item-repair-replace', 'warranty-show-all']),
  // FRD v1.78: plus the inline "Add purchase date" capture on appliances with no age.
  APPLIANCE_FAILURE_RISK: new Set(['correct-purchasedOn', 'review-replacement']),
  // "Show my insurance policies" is served under COVERAGE_GAPS: its Add button (also the empty state's only way forward) and the owner's own Edit/Delete rows.
  COVERAGE_GAPS: new Set(['insurance-policy-add', 'insurance-policy-edit', 'insurance-policy-delete', 'coverage-item-gaps']),
  // FRD v1.64 gave INCIDENT_CONTINUATION two page links; Ask no longer links to desktop pages, so it offers starting a claim instead.
  INCIDENT_CONTINUATION: new Set(['claim-file-start']),
  // The row's Review action (opens one case's analysis and draft) and the review's way back to the list; the draft itself is text, not an action.
  NEGOTIATION_SHIELD_CASES: new Set(['negotiation-shield-choose-scenario', 'negotiation-shield-review', 'negotiation-shield-back', 'negotiation-shield-start', 'negotiation-shield-analyze', 'negotiation-shield-edit', 'negotiation-shield-attach', 'price-finalization-start-negotiation']),
  // The receipt of a started review offers the slice 1 read of that case.
  NEGOTIATION_SHIELD_CASE_START: new Set(['negotiation-shield-review', 'negotiation-shield-analyze', 'negotiation-shield-journey-use-existing', 'negotiation-shield-start-new']),
  // The receipt is the review, whose way back and re-run actions it carries.
  NEGOTIATION_SHIELD_CASE_ANALYZE: new Set(['negotiation-shield-back', 'negotiation-shield-analyze', 'negotiation-shield-edit', 'negotiation-shield-attach', 'price-finalization-start-negotiation']),
  // The receipt of an attached document offers the read of that review and a run of its analysis.
  NEGOTIATION_SHIELD_CASE_ATTACH: new Set(['negotiation-shield-review', 'negotiation-shield-analyze']),
  // The readiness answer's empty state offers the start; the receipt of a started case offers that case's readiness check.
  RENOVATION_CASE_START: new Set(['renovation-case-readiness', 'renovation-explore-ideas']),
  // Archive a Home Record, record whether the buyer verified it, and set the period it is in effect (register P2 Documents and Home Records). Confirmation-gated, declared-action only.
  HOME_RECORD_STATE_COMMAND: new Set(['home-record-back', 'home-record-trash', 'home-record-retention', 'home-record-restore']),
  // Draft, edit and confirm the buyer's contract revision, field by field (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  BUYER_CONTRACT_COMMAND: new Set(['buyer-contract-back']),
  // Draft, edit and confirm the buyer's Closing Disclosure revision field by field and record funds readiness (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  BUYER_CLOSING_DISCLOSURE_COMMAND: new Set(['buyer-cd-back', 'buyer-cd-wire-boundary']),
  BUYER_LOAN_ESTIMATE_COMMAND: new Set(['buyer-le-back']),
  BUYER_PLAN_SETUP_COMMAND: new Set(['buyer-setup-back']),
  // Record the buyer's closing insurance: requirements, quotes, the chosen quote, the binding and proof status (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  BUYER_INSURANCE_COMMAND: new Set(['buyer-insurance-back']),
  // Show the buyer's homeowners insurance for closing: requirements, quotes, the chosen quote, the bound policy and proof status (register P2 Buyer Closing). Read-only.
  BUYER_INSURANCE_READINESS: new Set(['buyer-insurance-back', 'buyer-insurance-requirement-add', 'buyer-insurance-requirement-update', 'buyer-insurance-quote-add', 'buyer-insurance-quote-select', 'buyer-insurance-bind', 'buyer-insurance-proof']),
  // Add and update lender conditions and title or escrow issues (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  BUYER_CLOSING_ITEM_COMMAND: new Set(['buyer-closing-item-back', 'buyer-setup-closing-before', 'buyer-setup-closing-at', 'buyer-setup-closing-appointment', 'buyer-setup-title-contact']),
  // Plan and record the buyer's final walkthrough: the plan, observations, issues and completion (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  BUYER_WALKTHROUGH_COMMAND: new Set(['buyer-walkthrough-back']),
  // Lender-condition and title-issue controls on the financing and title readiness answers (FRD v1.346).
  DOCUMENT_LOOKUP: new Set(['document-add-first', 'document-add', 'home-record-details', 'home-record-link-item', 'home-record-archive', 'home-record-verification', 'home-record-effective-period', 'home-record-options', 'home-record-restore']),
  // Closing Disclosure and funds readiness controls on the disclosure answer (FRD v1.351).
  // Lender offer controls on the Loan Estimates answer (FRD v1.352).
  BUYER_LOAN_ESTIMATES: new Set(['buyer-setup-path', 'buyer-le-offer-add', 'buyer-le-revision-start', 'buyer-le-draft-edit', 'buyer-le-confirm', 'buyer-le-select']),
  // Purchase setup controls on the lender offers, inspection and title answers (FRD v1.353).
  BUYER_INSPECTION_REVIEW: new Set(['buyer-setup-inspection', 'buyer-inspection-add-report']),
  BUYER_DISCLOSURE_FUNDS_READINESS: new Set(['buyer-cd-draft-start', 'buyer-cd-draft-edit', 'buyer-cd-confirm', 'buyer-cd-funds-update', 'buyer-cd-add-loan-estimate', 'buyer-cd-review-financing']),
  BUYER_CONTRACT_TIMELINE: new Set(['buyer-contract-draft-start', 'buyer-contract-draft-edit', 'buyer-contract-contingency-update', 'buyer-contract-contingency-add', 'buyer-contract-confirm']),
  // What is ready for closing is recorded from the document answer too (FRD 1.706).
  BUYER_DOCUMENT_READINESS: new Set(['buyer-setup-closing-before']),
  // Recording the professional close, on the closing-day readiness answer (FRD v1.461).
  BUYER_CLOSING_DAY_READINESS: new Set(['buyer-closing-day-professional-close', 'buyer-setup-signed-papers', 'buyer-setup-closing-before', 'buyer-setup-closing-at', 'buyer-setup-closing-appointment', 'buyer-setup-title-contact']),
  BUYER_FINANCING_READINESS: new Set(['closing-lender-condition-add', 'closing-lender-condition-update', 'closing-lender-appraisal', 'closing-lender-underwriting', 'buyer-setup-path', 'buyer-financing-review-loan-estimates']),
  BUYER_TITLE_ESCROW_READINESS: new Set(['closing-title-issue-add', 'closing-title-issue-update', 'buyer-setup-title-contact', 'buyer-setup-title-files']),
  // Final-walkthrough readiness answer: the plan, observation and completion actions and the observation and issue row actions (FRD v1.345).
  BUYER_WALKTHROUGH_READINESS: new Set(['walkthrough-plan', 'walkthrough-observation-add', 'walkthrough-observation-review', 'walkthrough-issue-add', 'walkthrough-issue-update', 'walkthrough-complete']),
  // Add a note to a DIY project in planning or in progress (register P2 DIY). Confirmation-gated, declared-action only.
  DIY_PROJECT_NOTE_COMMAND: new Set(['diy-projects-back']),
  // Set the caller's own DIY skill levels (register P2 DIY). One profile per user, so a viewer may set it. Confirmation-gated, declared-action only.
  DIY_SKILL_PROFILE_COMMAND: new Set(['diy-projects-back']),
  // Retry or dismiss a request from Work; archive or restore a saved result (FRD v1.3). Confirmation-gated, declared-action only.
  WORK_REQUEST_COMMAND: new Set(['work-request-back']),
  SAVED_ARCHIVE_COMMAND: new Set(['saved-back']),
  // Notifications (FRD v1.7). Confirmation-gated, declared-action only.
  NOTIFICATION_COMMAND: new Set(['notification-back']),
  NOTIFICATION_SETTINGS_COMMAND: new Set(['notification-settings-back']),
  // Add a seasonal checklist task to maintenance, snooze it, set it aside, or bring it back (register P2 Seasonal Home Care). Confirmation-gated, declared-action only.
  SEASONAL_ITEM_COMMAND: new Set(['seasonal-item-back']),
  // Snooze or reschedule a Home Operations work item, or accept the routine low-risk candidates in bulk (register P2 Maintenance and Home Operations). Confirmation-gated, declared-action only.
  HOME_WORK_ITEM_COMMAND: new Set(['home-work-items-back', 'work-item-assign-owner', 'work-item-add-watcher', 'work-item-remove-watcher', 'work-item-mark-duplicate', 'work-item-undo-duplicate']),
  // List the home's open Home Operations work items with state, due date and snooze (register P2 Maintenance and Home Operations). Read-only.
  // Work and Saved as conversations (FRD v1.1 §1.2). Read-only; every control is a row action or a chip, so no block-level action is declared.
  // Create an export of the home record (FRD v1.2 §1.2). Confirmation-gated; the receipt offers the status check, and the empty status answer offers the start.
  HOME_RECORD_EXPORT: new Set(['home-record-export-status']),
  // Share an export by link, or stop sharing it (FRD v1.6). Confirmation-gated; the receipt and the unavailable answers offer the status check.
  HOME_RECORD_EXPORT_SHARE: new Set(['home-record-export-status']),
  HOME_RECORD_EXPORT_STATUS: new Set(['home-record-export-status', 'home-record-export-start', 'home-record-export-share', 'home-record-export-unshare', 'home-record-export-regenerate', 'home-record-export-delete']),
  WORK_OVERVIEW: new Set(),
  SAVED_RESULTS: new Set(),
  NOTIFICATIONS_OVERVIEW: new Set(),
  NOTIFICATION_SETTINGS_OVERVIEW: new Set(),
  HOME_WORK_ITEMS: new Set([
    'home-work-items-back',
    'work-item-options',
    'work-item-snooze',
    'work-item-reschedule',
    'work-items-accept-routine',
    'work-items-retry-sync',
    'work-item-update-status',
    'work-item-attach-evidence',
    'work-item-approve-material',
  ]),
  // Build a negotiation package from a confirmed pre-purchase inspection report: choose a decision per open finding and see the credit total (register P2 Inspection Hub). Calculation only; saves nothing.
  INSPECTION_NEGOTIATION_PACKAGE: new Set(['inspection-reports-back']),
  // Keep an eye on an inspection finding, or record the seller's plan to fix or disclose it (register P2 Inspection Hub). Confirmation-gated, declared-action only.
  INSPECTION_FINDING_DECISION_COMMAND: new Set(['inspection-reports-back']),
  // List the findings in one confirmed inspection report with their state and decisions (register P2 Inspection Hub). Read-only; launched from a report row.
  INSPECTION_REPORT_FINDINGS: new Set(['inspection-reports-back', 'inspection-finding-monitor', 'inspection-finding-already-resolved', 'inspection-finding-not-applicable', 'inspection-finding-duplicate', 'inspection-finding-dismiss', 'inspection-finding-edit', 'inspection-finding-correct', 'inspection-finding-fix', 'inspection-finding-disclose-price', 'inspection-finding-disclose-credit']),
  // Review and confirm an inspection report, with the write-back preview shown first (register P2 Inspection Hub). Confirmation-gated, declared-action only.
  INSPECTION_REPORT_COMMAND: new Set(['inspection-reports-back']),
  // Compare a confirmed inspection report with the confirmed one before it (register P2 Inspection Hub). Read-only; launched from a report row.
  INSPECTION_REPORT_COMPARE: new Set(['inspection-reports-back']),
  // List the home's inspection reports with their state and what can be done next (register P2 Inspection Hub). Read-only.
  INSPECTION_REPORTS: new Set(['inspection-reports-back', 'inspection-report-upload', 'inspection-report-confirm', 'inspection-report-compare', 'inspection-report-findings', 'inspection-report-negotiation', 'inspection-report-archive']),
  // Start the sale case, set its target dates and prep budget range, and record its stage (register P2 Seller Prep). Confirmation-gated, declared-action only; lists, contracts or closes nothing.
  SELLER_PREP_CASE_COMMAND: new Set(['seller-prep-back']),
  // Mark a claim checklist item done, not applicable or open again, and add a note to a claim's timeline (register P2 Claims). Confirmation-gated, declared-action only.
  CLAIM_CHECKLIST_VIEW: new Set(['claim-note', 'claim-checklist-done', 'claim-checklist-not-applicable', 'claim-checklist-reopen']),
  CLAIM_ACTIVITY_COMMAND: new Set(['claims-back']),
  // Save, change and delete Do-Nothing Simulator scenarios (register P2 Do-Nothing Simulator). Confirmation-gated, declared-action only; saving a scenario runs nothing.
  DO_NOTHING_SCENARIO_COMMAND: new Set(['do-nothing-back']),
  // Change the Home Habit Coach's property-wide settings: on or off, how many habits it shows, which kinds it hides (register P2 Home Habit Coach). Confirmation-gated, declared-action only.
  HOME_HABIT_PREFERENCES_COMMAND: new Set(['home-habits-back']),
  // Change the home's recorded mortgage and purchase facts (the financing profile). Owner only; confirmation-gated; declared-action only; exact before and after in the confirmation, redacted receipt (owner ruling 2026-10-13).
  FINANCING_OVERVIEW: new Set(['financing-profile-update', 'financing-scenario-save', 'financing-scenario-choose', 'financing-scenario-archive', 'financing-equity-refresh']),
  FINANCING_PROFILE_COMMAND: new Set(['financing-profile-back']),
  // Create or stop a public, expiring link to explicitly selected, share-eligible Home Briefing updates (register P1 Home Briefing; owner ruling 2026-10-13). Owner only; confirmation-gated; declared-action only.
  HOME_BRIEFING_SHARE_COMMAND: new Set(['home-briefing-back', 'home-briefing-open-share']),
  // Set up or update the HOA details, add, change or remove an approval request as reported, and report a violation notice (register P2 HOA Compliance). Confirmation-gated, declared-action only; an association decision with its evidence stays on the page.
  HOA_COMPLIANCE_STATUS: new Set(['hoa-association', 'hoa-approval-add', 'hoa-approval-edit', 'hoa-approval-remove', 'hoa-violation-report', 'hoa-none']),
  HOA_COMPLIANCE_COMMAND: new Set(['hoa-back']),
  // Prepare the member's briefing, change their briefing settings, and mark an update seen, dismissed or not useful (register P1 Home Briefing). Confirmation-gated, declared-action only; the briefing is the caller's own.
  HOME_BRIEFING_VIEW: new Set(['home-briefing-generate', 'home-briefing-preferences', 'home-briefing-seen', 'home-briefing-dismiss', 'home-briefing-not-useful', 'home-briefing-share', 'home-briefing-share-revoke']),
  HOME_BRIEFING_COMMAND: new Set(['home-briefing-back']),
  // Follow, dismiss or mark not relevant a local change (register P1 Neighborhood Change Radar). A person's own reading, stored per user and match, so a viewer may set it. Confirmation-gated, declared-action only.
  NEIGHBORHOOD_CHANGE_FEED: new Set(['neighborhood-follow', 'neighborhood-dismiss', 'neighborhood-not-relevant']),
  NEIGHBORHOOD_INTERACTION_COMMAND: new Set(['neighborhood-back']),
  // Record what the household observed after a matched hazard event (register P1 Home Risk Replay). Confirmation-gated, declared-action only; behind the route's reviewed-source-coverage gate.
  PAST_HAZARD_EXPOSURE: new Set(['past-hazard-record-outcome']),
  PAST_HAZARD_OUTCOME_COMMAND: new Set(['past-hazard-back']),
  ENVIRONMENT_REPORT: new Set([
    'environment-report-start-preparation',
    'environment-report-step-complete',
    'environment-report-step-skip',
    'environment-report-step-reopen',
    'environment-report-record-hvac-filter',
    'environment-report-answer-question',
    'environment-report-open-plant-care',
    'environment-report-open-past-hazards',
  ]),
  ENVIRONMENT_REPORT_COMMAND: new Set(['environment-report-back', 'community-show-trash']),
  // Refresh a renovation case's readiness, acknowledge or withdraw the risk of an open item, and reopen an item that was marked satisfied (register P1 Renovation Risk Advisor). Confirmation-gated, declared-action only; acknowledging a risk is owner-only.
  RENOVATION_READINESS_COMMAND: new Set(['renovation-readiness-back']),
  // Save, dismiss, stop pursuing and record the outcome of a savings or benefit opportunity (register P1 Savings & Benefits). Confirmation-gated, declared-action only; primary owner only. Sensitive facts and partner handoffs are not here.
  SAVINGS_BENEFIT_COMMAND: new Set(['savings-benefit-back']),
  // Start a property tax appeal case, prepare its packet, record the filing, a response or hearing, a reminder and the decision (register P1 Property Tax). Confirmation-gated, declared-action only; primary owner only; Cozy prepares and records, it never files.
  PROPERTY_TAX_APPEAL_READINESS: new Set(['property-tax-check-again', 'property-tax-home-details', 'property-tax-comparable-add', 'property-tax-evidence-class', 'property-tax-evidence-exemption', 'property-tax-evidence-condition', 'property-tax-document-facts', 'property-tax-appeal-start', 'property-tax-appeal-packet', 'property-tax-appeal-filing', 'property-tax-appeal-event', 'property-tax-appeal-reminder-add', 'property-tax-appeal-reminder-done', 'property-tax-appeal-reminder-dismiss', 'property-tax-appeal-determination', 'property-tax-action-decide', 'property-tax-actions-refresh', 'property-tax-record-save']),
  PROPERTY_TAX_APPEAL_COMMAND: new Set(['property-tax-appeal-back']),
  PROPERTY_TAX_COMPARABLE_COMMAND: new Set(['property-tax-comparable-back']),
  // Correct a Status Board item's estimated condition, recommendation, dates and note, pin or hide it, and refresh the board (register P1 Status Board). Confirmation-gated, declared-action only; never by fuzzy retrieval.
  STATUS_BOARD_COMMAND: new Set(['status-board-back']),
  // Adjust what the Capital Timeline assumes for an item (register P1 Capital Timeline): planned date or window, cost range, remaining life, leave it off, or a note; and remove an adjustment. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  CAPITAL_TIMELINE_COMMAND: new Set(['capital-timeline-back']),
  // Coverage Intelligence writes (register P0): prepare the coverage review, start a comparison against the verified policy, and record the keep / change / shop / defer decision. Owner-only, confirmation-gated, declared-action only; never by fuzzy retrieval.
  COVERAGE_COMMAND: new Set(['coverage-back', 'coverage-back-review', 'insurance-policies-show', 'insurance-policy-add']),
  COVERAGE_ANALYSIS_RUN: new Set(['coverage-analysis-run-boundary', 'coverage-analysis-see']),
  INSPECTION_REPORT_REVIEW: new Set(['inspection-report-review-boundary']),
  GUIDANCE_STEP_DECLARE: new Set(['guidance-step-declare-boundary']),
  INSPECTION_FINDINGS_CHECK: new Set(['inspection-findings-check-boundary']),
  COVERAGE_RECORD_CHECK: new Set(['coverage-record-check-boundary']),
  COVERAGE_TERM_REVIEW: new Set(['coverage-term-review-boundary']),
  MAINTENANCE_EVIDENCE_ATTACH: new Set(['maintenance-evidence-attach-boundary', 'maintenance-create-for-step', 'maintenance-link-existing']),
  INVENTORY_ITEM_RECORD_LINK: new Set(['inventory-record-link-boundary']),
  // Manage a saved Home Upgrade Planner option (register P0 Home Digital Twin / Upgrade Planner): record the decision, rename, archive or restore, recalculate (queued job) and delete an archived option. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  HOME_UPGRADE_COMMAND: new Set(['home-upgrade-back']),
  // Add, change and remove a permit record (register P0 Permits, slice PM-B). Records the REPORTED status; the official status is the authority's and is not set here. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  PERMIT_TRACKER_COMMAND: new Set(['permit-tracker-back', 'permit-fetch-status', 'permit-disclosure-status', 'document-add-first']),
  // Buyer-mode Negotiation Shield (register P0): start negotiating an inspection finding with the seller and record the seller's response and outcome. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  NEGOTIATION_SHIELD_BUYER_COMMAND: new Set(['buyer-negotiation-back', 'buyer-negotiation-outcome']),
  // Record, change and finalize an accepted price (register P0 Price Finalization): from a Negotiation Shield review, a selected quote proposal or by hand. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  PRICE_FINALIZATION_COMMAND: new Set(['price-finalization-finalize', 'price-finalization-edit', 'price-finalization-back']),
  // Manage the proposals of a quote comparison (register P0 Quote Comparison): add, select, reject or return, remove. Confirmation-gated, reached only by declared actions on the review; never by fuzzy retrieval.
  QUOTE_COMPARISON_COMMAND: new Set(['quote-comparison-back']),
  // The readiness answer's empty state offers Start a renovation case to a contributor or owner (a SUMMARY action, so a missing id is stripped).
  // Plus the readiness controls (FRD v1.324): refresh, acknowledge or withdraw the risk of an open item, reopen a satisfied one.
  RENOVATION_PERMIT_READINESS: new Set(['renovation-case-start', 'renovation-case-show-readiness', 'renovation-case-show-requirements', 'renovation-case-show-compliance', 'renovation-readiness-refresh', 'renovation-readiness-acknowledge', 'renovation-readiness-revoke', 'renovation-readiness-reopen', 'renovation-readiness-satisfy', 'renovation-readiness-handoff', 'renovation-readiness-generate', 'renovation-condition-satisfy', 'renovation-compliance-attach', 'renovation-authority-profile', 'renovation-requirement-determine', 'renovation-hoa-reading-review', 'renovation-retroactive-review', 'renovation-retroactive-list', 'renovation-explore-start', 'renovation-option-save', 'renovation-option-set-aside', 'renovation-option-create-plan', 'renovation-ideas-compare']),
  // The receipt of saved details offers the read of that review and a run of its analysis.
  NEGOTIATION_SHIELD_CASE_UPDATE: new Set(['negotiation-shield-review', 'negotiation-shield-analyze']),
  PROPERTY_BRIEFS_LIST: new Set(['property-brief-preview', 'property-brief-prepare', 'property-brief-share', 'property-brief-republish', 'property-brief-test-share', 'property-brief-revoke-share', 'property-brief-fill-core', 'property-brief-fill-location', 'property-brief-fill-structure', 'property-brief-fill-systems']),
  // FRD v1.44: neither seller-prep operation had an entry, so every action they emitted (even the checklist link) was
  // stripped. The decision item actions are shown inline only when the item's live state allows them.
  SELLER_PREP_CHECKLIST: new Set(['sale-item-pursue', 'sale-item-unpursue', 'sale-item-waive', 'sale-item-reopen', 'seller-prep-case-start', 'seller-prep-case-dates', 'seller-prep-case-budget', 'seller-prep-case-status', 'seller-prep-case-upgrades', 'seller-prep-transition-start', 'seller-prep-transition-details', 'seller-prep-transition-complete']),
  GUIDANCE_JOURNEY_CREATE: new Set(['open-journey']),
  QUOTE_COMPARISON_CREATE: new Set(['open-workspace']),
  QUOTE_COMPARISON_REVIEW: new Set(['create-comparison', 'quote-comparison-add-quote', 'quote-comparison-import-quote', 'quote-comparison-select-quote', 'quote-comparison-reject-quote', 'quote-comparison-restore-quote', 'quote-comparison-remove-quote', 'quote-comparison-edit-quote', 'quote-comparison-confirm-quote', 'quote-comparison-clarify-quote', 'quote-comparison-resolve-clarification', 'quote-comparison-close-decision', 'quote-comparison-outcome-sharing', 'quote-comparison-open-workspace', 'price-finalization-start-quote', 'quote-comparison-prepare-negotiation', 'negotiation-shield-review']),
  // The price records answer offers Record an accepted price (a SUMMARY action) and Finalize / Change the terms on a draft row.
  PRICE_FINALIZATIONS_LIST: new Set(['price-finalization-start-manual', 'price-finalization-finalize', 'price-finalization-edit']),
  // The permit list offers Add a permit (a SUMMARY action) and Change / Remove on a row to a contributor or owner.
  // The status board's next steps (FRD v1.319): refresh the board, correct one item; the install-date capture kept from the earlier slice.
  HOME_STATUS_BOARD: new Set(['status-board-refresh', 'status-board-correct', 'correct-purchasedOn', 'status-board-hidden', 'status-board-back-to-board']),
  PERMIT_TRACKER_STATUS: new Set(['permit-tracker-add', 'permit-tracker-edit', 'permit-tracker-remove', 'permit-fetch-records', 'permit-flags-scan', 'permit-flag-add', 'permit-flag-research', 'permit-flag-remediate', 'permit-inspection-add', 'permit-inspection-update', 'permit-inspection-remove', 'permit-flag-resolve', 'permit-official-status', 'permit-fetch-status', 'permit-disclosure-export', 'permit-disclosure-status']),
  COMMUNITY_UPDATES: new Set(['community-show-all', 'community-show-events', 'community-show-alerts', 'community-show-trash', 'community-events-any', 'community-pickup-set']),
  // The comparison answer offers Start a comparison / Record my decision, and the review answer offers Review my coverage, to a contributor or owner.
  COVERAGE_COMPARISON_STATUS: new Set(['coverage-start-comparison', 'coverage-record-decision', 'coverage-add-quote', 'coverage-policy-upload']),
  COVERAGE_REVIEW_STATUS: new Set(['coverage-generate-review', 'coverage-analysis-run-property', 'insurance-policy-add', 'insurance-policy-edit', 'coverage-policy-upload', 'coverage-review-pending-facts']),
  // Confirm / Reject on a policy fact read from a declarations page; the confirmation card still follows.
  DOCUMENT_PROMOTION_REVIEW: new Set(['document-promotion-confirm', 'document-promotion-reject']),
  // The coverage-conflict state points at the coverage review.
  RISK_MITIGATION_PLAN: new Set(['risk-plan-see-coverage-review']),
  // The upgrade options answer's Manage options rows offer these to a contributor or owner.
  HOME_UPGRADE_SCENARIOS: new Set(['hvac-decision-start', 'home-upgrade-show-all', 'home-upgrade-decide', 'home-upgrade-compute', 'home-upgrade-compute-system', 'home-upgrade-rename', 'home-upgrade-archive', 'home-upgrade-restore', 'home-upgrade-delete']),
  // The buyer negotiation list's rows offer Start negotiating and Record the seller response to a contributor or owner.
  BUYER_NEGOTIATION_READINESS: new Set(['buyer-negotiation-start', 'buyer-negotiation-outcome', 'buyer-negotiation-review-findings', 'buyer-inspection-add-report']),
  HOME_DEADLINE_MONITOR: new Set(['resolve-coverage-conflict']),
  // The page-link ids (open-inventory, open-timeline, open-reserve, open-reserve-fund) were retired with the desktop-link sweep.
  CAPITAL_RESERVE_PLAN: new Set(['add-inventory-item', 'rerun-horizon-5', 'rerun-horizon-10', 'reserve-fund-add-contribution', 'reserve-fund-set-balance', 'reserve-fund-confirm-allocation', 'reserve-fund-remove-contribution', 'reserve-fund-recalculate', 'reserve-fund-posture-conservative', 'reserve-fund-posture-moderate', 'reserve-fund-posture-aggressive', 'reserve-fund-accept-reconciliation', 'capital-timeline-adjust', 'capital-timeline-remove-adjustment', 'capital-bundle-price-check']),
  CAPITAL_ITEM_FUNDING_GOAL: new Set(['add-inventory-item', 'item-funding-capital-plan', 'reserve-fund-add-contribution']),
  // The typed "change my reserve plan" choice and the posture picker offer the plan-wide actions that need no target entry.
  RESERVE_FUND_COMMAND: new Set(['reserve-fund-show-current', 'reserve-fund-add-contribution', 'reserve-fund-set-balance', 'reserve-fund-recalculate', 'reserve-fund-choose-posture', 'reserve-fund-posture-conservative', 'reserve-fund-posture-moderate', 'reserve-fund-posture-aggressive']),
  PROPERTY_BRIEF_COMMAND: new Set(['property-brief-show-current', 'property-brief-open-share']),
  // Item actions on the feed's events (FRD v1.40); the inline detail shows the ones valid for the live state.
  HOME_EVENT_RADAR_FEED: new Set(['radar-check-again', 'radar-include-dismissed', 'radar-save', 'radar-unsave', 'radar-dismiss', 'radar-restore', 'radar-mark-done', 'radar-feedback', 'radar-plan-task', 'radar-notification-settings']),
  HVAC_DECISION_START: new Set(['add-inventory-item', 'view-inventory-item', 'repair-replace-check-warranty', 'select-hvac-system', 'continue-hvac-decision', 'hvac-decision-start']),
  // The "no active decision yet" answer offers to start one; without an entry here both of its buttons were removed and the answer was a dead end.
  // "Which HVAC system?" is answered by tapping a recorded one ('select-hvac-system'), adding the first one, or opening one of several open decisions.
  ...Object.fromEntries((['HVAC_DECISION_CONTINUE', 'HVAC_DECISION_SCENARIO', 'HVAC_DECISION_ABANDON', 'HVAC_DECISION_OUTCOME_REPORT', 'HVAC_DECISION_OUTCOME_VIEW', 'HVAC_DECISION_OUTCOME_UNLINK', 'HVAC_SPECIALIST_ENGAGE'] as const)
    .map((operationId) => [operationId, new Set(['hvac-decision-start', 'view-inventory-item', 'add-inventory-item', 'select-hvac-system', 'continue-hvac-decision'])])),
  CANDIDATE_HOMES_REVIEW: new Set(['candidate-homes-buying-basics']),
  // FRD v1.46: + the blocking-task item action; the inline task detail shows it only while the live task is open.
  BUYER_DEADLINES: new Set(['buyer-task-complete', 'buyer-task-update', 'buyer-task-not-needed']),
  BUYER_TASK_UPDATE: new Set(['buyer-task-update']),
  BUYER_TASK_COMPLETE: new Set(['buyer-task-complete']),
  BUYER_PLAN_STATUS: new Set([
    'buyer-task-complete', 'buyer-task-update', 'buyer-task-not-needed',
    'buyer-next-insurance', 'buyer-next-financing', 'buyer-next-inspection', 'buyer-next-contract',
    'buyer-next-title', 'buyer-next-walkthrough', 'buyer-next-disclosure', 'buyer-next-closing', 'buyer-next-deadlines',
  ]),
  BUYER_MOVE_STATUS: new Set(['buyer-task-complete', 'buyer-task-update']),
  BUYER_COST_READINESS: new Set(['buyer-task-update']),
  BUYER_FINDING_DISPOSITION: new Set(['buyer-classify-0', 'buyer-classify-1', 'buyer-classify-2', 'buyer-classify-3', 'buyer-inspection-add-report']),
};

/**
 * Required context providers participate in canonical source-integrity
 * evaluation even when they fail. Optional providers participate only when
 * they actually returned usable data. An unavailable optional enhancement
 * must not invalidate an otherwise complete canonical read; adapters that
 * explicitly need that enhancement already return a typed limitation state.
 */
export function includeAskContextSourceEvidence(
  entry: Pick<ComposedSkillContextEntry, 'required' | 'status'>,
): boolean {
  return entry.status !== 'NOT_APPLICABLE' && (entry.required || entry.status === 'AVAILABLE');
}

/**
 * Statuses where the adapter completed a real, confident read against its
 * canonical source rather than failing, timing out, or lacking a
 * prerequisite. NOT_APPLICABLE/BLOCKED/NEEDS_ENTITY/NEEDS_CONFIRMATION are
 * not errors -- they are definite outcomes the adapter determined with full
 * data (a cash purchase has no financing to track; a viewer lacks
 * permission; a task needs disambiguation; a mutation is staged and ready).
 * Excluding them here silently strips every safe navigation action on those
 * responses downstream, since isAskActionApplicable requires authoritative
 * evidence. UNAVAILABLE and the terminal failure/pending statuses are
 * deliberately excluded: those genuinely lack a complete canonical read.
 */
const ASK_AUTHORITATIVE_EVIDENCE_STATUSES = new Set([
  'ANSWERED', 'COMPLETED', 'READY_WITH_LIMITATIONS', 'NOT_APPLICABLE', 'BLOCKED', 'NEEDS_ENTITY', 'NEEDS_CONFIRMATION',
]);

export function attachAskAuthoritativeSourceEvidence(
  result: AskOperationResult,
  evidence: AskAuthoritativeSourceEvidence[],
): AskOperationResult {
  const successful = ASK_AUTHORITATIVE_EVIDENCE_STATUSES.has(result.status);
  if (!successful) return result;
  return {
    ...result,
    parameters: {
      ...(result.parameters ?? {}),
      answerTrustEvidence: { schemaVersion: '1.0', sources: evidence } satisfies AskAnswerTrustEvidence,
    },
  };
}

export function completedAskAuthoritativeSourceEvidence(
  operationId: AskOperationId,
  observedAt = new Date().toISOString(),
): AskAuthoritativeSourceEvidence {
  return {
    sourceId: getAskOperationDefinition(operationId).adapterKey,
    operationId,
    status: 'COMPLETE',
    scope: 'FULL',
    freshness: 'CURRENT',
    observedAt,
  };
}

export function readAskAuthoritativeSourceEvidence(result: AskOperationResult): AskAuthoritativeSourceEvidence[] {
  const candidate = result.parameters?.answerTrustEvidence as Partial<AskAnswerTrustEvidence> | undefined;
  if (candidate?.schemaVersion !== '1.0' || !Array.isArray(candidate.sources)) return [];
  return candidate.sources.filter((source): source is AskAuthoritativeSourceEvidence => Boolean(
    source
    && typeof source.sourceId === 'string'
    && typeof source.operationId === 'string'
    && ['COMPLETE', 'PARTIAL', 'UNAVAILABLE'].includes(source.status)
    && ['FULL', 'LIMITED'].includes(source.scope)
    && ['CURRENT', 'STALE', 'UNKNOWN'].includes(source.freshness)
    && typeof source.observedAt === 'string',
  ));
}

export function authoritativeEvidenceState(
  result: AskOperationResult,
  operationId: AskOperationId,
): 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE' {
  const definition = getAskOperationDefinition(operationId);
  const matching = readAskAuthoritativeSourceEvidence(result)
    .filter((source) => source.operationId === operationId);
  const adapter = matching.find((source) => source.sourceId === definition.adapterKey);
  if (!adapter || adapter.status !== 'COMPLETE' || adapter.scope !== 'FULL' || adapter.freshness !== 'CURRENT') return 'UNAVAILABLE';
  if (matching.some((source) => source.status !== 'COMPLETE' || source.scope !== 'FULL' || source.freshness !== 'CURRENT')) return 'PARTIAL';
  return 'COMPLETE';
}

export function isBoundaryAllowedForOperation(operationId: AskOperationId, boundaryId: string, result?: AskOperationResult): boolean {
  if (boundaryId === 'ask-audience-applicability') return true;
  if (boundaryId === 'ask-audience-presentation') return Boolean(result && householdRoleFromResult(result));
  // A typed semantic read discloses conflicted/unknown records in a boundary note bound to its own receipt: the id must be exactly
  // `<answerVariantId>-boundary` of the receipt the answer carries, so no other boundary can ride along.
  if (operationId === 'DATA_POINT_READ' && result) {
    const receipt = (result.parameters as { semanticExecutionReceipt?: { answerVariantId?: unknown } } | undefined)?.semanticExecutionReceipt;
    if (receipt && typeof receipt.answerVariantId === 'string' && boundaryId === `${receipt.answerVariantId}-boundary`) return true;
  }
  return OPERATION_BOUNDARIES[operationId]?.has(boundaryId) ?? false;
}

export function actionsForAskBlock(block: AskPresentationBlock): AskAction[] {
  const actions = 'actions' in block && Array.isArray(block.actions) ? block.actions : [];
  if (block.type === 'PRIORITY_LIST') {
    return [...actions, ...block.items.flatMap((item) => item.cta ? [item.cta] : [])];
  }
  return actions;
}

export function householdRoleFromResult(result: AskOperationResult): HouseholdRole | null {
  const role = (result.parameters?.audiencePresentation as { householdRole?: unknown } | undefined)?.householdRole;
  return role === 'OWNER' || role === 'CONTRIBUTOR' || role === 'VIEWER' ? role : null;
}

/**
 * Ask is the product surface (owner decision, 2026-10-10): an answer may link only to a place inside the conversation. A link to a desktop page
 * (any other /dashboard route) is removed here, in one place, for every block type, so no handler can send a homeowner out of Ask.
 */
export function isAskInConversationHref(href: string): boolean {
  if (!href.startsWith('/')) return false;
  const path = new URL(href, 'https://ask.local').pathname;
  return path === '/dashboard/ask' || path === '/dashboard/ask/';
}

export function isAskHrefSafeForProperty(href: string, propertyId?: string | null): boolean {
  if (!isAskInConversationHref(href)) return false;
  if (!propertyId) return true;
  const parsed = new URL(href, 'https://ask.local');
  const pathPropertyId = parsed.pathname.match(/\/dashboard\/properties\/([^/?#]+)/)?.[1];
  const queryPropertyId = parsed.searchParams.get('propertyId');
  if (pathPropertyId && decodeURIComponent(pathPropertyId) !== propertyId) return false;
  if (queryPropertyId && queryPropertyId !== propertyId) return false;
  return true;
}

export function nestedAskHrefs(block: AskPresentationBlock): string[] {
  if (block.type === 'CAPABILITY_LIST') return block.capabilities.flatMap((capability) => capability.href ? [capability.href] : []);
  if (block.type === 'GROUPED_LIST') return block.sections.flatMap((section) => section.items.flatMap((item) => item.href ? [item.href] : []));
  if (block.type === 'TIMELINE') return block.items.flatMap((item) => item.href ? [item.href] : []);
  if (block.type === 'CHANGE_SUMMARY') return block.linkedAction ? [block.linkedAction.href] : [];
  if (block.type === 'OUTPUT_ARTIFACTS') return block.items.flatMap((item) => item.navigation ? [item.navigation.href] : []);
  if (block.type === 'RELATED_RECORDS') return block.relationships.flatMap((relationship) => relationship.navigation ? [relationship.navigation.href] : []);
  return [];
}

export function isAskActionApplicable(input: {
  action: AskAction;
  operationId: AskOperationId;
  propertyId?: string | null;
  householdRole: HouseholdRole | null;
  authoritativeSourceAvailable: boolean;
  trustedDynamicAction?: boolean;
}): boolean {
  const { action, operationId, propertyId, householdRole } = input;
  if (action.href && !isAskHrefSafeForProperty(action.href, propertyId)) return false;
  if (householdRole && !isAskActionAllowedForHouseholdRole(action, householdRole)) return false;
  const audienceAction = action.id === 'review-home-journey' && Boolean(householdRole);
  // Journey correction is a safe navigation action owned by audience policy,
  // not by an authoritative operation data source. It must remain available
  // when that policy is explaining why canonical execution did not run.
  if (audienceAction) return true;
  // A "show me that record" question (exact match to receiptFollowUpAction) needs no per-operation entry. It claims nothing and only asks, so it also
  // stays when this answer read no records: a refused or missing request must still lead somewhere (support/wayForward.ts).
  if (isReceiptFollowUpAction(action)) return true;
  if (!input.authoritativeSourceAvailable) return false;

  // A property-scoped mutation cannot be presented without the audience policy
  // having established the viewer's role. This closes the former same-property
  // loophole while still allowing safe navigation actions.
  const mutation = /^(?:add|archive|cancel|change|complete|confirm|create|delete|disable|edit|enable|forget|invite|manage|mark|monitor|notify|pause|recalculate|record|remove|report|reschedule|run|save|schedule|send|set|start|stop|submit|unlink|update|upload)(?:[-_]|$)/i.test(action.id);
  if (getAskOperationDefinition(operationId).requiresProperty && mutation && !householdRole) return false;
  // The second part of a two-part question, offered as its own one-tap question (support/alsoAnswer.ts).
  if (isAlsoAnswerAction(action)) return true;
  const focusedHomeAction = operationId === 'HOME_ACTIONS' && action.id.startsWith('home-action-primary-');
  const firstPartyProviderAction = operationId === 'GROUNDED_GUIDANCE' && (action.id === 'ask-find-local-pro' || action.id === 'ask-browse-other-trades');
  if (!input.trustedDynamicAction && !audienceAction && !focusedHomeAction && !firstPartyProviderAction
    && !(OPERATION_ACTION_IDS[operationId]?.has(action.id) ?? false)
    // Action Enrichment FRD §2: ids declared in the enrichment registry are allowed for their source operation (generated, not hand-listed).
    && !isActionEnrichmentActionDeclared(operationId, action.id)) return false;
  return true;
}
