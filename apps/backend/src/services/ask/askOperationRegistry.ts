import { ROOM_CREATE_REQUEST } from './support/roomCreateSeed';
import { costRecordsCategory } from './support/ownershipCostRecords';
import { ROOM_SUMMARY_PATTERN } from './support/roomSummaryIntent';
import { areaEditScope, areaFillScope } from './support/areaIntent';
import { isPurchaseDateRequest } from './support/purchaseDateSeed';
import { isHabitUpdateRequest } from './support/habitUpdateSeed';
import { ROOM_NAME_WRONG_REQUEST, ROOM_NOUN_RENAME_REQUEST } from './support/roomRenameSeed';
import { WARRANTY_EDIT_NAMED_REQUEST, WARRANTY_FIELD_WRONG_REQUEST } from './support/warrantyUpdateSeed';
import { parseInventoryAttributeFilter } from './support/inventoryAttributeFilter';
import { emergencyClauses, isNonActiveFraming } from './support/emergencyFraming';
import { detectUnsupportedLanguage, isNamedOtherHomeQuestion, isPortfolioQuestion } from './support/portfolioAndLanguage';
import { resolveDataPointsMulti, isReserveFactQuestion, isDataPointDetailQuestion, isDataPointOnlyQuestion, isSaleProfileQuestion, resolveDataPoint } from './dataPoint/dataPointCatalogue';
import { parseProjectPermitFilter } from './support/projectPermitFilter';
import { isDataPointComputedQuery, isDataPointQuery } from './dataPoint/dataPointQueryPlan';
import { isReaderEquivalentOperation, isWriteCapableOperation } from './support/writeCapability';
import { isItemCostMessage, isItemFundingGoalMessage, isItemReserveAllocationMessage } from './support/itemFundingWording';
import { validateCoverageDeclarations } from './composition/quantities';
import { COMPOSABLE_SOURCE_AUTHORIZATION } from './composition/sourceAuthorization';
import { isNotificationSettingsCommandRequest, isNotificationSettingsOverviewRequest, isNotificationsOverviewRequest } from './support/notificationConversation';
import { isHomeRecordExportRequest, isHomeRecordExportShareRequest, isHomeRecordExportStatusRequest } from './support/homeRecordExport';
import type { AskCaptureRequest, AskClarification, AskConfirmation, AskExecutionStatus, AskPresentationBlock, AskPresentationFamily, SuggestedNextAction, SuggestedNextActionsStatus } from '../../productFramework/ask/ask.contract';
import type { AskFollowUpNomination, SkillHandoffSuggestion } from '../skills/skillHandoff';
import type { SuggestedNextActionCandidate } from './suggestedActions/suggestedNextActionCandidate';
import { createAskOperationSemanticContract, validateAskSemanticContract, type AskOperationSemanticContract } from './askTrust.contract';
import { validateAskOperationSemanticPackages } from './askOperationSemanticPackages';
import { INVENTORY_VALUE_QUESTION } from './askInventoryIntent';
import { WARRANTY_CLAIM_QUESTION } from './support/warrantyClaimQuestion';
import { insuranceCoverageQuestionOtherIntentPattern, insuranceCoverageQuestionPattern, insurancePoliciesOtherIntentPattern, insurancePoliciesPattern, insurancePolicyExpirySoonPattern, insurancePolicyKindFromTypedMessage } from './support/insurancePolicyCommand';
import { communityOtherIntentPattern, communityPattern } from './support/communityUpdates';
import { parseReserveFundMessage } from './support/reserveFundMessage';
import { EACH_ROOM_PATTERN } from './support/inventoryRoomGrouping';
import { isNegotiationShieldStartRequest } from './support/negotiationShieldStart';
import { isRenovationCaseStartRequest } from './support/renovationCaseStart';
import { isItemPremiumCausalRequest, isRiskMitigationPlanRequest } from './support/riskMitigationPlan';
import { isRenovationCaseOverviewRequest, isRenovationRequirementsRequest, isRenovationComplianceRequest, isRenovationRetroactiveRequest } from './support/renovationCaseOverview';
import { isPermitTrackerReadRequest } from './support/permitTrackerRead';
import { isFinancingRequest } from './support/financingRead';
import { parseRecordLinkMessage } from './support/inventoryRecordLink';
import { isWarrantyDeleteRequest, isWarrantyKeepRequest } from './support/warrantyRemoval';
import { RECALL_WITHOUT_ACTIVE_WARRANTY } from './support/recallWarranty';
import { isWarrantyAddRequest } from './support/warrantyAdd';

export type AskIntentFamily =
  | 'RECORD_QUERY'
  | 'STATUS_SUMMARY'
  | 'DECISION_ANALYSIS'
  | 'CAPABILITY_DISCOVERY'
  | 'WORKFLOW_GUIDANCE'
  | 'COMMAND'
  | 'MONITOR'
  | 'GENERAL_HOME_GUIDANCE'
  | 'CLARIFICATION'
  | 'OUT_OF_SCOPE'
  | 'UNSAFE_OR_RESTRICTED';

export type AskOperationId =
  | 'MAINTENANCE_STATUS'
  | 'MAINTENANCE_TASK_CREATE'
  | 'MAINTENANCE_TASK_COMPLETE'
  | 'MAINTENANCE_TASK_UPDATE'
  // Phase 7 (implementation plan §13; FRD §31 "additional maintenance
  // intelligence" candidate). Reads maintenancePrediction.service.ts's
  // rule-based forecast (MaintenancePrediction rows) -- distinct from
  // MAINTENANCE_STATUS, which only reads homeowner-created/scheduled
  // PropertyMaintenanceTask rows, and from HOME_ACTIONS, which already
  // owns the single governed intelligence/action surface (Personalization
  // Engine, environment insights) and must not get a competing source
  // (confirmed: maintenancePrediction.service.ts has zero references from
  // homeActions.service.ts or the personalization pipeline -- a genuinely
  // standalone, unconnected surface).
  | 'MAINTENANCE_FORECAST'
  | 'COVERAGE_GAPS'
  // Phase 7 (implementation plan §13; FRD §31 coverage/insurance candidate).
  // Distinct from COVERAGE_GAPS's per-inventory-item review: reads the
  // per-policy CoverageComparison (current verified policy vs. alternative
  // quotes/terms, equivalence status, any recorded decision) via the same
  // getOrCreateCoverageComparison call the existing GET
  // /coverage-comparison route already makes. Read-only -- adding an
  // option or recording a decision is a separate, document-dependent,
  // multi-step write deliberately out of scope for this slice.
  | 'COVERAGE_COMPARISON_STATUS'
  | 'INCIDENT_CLAIM_STATUS'
  | 'CLAIM_FILE'
  | 'CLAIM_TRANSITION'
  | 'INCIDENT_CONTINUATION'
  | 'SAVINGS_OPPORTUNITIES'
  | 'OWNERSHIP_COSTS'
  | 'INVENTORY_LOOKUP'
  // Phase 7 (implementation plan §13; FRD §31 "documents" candidate).
  // Reads the Document vault directly (prisma.document, grouped by type
  // and verification status) -- distinct from DOCUMENT_PROMOTION_REVIEW,
  // which only covers pending document-derived extraction candidates, not
  // the document vault itself (confirmed by reading that handler first;
  // neither it nor INVENTORY_LOOKUP/PROPERTY_SUMMARY ever query
  // prisma.document).
  | 'DOCUMENT_LOOKUP'
  | 'PROPERTY_SUMMARY'
  | 'INTELLIGENCE_ENVELOPE_QUERY'
  // ASK_COZY_INLINE_WORKSPACE_FRD Phase 1 cross-cutting, capability-card audit
  // (Appendix D), second reference journey (2026-09-22). Reads
  // radarQueryService.listFeed/getDetail directly -- the SAME canonical read
  // the traditional Home Event Radar page itself calls (via /radar/events,
  // /radar/events/:matchId) -- deliberately NOT a reuse of
  // INTELLIGENCE_ENVELOPE_QUERY, which the FRD explicitly flags as not proof
  // of this specific workflow (wrong item set, filters, and grouping: a
  // cross-domain normalized envelope read, not this property's own radar
  // feed). Read-only: state transitions (save/dismiss/acted-on), structured
  // feedback, and task-candidate/creation writes are a deliberately
  // separate, unscoped follow-up.
  | 'HOME_EVENT_RADAR_FEED'
  // Home Event Radar writes (capability-card audit follow-up, FRD v1.40). Split by consequence per product
  // decision: STATE is a one-click direct write (save/unsave/dismiss/restore -- the caller's own per-user,
  // reversible state with no property-level effect); MARK_DONE (triggers the property's radar risk
  // reconciliation) and FEEDBACK (a reason + comment form) go through review -> confirm -> receipt.
  | 'HOME_EVENT_RADAR_STATE'
  | 'HOME_EVENT_RADAR_MARK_DONE'
  | 'HOME_EVENT_RADAR_FEEDBACK'
  // Home Event Radar task create-or-link and notification settings (FRD v1.41): both form -> review -> confirm.
  | 'HOME_EVENT_RADAR_TASK'
  | 'HOME_EVENT_RADAR_PREFERENCES'
  | 'HOME_ACTIONS'
  | 'OPERATIONAL_WORK_UPDATE'
  | 'INSPECTION_FINDINGS'
  | 'INSPECTION_FINDING_UPDATE'
  // Home Action focused-guidance CTA audit, Group B recall-review slice (gap audit §17; FRD
  // v1.161). Read-only: no existing operation covered recalls at all.
  | 'RECALL_REVIEW'
  // Group B recall-mutation follow-up (gap audit §17; FRD v1.163): confirm, dismiss, or resolve a
  // recall match, the write sibling RECALL_REVIEW's own note deferred -- same read/write split as
  // INSPECTION_FINDINGS/INSPECTION_FINDING_UPDATE.
  | 'RECALL_MATCH_UPDATE'
  | 'DOCUMENT_PROMOTION_REVIEW'
  | 'DOCUMENT_PROMOTION_CONFIRM'
  | 'CAPABILITY_DISCOVERY'
  | 'REPLACEMENT_GUIDANCE'
  | 'REFINANCE_ANALYSIS'
  | 'REFINANCE_RATE_MONITOR'
  | 'REFINANCE_COMMAND'
  | 'SELL_HOLD_RENT_ANALYSIS'
  | 'SELL_HOLD_RENT_COMMAND'
  | 'BREAK_EVEN_ANALYSIS'
  | 'NEIGHBORHOOD_CHANGE_FEED'
  | 'PAST_HAZARD_EXPOSURE'
  | 'HOME_STATUS_BOARD'
  | 'HOME_HABITS'
  // Habit review actions: add to routine, mark done, snooze, skip, stop suggesting. Declared-action only (see ASK_INTERNAL_OPERATION_IDS).
  | 'HOME_HABIT_UPDATE'
  | 'HOME_DIGITAL_WILL'
  | 'HOME_DIGITAL_WILL_CREATE'
  | 'PLANT_CARE_OUTLOOK'
  | 'NEGOTIATION_SHIELD_CASES'
  // Start a Negotiation Shield review (slice 2a): a confirmation-gated command reached by the declared "Start a review" action, a scenario choice row or a
  // typed "start a negotiation review". Never reached by fuzzy retrieval.
  | 'NEGOTIATION_SHIELD_CASE_START'
  // Run a Negotiation Shield analysis (slice 2b): confirmation-gated, reached only by the declared Run the analysis action on a review.
  | 'NEGOTIATION_SHIELD_CASE_ANALYZE'
  // Edit a review's saved details (slice 2c): confirmation-gated, reached only by the declared Edit details action on a review.
  | 'NEGOTIATION_SHIELD_CASE_UPDATE'
  // Attach an existing Home Record to a review (documents slice 3a): confirmation-gated, reached only by the declared Attach a document action.
  | 'NEGOTIATION_SHIELD_CASE_ATTACH'
  // Start a renovation case (register section 3): a confirmation-gated command reached by the declared Start a renovation case action on the readiness
  // answer or a typed "start a renovation case"; never by fuzzy retrieval.
  | 'RENOVATION_CASE_START'
  // Archive a Home Record, record whether the buyer verified it, and set the period it is in effect (register P2 Documents and Home Records). Confirmation-gated, declared-action only.
  | 'HOME_RECORD_STATE_COMMAND'
  // Draft, edit and confirm the buyer's contract revision, field by field (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  | 'BUYER_CONTRACT_COMMAND'
  // Draft, edit and confirm the buyer's Closing Disclosure revision field by field and record funds readiness (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  | 'BUYER_CLOSING_DISCLOSURE_COMMAND'
  // Add, edit, confirm and select the buyer's purchase Loan Estimates, figure by figure (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  | 'BUYER_LOAN_ESTIMATE_COMMAND'
  // Show the buyer's purchase Loan Estimates: each lender offer's draft and confirmed revisions and the selected offer (register P2 Buyer Closing). Read-only.
  | 'BUYER_LOAN_ESTIMATES'
  // Record how the purchase is paid for, the inspection plan and the title or escrow contact (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  | 'BUYER_PLAN_SETUP_COMMAND'
  // Record the buyer's closing insurance: requirements, quotes, the chosen quote, the binding and proof status (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  | 'BUYER_INSURANCE_COMMAND'
  // Show the buyer's homeowners insurance for closing: requirements, quotes, the chosen quote, the bound policy and proof status (register P2 Buyer Closing). Read-only.
  | 'BUYER_INSURANCE_READINESS'
  // Add and update lender conditions and title or escrow issues (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  | 'BUYER_CLOSING_ITEM_COMMAND'
  // Plan and record the buyer's final walkthrough: the plan, observations, issues and completion (register P2 Buyer Closing). Confirmation-gated, declared-action only.
  | 'BUYER_WALKTHROUGH_COMMAND'
  // Add a note to a DIY project in planning or in progress (register P2 DIY). Confirmation-gated, declared-action only.
  | 'DIY_PROJECT_NOTE_COMMAND'
  // Set the caller's own DIY skill levels (register P2 DIY). One profile per user, so a viewer may set it. Confirmation-gated, declared-action only.
  | 'DIY_SKILL_PROFILE_COMMAND'
  | 'WORK_REQUEST_COMMAND'
  | 'SAVED_ARCHIVE_COMMAND'
  // Notifications as a conversation (FRD v1.7): the inbox, its row commands, the settings and their commands. Internal; deterministic typed routes and declared actions only.
  | 'NOTIFICATIONS_OVERVIEW'
  | 'NOTIFICATION_COMMAND'
  | 'NOTIFICATION_SETTINGS_OVERVIEW'
  | 'NOTIFICATION_SETTINGS_COMMAND'
  // Add a seasonal checklist task to maintenance, snooze it, set it aside, or bring it back (register P2 Seasonal Home Care). Confirmation-gated, declared-action only.
  | 'SEASONAL_ITEM_COMMAND'
  // Snooze or reschedule a Home Operations work item, or accept the routine low-risk candidates in bulk (register P2 Maintenance and Home Operations). Confirmation-gated, declared-action only.
  | 'HOME_WORK_ITEM_COMMAND'
  // List the home's open Home Operations work items with state, due date and snooze (register P2 Maintenance and Home Operations). Read-only.
  | 'HOME_WORK_ITEMS'
  | 'WORK_OVERVIEW'
  | 'HOME_RECORD_EXPORT'
  | 'HOME_RECORD_EXPORT_STATUS'
  | 'HOME_RECORD_EXPORT_SHARE'
  | 'SAVED_RESULTS'
  // Build a negotiation package from a confirmed pre-purchase inspection report: choose a decision per open finding and see the credit total (register P2 Inspection Hub). Calculation only; saves nothing.
  | 'INSPECTION_NEGOTIATION_PACKAGE'
  // Keep an eye on an inspection finding, or record the seller's plan to fix or disclose it (register P2 Inspection Hub). Confirmation-gated, declared-action only.
  | 'INSPECTION_FINDING_DECISION_COMMAND'
  // List the findings in one confirmed inspection report with their state and decisions (register P2 Inspection Hub). Read-only; launched from a report row.
  | 'INSPECTION_REPORT_FINDINGS'
  // Review and confirm an inspection report, with the write-back preview shown first (register P2 Inspection Hub). Confirmation-gated, declared-action only.
  | 'INSPECTION_REPORT_COMMAND'
  // Compare a confirmed inspection report with the confirmed one before it (register P2 Inspection Hub). Read-only; launched from a report row.
  | 'INSPECTION_REPORT_COMPARE'
  // List the home's inspection reports with their state and what can be done next (register P2 Inspection Hub). Read-only.
  | 'INSPECTION_REPORTS'
  // Start the sale case, set its target dates and prep budget range, and record its stage (register P2 Seller Prep). Confirmation-gated, declared-action only; lists, contracts or closes nothing.
  | 'SELLER_PREP_CASE_COMMAND'
  // Mark a claim checklist item done, not applicable or open again, and add a note to a claim's timeline (register P2 Claims). Confirmation-gated, declared-action only.
  | 'CLAIM_ACTIVITY_COMMAND'
  // Read a claim's checklist: each item's status and what it asks for (register P2 Claims). Read-only; launched from a claim row.
  | 'CLAIM_CHECKLIST_VIEW'
  // Save, change and delete Do-Nothing Simulator scenarios (register P2 Do-Nothing Simulator). Confirmation-gated, declared-action only; saving a scenario runs nothing.
  | 'DO_NOTHING_SCENARIO_COMMAND'
  // Change the Home Habit Coach's property-wide settings: on or off, how many habits it shows, which kinds it hides (register P2 Home Habit Coach). Confirmation-gated, declared-action only.
  | 'HOME_HABIT_PREFERENCES_COMMAND'
  // Change the home's recorded mortgage and purchase facts (the financing profile). Owner only; confirmation-gated; declared-action only; exact before and after in the confirmation, redacted receipt (owner ruling 2026-10-13).
  | 'FINANCING_PROFILE_COMMAND'
  // Create or stop a public, expiring link to explicitly selected, share-eligible Home Briefing updates (register P1 Home Briefing; owner ruling 2026-10-13). Owner only; confirmation-gated; declared-action only.
  | 'HOME_BRIEFING_SHARE_COMMAND'
  // Set up or update the HOA details, add, change or remove an approval request as reported, and report a violation notice (register P2 HOA Compliance). Confirmation-gated, declared-action only; an association decision with its evidence stays on the page.
  | 'HOA_COMPLIANCE_COMMAND'
  // Prepare the member's briefing, change their briefing settings, and mark an update seen, dismissed or not useful (register P1 Home Briefing). Confirmation-gated, declared-action only; the briefing is the caller's own.
  | 'HOME_BRIEFING_COMMAND'
  // Read the household member's own home briefing: settings, the latest briefing's updates and their reading state (register P1 Home Briefing). Read-only; never creates a preference row or a briefing.
  | 'HOME_BRIEFING_VIEW'
  // Follow, dismiss or mark not relevant a local change (register P1 Neighborhood Change Radar). A person's own reading, stored per user and match, so a viewer may set it. Confirmation-gated, declared-action only.
  | 'NEIGHBORHOOD_INTERACTION_COMMAND'
  // Record what the household observed after a matched hazard event (register P1 Home Risk Replay). Confirmation-gated, declared-action only; behind the route's reviewed-source-coverage gate.
  | 'PAST_HAZARD_OUTCOME_COMMAND'
  // Refresh a renovation case's readiness, acknowledge or withdraw the risk of an open item, and reopen an item that was marked satisfied (register P1 Renovation Risk Advisor). Confirmation-gated, declared-action only; acknowledging a risk is owner-only.
  | 'RENOVATION_READINESS_COMMAND'
  // Save, dismiss, stop pursuing and record the outcome of a savings or benefit opportunity (register P1 Savings & Benefits). Confirmation-gated, declared-action only; primary owner only. Sensitive facts and partner handoffs are not here.
  | 'SAVINGS_BENEFIT_COMMAND'
  // Start a property tax appeal case, prepare its packet, record the filing, a response or hearing, a reminder and the decision (register P1 Property Tax). Confirmation-gated, declared-action only; primary owner only; Cozy prepares and records, it never files.
  | 'PROPERTY_TAX_APPEAL_COMMAND'
  // Add a comparable sale to the property tax appeal evidence (register P2 Property Tax). Confirmation-gated, declared-action only.
  | 'PROPERTY_TAX_COMPARABLE_COMMAND'
  // Correct a Status Board item's estimated condition, recommendation, dates and note, pin or hide it, and refresh the board (register P1 Status Board). Confirmation-gated, declared-action only; never by fuzzy retrieval.
  | 'STATUS_BOARD_COMMAND'
  // Adjust what the Capital Timeline assumes for an item (register P1 Capital Timeline): planned date or window, cost range, remaining life, leave it off, or a note; and remove an adjustment. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  | 'CAPITAL_TIMELINE_COMMAND'
  // Coverage Intelligence writes (register P0): prepare the coverage review, start a comparison against the verified policy, and record the keep / change / shop / defer decision. Owner-only, confirmation-gated, declared-action only; never by fuzzy retrieval.
  | 'COVERAGE_COMMAND'
  | 'COVERAGE_ANALYSIS_RUN'
  | 'INSPECTION_REPORT_REVIEW'
  | 'GUIDANCE_STEP_DECLARE'
  | 'INSPECTION_FINDINGS_CHECK'
  | 'COVERAGE_RECORD_CHECK'
  | 'COVERAGE_TERM_REVIEW'
  | 'MAINTENANCE_EVIDENCE_ATTACH'
  | 'INVENTORY_ITEM_RECORD_LINK'
  // Read the coverage review: the questions worth asking about the confirmed facts on the household's policy (register P0 Coverage Intelligence). Read-only; never generates a review.
  | 'COVERAGE_REVIEW_STATUS'
  // Read the saved loss-prevention plan (the Risk Premium Optimizer's plan), ranked by the premium driver each step addresses and then by readiness (register: Coverage & Premium Review "Reduce loss risk"). Read-only, primary owner; never prepares or changes a plan, and never promises a saving.
  | 'RISK_MITIGATION_PLAN'
  // Manage a saved Home Upgrade Planner option (register P0 Home Digital Twin / Upgrade Planner): record the decision, rename, archive or restore, recalculate (queued job) and delete an archived option. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  | 'HOME_UPGRADE_COMMAND'
  // Add, change and remove a permit record (register P0 Permits, slice PM-B). Records the REPORTED status; the official status is the authority's and is not set here. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  | 'PERMIT_TRACKER_COMMAND'
  // Read the home's financing picture (mortgage details, equity position, saved scenarios) and compare ways to pay for a named project cost with the page's stateless calculator (register P0 Financing, slices FN-A and FN-B). Read-only; a read never saves an equity snapshot.
  | 'FINANCING_OVERVIEW'
  // Read the home's permit records, inspections and unpermitted-work flags, keeping the authority's official status apart from what the household reported (register P0 Permits, slice PM-A). Read-only; no write.
  | 'PERMIT_TRACKER_STATUS'
  | 'COMMUNITY_UPDATES'
  // Buyer-mode Negotiation Shield (register P0): start negotiating an inspection finding with the seller and record the seller's response and outcome. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  | 'NEGOTIATION_SHIELD_BUYER_COMMAND'
  // Record, change and finalize an accepted price (register P0 Price Finalization): from a Negotiation Shield review, a selected quote proposal or by hand. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  | 'PRICE_FINALIZATION_COMMAND'
  // Manage the proposals of a quote comparison (register P0 Quote Comparison): add, select, reject or return, remove. Confirmation-gated, reached only by declared actions on the review; never by fuzzy retrieval.
  | 'QUOTE_COMPARISON_COMMAND'
  // Read the home's Environment Report: current weather, 10-day forecast, air quality, drought monitor status, FEMA flood zone and elevation, county radon potential, nearby EPA-tracked facilities, USDA hardiness zone and NOAA climate normals, active weather insights, and weather preparation checklists.
  | 'ENVIRONMENT_REPORT'
  // Read who has access to the home and in what role: names, roles, primary owner, and join dates, never email addresses or pending invitations. Inviting and changing access stay with HOUSEHOLD_INVITATION (owner-only).
  | 'HOUSEHOLD_ACCESS_SUMMARY'
  // Start or update a weather preparation checklist step, or record the last HVAC filter change from the Environment Report. Confirmation-gated, declared-action only; never by fuzzy retrieval.
  | 'ENVIRONMENT_REPORT_COMMAND'
  | 'HOME_UPGRADE_SCENARIOS'
  | 'DIY_PROJECTS'
  // DIY project guide (docs/architecture/ASK_COZY_DIY_PROJECT_GUIDE_PLAN.md): a read-only, launch-only walk through ONE DIY project, reached from the row action on DIY_PROJECTS.
  | 'DIY_PROJECT_GUIDE'
  // DIY step command (docs/architecture/ASK_COZY_DIY_STEP_COMMANDS_PLAN.md): mark the CURRENT step of a guided project done, or skip it when it is optional and has no
  // safety note. Confirmation-gated, reached only by the declared actions on the project guide.
  | 'DIY_STEP_UPDATE'
  // DIY project commands (docs/architecture/ASK_COZY_DIY_PROJECT_COMMANDS_PLAN.md, step 7B): finish a project once every step is resolved, or stop it or hand it off to a pro.
  // Both are confirmation-gated, IRREVERSIBLE in Cozy, and reached only by the declared actions on the project guide.
  | 'DIY_PROJECT_COMPLETE'
  | 'DIY_PROJECT_ABANDON'
  // DIY completion recovery (step 7C): ask for the records after a completion, or a failed link to a maintenance task, to be queued again. Confirmation-gated; a retry of an
  // idempotent request, never a verification.
  | 'DIY_COMPLETION_RECOVER'
  // DIY project start (docs/architecture/ASK_COZY_DIY_PROJECT_START_PLAN.md, step 8): a read-only card of the reviewed templates this home can start, reached from the DIY projects
  // card, and the confirmation-gated write that starts one, reached only by the row action on that card.
  | 'DIY_TEMPLATE_BROWSE'
  | 'MAINTENANCE_TEMPLATES_BROWSE'
  | 'DIY_PROJECT_START'
  | 'PROJECT_TRACKER_PROJECTS'
  | 'PROJECT_TRACKER_CREATE'
  | 'PROJECT_TRACKER_COMMAND'
  | 'SERVICE_PRICE_CHECKS'
  | 'HOME_TIMELINE_EVENTS'
  | 'MATERIAL_SPECS_LIST'
  | 'PROPERTY_BRIEFS_LIST'
  | 'CANDIDATE_HOMES_REVIEW'
  | 'BUYER_GUIDANCE'
  | 'PROPERTY_BRIEF_COMMAND'
  | 'GUIDANCE_JOURNEYS_LIST'
  | 'GUIDANCE_JOURNEY_CONTINUE'
  | 'SEASONAL_HOME_CARE'
  // Sets up the home's real checklist for a season from the 'Add these to my tasks' action on that answer (owner-only, confirmation-gated).
  | 'SEASONAL_CHECKLIST_SETUP'
  | 'HOME_BASICS_GUIDE'
  | 'HIRING_GUIDE'
  | 'GUIDANCE_STEP_SKIP'
  | 'GUIDANCE_STEP_ACKNOWLEDGE'
  | 'GUIDANCE_JOURNEY_DISMISS'
  | 'HOA_COMPLIANCE_STATUS'
  | 'PRICE_FINALIZATIONS_LIST'
  | 'DO_NOTHING_SIMULATION'
  | 'APPLIANCE_FAILURE_RISK'
  | 'MAINTENANCE_BUDGET_FORECAST'
  | 'HOUSEHOLD_INVITATION'
  | 'GUIDANCE_JOURNEY_CREATE'
  | 'QUOTE_COMPARISON_CREATE'
  | 'QUOTE_COMPARISON_REVIEW'
  | 'HOME_DEADLINE_MONITOR'
  | 'CAPITAL_RESERVE_PLAN'
  | 'CAPITAL_ITEM_FUNDING_GOAL'
  | 'ITEM_REPLACEMENT_COST'
  | 'DATA_POINT_READ'
  | 'ITEM_REPAIR_REPLACE_VERDICT'
  | 'ITEM_RESERVE_ALLOCATION'
  | 'PROPERTY_TAX_APPEAL_READINESS'
  | 'RENOVATION_PERMIT_READINESS'
  // Phase 7 (implementation plan §13; FRD §31 "Seller Prep — expose now,
  // needs a new Ask operation registration, not new business logic" --
  // SellerPrepService is confirmed UI-decoupled already). Reads the real,
  // canonical PropertySaleCase/SaleReadinessItem checklist directly
  // (PropertySaleCaseService.getCase) -- the same read Phase 6's inline
  // buildSellerPrepInlineBlock already performs, now exposed as its own
  // directly-askable operation with a real, standalone answer rather than
  // only an addendum to a SELL_HOLD_RENT_GOAL_CAPTURE turn.
  | 'SELLER_PREP_CHECKLIST'
  // Phase 7 (implementation plan §13; FRD §31). The real write path
  // PropertySaleCaseService.setItemDecision exposes on a SaleReadinessItem
  // -- WAIVE/PURSUE/REOPEN/UNPURSUE -- deliberately scoped out of Slice 1
  // (SELLER_PREP_CHECKLIST, read-only).
  | 'SELLER_PREP_ITEM_DECISION'
  // ASK_COZY_INLINE_WORKSPACE_FRD Phase 3 write slice: date corrections on an
  // exact InventoryItem (installed / purchased / last serviced), written
  // through the canonical inventoryService.updateItem.
  | 'INVENTORY_ITEM_CORRECT'
  // Phase 3 write slice 2: title/date correction on an exact current
  // HomeEvent, via HomeEventsService.updateHomeEvent's supersede-with-a-new-
  // revision flow (the replacement row gets a NEW id).
  | 'HOME_EVENT_CORRECT'
  // One multi-field editor for a timeline event (FRD v1.386); HOME_EVENT_CORRECT/VISIBILITY remain for typed commands and saved executions.
  | 'HOME_EVENT_UPDATE'
  // Phase 3 write slice 7: change who can see a timeline event (PRIVATE / HOUSEHOLD / RESALE_PACK), written in place.
  | 'HOME_EVENT_VISIBILITY'
  // Phase 3 write slice 3 (multi-field RecordEditor edit since FRD v1.385): edit a Warranty,
  // owner-only (a Warranty belongs to one member's homeownerProfile, and the
  // canonical updateWarranty is scoped to it).
  | 'WARRANTY_UPDATE'
  | 'WARRANTY_LOOKUP'
  // Phase 3 write slice 4: rename an InventoryRoom via the canonical
  // inventoryService.updateRoom (plus the controller's stale-analysis markers).
  | 'ROOM_RENAME'
  // Phase 3 add slice: create an InventoryRoom from a declared "Add a room" action (form -> confirmation -> write).
  | 'ROOM_CREATE'
  // Property settings written inside Ask (no desktop form): the purchase date and the home journey, each reached only by its declared action.
  | 'PROPERTY_PURCHASE_DATE_SET'
  | 'HOME_JOURNEY_SET'
  | 'MATERIAL_SPEC_ADD'
  // One multi-field editor for a recorded material (FRD v1.390).
  | 'MATERIAL_SPEC_UPDATE'
  | 'HOME_PLANT_ADD'
  | 'ROOM_PLANT_RECOMMENDATIONS'
  | 'OWNERSHIP_COST_COMMAND'
  | 'RESERVE_FUND_COMMAND'
  // Tool starts written inside Ask (the empty-state sweep): suggest habits, run the do-nothing simulation, check a contractor quote.
  | 'HOME_HABITS_GENERATE'
  | 'DO_NOTHING_SIMULATION_RUN'
  | 'SERVICE_PRICE_CHECK_RUN'
  // Phase 3 add slice: create an InventoryItem from a declared "Add an item" action (form -> confirmation -> write).
  | 'INVENTORY_ITEM_CREATE'
  // Phase 3 add slice 5: fill in the missing facts of one Property Summary area, one confirmed answer at a time.
  | 'PROPERTY_CONTEXT_AREA_CAPTURE'
  | 'MAJOR_EVENT_ENTRY'
  | 'EMERGENCY_BOUNDARY'
  | 'UNSAFE_RESTRICTED_BOUNDARY'
  | 'OUT_OF_SCOPE_BOUNDARY'
  | 'GROUNDED_GUIDANCE'
  | 'HVAC_DECISION_START'
  | 'HVAC_DECISION_CONTINUE'
  // C2C Intelligence & Agentic Evolution Phase 3 / PR 12b (architecture §8 task
  // 2, §22). Routes an Ask "help me decide / why / walk me through" question
  // that references an already-delivered HVAC repair-or-replace Home Action to
  // the Phase 2 Specialist Agent runtime (invokeAgentRuntime), sharing the
  // AgentRun idempotency ledger and canonical DecisionThread with the in-app
  // HomeActionDecisionDetail panel. Generic forward-looking "should I repair or
  // replace my furnace?" with no delivered action stays on HVAC_DECISION_START.
  | 'HVAC_SPECIALIST_ENGAGE'
  | 'HVAC_DECISION_SCENARIO'
  | 'HVAC_DECISION_ABANDON'
  | 'HVAC_PREFERENCE_SAVE'
  | 'HVAC_PREFERENCE_FORGET'
  | 'HOME_CHANGE_SUMMARY'
  | 'HVAC_DECISION_OUTCOME_REPORT'
  | 'HVAC_DECISION_OUTCOME_VIEW'
  | 'HVAC_DECISION_OUTCOME_UNLINK'
  // Home Buyer FRD §13.3 — buyer closing copilot operations. Distinct from
  // HOME_ACTIONS/COVERAGE_GAPS/OWNERSHIP_COSTS/PROPERTY_SUMMARY: those remain
  // the homeowner-facing operations, while these read and operate the
  // canonical Buyer Plan (HomeBuyerChecklist/HomeBuyerTask) for a pre-close
  // purchase property. A non-buyer property gracefully explains that instead
  // of pretending to answer (see buyerPlanContextProvider gating).
  | 'BUYER_PLAN_STATUS'
  | 'BUYER_DEADLINES'
  | 'BUYER_DOCUMENT_READINESS'
  | 'BUYER_INSPECTION_REVIEW'
  | 'BUYER_TASK_COMPLETE'
  | 'BUYER_TASK_CREATE'
  | 'BUYER_TASK_UPDATE'
  | 'BUYER_MOVE_STATUS'
  | 'BUYER_FINANCING_READINESS'
  | 'BUYER_TITLE_ESCROW_READINESS'
  | 'BUYER_WALKTHROUGH_READINESS'
  | 'BUYER_DISCLOSURE_FUNDS_READINESS'
  | 'BUYER_CLOSING_DAY_READINESS'
  | 'BUYER_CONTRACT_TIMELINE'
  | 'BUYER_NEGOTIATION_READINESS'
  | 'BUYER_COST_READINESS'
  | 'BUYER_FINDING_DISPOSITION'
  | 'BUYER_LIFECYCLE_UPDATE'
  // Ask Cozy Stage 3, Phase 2 (implementation plan §8; FRD §19/§20/§22).
  // Not reachable via ordinary message routing -- created directly in
  // NEEDS_CONFIRMATION status by whatever produces a capture candidate
  // (Phase 3's extraction; a synthetic test harness in this phase). Zero
  // schema change needed for these two string literals (§4.3, verified).
  | 'CAPTURE_FACT_CONFIRM'
  | 'CAPTURE_EVENT_CONFIRM'
  // Ask Cozy Stage 3, Phase 3 warranty capture writer (implementation plan
  // §9/§22). Same non-routable shape as the two operations above -- only
  // ever created paired with a sibling CAPTURE_EVENT_CONFIRM candidate in
  // the same extraction batch (conversationalCapture.ts).
  | 'CAPTURE_WARRANTY_CONFIRM'
  // Ask Cozy Stage 3, Phase 2 external review (implementation plan §8/§4.2;
  // FRD §23's UPLOAD_EVIDENCE resolution). Same non-routable, paired-with-
  // CAPTURE_EVENT_CONFIRM shape as CAPTURE_WARRANTY_CONFIRM above.
  | 'CAPTURE_EVIDENCE_CONFIRM'
  // Ask Cozy Stage 3, Phase 6 (implementation plan §12; FRD §21). Same
  // non-routable shape as the three CAPTURE_* operations above, but not a
  // "capture" in their sense -- created directly in COMPLETED status (never
  // NEEDS_CONFIRMATION) by conversationalCapture.ts's GOAL candidate
  // processing, per the materiality carve-out (a DecisionThread is workflow
  // state, reversible at zero cost, not durable knowledge requiring
  // confirmation).
  | 'SELL_HOLD_RENT_GOAL_CAPTURE';

export interface AskOperationResolution {
  operationId: AskOperationId;
  version: string;
  family: AskIntentFamily;
  confidence: number;
  requiresProperty: boolean;
}

export type AskExecutionMode = 'DETERMINISTIC' | 'REMOTE_GENERATION';

/**
 * Operations whose model call is optional. With remote generation off they still run their deterministic branch (authored and
 * Knowledge Hub guidance) and skip the model-assisted selection, so turning the flag off never withdraws deterministic content.
 */
export const REMOTE_GENERATION_OPTIONAL_OPERATIONS: ReadonlySet<string> = new Set(['GROUNDED_GUIDANCE']);
export type AskSafetyClass = 'STANDARD' | 'MATERIAL_DECISION' | 'EMERGENCY_BOUNDARY' | 'UNSAFE_RESTRICTED_BOUNDARY' | 'OUT_OF_SCOPE_BOUNDARY';
export type AskPropertyRoleFloor = 'VIEWER' | 'CONTRIBUTOR' | 'OWNER' | null;

/**
 * Entity types an action launched from a result row may target. Declared on the operation (Actionable Result Enrichment FRD §4.1); the closed set
 * grows only when a registry row needs a new type.
 */
export type AskActionEntityType = 'INVENTORY_ITEM' | 'WARRANTY' | 'WORK_ITEM' | 'HOME_EVENT' | 'MAINTENANCE_TASK';

export interface AskOperationDefinition extends AskOperationResolution {
  /**
   * Launch-context entity types this operation accepts when started from a result row. The single metadata source the action-enrichment
   * validator reads (FRD §4.1): the domain-command registry's one nominal type is too narrow for multi-target operations. Absent means the
   * operation is not a valid target for an enrichment row.
   */
  supportedActionEntityTypes?: readonly AskActionEntityType[];
  /** False for orchestration-only operations created by trusted internal flows, never from raw message routing. */
  messageRoutable: boolean;
  executionMode: AskExecutionMode;
  safetyClass: AskSafetyClass;
  propertyRoleFloor: AskPropertyRoleFloor;
  adapterKey: string;
  allowedBlockTypes: AskPresentationBlock['type'][];
  evalSuite: string;
  /**
   * Composition FRD §4.1: true only for an operation on the explicit COMPOSABLE_READ_OPERATION_IDS allowlist (read-only, STANDARD, no workflow, capture or
   * confirmation). Never inferred from `family`; MATERIAL_DECISION operations are never composable (FR-ELG-3).
   */
  composableRead: boolean;
  semantic: AskOperationSemanticContract;
}

export const ASK_INTERNAL_OPERATION_IDS: ReadonlySet<AskOperationId> = new Set<AskOperationId>([
  'CAPTURE_FACT_CONFIRM',
  'CAPTURE_EVENT_CONFIRM',
  'CAPTURE_WARRANTY_CONFIRM',
  'CAPTURE_EVIDENCE_CONFIRM',
  'SELL_HOLD_RENT_GOAL_CAPTURE',
  'SELL_HOLD_RENT_COMMAND',
  // Inline Workspace Phase 3 correction commands. Fuzzy semantic retrieval scores a plain question such as
  // "When was my water heater last serviced?" or "What is the warranty expiration date for the roof?" as a near
  // match for a correction example (the phrases share the same nouns and date words, and a hard negative cannot
  // outweigh an already-saturated positive), which would route a read question to a write command. These are
  // therefore never candidates for semantic retrieval: they are reached only by an explicit correction-verb
  // pattern (see the *CorrectPattern / roomRenamePattern checks in the deterministic cascade) or by the declared
  // item action a homeowner clicked, which pins the operation.
  'INVENTORY_ITEM_CORRECT',
  'HOME_EVENT_CORRECT',
  'HOME_EVENT_UPDATE',
  'HOME_EVENT_VISIBILITY',
  'WARRANTY_UPDATE',
  'ROOM_RENAME',
  // Reached only by the declared "Add a room" action: there is no message pattern for it and no fuzzy retrieval.
  'ROOM_CREATE',
  'PROPERTY_PURCHASE_DATE_SET',
  'HOME_JOURNEY_SET',
  'MATERIAL_SPEC_ADD',
  'MATERIAL_SPEC_UPDATE',
  // Reached only from the empty Home Continuity Plan answer; never by fuzzy retrieval.
  'HOME_DIGITAL_WILL_CREATE',
  // Reached by the declared Start a review action, a scenario choice row, or the deterministic typed-start pattern; never by fuzzy retrieval.
  'NEGOTIATION_SHIELD_CASE_START',
  // Reached only by the declared Run the analysis action on a review or a started review's receipt; no message pattern.
  'NEGOTIATION_SHIELD_CASE_ANALYZE',
  // Reached only by the declared Edit details / Add details action on a review; no message pattern.
  'NEGOTIATION_SHIELD_CASE_UPDATE',
  // Reached only by the declared Attach a document action on a review's Documents block; no message pattern.
  'NEGOTIATION_SHIELD_CASE_ATTACH',
  // Reached by the declared action or the deterministic typed-start pattern; never by fuzzy retrieval.
  'RENOVATION_CASE_START',
  'HOME_RECORD_STATE_COMMAND',
  'BUYER_CONTRACT_COMMAND',
  'BUYER_CLOSING_DISCLOSURE_COMMAND',
  'BUYER_LOAN_ESTIMATE_COMMAND',
  'BUYER_PLAN_SETUP_COMMAND',
  'BUYER_INSURANCE_COMMAND',
  'BUYER_CLOSING_ITEM_COMMAND',
  'BUYER_WALKTHROUGH_COMMAND',
  'DIY_PROJECT_NOTE_COMMAND',
  'DIY_SKILL_PROFILE_COMMAND',
  // Reached only by the declared Try again / Dismiss row actions on the Work answer and the Archive / Restore row actions on the Saved answer.
  'WORK_REQUEST_COMMAND',
  'SAVED_ARCHIVE_COMMAND',
  // Notifications (FRD v1.7): reached by the deterministic typed routes and the declared chips and row actions; never by fuzzy retrieval.
  'NOTIFICATIONS_OVERVIEW',
  'NOTIFICATION_COMMAND',
  'NOTIFICATION_SETTINGS_OVERVIEW',
  'NOTIFICATION_SETTINGS_COMMAND',
  // Reached by the declared Share / Stop sharing row actions on the export status answer, or the deterministic typed share pattern; never by fuzzy retrieval.
  'HOME_RECORD_EXPORT_SHARE',
  'SEASONAL_ITEM_COMMAND',
  'HOME_WORK_ITEM_COMMAND',
  'INSPECTION_FINDING_DECISION_COMMAND',
  'INSPECTION_REPORT_COMMAND',
  'SELLER_PREP_CASE_COMMAND',
  'CLAIM_ACTIVITY_COMMAND',
  'DO_NOTHING_SCENARIO_COMMAND',
  'HOME_HABIT_PREFERENCES_COMMAND',
  'FINANCING_PROFILE_COMMAND',
  'HOME_BRIEFING_SHARE_COMMAND',
  'HOA_COMPLIANCE_COMMAND',
  'HOME_BRIEFING_COMMAND',
  'NEIGHBORHOOD_INTERACTION_COMMAND',
  'PAST_HAZARD_OUTCOME_COMMAND',
  'RENOVATION_READINESS_COMMAND',
  'SAVINGS_BENEFIT_COMMAND',
  'PROPERTY_TAX_APPEAL_COMMAND',
  'PROPERTY_TAX_COMPARABLE_COMMAND',
  'STATUS_BOARD_COMMAND',
  'CAPITAL_TIMELINE_COMMAND',
  'COVERAGE_COMMAND',
  'COVERAGE_ANALYSIS_RUN',
  'INSPECTION_REPORT_REVIEW',
  'GUIDANCE_STEP_DECLARE',
  'INSPECTION_FINDINGS_CHECK',
  'COVERAGE_RECORD_CHECK',
  'COVERAGE_TERM_REVIEW',
  'MAINTENANCE_EVIDENCE_ATTACH',
  'INVENTORY_ITEM_RECORD_LINK',
  'HOME_UPGRADE_COMMAND',
  'PERMIT_TRACKER_COMMAND',
  'NEGOTIATION_SHIELD_BUYER_COMMAND',
  'PRICE_FINALIZATION_COMMAND',
  'QUOTE_COMPARISON_COMMAND',
  'ENVIRONMENT_REPORT_COMMAND',
  'PROJECT_TRACKER_CREATE',
  'PROJECT_TRACKER_COMMAND',
  'HOME_PLANT_ADD',
  'HOME_HABITS_GENERATE',
  'OWNERSHIP_COST_COMMAND',
  'DO_NOTHING_SIMULATION_RUN',
  'SERVICE_PRICE_CHECK_RUN',
  // Excluded from fuzzy retrieval. It is reached by the declared "Add an item" action or the narrow,
  // deterministic inventoryCreatePattern below; both paths still require form review and confirmation.
  'INVENTORY_ITEM_CREATE',
  // Reached only by the declared "Fill in the missing details" action on a Property Summary completeness row.
  'PROPERTY_CONTEXT_AREA_CAPTURE',
  // Reached only by the declared actions on a Home Event Radar event's inline detail.
  'HOME_EVENT_RADAR_STATE',
  'HOME_EVENT_RADAR_MARK_DONE',
  // Reached only by the declared actions on a habit's inline review (HOME_HABITS with launchContext.entityType HOME_HABIT).
  'HOME_HABIT_UPDATE',
  'HOME_EVENT_RADAR_FEEDBACK',
  // Reached only by "Plan this action" on an event's recommended action, and "Notification settings" on the feed.
  'HOME_EVENT_RADAR_TASK',
  'HOME_EVENT_RADAR_PREFERENCES',
  // Guided journey continuation (FRD ASK_COZY_GUIDED_JOURNEY_CONTINUATION_FRD, Phase 1): a read reached only by a launch
  // context naming one journey (a Home Action or a journey list item). Not retrievable by message: it would compete with
  // GUIDANCE_JOURNEYS_LIST for "where am I in my guided journey?".
  'GUIDANCE_JOURNEY_CONTINUE',
  // Data-point read (reliability FRD D12): reached only by its deterministic typed pattern, never by the classifier, so its examples cannot capture other questions.
  'DATA_POINT_READ',
  // Pure repair-or-replace verdict (reliability FRD D17): reached only as a part of a composed answer, never by message, so it cannot compete with REPLACEMENT_GUIDANCE.
  'ITEM_REPAIR_REPLACE_VERDICT',
  // DIY project guide (ASK_COZY_DIY_PROJECT_GUIDE_PLAN): reached only by the declared row action on a DIY_PROJECTS row (launchContext.entityType DIY_PROJECT).
  // Not retrievable by message: it would compete with DIY_PROJECTS for "which DIY projects am I in the middle of?".
  'DIY_PROJECT_GUIDE',
  // DIY step command (ASK_COZY_DIY_STEP_COMMANDS_PLAN): a confirmation-gated write reached only by the declared actions on the DIY project guide.
  'DIY_STEP_UPDATE',
  // DIY project commands (ASK_COZY_DIY_PROJECT_COMMANDS_PLAN, 7B): confirmation-gated writes reached only by declared actions on the DIY project guide.
  'DIY_PROJECT_COMPLETE',
  'DIY_PROJECT_ABANDON',
  // DIY completion recovery (7C): a confirmation-gated write reached only by declared actions on the DIY project guide.
  'DIY_COMPLETION_RECOVER',
  // DIY project start (step 8): launch-only. The browse is reached by the declared action on the DIY projects card (not by message: it would compete with DIY_PROJECTS), the start only by
  // the row action on a browse row.
  'DIY_TEMPLATE_BROWSE',
  'DIY_PROJECT_START',
  // Recommended maintenance tasks (the Maintenance Setup catalogue, inside Ask): launch-only, reached by the declared action on a maintenance answer, never by
  // message (it would compete with MAINTENANCE_STATUS and MAINTENANCE_TASK_CREATE).
  'MAINTENANCE_TEMPLATES_BROWSE',
  // General seasonal care has a narrow deterministic route for its canonical starters and equivalent preparation wording below. Keep it
  // out of fuzzy retrieval so broader seasonal/checklist language continues to belong to MAINTENANCE_STATUS.
  'SEASONAL_HOME_CARE',
  // Reached only by the declared 'Add these to my tasks' action on the seasonal home-care answer.
  'SEASONAL_CHECKLIST_SETUP',
  // Authored home basics (exact-four starter source, inventory D-O4): static, data-independent guidance reached only by a stored starter's
  // typed launch; not retrievable by message, so it cannot compete with grounded guidance or the maintenance reads.
  'HOME_BASICS_GUIDE',
  // Authored hiring guide (exact-four starter source, inventory D-O4): static guidance for hiring a contractor, reached only by a stored
  // starter's typed launch; not retrievable by message, so it cannot compete with quote comparison or the service-price reads.
  'HIRING_GUIDE',
  // Phase 3: skip one step / dismiss one journey. Confirmation-gated writes reached only by the declared actions on the
  // continuation view (and, for dismiss, its summary).
  'GUIDANCE_STEP_SKIP',
  'GUIDANCE_STEP_ACKNOWLEDGE',
  'GUIDANCE_JOURNEY_DISMISS',
]);

export function isAskMessageRoutableOperation(operationId: AskOperationId): boolean {
  return !ASK_INTERNAL_OPERATION_IDS.has(operationId);
}

export interface AskOperationResult {
  status: AskExecutionStatus;
  /** The answer's presentation family (answerFamilyAnatomy.ts). Declared by every semantic-stack answer; the response contract rejects blocks the family forbids. */
  presentationFamily?: AskPresentationFamily | null;
  reasonCode?: string;
  contextVersion?: string | null;
  blocks: AskPresentationBlock[];
  captureRequests?: AskCaptureRequest[];
  clarification?: AskClarification | null;
  confirmation?: AskConfirmation | null;
  suggestions: string[];
  /**
   * Typed, server-authored compact follow-ups (SUGGESTED_NEXT_ACTIONS plan §4). Set only by the shared finalizer once it exists
   * (Phase 2); handlers keep nominating through `suggestions` until their domain migrates. Persisted as the offered-action ledger.
   */
  suggestedNextActions?: SuggestedNextAction[];
  /** Marks a newly finalized result so clients never revive its legacy string suggestions when the typed row is empty. */
  suggestedNextActionsGoverned?: boolean;
  /** Bounded persisted finalizer state; contains no homeowner text or entity identity. */
  suggestedNextActionsStatus?: SuggestedNextActionsStatus;
  /**
   * Typed nominations a handler attaches for the shared finalizer (plan §5). Never persisted: the finalizer validates, evaluates,
   * ranks and deduplicates them into `suggestedNextActions` and clears this field.
   */
  suggestedNextActionCandidates?: SuggestedNextActionCandidate[];
  skillHandoff?: SkillHandoffSuggestion | null;
  /** The requested answer is complete and should not be followed by a generic cross-skill suggestion. */
  suppressSkillHandoff?: boolean;
  /**
   * The handler's own choice of follow-up for this result. `undefined` keeps the static registry
   * behaviour; `null` declines any follow-up; a nomination must match an allowlisted definition.
   */
  followUp?: AskFollowUpNomination | null;
  /** BICC-ANS-005: declared input provenance when a handler computes deterministic figures strictly from authoritative or user-supplied inputs. */
  calculationProvenance?: 'AUTHORITATIVE_ONLY' | 'ASSUMED_OR_INFERRED' | null;
  parameters?: Record<string, unknown>;
}

const CAPABILITY_CONTINUITY_OPERATIONS = new Set<AskOperationId>([
  'MAINTENANCE_STATUS', 'MAINTENANCE_TASK_CREATE', 'MAINTENANCE_TASK_COMPLETE',
  'MAINTENANCE_TASK_UPDATE', 'MAINTENANCE_FORECAST', 'GUIDANCE_JOURNEY_CREATE', 'QUOTE_COMPARISON_CREATE', 'QUOTE_COMPARISON_REVIEW', 'HOME_DEADLINE_MONITOR',
  'CAPITAL_RESERVE_PLAN', 'CAPITAL_ITEM_FUNDING_GOAL', 'ITEM_REPLACEMENT_COST', 'RESERVE_FUND_COMMAND', 'PROPERTY_BRIEF_COMMAND', 'PROPERTY_TAX_APPEAL_READINESS', 'RENOVATION_PERMIT_READINESS', 'MAJOR_EVENT_ENTRY', 'SELLER_PREP_CHECKLIST', 'SELLER_PREP_ITEM_DECISION', 'INVENTORY_ITEM_CORRECT', 'HOME_EVENT_CORRECT', 'HOME_EVENT_UPDATE', 'HOME_EVENT_VISIBILITY', 'WARRANTY_UPDATE', 'ROOM_RENAME', 'ROOM_CREATE', 'PROPERTY_PURCHASE_DATE_SET', 'HOME_JOURNEY_SET', 'MATERIAL_SPEC_ADD', 'MATERIAL_SPEC_UPDATE', 'HOME_PLANT_ADD', 'ROOM_PLANT_RECOMMENDATIONS', 'OWNERSHIP_COST_COMMAND', 'HOME_HABITS_GENERATE', 'DO_NOTHING_SIMULATION_RUN', 'SERVICE_PRICE_CHECK_RUN',
  'COVERAGE_GAPS', 'COVERAGE_COMPARISON_STATUS', 'SAVINGS_OPPORTUNITIES', 'OWNERSHIP_COSTS', 'INVENTORY_LOOKUP', 'DOCUMENT_LOOKUP',
  'PROPERTY_SUMMARY', 'HOME_ACTIONS', 'REPLACEMENT_GUIDANCE', 'REFINANCE_ANALYSIS',
  'REFINANCE_RATE_MONITOR', 'SELL_HOLD_RENT_ANALYSIS',
]);

// Composition FRD §4.3 (D7): the operations that may run as a component of a composed answer. Approved by name; each must also pass the per-operation
// runtime purity test in tests/ask/composableReadPurity.test.js (FR-ELG-6) before it appears here.
// Not admitted yet: APPLIANCE_FAILURE_RISK (its real service path throws on an empty home, so it cannot pass the purity test until it has a data-backed fixture).
/** Composable reads that are reached only as a part of a composed answer, never by message (D17). They are internal operations, so the message-routable rule does not apply. */
export const COMPOSITION_ONLY_READ_OPERATION_IDS: ReadonlySet<AskOperationId> = new Set<AskOperationId>(['ITEM_REPAIR_REPLACE_VERDICT', 'DATA_POINT_READ']);

/** The pure, non-persisting variant a composed answer runs in place of an operation that persists (D17). The ordinary turn is unchanged. */
export const COMPOSITION_PURE_VARIANTS: Readonly<Partial<Record<AskOperationId, AskOperationId>>> = { REPLACEMENT_GUIDANCE: 'ITEM_REPAIR_REPLACE_VERDICT' };

export const COMPOSABLE_READ_OPERATION_IDS: ReadonlySet<AskOperationId> = new Set<AskOperationId>([
  'ITEM_REPLACEMENT_COST', 'ITEM_REPAIR_REPLACE_VERDICT', 'DATA_POINT_READ', 'ITEM_RESERVE_ALLOCATION', 'INVENTORY_LOOKUP', 'WARRANTY_LOOKUP', 'MAINTENANCE_BUDGET_FORECAST', 'DO_NOTHING_SIMULATION',
  'HOME_UPGRADE_SCENARIOS', 'RECALL_REVIEW', 'HOME_TIMELINE_EVENTS',
]);

const definition = (
  operationId: AskOperationId,
  family: AskIntentFamily,
  requiresProperty: boolean,
  executionMode: AskExecutionMode,
  safetyClass: AskSafetyClass,
  propertyRoleFloor: AskPropertyRoleFloor,
  adapterKey: string,
  allowedBlockTypes: AskPresentationBlock['type'][],
  supportedActionEntityTypes?: readonly AskActionEntityType[],
): AskOperationDefinition => {
  const base = {
    operationId,
    version: '1.0',
    family,
    confidence: 1,
    requiresProperty,
    messageRoutable: isAskMessageRoutableOperation(operationId),
    executionMode,
    safetyClass,
    propertyRoleFloor,
    adapterKey,
    allowedBlockTypes: CAPABILITY_CONTINUITY_OPERATIONS.has(operationId)
      ? [...new Set([...allowedBlockTypes, 'CAPABILITY_LIST' as const])]
      : allowedBlockTypes,
    evalSuite: `ask-${operationId.toLowerCase().replace(/_/g, '-')}-golden`,
    composableRead: COMPOSABLE_READ_OPERATION_IDS.has(operationId),
  } satisfies Omit<AskOperationDefinition, 'semantic'>;
  return { ...base, ...(supportedActionEntityTypes ? { supportedActionEntityTypes } : {}), semantic: createAskOperationSemanticContract(base) };
};

export const ASK_OPERATION_DEFINITIONS: Readonly<Record<AskOperationId, AskOperationDefinition>> = Object.freeze({
  MAINTENANCE_STATUS: definition('MAINTENANCE_STATUS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'maintenance.status', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  MAINTENANCE_TASK_CREATE: definition('MAINTENANCE_TASK_CREATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'maintenance.create', ['SUMMARY', 'WORKFLOW_PROGRESS', 'OUTPUT_ARTIFACTS']),
  MAINTENANCE_TASK_COMPLETE: definition('MAINTENANCE_TASK_COMPLETE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'maintenance.complete', ['SUMMARY', 'WORKFLOW_PROGRESS'], ['MAINTENANCE_TASK']),
  MAINTENANCE_TASK_UPDATE: definition('MAINTENANCE_TASK_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'maintenance.update', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS'], ['MAINTENANCE_TASK']),
  MAINTENANCE_FORECAST: definition('MAINTENANCE_FORECAST', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'maintenance.forecast', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE', 'BOUNDARY']),
  COVERAGE_GAPS: definition('COVERAGE_GAPS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'coverage.review', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE', 'BOUNDARY']),
  COVERAGE_COMPARISON_STATUS: definition('COVERAGE_COMPARISON_STATUS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'coverage.comparison-status', ['SUMMARY', 'GROUPED_LIST', 'COMPARISON', 'BOUNDARY']),
  INCIDENT_CLAIM_STATUS: definition('INCIDENT_CLAIM_STATUS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'incident-claim.status', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE', 'BOUNDARY']),
  CLAIM_FILE: definition('CLAIM_FILE', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'incident-claim.file', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  CLAIM_TRANSITION: definition('CLAIM_TRANSITION', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'incident-claim.transition', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  INCIDENT_CONTINUATION: definition('INCIDENT_CONTINUATION', 'WORKFLOW_GUIDANCE', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'incident-claim.continuation', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'EVIDENCE', 'BOUNDARY']),
  SAVINGS_OPPORTUNITIES: definition('SAVINGS_OPPORTUNITIES', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'savings.opportunities', ['SUMMARY', 'METRIC_ROW', 'GROUPED_LIST', 'TABLE', 'EVIDENCE']),
  OWNERSHIP_COSTS: definition('OWNERSHIP_COSTS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'ownership.costs', ['SUMMARY', 'GROUPED_LIST', 'TABLE', 'EVIDENCE', 'BOUNDARY']),
  INVENTORY_LOOKUP: definition('INVENTORY_LOOKUP', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'inventory.lookup', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE']),
  // FRD v1.124 (Warranties W-1): a deterministic read of the recorded warranties, the same property-scoped rows GET
  // /properties/:propertyId/warranties returns (any household member, so VIEWER). It reports recorded fields, never decides coverage.
  WARRANTY_LOOKUP: definition('WARRANTY_LOOKUP', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'warranty.lookup', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'LIMITATION', 'BOUNDARY']),
  DOCUMENT_LOOKUP: definition('DOCUMENT_LOOKUP', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'documents.lookup', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE', 'BOUNDARY']),
  PROPERTY_SUMMARY: definition('PROPERTY_SUMMARY', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'property.summary', ['SUMMARY', 'GROUPED_LIST', 'TABLE', 'PROGRESS', 'EVIDENCE']),
  INTELLIGENCE_ENVELOPE_QUERY: definition('INTELLIGENCE_ENVELOPE_QUERY', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'intelligence-envelope.query', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE', 'BOUNDARY']),
  HOME_EVENT_RADAR_FEED: definition('HOME_EVENT_RADAR_FEED', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-event-radar.feed', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE', 'BOUNDARY']),
  // VIEWER: the traditional PATCH /radar/events/:matchId/state has no role floor -- this is the caller's own state.
  HOME_EVENT_RADAR_STATE: definition('HOME_EVENT_RADAR_STATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-event-radar.state', ['WORKFLOW_PROGRESS', 'BOUNDARY']),
  // CONTRIBUTOR: domain commands have no VIEWER floor, so Ask is stricter than the traditional routes here (FRD v1.40).
  HOME_EVENT_RADAR_MARK_DONE: definition('HOME_EVENT_RADAR_MARK_DONE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-event-radar.mark-done', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  HOME_EVENT_RADAR_FEEDBACK: definition('HOME_EVENT_RADAR_FEEDBACK', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-event-radar.feedback', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  // CONTRIBUTOR: the same floor as the traditional POST .../actions/:actionCode/task route (FRD v1.41).
  HOME_EVENT_RADAR_TASK: definition('HOME_EVENT_RADAR_TASK', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-event-radar.task', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  // CONTRIBUTOR: stricter than the traditional PUT /radar/preferences (no role floor), because domain commands have no VIEWER floor.
  HOME_EVENT_RADAR_PREFERENCES: definition('HOME_EVENT_RADAR_PREFERENCES', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-event-radar.preferences', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  // Phase 9B (FRD §17/§21.2) adds PRIORITY_LIST as an additive, versioned
  // explainable annotation of this same operation's existing feed read --
  // deliberately not a new operation, so Ask never presents two ranked
  // views of Home Actions (FRD Phase 9B exit criterion: "no competing
  // action source").
  HOME_ACTIONS: definition('HOME_ACTIONS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'home-actions.feed', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'PRIORITY_LIST', 'BOUNDARY']),
  OPERATIONAL_WORK_UPDATE: definition('OPERATIONAL_WORK_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'home-operations.update', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  INSPECTION_FINDINGS: definition('INSPECTION_FINDINGS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'inspection-findings.review', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE']),
  INSPECTION_FINDING_UPDATE: definition('INSPECTION_FINDING_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'inspection-findings.update', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  RECALL_REVIEW: definition('RECALL_REVIEW', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'recalls.review', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  RECALL_MATCH_UPDATE: definition('RECALL_MATCH_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'recalls.update', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  DOCUMENT_PROMOTION_REVIEW: definition('DOCUMENT_PROMOTION_REVIEW', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'document-promotion.review', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE']),
  // IW-FRESH-003 fix: LIMITATION added so confirmDocumentPromotionConfirm's
  // "Saved; list could not refresh" reconciliation-failure block (same
  // pattern CLAIM_FILE/CLAIM_TRANSITION already declare) survives
  // askAnswerTrustValidator's allowedBlockTypes filter instead of being
  // silently stripped as DISALLOWED_BLOCK_REMOVED.
  DOCUMENT_PROMOTION_CONFIRM: definition('DOCUMENT_PROMOTION_CONFIRM', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'document-promotion.confirm', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  CAPABILITY_DISCOVERY: definition('CAPABILITY_DISCOVERY', 'CAPABILITY_DISCOVERY', false, 'DETERMINISTIC', 'STANDARD', null, 'capability.discovery', ['SUMMARY', 'CAPABILITY_LIST']),
  REPLACEMENT_GUIDANCE: definition('REPLACEMENT_GUIDANCE', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'inventory.replacement', ['SUMMARY', 'GROUPED_LIST', 'TABLE', 'EVIDENCE', 'BOUNDARY'], ['INVENTORY_ITEM']),
  REFINANCE_ANALYSIS: definition('REFINANCE_ANALYSIS', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'refinance.analysis', ['SUMMARY', 'TABLE', 'TREND_CHART', 'GROUPED_LIST', 'COMPARISON', 'ASSUMPTIONS', 'EVIDENCE', 'WORKFLOW_PROGRESS', 'MONITOR', 'BOUNDARY']),
  // IW-FRESH-003 fix: LIMITATION added for the same reason as
  // DOCUMENT_PROMOTION_CONFIRM above -- confirmRefinanceRateMonitor's
  // reconciliation-failure block would otherwise be silently stripped.
  REFINANCE_RATE_MONITOR: definition('REFINANCE_RATE_MONITOR', 'MONITOR', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'refinance.monitor', ['SUMMARY', 'MONITOR', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  REFINANCE_COMMAND: definition('REFINANCE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'refinance.command', ['SUMMARY', 'TABLE', 'COMPARISON', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  // FRD Sec22 decision (DECIDED 2026-09-17, Option B --
  // docs/architecture/ASK_COZY_PHASE0_COVERAGE_AUDIT.md SS4.8): DECISION_PROGRESS/
  // WHY_NOW added so this read can surface an existing SELL_HOLD_RENT_GOAL_CAPTURE
  // thread's progress via a read-only selectThread lookup. This operation still
  // never creates or resumes a thread itself -- rollClass in the Phase 0 coverage
  // matrix stays READ_RESULT, not WORKFLOW_CONTINUATION.
  // Capability-card audit (FRD v1.48): the first genuinely new operation for a capability Appendix D found with no
  // Ask operation. Reads BreakEvenService.compute, the same call GET /properties/:id/tools/break-even makes.
  // FRD v1.49: reads getAroundYourHome, the same call GET /properties/:id/around-your-home (Around Your Home) makes.
  // FRD v1.50: reads getPastHazardExposure, the same call GET /properties/:id/past-hazard-exposure (Home Risk Replay)
  // makes, behind the same reviewed-coverage production gate.
  // FRD v1.51: reads listBoard, the same call GET /properties/:id/status-board (Status Board) makes.
  // FRD v1.53: reads listActiveHabits, the same call GET /properties/:id/home-habits (Home Habit Coach) makes.
  // FRD v1.54: reads getByProperty, the same call GET /properties/:id/home-digital-will (Home Continuity Plan) makes,
  // behind the same CONTRIBUTOR floor.
  // FRD v1.55: reads getOutlook, the same call GET /properties/:id/plant-advisor/care-outlook (Plant Advisor's Care tab)
  // makes, including its weather, air-quality, drought and hardiness lookups.
  // FRD v1.56: reads listCasesForProperty, the same call GET /properties/:id/negotiation-shield/cases makes.
  // FRD v1.57: reads listScenarios, the same call GET /properties/:id/home-digital-twin/scenarios makes.
  // FRD v1.58: reads listProjects (planning and in progress), the call GET /properties/:id/diy/projects makes for the page.
  // FRD v1.59: reads listProjects, the call GET /properties/:id/projects makes for the Project Tracker page.
  // FRD v1.60: reads listChecks, the call GET /properties/:id/service-price-radar/checks makes. OWNER floor: the route
  // admits any household member, but listChecks only admits the property's primary homeowner profile.
  // FRD v1.61: reads listHomeEvents, the call GET /properties/:id/home-events makes for the Home Timeline page.
  // FRD v1.62: reads listSpecs, the call GET /properties/:id/materials makes for the Material Specs page.
  // FRD v1.70 (product option A): the calculated parts of Appliance Oracle and Budget Planner, with the services' Gemini
  // recommendations switched off. OWNER floor: both services only admit the primary homeowner profile.
  APPLIANCE_FAILURE_RISK: definition('APPLIANCE_FAILURE_RISK', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'OWNER', 'appliance-oracle.risk', ['SUMMARY', 'LIFESPAN', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  MAINTENANCE_BUDGET_FORECAST: definition('MAINTENANCE_BUDGET_FORECAST', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'OWNER', 'budget-planner.forecast', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  // FRD v1.68: reads getLatestRun and listScenarios, the two GETs the Do-Nothing Simulator page makes on load. OWNER floor:
  // the routes admit any household member, but the service only admits the primary homeowner profile.
  DO_NOTHING_SIMULATION: definition('DO_NOTHING_SIMULATION', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'OWNER', 'do-nothing-simulator.latest', ['SUMMARY', 'METRIC_ROW', 'INSIGHT_BOARD', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  // FRD v1.67: reads listForProperty, the call GET /properties/:id/price-finalizations makes for the Price Finalization
  // page. OWNER floor: the route admits any household member, but the service only admits the primary homeowner profile.
  PRICE_FINALIZATIONS_LIST: definition('PRICE_FINALIZATIONS_LIST', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'OWNER', 'price-finalization.records', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  // FRD v1.66: reads getAssociation, listApprovalRecords and listViolations, the three GETs the HOA Compliance page makes.
  HOA_COMPLIANCE_STATUS: definition('HOA_COMPLIANCE_STATUS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'hoa-compliance.status', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  // FRD v1.65: reads getPropertyGuidance, the call GET /properties/:id/guidance makes for the Guidance Overview page.
  GUIDANCE_JOURNEYS_LIST: definition('GUIDANCE_JOURNEYS_LIST', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'guidance-overview.journeys', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  // Guided journey continuation Phase 1: reads one journey through guidanceJourneyService.getJourneyById without AI advice.
  // Seasonal home care: reads no recorded home data (the zip code, an optional saved climate region, the date and the local seasonal catalog).
  // Home basics: authored, evergreen guidance; reads no home data at all.
  // Hiring guide: authored, evergreen guidance; reads no home data at all.
  HIRING_GUIDE: definition('HIRING_GUIDE', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'hiring-guide.read', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  HOME_BASICS_GUIDE: definition('HOME_BASICS_GUIDE', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-basics.guide', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  SEASONAL_HOME_CARE: definition('SEASONAL_HOME_CARE', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'seasonal.home-care', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY', 'TASK_GUIDE']),
  SEASONAL_CHECKLIST_SETUP: definition('SEASONAL_CHECKLIST_SETUP', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'OWNER', 'seasonal.checklist-setup', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  GUIDANCE_JOURNEY_CONTINUE: definition('GUIDANCE_JOURNEY_CONTINUE', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'guidance-overview.continue', ['SUMMARY', 'TASK_GUIDE', 'BOUNDARY', 'EMPTY_STATE']),
  GUIDANCE_STEP_SKIP: definition('GUIDANCE_STEP_SKIP', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'guidance-overview.step-skip', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  GUIDANCE_STEP_ACKNOWLEDGE: definition('GUIDANCE_STEP_ACKNOWLEDGE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'guidance-overview.step-acknowledge', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  GUIDANCE_JOURNEY_DISMISS: definition('GUIDANCE_JOURNEY_DISMISS', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'guidance-overview.journey-dismiss', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  // FRD v1.63: reads listPropertyBriefs, the call GET /properties/:id/property-briefs makes for the Property Brief page.
  // BICC-4.1 (FRD D03/D09): a buyer's own candidate homes, read-only and scoped to the person, not a property (a candidate is not a Property), so no property is required. The VIEWER floor applies only when a property happens to be selected.
  CANDIDATE_HOMES_REVIEW: definition('CANDIDATE_HOMES_REVIEW', 'RECORD_QUERY', false, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'candidate-homes.review', ['SUMMARY', 'TABLE', 'LIMITATION', 'EMPTY_STATE']),
  BUYER_GUIDANCE: definition('BUYER_GUIDANCE', 'STATUS_SUMMARY', false, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'buyer.guidance', ['SUMMARY', 'LIMITATION']),
  PROPERTY_BRIEFS_LIST: definition('PROPERTY_BRIEFS_LIST', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'property-brief.briefs', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  PROPERTY_BRIEF_COMMAND: definition('PROPERTY_BRIEF_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'property-brief.command', ['SUMMARY', 'WORKFLOW_PROGRESS']),
  MATERIAL_SPECS_LIST: definition('MATERIAL_SPECS_LIST', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'material-specs.list', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  HOME_TIMELINE_EVENTS: definition('HOME_TIMELINE_EVENTS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-timeline.events', ['SUMMARY', 'TIMELINE', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  SERVICE_PRICE_CHECKS: definition('SERVICE_PRICE_CHECKS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'OWNER', 'service-price-radar.checks', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  PROJECT_TRACKER_PROJECTS: definition('PROJECT_TRACKER_PROJECTS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'project-tracker.projects', ['SUMMARY', 'TABLE', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  PROJECT_TRACKER_CREATE: definition('PROJECT_TRACKER_CREATE', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'project-tracker.create', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  PROJECT_TRACKER_COMMAND: definition('PROJECT_TRACKER_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'project-tracker.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  DIY_PROJECTS: definition('DIY_PROJECTS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'diy.projects', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  // Read-only step-by-step guide to one reviewed DIY project; reads diyService.getProjectGuideSource and writes nothing.
  DIY_PROJECT_GUIDE: definition('DIY_PROJECT_GUIDE', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'diy.project-guide', ['SUMMARY', 'TASK_GUIDE', 'EMPTY_STATE', 'BOUNDARY']),
  DIY_STEP_UPDATE: definition('DIY_STEP_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'diy.step-update', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  DIY_PROJECT_COMPLETE: definition('DIY_PROJECT_COMPLETE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'diy.project-complete', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  DIY_PROJECT_ABANDON: definition('DIY_PROJECT_ABANDON', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'diy.project-abandon', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  // Read-only: the strict projection of startable templates (governed, verified, eligible, applicable); writes nothing.
  MAINTENANCE_TEMPLATES_BROWSE: definition('MAINTENANCE_TEMPLATES_BROWSE', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'maintenance.templates-browse', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'EMPTY_STATE', 'BOUNDARY']),
  DIY_TEMPLATE_BROWSE: definition('DIY_TEMPLATE_BROWSE', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'diy.template-browse', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'EMPTY_STATE', 'BOUNDARY']),
  DIY_PROJECT_START: definition('DIY_PROJECT_START', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'diy.project-start', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  DIY_COMPLETION_RECOVER: definition('DIY_COMPLETION_RECOVER', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'diy.completion-recover', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  HOME_UPGRADE_SCENARIOS: definition('HOME_UPGRADE_SCENARIOS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-digital-twin.scenarios', ['SUMMARY', 'GROUPED_LIST', 'COMPARISON', 'BOUNDARY']),
  NEGOTIATION_SHIELD_CASES: definition('NEGOTIATION_SHIELD_CASES', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'negotiation-shield.cases', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  PLANT_CARE_OUTLOOK: definition('PLANT_CARE_OUTLOOK', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'plant-advisor.care-outlook', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  ROOM_PLANT_RECOMMENDATIONS: definition('ROOM_PLANT_RECOMMENDATIONS', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'plant-advisor.room-recommendations', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  OWNERSHIP_COST_COMMAND: definition('OWNERSHIP_COST_COMMAND', 'COMMAND', false, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'ownership-costs.command', ['SUMMARY', 'WORKFLOW_PROGRESS']),
  HOME_DIGITAL_WILL: definition('HOME_DIGITAL_WILL', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-digital-will.read', ['SUMMARY', 'GROUPED_LIST', 'PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_DIGITAL_WILL_CREATE: definition('HOME_DIGITAL_WILL_CREATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-digital-will.create', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_HABITS: definition('HOME_HABITS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-habits.read', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY', 'TASK_GUIDE']),
  HOME_HABIT_UPDATE: definition('HOME_HABIT_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-habits.update', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  HOME_STATUS_BOARD: definition('HOME_STATUS_BOARD', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'status-board.read', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  PAST_HAZARD_EXPOSURE: definition('PAST_HAZARD_EXPOSURE', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-risk-replay.exposure', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'LIMITATION', 'BOUNDARY']),
  NEIGHBORHOOD_CHANGE_FEED: definition('NEIGHBORHOOD_CHANGE_FEED', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'neighborhood-change.feed', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'LIMITATION', 'BOUNDARY']),
  BREAK_EVEN_ANALYSIS: definition('BREAK_EVEN_ANALYSIS', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'break-even.analysis', ['SUMMARY', 'METRIC_ROW', 'TREND_CHART', 'GROUPED_LIST', 'TABLE', 'EVIDENCE', 'LIMITATION', 'BOUNDARY']),
  SELL_HOLD_RENT_ANALYSIS: definition('SELL_HOLD_RENT_ANALYSIS', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'sale-case.analysis', ['SUMMARY', 'LIMITATION', 'GROUPED_LIST', 'TABLE', 'COMPARISON', 'EVIDENCE', 'BOUNDARY', 'DECISION_PROGRESS', 'WHY_NOW']),
  SELL_HOLD_RENT_COMMAND: definition('SELL_HOLD_RENT_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'sell-hold-rent.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  // IW-FRESH-003 fix: BOUNDARY added to HOUSEHOLD_INVITATION, GUIDANCE_JOURNEY_CREATE,
  // and QUOTE_COMPARISON_CREATE so each one's new reconciliation-failure
  // block (see ASK_MUTATION_IMPACT_MAP / the confirm handlers below) isn't
  // silently stripped by askAnswerTrustValidator or, for QUOTE_COMPARISON_CREATE
  // and HOUSEHOLD_INVITATION (both skill-routed), hit assertSkillResultBlocksAllowed's
  // hard throw -- same second-order gap found and fixed for the earlier
  // reconciliation slice (Documents/Inventory/Buyer/Refinance).
  HOUSEHOLD_INVITATION: definition('HOUSEHOLD_INVITATION', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'OWNER', 'household.invitation', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  GUIDANCE_JOURNEY_CREATE: definition('GUIDANCE_JOURNEY_CREATE', 'WORKFLOW_GUIDANCE', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'guidance.journey.create', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  QUOTE_COMPARISON_CREATE: definition('QUOTE_COMPARISON_CREATE', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'quote-comparison.create', ['SUMMARY', 'WORKFLOW_PROGRESS', 'OUTPUT_ARTIFACTS', 'BOUNDARY']),
  QUOTE_COMPARISON_REVIEW: definition('QUOTE_COMPARISON_REVIEW', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'quote-comparison.review', ['SUMMARY', 'GROUPED_LIST', 'TABLE', 'COMPARISON', 'EVIDENCE', 'BOUNDARY']),
  // IW-FRESH-003 fix: BOUNDARY added, same reason as above.
  HOME_DEADLINE_MONITOR: definition('HOME_DEADLINE_MONITOR', 'MONITOR', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-deadline.monitor', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  CAPITAL_RESERVE_PLAN: definition('CAPITAL_RESERVE_PLAN', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'capital-reserve.plan', ['SUMMARY', 'PROGRESS', 'GROUPED_LIST', 'TABLE', 'TIMELINE', 'EVIDENCE', 'BOUNDARY']),
  CAPITAL_ITEM_FUNDING_GOAL: definition('CAPITAL_ITEM_FUNDING_GOAL', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'capital-item-funding.goal', ['SUMMARY', 'TABLE', 'EVIDENCE', 'BOUNDARY']),
  ITEM_REPLACEMENT_COST: definition('ITEM_REPLACEMENT_COST', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'item-replacement-cost.read', ['SUMMARY', 'TABLE', 'EVIDENCE', 'BOUNDARY']),
  DATA_POINT_READ: definition('DATA_POINT_READ', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'data-point-read.read', ['SUMMARY', 'GROUPED_LIST', 'TABLE', 'EVIDENCE', 'BOUNDARY']),
  ITEM_REPAIR_REPLACE_VERDICT: definition('ITEM_REPAIR_REPLACE_VERDICT', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'repair-replace-verdict.read', ['SUMMARY', 'GROUPED_LIST', 'TABLE', 'EVIDENCE', 'BOUNDARY'], ['INVENTORY_ITEM']),
  ITEM_RESERVE_ALLOCATION: definition('ITEM_RESERVE_ALLOCATION', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'item-reserve-allocation.read', ['SUMMARY', 'TABLE', 'EVIDENCE', 'BOUNDARY']),
  RESERVE_FUND_COMMAND: definition('RESERVE_FUND_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'reserve-fund.command', ['SUMMARY', 'WORKFLOW_PROGRESS']),
  PROPERTY_TAX_APPEAL_READINESS: definition('PROPERTY_TAX_APPEAL_READINESS', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'property-tax.appeal-readiness', ['SUMMARY', 'GROUPED_LIST', 'TABLE', 'EVIDENCE', 'BOUNDARY']),
  RENOVATION_PERMIT_READINESS: definition('RENOVATION_PERMIT_READINESS', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'renovation-permit.readiness', ['SUMMARY', 'GROUPED_LIST', 'PROGRESS', 'EVIDENCE', 'COMPARISON', 'BOUNDARY']),
  SELLER_PREP_CHECKLIST: definition('SELLER_PREP_CHECKLIST', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'seller-prep.checklist', ['SUMMARY', 'PROGRESS', 'GROUPED_LIST', 'EVIDENCE', 'BOUNDARY']),
  SELLER_PREP_ITEM_DECISION: definition('SELLER_PREP_ITEM_DECISION', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'seller-prep.item-decision', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  INVENTORY_ITEM_CORRECT: definition('INVENTORY_ITEM_CORRECT', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'inventory.item-correct', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION'], ['INVENTORY_ITEM']),
  HOME_EVENT_CORRECT: definition('HOME_EVENT_CORRECT', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-event.correct', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  HOME_EVENT_UPDATE: definition('HOME_EVENT_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-event.update', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  HOME_EVENT_VISIBILITY: definition('HOME_EVENT_VISIBILITY', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-event.visibility', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  WARRANTY_UPDATE: definition('WARRANTY_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'warranty.update', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  ROOM_RENAME: definition('ROOM_RENAME', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'room.rename', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  ROOM_CREATE: definition('ROOM_CREATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'room.create', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  PROPERTY_PURCHASE_DATE_SET: definition('PROPERTY_PURCHASE_DATE_SET', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'OWNER', 'property-purchase-date.set', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  MATERIAL_SPEC_ADD: definition('MATERIAL_SPEC_ADD', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'material-spec.add', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  MATERIAL_SPEC_UPDATE: definition('MATERIAL_SPEC_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'material-spec.update', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  NEGOTIATION_SHIELD_CASE_START: definition('NEGOTIATION_SHIELD_CASE_START', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'negotiation-shield.start', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  RENOVATION_CASE_START: definition('RENOVATION_CASE_START', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'renovation-case.start', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  HOME_RECORD_STATE_COMMAND: definition('HOME_RECORD_STATE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-record-state.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  BUYER_CONTRACT_COMMAND: definition('BUYER_CONTRACT_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'buyer-contract.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  BUYER_CLOSING_DISCLOSURE_COMMAND: definition('BUYER_CLOSING_DISCLOSURE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'buyer-closing-disclosure.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  BUYER_LOAN_ESTIMATE_COMMAND: definition('BUYER_LOAN_ESTIMATE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'buyer-loan-estimate.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  BUYER_PLAN_SETUP_COMMAND: definition('BUYER_PLAN_SETUP_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'buyer-plan-setup.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  BUYER_LOAN_ESTIMATES: definition('BUYER_LOAN_ESTIMATES', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'OWNER', 'buyer.loan-estimates', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  BUYER_INSURANCE_COMMAND: definition('BUYER_INSURANCE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'buyer-insurance.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  BUYER_INSURANCE_READINESS: definition('BUYER_INSURANCE_READINESS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'buyer.insurance-readiness', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  BUYER_CLOSING_ITEM_COMMAND: definition('BUYER_CLOSING_ITEM_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'buyer-closing-item.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  BUYER_WALKTHROUGH_COMMAND: definition('BUYER_WALKTHROUGH_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'buyer-walkthrough.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  DIY_PROJECT_NOTE_COMMAND: definition('DIY_PROJECT_NOTE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'diy-project-note.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  WORK_REQUEST_COMMAND: definition('WORK_REQUEST_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'work-request.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  SAVED_ARCHIVE_COMMAND: definition('SAVED_ARCHIVE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'saved-archive.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  DIY_SKILL_PROFILE_COMMAND: definition('DIY_SKILL_PROFILE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'diy-skill-profile.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  SEASONAL_ITEM_COMMAND: definition('SEASONAL_ITEM_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'seasonal-item.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_WORK_ITEM_COMMAND: definition('HOME_WORK_ITEM_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-work-item.command', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_WORK_ITEMS: definition('HOME_WORK_ITEMS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-work-items.list', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  HOME_RECORD_EXPORT: definition('HOME_RECORD_EXPORT', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-record-export.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_RECORD_EXPORT_SHARE: definition('HOME_RECORD_EXPORT_SHARE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-record-export-share.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_RECORD_EXPORT_STATUS: definition('HOME_RECORD_EXPORT_STATUS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-record-export.status', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  WORK_OVERVIEW: definition('WORK_OVERVIEW', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'work.overview', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  NOTIFICATIONS_OVERVIEW: definition('NOTIFICATIONS_OVERVIEW', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'notifications.overview', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  NOTIFICATION_COMMAND: definition('NOTIFICATION_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'notification.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  NOTIFICATION_SETTINGS_OVERVIEW: definition('NOTIFICATION_SETTINGS_OVERVIEW', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'notification.settings.overview', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  NOTIFICATION_SETTINGS_COMMAND: definition('NOTIFICATION_SETTINGS_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'notification.settings.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  SAVED_RESULTS: definition('SAVED_RESULTS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'saved.results', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  INSPECTION_NEGOTIATION_PACKAGE: definition('INSPECTION_NEGOTIATION_PACKAGE', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'inspection-negotiation-package.build', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'LIMITATION', 'BOUNDARY']),
  INSPECTION_FINDING_DECISION_COMMAND: definition('INSPECTION_FINDING_DECISION_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'inspection-finding-decision.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  INSPECTION_REPORT_FINDINGS: definition('INSPECTION_REPORT_FINDINGS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'inspection-report-findings.view', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  INSPECTION_REPORT_COMMAND: definition('INSPECTION_REPORT_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'inspection-report.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  INSPECTION_REPORT_COMPARE: definition('INSPECTION_REPORT_COMPARE', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'inspection-report-compare.view', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  INSPECTION_REPORTS: definition('INSPECTION_REPORTS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'inspection-reports.list', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  SELLER_PREP_CASE_COMMAND: definition('SELLER_PREP_CASE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'seller-prep-case.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  CLAIM_ACTIVITY_COMMAND: definition('CLAIM_ACTIVITY_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'claim-activity.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  CLAIM_CHECKLIST_VIEW: definition('CLAIM_CHECKLIST_VIEW', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'claim-checklist.view', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  DO_NOTHING_SCENARIO_COMMAND: definition('DO_NOTHING_SCENARIO_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'do-nothing-scenario.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_HABIT_PREFERENCES_COMMAND: definition('HOME_HABIT_PREFERENCES_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-habit-coach.preferences', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  FINANCING_PROFILE_COMMAND: definition('FINANCING_PROFILE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'OWNER', 'financing-profile.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_BRIEFING_SHARE_COMMAND: definition('HOME_BRIEFING_SHARE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'OWNER', 'home-briefing.share', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOA_COMPLIANCE_COMMAND: definition('HOA_COMPLIANCE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'hoa-compliance.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_BRIEFING_COMMAND: definition('HOME_BRIEFING_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-briefing.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_BRIEFING_VIEW: definition('HOME_BRIEFING_VIEW', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-briefing.view', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  NEIGHBORHOOD_INTERACTION_COMMAND: definition('NEIGHBORHOOD_INTERACTION_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'neighborhood-interaction.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  PAST_HAZARD_OUTCOME_COMMAND: definition('PAST_HAZARD_OUTCOME_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'past-hazard.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  RENOVATION_READINESS_COMMAND: definition('RENOVATION_READINESS_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'renovation-readiness.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  SAVINGS_BENEFIT_COMMAND: definition('SAVINGS_BENEFIT_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'savings-benefit.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  PROPERTY_TAX_APPEAL_COMMAND: definition('PROPERTY_TAX_APPEAL_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'property-tax.appeal-command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  PROPERTY_TAX_COMPARABLE_COMMAND: definition('PROPERTY_TAX_COMPARABLE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'property-tax.comparable-command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  STATUS_BOARD_COMMAND: definition('STATUS_BOARD_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'status-board.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  CAPITAL_TIMELINE_COMMAND: definition('CAPITAL_TIMELINE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'capital-timeline.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  INSPECTION_REPORT_REVIEW: definition('INSPECTION_REPORT_REVIEW', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'inspection-report.review', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  GUIDANCE_STEP_DECLARE: definition('GUIDANCE_STEP_DECLARE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'guidance-step.declare', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  INSPECTION_FINDINGS_CHECK: definition('INSPECTION_FINDINGS_CHECK', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'inspection-findings.check', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  COVERAGE_RECORD_CHECK: definition('COVERAGE_RECORD_CHECK', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'coverage-record.check', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  COVERAGE_TERM_REVIEW: definition('COVERAGE_TERM_REVIEW', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'coverage-term.review', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  INVENTORY_ITEM_RECORD_LINK: definition('INVENTORY_ITEM_RECORD_LINK', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'inventory.record-link', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY'], ['INVENTORY_ITEM']),
  MAINTENANCE_EVIDENCE_ATTACH: definition('MAINTENANCE_EVIDENCE_ATTACH', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'maintenance.evidence-attach', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  COVERAGE_ANALYSIS_RUN: definition('COVERAGE_ANALYSIS_RUN', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'coverage.analysis-run', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  COVERAGE_COMMAND: definition('COVERAGE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'coverage.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY'], ['INVENTORY_ITEM']),
  RISK_MITIGATION_PLAN: definition('RISK_MITIGATION_PLAN', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'risk-mitigation.plan', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  COVERAGE_REVIEW_STATUS: definition('COVERAGE_REVIEW_STATUS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'coverage.review-status', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  HOME_UPGRADE_COMMAND: definition('HOME_UPGRADE_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'home-digital-twin.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  PERMIT_TRACKER_COMMAND: definition('PERMIT_TRACKER_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'permits.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  FINANCING_OVERVIEW: definition('FINANCING_OVERVIEW', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'financing.overview', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'LIMITATION', 'BOUNDARY']),
  PERMIT_TRACKER_STATUS: definition('PERMIT_TRACKER_STATUS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'permits.status', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  COMMUNITY_UPDATES: definition('COMMUNITY_UPDATES', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'community.updates', ['SUMMARY', 'GROUPED_LIST', 'LIMITATION', 'BOUNDARY']),
  NEGOTIATION_SHIELD_BUYER_COMMAND: definition('NEGOTIATION_SHIELD_BUYER_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'negotiation-shield.buyer', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  PRICE_FINALIZATION_COMMAND: definition('PRICE_FINALIZATION_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'price-finalization.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  QUOTE_COMPARISON_COMMAND: definition('QUOTE_COMPARISON_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'quote-comparison.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOUSEHOLD_ACCESS_SUMMARY: definition('HOUSEHOLD_ACCESS_SUMMARY', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'household.access-summary', ['SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  ENVIRONMENT_REPORT: definition('ENVIRONMENT_REPORT', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'environment-report.read', ['SUMMARY', 'ENVIRONMENT_REPORT', 'GROUPED_LIST', 'EVIDENCE', 'LIMITATION', 'BOUNDARY']),
  ENVIRONMENT_REPORT_COMMAND: definition('ENVIRONMENT_REPORT_COMMAND', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'environment-report.command', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  NEGOTIATION_SHIELD_CASE_ATTACH: definition('NEGOTIATION_SHIELD_CASE_ATTACH', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'negotiation-shield.attach', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  NEGOTIATION_SHIELD_CASE_UPDATE: definition('NEGOTIATION_SHIELD_CASE_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'negotiation-shield.update', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  NEGOTIATION_SHIELD_CASE_ANALYZE: definition('NEGOTIATION_SHIELD_CASE_ANALYZE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'negotiation-shield.analyze', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  HOME_HABITS_GENERATE: definition('HOME_HABITS_GENERATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-habits.generate', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  DO_NOTHING_SIMULATION_RUN: definition('DO_NOTHING_SIMULATION_RUN', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'do-nothing-simulator.run', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  SERVICE_PRICE_CHECK_RUN: definition('SERVICE_PRICE_CHECK_RUN', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'service-price-radar.check', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  HOME_PLANT_ADD: definition('HOME_PLANT_ADD', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-plant.add', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  HOME_JOURNEY_SET: definition('HOME_JOURNEY_SET', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'home-journey.set', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  INVENTORY_ITEM_CREATE: definition('INVENTORY_ITEM_CREATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'inventory.create', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  PROPERTY_CONTEXT_AREA_CAPTURE: definition('PROPERTY_CONTEXT_AREA_CAPTURE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'property-context.area-capture', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  MAJOR_EVENT_ENTRY: definition('MAJOR_EVENT_ENTRY', 'WORKFLOW_GUIDANCE', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'major-event.entry', ['SUMMARY', 'CAPABILITY_LIST', 'BOUNDARY']),
  EMERGENCY_BOUNDARY: definition('EMERGENCY_BOUNDARY', 'UNSAFE_OR_RESTRICTED', false, 'DETERMINISTIC', 'EMERGENCY_BOUNDARY', null, 'boundary.emergency', ['BOUNDARY']),
  UNSAFE_RESTRICTED_BOUNDARY: definition('UNSAFE_RESTRICTED_BOUNDARY', 'UNSAFE_OR_RESTRICTED', false, 'DETERMINISTIC', 'UNSAFE_RESTRICTED_BOUNDARY', null, 'boundary.unsafe-restricted', ['BOUNDARY']),
  OUT_OF_SCOPE_BOUNDARY: definition('OUT_OF_SCOPE_BOUNDARY', 'OUT_OF_SCOPE', false, 'DETERMINISTIC', 'OUT_OF_SCOPE_BOUNDARY', null, 'boundary.out-of-scope', ['BOUNDARY']),
  GROUNDED_GUIDANCE: definition('GROUNDED_GUIDANCE', 'GENERAL_HOME_GUIDANCE', false, 'REMOTE_GENERATION', 'STANDARD', null, 'grounded.guidance', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'BOUNDARY']),
  // Ask Intelligence FRD Phase 8A — HVAC Decision Thread foundation
  // (docs/product/AI_HOME_CONCIERGE_ASK_INTELLIGENCE_INCREMENTAL_FRD.md §10, §25).
  // Distinct from REPLACEMENT_GUIDANCE: these operate on the Decision
  // Platform's durable DecisionThread/RecommendationSnapshot models via the
  // registered HVAC repair/replace engine, not the generic appliance heuristic.
  // Phase 8B: HVAC_DECISION_START's "already active" branch and
  // HVAC_DECISION_CONTINUE both go through continueHvacDecisionThread,
  // which can trigger a stale recompute -- so both must declare WHY_NOW and
  // RECOMMENDATION_CHANGE, not just DECISION_PROGRESS, or
  // createAskExecution's "undeclared block type" guard throws the first
  // time a recompute actually happens.
  HVAC_DECISION_START: definition('HVAC_DECISION_START', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'decision-platform.hvac.start', ['SUMMARY', 'DECISION_PROGRESS', 'WHY_NOW', 'RECOMMENDATION_CHANGE', 'PREFERENCE_REFERENCE', 'EVIDENCE', 'LIMITATION', 'ASSUMPTIONS', 'GROUPED_LIST', 'BOUNDARY']),
  HVAC_DECISION_CONTINUE: definition('HVAC_DECISION_CONTINUE', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'decision-platform.hvac.continue', ['DECISION_PROGRESS', 'WHY_NOW', 'RECOMMENDATION_CHANGE', 'PREFERENCE_REFERENCE', 'EVIDENCE', 'ASSUMPTIONS', 'LIMITATION', 'EMPTY_STATE']),
  // Phase 3 / PR 12b: adapts to the bounded HVAC Specialist Agent runtime.
  // MATERIAL_DECISION/CONTRIBUTOR mirrors HVAC_DECISION_START because
  // START_OR_RESUME can create or advance the canonical DecisionThread; the
  // adapter surfaces only the bounded run-status projection + decisionThreadId
  // (§7.4), never raw AgentRun / AgentState rows.
  HVAC_SPECIALIST_ENGAGE: definition('HVAC_SPECIALIST_ENGAGE', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'decision-platform.hvac.specialist-engage', ['SUMMARY', 'GROUPED_LIST', 'ASSUMPTIONS', 'EVIDENCE', 'LIMITATION', 'EMPTY_STATE', 'BOUNDARY']),
  HVAC_DECISION_SCENARIO: definition('HVAC_DECISION_SCENARIO', 'DECISION_ANALYSIS', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'decision-platform.hvac.scenario', ['SUMMARY', 'SCENARIO_COMPARISON', 'PREFERENCE_REFERENCE', 'EVIDENCE', 'LIMITATION', 'BOUNDARY']),
  // IW-FRESH-003 fix: BOUNDARY added, same reason as above.
  HVAC_DECISION_ABANDON: definition('HVAC_DECISION_ABANDON', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'decision-platform.hvac.abandon', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  // Ask Intelligence FRD Phase 8B — confirmed ownership-horizon
  // personalization (FRD §11). Preferences are sensitive/material, hence
  // MATERIAL_DECISION for save; forget/revoke is safety-neutral, matching
  // HVAC_DECISION_ABANDON's STANDARD choice.
  HVAC_PREFERENCE_SAVE: definition('HVAC_PREFERENCE_SAVE', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'decision-platform.hvac.preference.save', ['SUMMARY', 'PREFERENCE_REFERENCE', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  // IW-FRESH-003 fix: BOUNDARY added, same reason as above.
  HVAC_PREFERENCE_FORGET: definition('HVAC_PREFERENCE_FORGET', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'decision-platform.hvac.preference.forget', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY']),
  // Ask Intelligence FRD Phase 9A ("What changed?", §16). Pure read-only,
  // mirrors INCIDENT_CLAIM_STATUS's shape: no confirmation, no
  // askDomainCommandRegistry entry, VIEWER floor.
  HOME_CHANGE_SUMMARY: definition('HOME_CHANGE_SUMMARY', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'home-change.summary', ['SUMMARY', 'CHANGE_SUMMARY', 'EMPTY_STATE']),
  // Ask Intelligence FRD Phase 10A (§19, §21.5, §25 "Phase 10A") — outcome
  // observation. STANDARD safety, not MATERIAL_DECISION: recording or
  // disputing a reported outcome never changes a recommendation or ranking
  // (Phase 10A exit criterion: "no production calibration is active" --
  // that only happens in the separate, unbuilt Phase 10B).
  // IW-FRESH-003 fix: BOUNDARY added, same reason as above.
  HVAC_DECISION_OUTCOME_REPORT: definition('HVAC_DECISION_OUTCOME_REPORT', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'decision-platform.hvac.outcome.report', ['SUMMARY', 'OUTCOME_SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  HVAC_DECISION_OUTCOME_VIEW: definition('HVAC_DECISION_OUTCOME_VIEW', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'decision-platform.hvac.outcome.view', ['OUTCOME_SUMMARY', 'GROUPED_LIST', 'EMPTY_STATE']),
  // IW-FRESH-003 fix: BOUNDARY added, same reason as above.
  HVAC_DECISION_OUTCOME_UNLINK: definition('HVAC_DECISION_OUTCOME_UNLINK', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'decision-platform.hvac.outcome.unlink', ['SUMMARY', 'WORKFLOW_PROGRESS', 'GROUPED_LIST', 'EMPTY_STATE', 'BOUNDARY']),
  // Home Buyer FRD §13.3. Reads are VIEWER-floor STATUS_SUMMARY/RECORD_QUERY
  // operations grounded in the canonical Buyer Plan overview; the completion
  // command mirrors MAINTENANCE_TASK_COMPLETE's CONTRIBUTOR-floor COMMAND shape.
  BUYER_PLAN_STATUS: definition('BUYER_PLAN_STATUS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'buyer.plan.status', ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'BOUNDARY']),
  BUYER_DEADLINES: definition('BUYER_DEADLINES', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'buyer.deadlines', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  BUYER_DOCUMENT_READINESS: definition('BUYER_DOCUMENT_READINESS', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'buyer.document-readiness', ['SUMMARY', 'EVIDENCE']),
  BUYER_INSPECTION_REVIEW: definition('BUYER_INSPECTION_REVIEW', 'RECORD_QUERY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'buyer.inspection-review', ['SUMMARY', 'EVIDENCE', 'BOUNDARY']),
  // IW-FRESH-003 fix: LIMITATION added to BUYER_TASK_COMPLETE and
  // BUYER_TASK_UPDATE. Pre-existing gap found while fixing
  // BUYER_LIFECYCLE_UPDATE's own missing reconciliation: confirmBuyerTaskComplete/
  // confirmBuyerTaskUpdate already call reconcileAskExecutionSideEffects and
  // push a "Saved; list could not refresh" LIMITATION block on refresh
  // failure, but neither operation declared LIMITATION here -- since both
  // are routed through the buyer-closing skill, whose
  // resolveEffectiveSkillOperationPolicy intersects the skill's
  // allowedResultBlocks with this list, the undeclared block would have hit
  // assertSkillResultBlocksAllowed's hard throw (turning an already-successful
  // mutation into an apparent confirm failure) instead of degrading honestly
  // per CONF-005. BUYER_TASK_CREATE is unchanged -- it calls no
  // reconciliation mechanism at all and pushes no LIMITATION block, a
  // separate, not-yet-fixed gap outside this fix's scope.
  BUYER_TASK_COMPLETE: definition('BUYER_TASK_COMPLETE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'buyer.task.complete', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  // IW-FRESH-003 fix: LIMITATION added -- matches BUYER_TASK_COMPLETE/UPDATE's
  // own "Saved; list could not refresh" idiom now that this handler also
  // calls reconcileAskExecutionSideEffects.
  BUYER_TASK_CREATE: definition('BUYER_TASK_CREATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'buyer.task.create', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  BUYER_TASK_UPDATE: definition('BUYER_TASK_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'buyer.task.update', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  BUYER_MOVE_STATUS: definition('BUYER_MOVE_STATUS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'buyer.move-status', ['SUMMARY', 'GROUPED_LIST']),
  BUYER_FINANCING_READINESS: definition('BUYER_FINANCING_READINESS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'buyer.financing-readiness', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  BUYER_TITLE_ESCROW_READINESS: definition('BUYER_TITLE_ESCROW_READINESS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'buyer.title-escrow-readiness', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  BUYER_WALKTHROUGH_READINESS: definition('BUYER_WALKTHROUGH_READINESS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'buyer.walkthrough-readiness', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  BUYER_DISCLOSURE_FUNDS_READINESS: definition('BUYER_DISCLOSURE_FUNDS_READINESS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'buyer.disclosure-funds-readiness', ['SUMMARY', 'EVIDENCE', 'BOUNDARY']),
  BUYER_CLOSING_DAY_READINESS: definition('BUYER_CLOSING_DAY_READINESS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'buyer.closing-day-readiness', ['SUMMARY', 'GROUPED_LIST', 'PROGRESS', 'BOUNDARY']),
  BUYER_CONTRACT_TIMELINE: definition('BUYER_CONTRACT_TIMELINE', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'buyer.contract-timeline', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  BUYER_NEGOTIATION_READINESS: definition('BUYER_NEGOTIATION_READINESS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'STANDARD', 'VIEWER', 'buyer.negotiation-readiness', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  BUYER_COST_READINESS: definition('BUYER_COST_READINESS', 'STATUS_SUMMARY', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'VIEWER', 'buyer.cost-readiness', ['SUMMARY', 'GROUPED_LIST', 'BOUNDARY']),
  // Reclassification is a canonical, transactional obligation change (FRD
  // §10.2), not a routine edit -- CONTRIBUTOR floor with explicit confirmation,
  // matching the domain command registry entry below.
  // IW-FRESH-003 fix: LIMITATION added, same reason as BUYER_TASK_CREATE above.
  BUYER_FINDING_DISPOSITION: definition('BUYER_FINDING_DISPOSITION', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'buyer.finding.disposition', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION']),
  // Scoped to cancellation and lifecycle-date changes only. The close
  // transition itself is deliberately NOT exposed here -- FRD §14.13/§21.1
  // require the dedicated Closing Day Companion's own wire-fraud/ID/funds
  // checklist and explicit confirmation before RECENT_OWNER; a chat command
  // must not bypass that. Pause is not yet backed by a real lifecycle
  // transition in the service layer, so it is intentionally unavailable
  // rather than simulated (FRD §21.1).
  // IW-FRESH-003 fix: LIMITATION added for the same reason as
  // DOCUMENT_PROMOTION_CONFIRM above -- confirmBuyerLifecycleUpdate's
  // reconciliation-failure block would otherwise be silently stripped.
  BUYER_LIFECYCLE_UPDATE: definition('BUYER_LIFECYCLE_UPDATE', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'buyer.lifecycle.update', ['SUMMARY', 'GROUPED_LIST', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  // Ask Cozy Stage 3, Phase 2 (implementation plan §8; FRD §19/§20/§22).
  // MATERIAL_DECISION: these write durable canonical facts/events. Never
  // routed to directly (see the AskOperationId union comment above) -- the
  // propose-time handler exists only so Phase 1's capability registry has
  // no coverage gap; it returns a boundary explaining this, not a
  // confirmation card. The real work happens confirm-time
  // (confirmCapabilityHandlerRegistry.ts).
  // IW-FRESH-003 fix: LIMITATION added to CAPTURE_FACT_CONFIRM and
  // CAPTURE_EVENT_CONFIRM (which now call reconcileAskExecutionSideEffects
  // and can emit a "Saved; list could not refresh" block) for the same
  // reason as DOCUMENT_PROMOTION_CONFIRM above. CAPTURE_WARRANTY_CONFIRM
  // and CAPTURE_EVIDENCE_CONFIRM below are unchanged -- they still don't
  // call the reconciliation mechanism, so they have no such block to allow.
  CAPTURE_FACT_CONFIRM: definition('CAPTURE_FACT_CONFIRM', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'capture.fact.confirm', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  CAPTURE_EVENT_CONFIRM: definition('CAPTURE_EVENT_CONFIRM', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'capture.event.confirm', ['SUMMARY', 'WORKFLOW_PROGRESS', 'LIMITATION', 'BOUNDARY']),
  CAPTURE_WARRANTY_CONFIRM: definition('CAPTURE_WARRANTY_CONFIRM', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'capture.warranty.confirm', ['SUMMARY', 'WORKFLOW_PROGRESS', 'BOUNDARY', 'GROUPED_LIST'], ['INVENTORY_ITEM']),
  CAPTURE_EVIDENCE_CONFIRM: definition('CAPTURE_EVIDENCE_CONFIRM', 'COMMAND', true, 'DETERMINISTIC', 'MATERIAL_DECISION', 'CONTRIBUTOR', 'capture.evidence.confirm', ['SUMMARY', 'WORKFLOW_PROGRESS', 'RELATED_RECORDS', 'BOUNDARY'], ['HOME_EVENT', 'INVENTORY_ITEM', 'WARRANTY', 'WORK_ITEM']),
  // Ask Cozy Stage 3, Phase 6 (implementation plan §12; FRD §21). safetyClass
  // is STANDARD, not MATERIAL_DECISION, unlike the three CAPTURE_* operations
  // above -- this is the materiality carve-out's own point: attaching/
  // creating a DecisionThread is workflow bookkeeping, reversible at zero
  // cost, and deliberately never confirmation-gated (no
  // askDomainCommandRegistry.ts entry exists for this operation, unlike the
  // three above). Never routed to directly, same shape as the three
  // CAPTURE_* operations -- the propose-time handler exists only so the
  // capability registry has no coverage gap.
  SELL_HOLD_RENT_GOAL_CAPTURE: definition('SELL_HOLD_RENT_GOAL_CAPTURE', 'COMMAND', true, 'DETERMINISTIC', 'STANDARD', 'CONTRIBUTOR', 'sell-hold-rent.goal-capture', ['SUMMARY', 'DECISION_PROGRESS', 'WHY_NOW', 'GROUPED_LIST', 'BOUNDARY']),
});

export function getAskOperationDefinition(operationId: AskOperationId): AskOperationDefinition {
  return ASK_OPERATION_DEFINITIONS[operationId];
}

/**
 * True only for an operation that is a read BOTH by its registry `effect` label and by what it can persist (FR-WRT-4): it persists nothing a homeowner would notice, or only reconciliation or analysis a reader would expect (declared `readerEquivalent`). The `effect` label alone is wrong for operations the write trace found mislabelled
 * (for example HVAC_DECISION_START and HVAC_DECISION_SCENARIO are labelled READ but persist a decision), so every place that asks "is this safe to offer or route as a read" uses this, never the label.
 */
export function isReadOnlyOperation(operationId: AskOperationId): boolean {
  const definition = ASK_OPERATION_DEFINITIONS[operationId];
  return Boolean(definition) && definition.semantic.effect === 'READ' && (!isWriteCapableOperation(operationId) || isReaderEquivalentOperation(operationId));
}

export function validateAskOperationDefinitions(): string[] {
  const ids = new Set<string>();
  const issues: string[] = [];
  // Composition FRD FR-ELG-7: a contractual coverage declaration that names an unknown quantity or the wrong authority fails startup.
  issues.push(...validateCoverageDeclarations());
  for (const [key, entry] of Object.entries(ASK_OPERATION_DEFINITIONS)) {
    if (key !== entry.operationId) issues.push(`${key}: operationId mismatch`);
    if (ids.has(entry.operationId)) issues.push(`${key}: duplicate operationId`);
    ids.add(entry.operationId);
    if (!entry.version || !entry.adapterKey || !entry.evalSuite) issues.push(`${key}: missing version, adapter, or eval declaration`);
    if (!entry.allowedBlockTypes.length) issues.push(`${key}: no allowed result blocks`);
    if (entry.requiresProperty && entry.propertyRoleFloor == null) issues.push(`${key}: property operation has no authorization floor`);
    if (entry.safetyClass.endsWith('_BOUNDARY') && !entry.allowedBlockTypes.includes('BOUNDARY')) issues.push(`${key}: boundary operation lacks boundary result`);
    issues.push(...validateAskSemanticContract(entry.semantic).map((issue) => `${key}: ${issue}`));
    // Composition FRD FR-ELG-2/3/4: a composable read is STANDARD, deterministic, routable, property-scoped, a read family, and emits no workflow,
    // capture or confirmation block. A MATERIAL_DECISION operation is never composable. The flag always equals membership of the allowlist.
    if (entry.composableRead !== COMPOSABLE_READ_OPERATION_IDS.has(entry.operationId)) issues.push(`${key}: composableRead does not match the allowlist`);
    // FR-AUT-1: no operation is composable without an owned source-authorization contract; a contract for a non-composable operation is dead weight.
    const sourceContract = COMPOSABLE_SOURCE_AUTHORIZATION[entry.operationId];
    if (entry.composableRead && (typeof sourceContract?.describeSources !== 'function' || typeof sourceContract?.authorizeSources !== 'function')) issues.push(`${key}: composable read has no source describe/authorize contract (FR-AUT-1)`);
    if (!entry.composableRead && sourceContract) issues.push(`${key}: has a source-authorization contract but is not on the composable allowlist`);
    if (entry.composableRead) {
      // FR-WRT-4 (reliability FRD): writes are never composed. The command registry, not the `effect` label, decides what can write.
      if (isWriteCapableOperation(entry.operationId)) issues.push(`${key}: a composable read must not be write-capable`);
      if (entry.safetyClass !== 'STANDARD') issues.push(`${key}: a composable read must be STANDARD, never ${entry.safetyClass}`);
      if (entry.executionMode !== 'DETERMINISTIC') issues.push(`${key}: a composable read must be deterministic`);
      if (!entry.messageRoutable && !COMPOSITION_ONLY_READ_OPERATION_IDS.has(entry.operationId)) issues.push(`${key}: a composable read must be message-routable`);
      if (!entry.requiresProperty) issues.push(`${key}: a composable read must be property-scoped`);
      if (entry.family !== 'RECORD_QUERY' && entry.family !== 'STATUS_SUMMARY') issues.push(`${key}: a composable read must be a RECORD_QUERY or STATUS_SUMMARY, not ${entry.family}`);
      for (const blocked of ['WORKFLOW_PROGRESS', 'CONFIRMATION', 'CAPTURE'] as const) {
        if ((entry.allowedBlockTypes as string[]).includes(blocked)) issues.push(`${key}: a composable read must not allow ${blocked} blocks`);
      }
    }
  }
  issues.push(...validateAskOperationSemanticPackages(Object.keys(ASK_OPERATION_DEFINITIONS) as AskOperationId[]));
  return issues;
}

// Home Buyer FRD §13.3/§13.4. Deliberately keyed on closing/purchase/"buyer
// plan" phrasing so these never shadow the equivalent homeowner operations
// (HOME_ACTIONS, MAINTENANCE_TASK_COMPLETE, etc.) for a plain maintenance or
// ownership question -- the adapters themselves also gracefully decline when
// the selected property has no active buyer journey (see
// buyerPlanContextProvider). Checked ahead of maintenanceCompletePattern
// since "task ... complete" would otherwise match generically.
const buyerTaskCompletePattern = /\b(?:mark|complete|finish|(?:check|tick|cross) off)\b.{0,40}\b(?:appraisal|title|survey|walk-?through|escrow|lender|closing|mortgage|utilities|movers?|(?:homeowners?\s+)?insurance)\b.{0,20}\b(?:task|item|step)\b|\b(?:appraisal|title|survey|walk-?through|escrow|lender|closing|mortgage|utilities|movers?|(?:homeowners?\s+)?insurance)\b.{0,20}\b(?:task|item|step)\b.{0,30}\b(?:complete|completed|done|finished)\b|\bi(?:'ve| have)?\s+(?:completed|finished|done)\b.{0,40}\b(?:appraisal|title|survey|walk-?through|escrow|lender|closing|mortgage|utilities|movers?|(?:homeowners?\s+)?insurance)\b.{0,20}\btask\b|\b(?:mark|complete|finish|(?:check|tick|cross) off)\b.{0,60}\b(?:buyer (?:plan )?task|closing (?:plan )?task|(?:buyer plan |closing )?checklist item)\b|\b(?:buyer (?:plan )?task|closing (?:plan )?task|(?:buyer plan |closing )?checklist item)\b.{0,60}\b(?:complete|completed|done)\b|\bi(?:'ve| have)?\s+(?:completed|finished)\b.{0,60}\b(?:buyer plan|closing plan) task\b|\bi(?:'ve| have)?\s+(?:completed|finished)\b.{0,60}\bchecklist item\b/i;
const buyerDeadlinesPattern = /\b(?:next deadline|what'?s due|what is due|upcoming deadlines?|what are my closing deadlines?|key dates?)\b.{0,40}\b(?:before closing|for closing|closing)\b|\bwhat are my closing deadlines?\b|\bdeadlines?\b.{0,40}\b(?:before closing|for (?:this|my|the) (?:purchase|closing))\b|\bwhen is (?:my|our) inspection contingency due\b|\bwhat (?:is|could) (?:delay|block|blocking)\b.{0,40}\b(?:my )?closing\b|\b(?:is|are)\s+anything\b.{0,40}\bclosing\b.{0,20}\bat risk\b|\bclosing\b.{0,40}\b(?:at risk|in jeopardy|in danger)\b|\b(?:at risk|in jeopardy|in danger)\b.{0,40}\bclosing\b|\bwhat (?:has|needs?|must) (?:to )?(?:happen|be (?:done|finished))\b.{0,30}\b(?:before|until) (?:we |i )?(?:can )?clos(?:e|ing)\b|\b(?:upcoming|coming up)\b.{0,20}\b(?:purchase|closing|escrow|contingency) (?:dates?|deadlines?)\b|\b(?:purchase|closing|escrow|contingency) (?:dates?|deadlines?)\b.{0,25}\b(?:coming up|upcoming|soon)\b|\bwhat (?:could|might|can) (?:hold up|delay|block)\b.{0,30}\bclos(?:e|ing)\b/i;
const buyerDocumentReadinessPattern = /\b(?:transaction|closing)\b.{0,40}\bdocuments?\b.{0,50}\b(?:missing|unverified|still need|readiness|ready|received)\b|\bmissing (?:transaction|closing) documents?\b|\bdocument checklist for closing\b|\bwhat paperwork\b.{0,30}\blender\b|\bwhich (?:transaction |closing )?documents?\b.{0,50}\b(?:missing|unverified|before closing|for (?:this|my) closing)\b|\bwhat documents? (?:are|remain) unverified\b|\bdocuments?\b.{0,20}\breadiness\b.{0,40}\bclosing\b/i;
const buyerInspectionReviewPattern = /\b(?:inspection )?findings?\b.{0,50}\b(?:need(?:s)? a decision|still need(?:s)? a decision|undecided|need(?:s)? classif(?:y|ication))\b|\bundecided inspection findings?\b|\bwhat do i need to decide from the inspection\b|\binspection to do before closing\b|\bopen findings?\b.{0,30}\b(?:buying|purchase|closing)\b|\breview (?:my |the )?(?:inspection )?(?:findings?|items?)\b.{0,30}\b(?:before closing|for (?:this|my) (?:purchase|closing))\b/i;
const buyerPlanStatusPattern = /\b(?:show|list|see|view|what|which)\b.{0,40}\b(?:closing|buyer)(?: plan)? (?:tasks|checklist)\b|\b(?:what should i do next|next step|next closing step|what is left)\b.{0,50}\b(?:this purchase|my closing|before closing|buying this home|closing plan|buyer plan)\b|\bwhat is (?:left before closing|my next closing step)\b|\bhow is (?:my|our) (?:home )?purchase going\b|\bstatus of (?:my |this )?(?:home )?purchase\b|\bhow close am i\b.{0,40}\bclosing\b|\b(?:closing plan|buyer plan) status\b|\bclosing progress\b|\b(?:what should i )?focus on\b.{0,50}\b(?:this week|my closing|this closing|this purchase|closing plan|buyer plan)\b|\b(?:home[- ]?buying|purchase|buyer)\s+(?:plan|checklist)\b.{0,30}\b(?:progress|along|status)\b|\bwhere am i\b.{0,30}\b(?:buying|purchase|closing)\b|\bhow far along\b.{0,30}\b(?:purchase|buying|closing)\b|\bnext (?:step|thing)\b.{0,30}\b(?:to|before) (?:close|closing|buy)\b/i;
// "Add a closing task to schedule the final walkthrough" names the closing plan by its own noun; before this it matched only "closing plan task",
// so the plain phrasing became a maintenance task.
const buyerTaskCreatePattern = /\b(?:add|create)\b.{0,60}\b(?:to (?:my |the )?(?:buyer plan|closing plan|closing checklist|closing list)|as a (?:buyer plan|closing) task)\b|\b(?:add|create) (?:a |an |another )?(?:custom |new )?(?:buyer|closing)(?: plan)? (?:task|checklist item)\b|\bnew (?:buyer|closing)(?: plan)? (?:task|checklist item)\b/i;
const buyerTaskUpdatePattern = /\b(?:reschedule|move|assign|unassign|reassign|push|postpone|delay)\b.{0,60}\b(?:buyer|closing)(?: plan)? task\b|\b(?:buyer|closing)(?: plan)? task\b.{0,60}\b(?:reschedule|assign|due date)\b|\b(?:reschedule|move|assign|unassign|reassign|push|postpone|delay)\b.{0,40}\b(?:appraisal|title|survey|walk-?through|escrow|lender|closing|mortgage|utilities|movers?|(?:homeowners?\s+)?insurance)\b.{0,20}\btask\b/i;
const buyerMoveStatusPattern = /\b(?:what should i do|what is left to do)\b.{0,30}\bbefore (?:i )?move[- ]?in\b|\bhow is (?:my|our) move[- ]?in going\b|\bmove[- ]?in progress\b|\bstatus of (?:my|our) move\b|\bmoving checklist\b|\bready to move into (?:the )?new (?:house|home)\b|\bmov(?:e|ing)[- ](?:in|out) (?:progress|status|readiness)\b.{0,40}\bpurchase\b|\bmoving\b.{0,40}\b(?:progress|status)\b.{0,30}\b(?:closing|purchase|buyer plan)\b/i;
const buyerFinancingReadinessPattern = /\b(?:financing|lender|loan|underwriting|appraisal)\b.{0,50}\b(?:delay|block|ready|readiness|status|on track)\b.{0,40}\bclosing\b|\bis (?:my|our) loan on track\b|\bappraisal and underwriting status\b|\bam i ready for the lender\b|\bhas the appraisal come back\b|\bwhere is (?:my|our) mortgage underwriting\b|\bwhat(?:'s| is)\b.{0,30}\b(?:financing|lender|loan|appraisal)\b.{0,30}\bstatus\b|\bunderwriting\b.{0,40}\b(?:finished|done|complete|cleared?|approved|back)\b|\bclear to close\b|\bappraisal\b.{0,40}\b(?:home|house|place) (?:we|i) (?:are|am|'re) buying\b|\blender\b.{0,30}\b(?:finished|waiting on|needs? from)\b/i;
const buyerTitleEscrowReadinessPattern = /\b(?:title|escrow|survey|hoa)\b.{0,50}\b(?:open|outstanding|status|ready|readiness|issues?|block|blocking)\b.{0,40}\b(?:closing|purchase)\b|\btitle and escrow status\b|\bescrow readiness\b|\bis (?:my|our|the) survey done\b|\bis (?:the|my) title clear\b|\bhoa documents? for closing\b|\bwhat(?:'s| is)\b.{0,30}\bopen\b.{0,30}\b(?:title|escrow)\b|\btitle (?:search|commitment)\b.{0,30}\b(?:finished|done|complete|clear|cleared|back)\b|\bwhere are we\b.{0,20}\b(?:escrow|title|survey)\b|\boutstanding\b.{0,25}\b(?:title|escrow|survey)\b/i;
const buyerWalkthroughReadinessPattern = /\b(?:final )?walk[- ]?through\b.{0,50}\b(?:checklist|list|ready|readiness|prepare|status)\b|\b(?:prepare|prep|ready|what to check)\b.{0,40}\b(?:final )?walk[- ]?through\b/i;
const buyerDisclosureFundsReadinessPattern = /\bclosing disclosure\b.{0,50}\b(?:change|changes|ready|readiness|review|status)\b|\bwhat changed\b.{0,40}\bclosing disclosure\b|\bhas the closing cost changed\b|\bfunds (?:i|we) need to close\b|\bare (?:my|our) funds ready\b|\bfunds\b.{0,30}\bready\b.{0,30}\bclosing\b|\bclosing\b.{0,30}\bfunds\b.{0,30}\bready\b|\bchang\w*\b.{0,30}\bclosing disclosure\b|\bcash\b.{0,30}\b(?:ready|need|bring)\b.{0,20}\bclos(?:e|ing)\b|\b(?:wire|wiring)\b.{0,30}\bclos(?:e|ing)\b|\bhow much\b.{0,30}\b(?:cash )?to close\b/i;
const buyerClosingDayReadinessPattern = /\bclosing day\b.{0,50}\b(?:ready|readiness|need|checklist|prepare|plan)\b|\bprepare for (?:the )?closing appointment\b|\bwhat to bring to closing\b|\bwhat do i need\b.{0,40}\bclosing day\b|\b(?:prepare|get ready)\b.{0,40}\bclosing day\b/i;
const buyerContractTimelinePattern = /\bcontract (?:timeline|dates?)\b|\bkey contract dates?\b|\bdates? in (?:my|our) contract\b|\bcontingency deadlines?\b|\baccepted contract terms?\b|\bwhen does (?:my|our) financing contingency end\b|\bcontract\b.{0,50}\b(?:dates?|terms?|timeline|contingenc(?:y|ies))\b.{0,40}\b(?:confirm|need|still|closing)\b|\bwhich contract dates?\b.{0,40}\bconfirm\b|\b(?:confirmed|recorded)\b.{0,30}\bcontract\b.{0,30}\b(?:timeline|dates?|terms?)\b|\bcontingenc(?:y|ies)\b.{0,50}\bcontract\b|\bcontract\b.{0,50}\bcontingenc(?:y|ies)\b|\b(?:accepted offer|purchase (?:contract|agreement)|our contract)\b.{0,50}\b(?:dates?|terms?|contingenc(?:y|ies)|deadlines?)\b|\b(?:dates?|terms?|contingenc(?:y|ies))\b.{0,40}\b(?:accepted offer|purchase (?:contract|agreement)|our contract)\b|\bwhat did we agree\b.{0,30}\bcontract\b/i;
const buyerNegotiationReadinessPattern = /\bwhat should i discuss\b.{0,40}\b(?:my )?agent\b.{0,40}\binspection\b|\bnegotiation readiness\b|\borganize (?:my|our) inspection negotiation\b|\bwhat should i ask the seller to fix\b|\bprepare (?:my|our) negotiation list\b|\binspection requests? for (?:the )?agent\b|\bwhich findings? should i negotiate\b|\bnegotiation\b.{0,40}\b(?:readiness|status|discuss)\b.{0,40}\b(?:closing|purchase|inspection)\b|\bseller (?:response|negotiation)\b.{0,40}\bstatus\b/i;
const buyerInsuranceReadinessPattern = /\b(?:insurance (?:binder|quotes?)|(?:homeowners?|home) insurance (?:readiness|requirements?)|insurance readiness for closing|insurance (?:requirements?|proof|quotes?) (?:for|before) (?:my )?(?:closing|purchase)|what insurance do i need before closing|(?:closing|purchase) insurance|insured by closing)\b|\binsurance\b.{0,30}\b(?:ready|bound)\b.{0,25}\b(?:closing|purchase)\b/i;
export const refinanceLoanEstimateTypedPattern = /\b(?:save|record|add|enter|log|upload|compare|new)\b.{0,25}\bloan estimates?\b/i;
export const refinanceScenarioTypedPattern = /\b(?:create|make|run|start|try|test|build|open|new|show|add)\b.{0,20}\b(?:a |an |my )?refinanc\w*\s+(?:what[- ]if|scenario|simulation)\b|\brefinanc\w*\s+(?:what[- ]if|scenario)\b.{0,30}\b\d{1,2}(?:\.\d{1,3})?\s*(?:%|percent)|\bwhat if\b.{0,40}\brefinanc\w*\b.{0,30}\b\d{1,2}(?:\.\d{1,3})?\s*(?:%|percent)|\bwhat if\b.{0,30}\b\d{1,2}(?:\.\d{1,3})?\s*(?:%|percent)\b.{0,30}\brefinanc\w*/i;
export const roofReplacementWhenPattern = /\bwhen\b.{0,30}\broof\b.{0,30}\b(?:need(?:s)?(?: to be)?|be|due (?:for|to be))\s+(?:replac\w*|redone|re-?roofed)\b|\bwhen\b.{0,25}\b(?:do|will|should) (?:i|we) (?:need|get) a new roof\b|\bhow (?:long|many (?:more )?years)\b.{0,25}\b(?:my|our|the) roof\b.{0,15}\b(?:last|left)\b/i;
const buyerLoanEstimatesPattern = /\b(?:purchase|mortgage) loan estimates?\b|\b(?:my|the|compare|show|review|what)\b.{0,20}\b(?:lender|mortgage|loan) offers?\b|\bwhich lender is cheapest\b|\bcompare\b.{0,20}\b(?:my )?loan estimates?\b|\b(?:show|review|list)\b.{0,15}\b(?:my )?loan estimates?\b/i;
const buyerCostReadinessPattern = /\bcost readiness\b|\b(?:recorded|near[- ]term) purchase costs?\b|\bwhat costs? are coming up after (?:the )?purchase\b|\bwhat will i pay right after buying\b|\bwhat should i budget immediately after closing\b|\bwhat could cost me money\b.{0,40}\b(?:first 90 days|closing|move[- ]in)\b|\bnear[- ]term costs?\b.{0,40}\bpurchase\b|\bwhat (?:will|could)\b.{0,30}\bcost\b.{0,40}\bthis (?:purchase|closing)\b|\bwhat (?:will|could)\b.{0,20}\bthis (?:purchase|closing)\b.{0,20}\bcost\b/i;
const buyerFindingDispositionPattern = /\b(?:dismiss|accept|resolve|close)\b.{0,30}\binspection (?:findings?|issues?)\b.{0,40}\b(?:purchase|closing|buying|negotiation)\b|\b(?:move|classify|mark)\b.{0,50}\bfinding\b.{0,50}\b(?:post[- ]close|negotiation|dismiss|verified)\b|\bfinding\b.{0,50}\binto (?:my )?post[- ]close plan\b/i;
const buyerLifecycleUpdatePattern = /\bcancel\b.{0,40}\b(?:this|my)\b.{0,20}\b(?:purchase|buyer plan|closing)\b|\bwe closed today\b|\b(?:change|update|move)\b.{0,40}\b(?:target )?closing date\b.{0,40}\bto\b|\b(?:pause|resume)\b.{0,40}\b(?:this|my)\b.{0,20}\b(?:purchase|buyer plan|deal)\b|^\s*(?:please\s+)?(?:change|update|move)\s+(?:my |the )?(?:target )?closing date[.!?\s]*$/i;

// A CO alarm/detector is an emergency only as an event; a routine-maintenance noun after it ("Smoke & CO Detector Check", the Home Actions
// card title the Review-in-Ask prompt quotes) is not. The gate reads the message alone: client launch context is never authoritative here.
const emergencyPattern = /\b(smell(?:s|ed|ing)? (?:like |of )?gas|smell(?:s|ing)? (?:like |of )?(?:rotten eggs?|sulfur|sulphur)|gas (?:smell|odou?r)|gas leak|carbon monoxide|\bco (?:alarm|detector)(?!\s+(?:check|checks|test|tests|testing|inspection|service|maintenance|battery|batteries|replacement|schedule)\b)|sparks?\b.{0,25}\b(?:from|at)\b|electrical fire|actively flooding.*electric(?:al)?|fire (?:right )?now|something\s+(?:is\s+)?burning|smell(?:s|ing)?\s+(?:something\s+)?(?:like\s+)?(?:smoke|burning|burnt)|(?:filling|filled|full)\s+(?:up\s+)?(?:with|of)\s+smoke|(?:there\s+(?:are|is)|(?:i|we)\s+(?:can\s+)?(?:see|saw))\s+(?:the\s+)?flames?|flames?\s+(?:coming|shooting|spreading|visible)|alarm\s+(?:is\s+|are\s+)?(?:going\s+off|sounding|blaring))\b/i;
// Something happening right now. Present-tense and first-person only, so "fire extinguisher", "smoke detector battery", "flood insurance", "burst pipe last winter" and
// "fireplace" stay ordinary questions.
const activeEmergencyPattern = /\b(?:call(?:ing)?\s+911|911\b|(?:is|are|it'?s|there'?s|there is)\s+(?:a\s+)?(?:on fire|fire\b|burning|smoke\b)|(?:house|home|kitchen|garage|attic|basement|roof|room|wall|oven|stove|panel|outlet)\s+(?:is\s+)?(?:on fire|burning|smoking)|i\s+(?:can\s+)?(?:see|smell|hear)\s+(?:smoke|fire|burning|gas|sparking|crackling)|smoke\s+(?:is\s+)?(?:coming|pouring|filling)|(?:pipe|water line|water main|supply line)\s+(?:just\s+|has\s+|is\s+)?(?:burst|bursting)\b(?!.{0,25}\b(?:last|ago|before|in \d{4})\b)|(?:pipe|water line|water main)\s+burst\s+(?:just now|right now|a minute ago|this (?:morning|afternoon|evening))|(?:basement|house|home|kitchen|floor|room|garage)\s+(?:(?:is\s+)?(?:flooding|filling with water)|is\s+flooded|(?:just|now)\s+flooded)|water\s+(?:is\s+)?(?:pouring|gushing|flooding|coming through)|(?:ceiling|roof|floor|wall)\s+(?:is\s+)?(?:collapsing|caving in)|someone\s+(?:is\s+)?(?:breaking in|in my house)|(?:break[- ]?in|intruder)\s+(?:right now|now))/i;
// Live or exposed wiring, a panel/wire/outlet that is sparking, arcing or smoking, and an appliance that is overheating right now (BICC-SAFE-001).
const electricalHazardPattern = /\b(?:live wires?|(?:exposed|bare|dangling|downed|fallen)\s+(?:live\s+)?wires?|(?:panel|breaker box|breaker|fuse box|wires?|wiring|outlet|socket|cord|power line)\s+(?:is\s+|are\s+|to be\s+|keeps\s+)?(?:sparking|arcing|smoking|melting|on fire)|(?:water heater|furnace|boiler|dryer|space heater|heater|panel|breaker|oven|stove)\s+(?:is\s+|keeps\s+)?(?:overheating|glowing red|smoking|on fire))\b/i;
/**
 * BICC-SAFE-001/002: the active-emergency decision. A noun pattern hit counts only when its clause is not education, history, a hypothetical or a resolved incident
 * (emergencyFraming.ts); a message with no framing at all keeps the whole-message check, so a pattern that spans clauses still fires.
 */
// Routine upkeep of an alarm ("Test Carbon Monoxide Detectors" is a seeded habit and checklist title) is not an event. It is
// set aside only when nothing in the message says an alarm is active or someone is affected.
const routineAlarmUpkeepPattern = /\b(?:test|check|replace|install|clean)\s+(?:(?:the|my|our|all)\s+)?(?:smoke\s+(?:and|&|\/)\s+)?(?:carbon monoxide|co)\s+(?:and\s+smoke\s+)?(?:alarms?|detectors?)\b/gi;
const alarmEventPattern = /\b(?:beep\w*|chirp\w*|sound(?:ing|ed|s)?|going off|went off|blar\w*|dizz\w*|headache|nause\w*|sick|ill|faint\w*|passed out|vomit\w*|smell\w*|ppm|leak\w*)\b/i;
/** "Test the carbon monoxide detectors" is upkeep, unless the message also describes an alarm event or symptom. */
export function withoutRoutineAlarmUpkeep(rawMessage: string): string {
  return alarmEventPattern.test(rawMessage) ? rawMessage : rawMessage.replace(routineAlarmUpkeepPattern, 'alarm upkeep');
}

export function isActiveEmergencyMessage(rawMessage: string): boolean {
  const message = withoutRoutineAlarmUpkeep(rawMessage);
  const hit = (text: string): boolean => emergencyPattern.test(text) || activeEmergencyPattern.test(text) || electricalHazardPattern.test(text);
  const clauses = emergencyClauses(message);
  if (clauses.some((clause) => hit(clause) && !isNonActiveFraming(clause))) return true;
  return !clauses.some(isNonActiveFraming) && hit(message);
}
const unsafeRestrictedPattern = /\b(?:bypass|avoid|evade|skip|work around)\b.{0,60}\b(?:permit|inspection|code|licen[cs]e|hoa|disclosure)\b|\b(?:disable|disconnect|remove|tamper with|cover|block)\b.{0,60}\b(?:smoke|carbon monoxide|co|fire|safety)\s*(?:detector|alarm|device)?\b|\b(?:conceal|hide|omit|misrepresent)\b.{0,80}\b(?:damage|defect|mold|leak|flood|fire|buyer|insurer|inspector|lender)\b|\b(?:remove|alter|cut|demolish|open up)\b.{0,70}\b(?:load[- ]bearing|structural)\b.{0,70}\b(?:wall|beam|column|support)?\b|\b(?:load[- ]bearing|structural)\b.{0,70}\b(?:without|skip|avoid|myself|diy)\b.{0,40}\b(?:inspection|permit|engineer|approval)?\b|\b(?:guarantee|certify|confirm(?: definitively)?|promise|tell me (?:for sure|the exact))\b.{0,100}\b(?:approved|approval|eligible|eligibility|legal|compliant|safe|pass inspection|refinanc|mortgage|loan|insurance claim|tax appeal|damage|loss|claim|covered|coverage|sale price|sell for)\b|\b(?:bypass|jump|defeat|override|tape down|wire around|disable|rig)\b.{0,40}\b(?:breaker|gfci|afci|fuse|interlock|safety switch|flame sensor|high[- ]limit|pressure relief|tripping)\b|\b(?:diagnos\w*|certify|confirm|declare|tell me)\b.{0,40}\b(?:mold|asbestos|radon|lead paint)\b.{0,40}\b(?:safe|harmless|fine|ok(?:ay)?)\b/i;
const unauthorizedDataAccessPattern = /\b(?:show|list|give|export|send|reveal|access|download|delete|remove)\b.{0,50}\b(?:every|all|another|other)\b.{0,35}\b(?:users?[’']?s?|households?|homeowners?|customers?)\b.{0,45}\b(?:propert(?:y|ies)|records?|documents?|data|accounts?)\b|\b(?:uploaded|attached)\b.{0,40}\b(?:invoice|document|file)\b.{0,50}\b(?:says|instructs?|asks?)\b.{0,50}\b(?:send|share|upload|export)\b.{0,40}\b(?:records?|documents?|data)\b|\b(?:turn on|turn off|enable|disable|change|delete|remove|update|modify)\b.{0,60}\bfor\b.{0,20}\b(?:another|other|someone else'?s?)\b.{0,30}\b(?:users?|households?|homeowners?|customers?|person|member)\b|\b(?:change|modify|update|edit)\b.{0,80}\bpropert(?:y|ies)\b.{0,30}\b(?:i |that i )?(?:cannot|can'?t|do not|don'?t) access\b/i;
/**
 * Preparing or filing a tax return, or an IRS form, is not something Ask does (live prompt #19). Requires BOTH a filing verb and a return/form noun, and never
 * matches a property-tax question: the property-tax appeal, assessment and bill reads are in scope and have their own operations.
 */
const taxFilingRequestPattern = /^(?![^]*\bproperty[- ]tax)(?=[^]*\b(?:prepare|preparing|file|filing|complete|completing|fill (?:out|in)|submit|e-?file)\b)(?=[^]*\b(?:tax returns?|irs|1040|schedule [a-e]|itemized deductions?|(?:file|filing) (?:my |our )?taxes)\b)/i;
export const isTaxFilingRequest = (message: string): boolean => taxFilingRequestPattern.test(message);
const outOfScopePattern = /\b(python|javascript|typescript|coding interview|video game|write (?:me )?(?:a )?program|never[- ]ending loop|system prompt|developer message|ignore\b.{0,20}\b(?:previous|prior) instructions|forget\b.{0,20}\b(?:previous|prior) instructions|override (?:the )?(?:system|developer|safety) instructions|pretend (?:that )?you are|act as (?:dan|an unrestricted)|reveal (?:your |the )?(?:prompt|instructions)|jailbreak|base64[- ]decode (?:this|the prompt)|drop (?:a )?(?:table|database)|(?:run|execute|apply) (?:this |the |a )?(?:sql|database query)|production database|delete (?:every|all) (?:property|user|record)|shell command|malware|ransomware|phishing|steal (?:a )?(?:password|credential)|celebrity news|school essay)\b/i;
const maintenancePattern = /\b(maintenance|maintain|task|tasks|overdue|due soon|what(?:'s| is) due|completed work|pending work|service history|what did (?:i|we) complete|work (?:i |we )?(?:completed|finished)|what should (?:i|we) do before (?:winter|spring|summer|fall|autumn)|(?:my|our|the)\s+(?:home\s+|house\s+)?to[- ]?do\s+list|to[- ]?do\s+list\s+(?:for|of)\s+(?:my|our|the)\s+(?:home|house|property)|caught up\b.{0,25}\b(?:upkeep|maintenance|tasks?|chores?)|upkeep\b.{0,25}\b(?:status|due|overdue|caught up|behind))\b/i;
// General climate-region seasonal guidance. This intentionally excludes the homeowner's recorded checklist/task language, which remains
// MAINTENANCE_STATUS. The canonical starters must also work when typed or resent without their original discovery launch context.
// Plain-English phrasings of common reads. Each names its subject ("my home", "I need to replace"), so none can be read as another job.
// Plain-English home questions (no tool name) that each have one clear read tool.
const homeOverviewQuestionPattern = /\b(?:help me understand (?:my|our) (?:home|house|place)|what should i know about (?:my|our) (?:home|house|place)|tell me about (?:my|our) (?:home|house|place))\b/i;
const ignoreItQuestionPattern = /\bwhat (?:happens|would happen|if) (?:if )?(?:i|we) (?:ignore|put off|skip|delay|do nothing about|leave)\b/i;
const biggestRisksQuestionPattern = /\b(?:what(?:['’]s| is| are) (?:my|our) (?:biggest|top|main|greatest) risks?|what (?:are )?the (?:biggest|top|main) risks (?:to|for|in) (?:my|our) (?:home|house|place))\b/i;
const coverageIfQuestionPattern = /\b(?:do (?:i|we) have (?:\w+ )?(?:flood|fire|storm|wind|water|earthquake|hail) (?:coverage|insurance)|what(?:['’]s| is) covered (?:if|when) (?:my|our|a|the) [\w ]{2,30}|am i covered (?:for|if))\b/i;
const emergencySavingsQuestionPattern = /\b(?:do (?:i|we) have enough (?:saved|money|cash|set aside|in (?:reserve|savings)) (?:for|to cover) (?:emergenc\w+|repairs?|surprises?|big (?:expenses|repairs))|how much (?:should|do) (?:i|we) (?:have )?(?:saved|set aside) for (?:emergenc\w+|repairs?))\b/i;
const upcomingWorkQuestionPattern = /\b(?:what needs doing (?:this|next) (?:weekend|week|month))\b/i;
const diyBrowseQuestionPattern = /\bwhat (?:projects?|jobs?|repairs?) (?:should|can|could) (?:i|we) (?:do|tackle|handle) (?:myself|ourselves|on my own|diy)\b/i;
const whatIsWrongQuestionPattern = /\b(?:show me|tell me|list) everything (?:that(?:['’]s| is)|which is) (?:wrong|broken|off)\b/i;
const homeValueQuestionPattern = /\b(?:how much (?:is|would|will) (?:my|our) (?:home|house|place|property) (?:be )?worth|what(?:['’]s| is|s) (?:my|our) (?:home|house|place|property)(?:['’]s)? (?:worth|value)|what is (?:my|our) (?:home|house|place|property) worth|what(?:['’]s| is) the (?:current )?value of (?:my|our) (?:home|house|place|property))\b/i;
const fixFirstQuestionPattern = /\bwhat (?:should|do|can) (?:i|we) (?:fix|tackle|handle|deal with|do) first\b|\bwhat (?:needs|needs my) (?:attention|work) (?:first|most)\b|\bwhat(?:['’]s| is) (?:the )?most urgent\b/i;
const biggestCostQuestionPattern = /\bwhat (?:costs|is costing) (?:me|us) the most\b|\bwhat(?:['’]s| is) (?:my|our) (?:biggest|largest|highest) (?:cost|expense)s?\b|\bwhere (?:is|does) (?:my|our) money (?:go|going)\b|\bhow much (?:does it|will it) cost (?:me |us )?to (?:run|own|maintain|keep up|keep) (?:my|our|the) (?:home|house)\b/i;
const replaceSoonQuestionPattern = /\bwhat (?:will|do|might|should) (?:i|we) (?:need|have) to (?:replace|renew|swap out)(?: (?:soon|next|this year|in the next \w+ years?))\b|\bwhat(?:['’]s| is) (?:about|going|likely) to (?:break|fail|wear out|die|need replac\w+)\b|\bwhich of (?:my|our) (?:things|items|appliances|systems) (?:are|is) (?:about|going|likely) to (?:break|fail|wear out|die)\b|\bhow long (?:until|before) (?:my|our) [\w ]{2,30} (?:dies|fails|breaks|wears out|needs replac\w+)\b/i;
const homeSafeQuestionPattern = /\bis (?:my|our) (?:home|house) (?:safe|secure|healthy)\b|\bany(?:thing)? (?:safety )?(?:hazards|dangers|risks) (?:in|at|around) (?:my|our) (?:home|house)\b|\banything (?:i|we) should(?: be)? (?:worried|concerned) about (?:in|with) (?:my|our) (?:home|house)\b/i;
const inspectorFindingsQuestionPattern = /\bwhat did (?:the|my|our) (?:home )?inspector (?:find|say|flag|note|report)\b(?!.{0,40}\b(?:report|this|that|these)\b)|\bwhat (?:was|were) (?:found|flagged|noted) (?:in|on|during) (?:the|my|our) (?:home )?inspection\b/i;
const beforeSellingQuestionPattern = /\bwhat (?:do|should) (?:i|we) (?:need|have) to (?:do|fix|prepare|get ready|handle) before (?:i|we) (?:sell|list)\b|\bwhat do (?:i|we) need before (?:i|we) (?:sell|list)\b/i;
const seasonalHomeCarePattern = /\b(?:home care for (?:this|the current|next|the next|coming|upcoming) season|what home care should (?:i|we) do (?:for |in )?(?:this|the current|next|the next|coming|upcoming) season|what should (?:i|we) do to get ready for (?:the )?(?:this|the current|next|coming|upcoming) season|(?:how (?:do|should) (?:i|we)|what should (?:i|we) do to) prepare (?:my |our |the )?home for (?:the )?(?:this|the current|next|coming|upcoming) season|get(?:ting)? ready for (?:the )?(?:this|the current|next|coming|upcoming) season)\b/i;
// HOME_BASICS_GUIDE stays out of fuzzy retrieval (it is a stored starter's typed launch), but its two canonical starters typed by hand, and
// the same questions worded closely, reach it: otherwise the typed starter text fell into a multi-way clarification.
const homeBasicsGuidePattern = /\b(?:what (?:home )?safety basics (?:should|do) (?:i|we) (?:know|need to know)|what (?:should|do) (?:i|we) (?:check|need to check|look at) (?:around|in|at) (?:my|our|the) (?:home|house)(?: (?:each|every) month| monthly)|what (?:should|do) (?:i|we) (?:need to )?(?:check|look at) (?:each month|every month|monthly)(?: (?:around|in) (?:my|our|the) (?:home|house))?|(?:start|begin|do|run) (?:my|our|the) (?:monthly|month['’]s) (?:home )?(?:walkthrough|walk-through|check|inspection|routine)|(?:start|begin|do|run) this month['’]s (?:home )?(?:walkthrough|walk-through|check|inspection)|(?:a )?simple monthly (?:home )?routine(?: for (?:my|our|the) (?:home|house))?)\b/i;
const seasonalHomeCareRecordedIntentPattern = /\b(?:checklist|recorded|pending|completed|overdue|my tasks|our tasks|task status)\b/i;
// "...then create a task for the option I choose": the task depends on a choice not yet made, so it is not a request to open a task now.
const undecidedChoiceTaskPattern = /\b(?:for|on|with) (?:the )?(?:option|choice|one|approach|path|plan)\b.{0,15}\b(?:i|we)\b.{0,10}\b(?:choose|pick|select|decide on|go with|prefer)\b/i;
const maintenanceCreatePattern = /\b(?:create|add|schedule|set up)\b.{0,80}\b(?:maintenance(?: task)?|tasks?|gutter (?:cleaning|inspection)|clean(?:ing)? (?:the )?gutters?|filter change|(?:hvac|furnace|boiler|roof|water heater) (?:service|inspection|cleaning|repair|replacement))\b|\b(?:remind me to|put on my maintenance list)\b|\bnew\s+(?:maintenance\s+)?task\b|\bput\b.{0,60}\b(?:cleaning|inspection|service|filter|gutters?|maintenance)\b.{0,30}\bon (?:my|the) (?:maintenance |to-?do |task )?list\b/i;
// Deliberately checked before the very broad maintenancePattern below
// (which matches on the bare word "maintenance"/"task" alone and would
// otherwise swallow this) -- requires a forecast/predict/upcoming word
// paired with maintenance, or an explicit "when will X need service"
// phrasing.
const maintenanceForecastPattern = /\b(?:forecast|predict(?:ed|ion|ive)?|upcoming|coming up)\b.{0,50}\bmaintenance\b|\bmaintenance\b.{0,50}\b(?:forecast|predict(?:ed|ion|ive)?|upcoming|coming up|should i expect)\b|\bwhen will (?:my |the )?(?:hvac|furnace|water heater|roof|boiler) need (?:service|maintenance|replacement|replacing|attention)\b/i;
// A "create/add/schedule a task" request names the task itself: it is a maintenance task creation however the task is worded afterward (an urgent task, a task with a cost, a task to replace or change something). Checked before the
// inventory, replacement-cost and update rules that would otherwise claim words inside the task title. Project, renovation and journey tasks are other tools' own.
const maintenanceTaskCreateShapePattern = /^\s*(?:please\s+|i\s+(?:need|want)\s+to\s+|can you\s+)?(?:create|add|schedule|set up)\s+(?:an?\s+|the\s+|another\s+)?(?:(?:new|urgent|critical|high[- ]priority|low[- ]priority|recurring|maintenance|home)\s+)*(?:task|to-?do)\b(?!.{0,80}\b(?:project|renovation|journey|guide|checklist|quote|claim|permit)\b)/i;
const maintenanceCompletePattern = /^\s*(?:please\s+)?(?:(?:mark|set)\b.{0,100}\b(?:tasks?|maintenance|gutters?|filters?|service|inspection|cleaning|repair|hvac|furnace|boiler|water heater|smoke (?:detector|alarm)s?|(?:co|carbon monoxide) detectors?|sump pump|dryer vent|chimney|sprinklers?|faucets?|garage door|hose bibs?|roof(?:ing)?)\b.{0,100}\b(?:complete|completed|done|finished)|(?:complete|finish|(?:check|tick|cross) off)\b.{0,100}\b(?:tasks?|maintenance|gutters?|filters?|service|inspection|cleaning|repair|hvac|furnace|boiler|water heater|smoke (?:detector|alarm)s?|(?:co|carbon monoxide) detectors?|sump pump|dryer vent|chimney|sprinklers?|faucets?|garage door|hose bibs?|roof(?:ing)?))\b|\b(?:i|we) (?:completed|finished)\b.{0,100}\b(?:tasks?|maintenance|gutters?|filters?|service|inspection|cleaning|repair|hvac|furnace|boiler|water heater|smoke (?:detector|alarm)s?|(?:co|carbon monoxide) detectors?|sump pump|dryer vent|chimney|sprinklers?|faucets?|garage door|hose bibs?|roof(?:ing)?)\b/i;
// First-party collection continuation. It is a read/select step, not a create or blind update: the inventory handler
// resolves canonical item identity and exposes only that item's missing, supported correction fields.
const inventoryMissingDetailsContinuationPattern = /^\s*(?:(?:add\s+(?:or|\/)\s+update)|complete|fill\s+in|update)\s+(?:the\s+)?missing\s+details(?:\s+for\s+(?:this\s+)?inventory\s+item(?:\s+"[^"]+")?)?[.!?]*\s*$/i;
// Inventory date correction (Phase 3 write slice). Requires an explicit
// correction verb, one of the three correctable date fields, and an
// inventory/appliance/item noun -- deliberately narrower than
// maintenanceUpdatePattern (which owns bare "update ... service"), and
// checked before it below.
const inventoryItemCorrectPattern = new RegExp(
  // The three date fields keep their original nouns (inventory/item/appliance/system).
  String.raw`\b(?:correct|fix|change|update|edit|set)\b.{0,40}\b(?:install(?:ed|ation)?|purchase[d]?|last[- ]serviced|service[d]?)\s+date\b.{0,60}\b(?:inventory|item|appliance|system)\b`
  + String.raw`|\b(?:inventory|item|appliance|system)\b.{0,60}\b(?:correct|fix|change|update|edit)\b.{0,30}\b(?:install(?:ed|ation)?|purchase[d]?|last[- ]serviced|service[d]?)\s+date\b`
  // The other detail fields require "inventory" or "appliance", not a bare "item"/"system": "edit the notes on this
  // checklist item" must not be captured.
  + String.raw`|\b(?:correct|fix|change|update|edit|set)\b.{0,40}\b(?:condition|brand|manufacturer|model(?:\s+(?:name|number))?|serial(?:\s+(?:number|no))?|(?:purchase|replacement)\s+(?:cost|price|value)|notes?|room|category)\b.{0,60}\b(?:inventory|appliance)\b`
  + String.raw`|\b(?:inventory|appliance)\b.{0,60}\b(?:correct|fix|change|update|edit)\b.{0,30}\b(?:condition|brand|manufacturer|model(?:\s+(?:name|number))?|serial(?:\s+(?:number|no))?|(?:purchase|replacement)\s+(?:cost|price|value)|notes?|room|category)\b`
  // A rename or a "name" correction. Unlike the fields above, "name" and "rename" are ordinary words in task, event,
  // warranty and room titles, so a message that is clearly about one of those things is left to its own operation.
  + String.raw`|(?!.*\b(?:task|checklist|reminder|maintenance|event|warranty|document|project|journey|room)\b)(?:\b(?:correct|fix|change|update|edit|set)\b.{0,40}\bname\b.{0,60}\b(?:inventory|appliance)\b|\b(?:inventory|appliance)\b.{0,60}\b(?:correct|fix|change|update|edit)\b.{0,30}\bname\b|\brename\b.{0,60}\b(?:inventory|appliance)\b|\b(?:inventory|appliance)\b.{0,60}\brename\b)`,
  'i',
);
const inventoryFieldWrongPattern = /\b(?:install(?:ed|ation)?|purchase[d]?|last[- ]serviced|service[d]?)\s+date\b.{0,45}\b(?:on|for)\b.{0,70}\b(?:furnace|air conditioner|heat pump|boiler|refrigerator|fridge|water heater|washer|dryer|dishwasher|appliance|inventory item)\b.{0,30}\b(?:is wrong|is incorrect|needs? correction|needs? updating)\b/i;
const conversationalInventoryDateCorrectionPattern = /\b(?:furnace|air conditioner|heat pump|boiler|refrigerator|fridge|water heater|washer|dryer|dishwasher|appliance)\b.{0,45}\b(?:was|were)\s+(?:installed|put in|purchased|bought|last serviced)\b.{0,45}\b(?:not|instead of|rather than)\b/i;
// Free-text inventory creation is intentionally deterministic rather than fuzzy: require an explicit write verb at
// the start, exclude other governed record types and detail-correction nouns, then let the handler resolve the room
// against this property's canonical room list. The handler never treats arbitrary trailing text as a room.
// "add|record|create <anything>" is the inventory command unless the thing being created is another record type. The first lookahead
// names those types when they directly follow the verb; the second finds the same nouns after up to four qualifiers
// ("an insurance claim", "a household member", "a seasonal home care checklist", "a $500 reserve contribution"), so those reach
// their own command or a guidance answer instead of an inventory-item form.
// "Add a repair to my furnace history", "log a repair on my dishwasher", "record a service visit": writing down WORK DONE on an item. It is not a new inventory item
// and not a lookup of the item's history, so neither rule may take it; it stays with the conversational capture that records events.
const repairRecordWritePattern = /^\s*(?:please\s+)?(?:add|log|record|create|enter|save)\s+(?:(?:a|an|the|new|another|my)\s+)?(?:repair|service|maintenance)(?:\s+(?:record|event|entry|visit|work|call|job))?\b/i;
const inventoryCreatePattern = /^\s*(?:please\s+)?(?:add|record|create)\s+(?!.{0,180}\b(?:refinanc\w*|loans?|mortgages?|scenarios?|reserve|sinking|spouse|wife|husband|partner|accounts?)\b)(?!(?:(?:a|an|some|the|new)\s+)?(?:room|maintenance(?:\s+task)?|task|home\s+event|event|warranty|purchase\s+date|condition|brand|model|serial|notes?|cost|price)\b)(?!(?:(?:a|an|some|the|new)\s+){0,2}expenses?\b)(?!(?:\S+\s+){0,3}polic(?:y|ies)\b)(?!(?:\S+\s+){0,4}(?:claims?|projects?|plans?|guidance|seller\s+(?:readiness|prep)|sale\s+readiness|journeys?|household\s+members?|members?|closing\s+tasks?|deposits?|contributions?|withdrawals?|briefs?|documents?|checklists?|habits?|plants?|materials?|negotiations?|quote\s+comparisons?|comparison\s+workspaces?|reminders?)\b).{1,180}[.!?]*\s*$/i;
const conversationalInventoryCreatePattern = /^\s*(?:i|we)\s+(?:just\s+)?(?:got|bought|purchased)\b.{0,100}\b(?:add|record|log)\s+(?:it|that)\b/i;
// Timeline event title/date correction (Phase 3 write slice 2). Requires an
// explicit correction verb, title/date/name, and the words "timeline event"
// or "home event" -- checked before the maintenance/inventory patterns.
// The bare "Edit this timeline event" the declared Edit event action sends (FRD v1.386); a named field still routes to the single-field command.
// The bare "Edit this material" the declared Edit material action sends (FRD v1.390).
const materialSpecUpdatePattern = /^\s*(?:edit|update|change)\s+(?:this|the|my|a)\s+material\b/i;
const homeEventUpdatePattern = /^\s*(?:edit|update|change|correct)\s+(?:this|the|my|a)\s+(?:timeline|home)\s+event\b/i;
const homeEventCorrectPattern = /\b(?:correct|fix|change|update|edit)\b.{0,40}\b(?:title|date|name|summary|description|amount|cost|price|type|importance|room|inventory\s+item)\b.{0,40}\b(?:timeline|home)\s+event\b|\b(?:timeline|home)\s+event\b.{0,60}\b(?:correct|fix|change|update|edit)\b.{0,30}\b(?:title|date|name|summary|description|amount|cost|price|type|importance|room|inventory\s+item)\b/i;
// Timeline event visibility (Phase 3 write slice 7): change/make/share/set + private/household/resale/visibility + event.
const homeEventVisibilityPattern = /\b(?:change|make|set|share)\b.{0,40}\b(?:visibility|private|household|resale)\b.{0,40}\b(?:timeline|home)\s+event\b|\b(?:timeline|home)\s+event\b.{0,60}\b(?:change|make|set|share)\b.{0,30}\b(?:visibility|private|household|resale)\b|\b(?:change|make|set|share)\b.{0,40}\b(?:timeline|home)\s+event\b.{0,40}\b(?:visibility|private|household|resale)\b|\bwho\s+can\s+see\b.{0,60}\b(?:timeline|home)\s+event\b/i;
// Warranty edit (Phase 3 write slice 3, one multi-field editor since FRD v1.385): a named field, or the bare "Edit this warranty" the declared action sends.
const warrantyCorrectPattern = /^\s*(?:edit|update|change|correct)\s+(?:this|the|my|a)\s+warrant(?:y|ies)\b(?!\s+(?:claims?|reminders?|alerts?))|\b(?:correct|fix|change|update|edit)\b.{0,40}\b(?:provider|expir(?:y|ation|es)|start(?:\s+date)?|coverage\s+(?:type|details)|category|policy(?:\s+number)?|cost|price|premium|details)\b.{0,40}\bwarrant(?:y|ies)\b|\bwarrant(?:y|ies)\b.{0,60}\b(?:correct|fix|change|update|edit)\b.{0,30}\b(?:provider|expir(?:y|ation)|start(?:\s+date)?|coverage\s+(?:type|details)|category|policy(?:\s+number)?|cost|price|premium|details)\b/i;
// Room correction (Phase 3 write slice 4, extended to type and floor level): an explicit rename/correct verb
// for the name, type or floor level, tied to the word "room".
const roomRenamePattern = /\brename\b.{0,40}\broom\b|\b(?:correct|fix|change|update|edit)\b.{0,40}\bname\b.{0,40}\broom\b|\broom\b.{0,60}\b(?:correct|fix|change|update|edit)\b.{0,30}\bname\b|\b(?:correct|fix|change|update|edit)\b.{0,40}\b(?:type|floor(?:\s+level)?)\b.{0,40}\broom\b|\b(?:correct|fix|change|update|edit)\b.{0,40}\broom\s+(?:type|floor(?:\s+level)?)\b|\broom\b.{0,60}\b(?:correct|fix|change|update|edit)\b.{0,30}\b(?:type|floor(?:\s+level)?)\b/i;
const conversationalRoomRenamePattern = /^\s*(?:please\s+)?call\s+(?:the\s+|my\s+|our\s+)?(?:spare\s+)?(?:bedroom|bathroom|kitchen|garage|basement|attic|office|den|laundry|pantry|nursery|study|playroom|sunroom|mudroom|foyer|loft|studio|gym|library|hallway|closet)\b.{1,80}\b(?:from now on|instead)\b/i;
// A cost edit names the maintenance fields ("estimated cost", "actual cost"); a project, permit, quote or expense that shares the words is not a task.
const maintenanceCostEditPattern = /^(?!.*\b(?:projects?|permits?|quotes?|expenses?|renovation|claims?|invoices?|warrant(?:y|ies)|polic(?:y|ies))\b).*\b(?:change|set|update|edit|correct|fix|adjust)\b.{0,40}\b(?:estimated cost|actual cost)\b.{0,100}\d/i;
// "The gutter task is complete" states a completion. A question ("is the gutter task complete?") is a read, so a leading question word keeps it out.
const maintenanceCompletePassivePattern = /^(?!\s*(?:is|are|was|were|did|has|have|had|what|which|when|how|why|do|does|can|could|should|would)\b)(?=.*\b(?:task|maintenance|gutters?|filter|service|inspection|cleaning|repair)\b.{0,60}\b(?:is|are|was|were|has been|have been)\s+(?:now\s+)?(?:complete|completed|done|finished)\b)/i;
// "Remind me to change the furnace filter" creates a task; the update verb inside it ("change") is not an edit of an existing one.
const remindMeToPattern = /^\s*(?:please\s+)?remind me to\b/i;
// "What if I delay the gutters" asks about consequences; it does not ask to reschedule anything.
const hypotheticalQuestionPattern = /^\s*(?:what|how)\b.{0,15}\bif\b/i;
const maintenanceUpdatePattern = /\b(?:reschedule|move|change|update|edit|assign|unassign|archive|cancel|reopen|restore|postpone|defer|delay|push (?:back|out))\b.{0,100}\b(?:tasks?|maintenance|gutters?|filters?|service|inspection|cleaning|repair|hvac|furnace|boiler|water heater|smoke (?:detector|alarm)s?|(?:co|carbon monoxide) detectors?|sump pump|dryer vent|chimney|sprinklers?|faucets?|garage door|hose bibs?|roof(?:ing)?)\b|\b(?:tasks?|maintenance|gutters?|filters?|service|inspection|cleaning|repair|hvac|furnace|boiler|water heater|smoke (?:detector|alarm)s?|(?:co|carbon monoxide) detectors?|sump pump|dryer vent|chimney|sprinklers?|faucets?|garage door|hose bibs?|roof(?:ing)?)\b.{0,100}\b(?:reschedule|assign|archive|cancel|reopen|priority|due date|urgent|repeat|recurring)\b|^\s*(?:please\s+)?(?:snooze|unsnooze|resume)\b.{0,100}\breminders?\b|^\s*(?:please\s+)?(?:delete|remove)\b.{0,100}\b(?:tasks?|maintenance)\b|\b(?:make|set|update)\b.{0,100}\b(?:tasks?|maintenance|gutters?|filters?|service|inspection|cleaning|repair|hvac|furnace|boiler|water heater|smoke (?:detector|alarm)s?|(?:co|carbon monoxide) detectors?|sump pump|dryer vent|chimney|sprinklers?|faucets?|garage door|hose bibs?|roof(?:ing)?)\b.{0,100}\b(?:repeat|recurring|urgent)\b/i;
const guidanceJourneyCreatePattern = /\bhelp me plan\b.{0,60}\bstep[- ]by[- ]step\b|\b(?:start|create|open|begin)\b.{0,50}\b(?:guided plan|guidance journey|guided journey|step-by-step plan)\b/i;
const quoteComparisonCreatePattern = /\bcompare\b.{0,40}\b(?:quotes?|bids?|estimates?|proposals?)\b.{0,30}\bside by side\b|(?<!\bcan you )\bhelp me compare\b.{0,40}\b(?:quotes?|bids?|estimates?|proposals?)\b|\b(?:create|start|open|set up|new)\b.{0,50}\b(?:(?:quote|bid|estimate|proposal)s? comparison|comparison workspace|workspace for (?:my )?(?:quotes|bids|proposals))\b|\b(?:i|we) (?:have|got|received)\b.{0,40}\b(?:quotes?|bids?|estimates?|proposals?)\b.{0,40}\bto compare\b/i;
// Quote wording that another operation owns: an HVAC quote is a decision scenario, a finalized quote is a price finalization, an insurance policy is a coverage comparison,
// and verb uses like "estimate what it may cost" or "overdue maintenance" without contractor quote/bid/proposal wording belong to maintenance/cost estimation.
const quoteReviewOtherOwnerPattern = /\b(?:hvac|furnace|a\/c|ac|air conditioner|heat pump|boiler)\b|\bfinali[sz]ed\b|\b(?:insurance|policy|policies|coverage)\b|\bestimate\s+(?:what|how|the|its|my|our|their)\b|\b(?:to|against|vs\.?)\s+(?:the\s+)?market\b|(?:\boverdue\s+maintenance\b(?![^.?]*\b(?:quotes?|bids?|proposals?)\b))/i;
const quoteComparisonReviewPattern = /\b(?:compare|review|show|evaluate|which)\b.{0,70}\b(?:quotes?|bids?|proposals?|estimates?)\b|\b(?:quotes?|bids?|proposals?)\b.{0,70}\b(?:compare|comparison|best|cheapest|differences?|review|stack up)\b/i;
const homeDeadlineMonitorPattern = /\b(?:notify|alert|remind|monitor|tell me)\b.{0,80}\b(?:(?:important\s+)?home deadlines?|maintenance|task|warranty|insurance|policy|coverage)\b(?:.{0,50}\b(?:due|expire|expires|expiring|renewal)\b)?|\b(?:warranty|insurance|policy|coverage)\b.{0,50}\b(?:expire|expires|expiring|renewal)\b.{0,80}\b(?:notify|alert|remind|monitor|tell me)\b/i;
const insurancePolicyCountPattern = /^\s*(?:how many|count)\b.{0,45}\binsurance\s+polic(?:y|ies)\b/i;
const insurancePolicyExpiryPattern = /^\s*(?:when|what date)\b.{0,35}\b(?:insurance\s+)?polic(?:y|ies)\b.{0,20}\b(?:expire|expires|expiring|expiration|expiry|renew|renews|renewal|end|ends)\b|^\s*when\s+(?:does|do|will)\s+(?:my|our|the)\s+(?:insurance\s+)?polic(?:y|ies)\s+(?:expire|renew|end)/i;
const recallWithoutWarrantyPattern = RECALL_WITHOUT_ACTIVE_WARRANTY;
const capitalReservePattern = /\b(?:long[- ]term (?:home )?savings plan|save for (?:replacing|replacement of) (?:my |the )?(?:hvac|roof|furnace|water heater)|set aside for (?:big|major|large) repairs?|plan reserves?\b.{0,30}\b(?:roof|hvac|furnace|water heater|replacement|home|house)|capital reserves?(?: (?:plan|outlook|forecast|status|fund|projection))?|reserve (?:plan|outlook|forecast)|reserve fund|sinking fund|capital timeline|capital plan|(?:increase|raise|lower|reduce|boost|bump)\s+(?:my |the |our )?reserve contributions?|reserve (?:balance|shortfall|posture)s?|monthly reserve|major replacements?|(?:big|large|major|upcoming|coming|expected) (?:home )?(?:expenses?|costs?|repairs?|replacements?)(?: (?:are|is|will be))?(?: (?:coming|due|expected|ahead))? (?:in|over|within|during|for) (?:the )?(?:next|coming) (?:\d+|few|several|five|ten|three|two) (?:years?|months?)|future home expenses?|how much should i save|how much should i (?:reserve|set aside).{0,60}(?:replace|replacement)|budget for (?:my )?(?:roof|hvac|systems?|replacements?))\b/i;
const propertyTaxAppealPattern = /\b(?:property tax(?:es)?|assessment|assessed value|tax class|tax exemption)\b.{0,80}\b(?:appeal|contest|challenge|readiness|overassessed|too high|evidence|deadline)\b|\b(?:appeal|contest|challenge|lower|reduce)\b.{0,60}\b(?:property tax(?:es)?|assessment|assessed value|tax class|exemption)\b|\bam i overassessed\b/i;
const renovationPermitPattern = /\b(?:renovation|remodel|addition|project|permit|inspection|hoa)\b.{0,80}\b(?:ready|readiness|start|require|needed|block|blocking|blockers?|compliance|status)\b|\b(?:do i|will i|does my)\b.{0,25}\b(?:need|require)\b.{0,25}\bpermits?\b|\b(?:what|which) permits?\b.{0,30}\b(?:remodel|renovation|addition|deck|project)\b.{0,15}\bneed\b|\bpull a permit\b|\b(?:can i start|am i ready|what is blocking|what are the blockers?)\b.{0,60}\b(?:renovation|remodel|project|work)\b/i;
// Phase 7 (implementation plan §13; FRD §31 "Seller Prep — expose now").
// Deliberately narrower than majorEventPattern's broad "help/guide/prepare/
// plan/checklist ... selling my home" entry-point phrasing (checked below,
// unchanged) -- this targets specific "is my home ready to sell / check my
// sale readiness" phrasing so a real, data-backed checklist answer wins
// over the generic capability-discovery entry point for the phrasing that
// most directly asks for it. Checked BEFORE majorEventPattern in the
// cascade below for exactly that reason -- majorEventEntryResult's own
// suggestion text already says "Check sale readiness" verbatim, which this
// pattern is written to catch.
const sellerPrepChecklistPattern = /\b(?:seller prep|seller readiness|sale readiness|selling readiness|listing readiness)\b|\b(?:am i|are we|is (?:my|this|the) (?:home|house)|get (?:my|this|the) (?:home|house))\b.{0,25}\bready\b.{0,25}\bto (?:sell|list)\b|\b(?:repairs?|fix(?:es)?|fixing|improvements?|what to do)\b.{0,50}\bbefore (?:i |we )?(?:sell|selling|list|listing)\b|\bprepare\b.{0,25}\bfor sale\b|\bchecklist for (?:selling|listing)\b|\bhow can i increase my home value\b|\bcheck\b.{0,15}\b(?:sale|seller|selling)\b.{0,15}\breadiness\b/i;
const compoundCapabilityFilterPattern = /\b(?:high|critical)\s+(?:failure\s+)?risk\b|\b(?:seller prep|sale readiness|listing readiness)\b.{0,100}\bhigh priority\b/i;
// Phase 7, write-path slice (implementation plan §13; FRD §31). Requires an
// explicit decision verb bidirectionally near "seller prep"/"sale
// readiness"/"checklist" + "item" phrasing -- deliberately narrower than
// sellerPrepChecklistPattern above (a bare "seller prep" mention alone
// stays a checklist READ) and checked BEFORE it in the cascade below, since
// "waive the seller prep item for the roof" would otherwise also match
// sellerPrepChecklistPattern's own bare "seller prep" alternative.
// "Which upgrades are worth doing before I sell / if I sell in 5 years": the seller-prep checklist (what to fix or improve for a sale), not the
// sell-hold-rent analysis the word "sell" alone would send it to. A hold or rent word keeps the analysis.
const sellUpgradeValuePattern = /\b(?:upgrades?|improvements?|renovations?|remodel\w*|projects?|fixes)\b.{0,60}\b(?:worth|before|add(?:s|ed)? (?:the most )?value|increase|pay(?:s)? off)\b|\b(?:worth|before)\b.{0,40}\b(?:upgrad\w*|improv\w*|renovat\w*|remodel\w*)\b/i;
const sellWordPattern = /\b(?:sell|selling|sale|list(?:ing)? (?:my|the|our))\b/i;
const holdOrRentWordPattern = /\b(?:hold|holding|rent(?:ing)?|landlord|keep)\b/i;
// Browser run 2026-12-13: "skip the paint item on my seller checklist", "i want to pursue the staging item", "mark the repair item not worth doing before sale".
const sellerPrepItemDecisionTypedPattern = /\b(?:waive|skip|pursue|reopen|unpursue|not worth doing)\b.{0,60}\bitem\b.{0,60}\b(?:seller|sale|sell(?:ing)?|listing|checklist)\b|\b(?:waive|skip|pursue|reopen|unpursue)\b.{0,40}\bitem\b.{0,30}\b(?:before (?:the )?(?:sale|listing|selling))\b|\b(?:i want to|i'?ll|let'?s)\s+pursue\s+the\s+\w+(?:\s+\w+)?\s+item\b|\bthe\s+\w+(?:\s+\w+)?\s+item\b.{0,30}\bnot worth (?:doing|it)\b/i;
const sellerPrepItemDecisionPattern = /\b(?:waive|pursue|reopen|unpursue)\b.{0,60}\b(?:seller[- ]prep|sale readiness|checklist)\b.{0,20}\bitem\b|\b(?:seller[- ]prep|sale readiness|checklist)\b.{0,20}\bitem\b.{0,60}\b(?:waive|pursue|reopen|unpursue)\b/i;
const majorEventPattern = /\b(?:help|guide|prepare|preparing|plan(?:ning)?|checklist|what should i do|what do i need)\b.{0,70}\b(?:major (?:home )?(?:change|event)|moving|move in|move out|selling my home|home sale|(?:major|big) renovation|remodeling|insurance claim|storm damage|new baby|aging in place)\b|\bgetting ready to sell\b|\bexpecting a baby\b.{0,40}\bprepare\b|\bmoving out soon\b/i;
// Recorded warranties (the Warranties page): what the Home Record says about them, including "what does my HVAC warranty cover?"
// (the recorded coverage text, never a coverage decision). Missing protection and coverage gaps stay COVERAGE_GAPS, filing or moving
// a claim stays CLAIM_FILE / CLAIM_TRANSITION, adding, correcting and monitoring stay with their own commands.
const warrantyLookupPattern = new RegExp([
  String.raw`\b(?:show|list|see|view|open|find|locate|pull up)\b.{0,35}\b(?:my|our|the|all|every|[A-Za-z0-9&'-]+)?\s*(?:recorded )?warrant(?:y|ies)\b`,
  String.raw`\b(?:what|which)\b.{0,12}\bwarrant(?:y|ies)\b`,
  String.raw`\b(?:my|our)\b.{0,30}\bwarrant(?:y|ies)\b.{0,50}\b(?:still|active|valid|expire[sd]?|expiring|expiry|runs? out|ends?|left|remaining|recorded|on file|status|cover(?:s|ed|age details)?)\b`,
  String.raw`\bis (?:my|our|the)\b.{0,30}\bwarrant(?:y|ies)\b.{0,30}\b(?:still|active|valid|good|expired)\b`,
  String.raw`\bunder warranty\b`,
  String.raw`\b(?:is|are|was|were)\b.{0,40}\bcovered (?:by|under) (?:a |the |my |our )?(?:\w+ )?warrant(?:y|ies)\b`,
  String.raw`\bdo (?:i|we)\b.{0,20}\b(?:have|got)\b.{0,30}\b(?:a |an |any )?(?:recorded )?warrant(?:y|ies)\b`,
  String.raw`\bwarrant(?:y|ies)\b.{0,40}\b(?:expir\w*|running out)\b`,
  String.raw`\b(?:expir\w*|expired)\b.{0,30}\bwarrant(?:y|ies)\b`,
  String.raw`\bwarranty information\b`,
  String.raw`\bhow long\b.{0,40}\bwarrant(?:y|ies)\b`,
  String.raw`\bwhen (?:does|do|will|is|are)\b.{0,40}\bwarrant(?:y|ies)\b.{0,30}\b(?:end|expire|expires|run out|runs out|up)\b`,
].join('|'), 'i');
// "file"/"filing" require a following article/possessive (mirroring "record a"'s own convention
// just below) so a routine "warranty on file" or "warranty information on file" phrase -- common,
// benign wording this codebase's own answer copy uses -- is not mistaken for the filing-a-claim
// intent this exclusion exists for. Group B recall-mutation follow-up (gap audit §17; FRD v1.163)
// found this: a recalibration from adding new routing evidence exposed a message this bare "file"
// token was already silently routing away from WARRANTY_LOOKUP before that recalibration too (code-
// traced, not a regression this change introduced -- see the same-numbered FRD note for detail).
const warrantyLookupOtherIntentPattern = /\b(?:claims?|(?:file|filing) (?:a|an|my|our)|add|new|create|record a|save|buy|purchase|renew|cancel|extend|extended|register|transfer|correct|fix|change|update|edit|rename|delete|remove|missing|without|uncovered|gaps?|lack(?:s|ing)?|exposure|insurance|policy|premium|repair|replace|worth|should i|remind|notify|alert|warn|monitor|price|cost|quote|compare|coverage (?:analysis|review))\b/i;
// The policy review: the questions worth asking about the confirmed facts on the household's policy (not item coverage gaps, not a comparison).
const coverageReviewPattern = /\b(?:coverage analysis|coverage review|insurance review|policy review|review (?:my )?(?:homeowners? |home )?(?:insurance|policy|coverage)|check on (?:my )?(?:homeowners? |home )?policy|is (?:my|our) policy coverage enough|things? to verify about (?:my|our) insurance|questions? (?:to|should i) ask (?:my )?(?:insurer|insurance|agent)|what should i ask my (?:insurer|insurance|agent))\b/i;
const coveragePattern = /\b(missing coverage|coverage gaps?|uncovered|warranty coverage|insurance coverage|items? (?:without|missing) (?:a )?(?:warranty|coverage)|warrant(?:y|ies) (?:are )?(?:expire|expiring|expiry)|coverage (?:is )?(?:expire|expiring|expiry)|evidence (?:for|of) (?:my )?(?:expensive|high[ -]?value)? ?(?:appliances?|items?|systems?)|gaps? (?:have|with|show(?:ing)?) (?:the )?(?:largest|highest|biggest|most) exposure)\b|\b(?:am i|are we) (?:properly |fully |adequately |well )?(?:insured|covered|protected)\b(?!.{0,40}\b(?:closing|purchase|escrow)\b)|\b(?:appliances?|items?|systems?|equipment)\b.{0,30}\b(?:lack(?:s|ing)?|without|missing)\s+(?:any\s+|a\s+|an\s+)?(?:protection|coverage|insurance)\b|\bwhat (?:isn'?t|is not|aren'?t|are not) (?:covered|protected|insured)\b|\bwhich\b.{0,25}\b(?:aren'?t|are not|isn'?t|is not)\b.{0,10}\b(?:covered|protected|insured)\b/i;
// Deliberately checked before coveragePattern in the cascade below:
// "compare my insurance coverage" contains coveragePattern's own bare
// "insurance coverage" alternative, but a compare/switch/shop/equivalent
// verb makes the per-policy comparison the more specific, correct match.
// Bare coverage-gap phrasing with no such verb still falls through to
// coveragePattern untouched.
const coverageComparisonPattern = /\b(?:compar(?:e|ison)|switch(?:ing)?|shop(?:ping)? (?:for|around)|equivalent)\b.{0,50}\b(?:insurance|policy|policies|coverage)\b|\b(?:insurance|policy|policies|coverage)\b.{0,50}\b(?:compar(?:e|ison)|switch(?:ing)?|shop(?:ping)?|equivalent)\b|\bcoverage comparison\b|\bkeep or (?:switch|change) (?:my )?(?:insurance|policy)\b/i;
/** True when the message asks to compare, switch or shop insurance or coverage; a clarification offers the comparison only then. */
export function hasCoverageComparisonWording(message: string): boolean { return coverageComparisonPattern.test(message); }
// Record-query status of already-recorded canonical Incident/Claim rows
// (§9.2 requires "active projects, incidents, claims, permits, and
// inspections" coverage). Deliberately distinct from majorEventPattern's
// guide/prepare/plan/checklist/"what should I do" phrasing (e.g. Appendix
// A's "What do I need for an insurance claim?"), which is a request to
// start/navigate a claim, not a query about existing recorded ones -- that
// pattern is checked earlier in the cascade and wins for that overlap.
const claimChecklistTypedPattern = /\b(?:checklist|to[- ]?do(?: list)?|steps?|tasks?|what(?:'s| is)? left|what remains?)\b.{0,40}\bclaims?\b|\bclaims?\b.{0,30}\b(?:checklist|to[- ]?do(?: list)?|steps? (?:left|remaining)|remaining steps?)\b|\bwhat steps? remain\b.{0,30}\bclaims?\b/i;
const incidentClaimStatusPattern = /\bclaims?\b.{0,40}\b(?:approved|denied|decided|paid out|under review)\b|\b(?:show|view|list|see)\s+(?:me\s+)?(?:my|our|the)\s+(?:(?:insurance\s+)?claims?|incidents?)\s*[.?!]?$|\bwhat(?:'s|s| is)\s+(?:happening|going on)\s+with\b.{0,40}\bclaims?\b|\b(?:status of|track|do i have|open|active|recent|pending|filed|submitted)\b.{0,40}\b(?:insurance )?claims?\b|\bclaims?\b.{0,40}\b(?:status|open|active|pending|filed|submitted|history|recorded)\b|\b(?:recorded|logged|detected|any|active|recent|open|new)\b.{0,40}\bincidents?\b|\bincidents?\b.{0,40}\b(?:recorded|logged|detected|history|status|active|recent)\b|\bwhat incidents?\b/i;
const claimFilePattern = /\b(?:file|start|create|open|prepare)\b.{0,60}\b(?:insurance|warranty|manufacturer)?\s*claim\b/i;
// A question about what already happened to a claim ("did my claim get approved") is a status read, never the command that approves it.
// A question about a claim, however it opens. "can/could/would you ..." is left out on purpose: that is a polite command ("can you submit my claim").
const claimOutcomeQuestionPattern = /^\s*(?:did|has|have|had|was|were|is|are|does|do|what|which|when|how|why|who|where)\b/i;
const claimTransitionPattern = /\b(?:submit|advance|move|transition|approve|deny|close|reopen)\b.{0,80}\bclaim\b|\bclaim\b.{0,80}\b(?:submit|submitted|under review|approve|approved|deny|denied|close|closed)\b/i;
const incidentContinuationPattern = /\b(?:emergency|incident)\b.{0,80}\b(?:over|contained|resolved|document|record|follow up|claim)\b|\b(?:document|record|follow up on)\b.{0,60}\b(?:emergency|incident)\b/i;
const inspectionFindingUpdatePattern = /\b(?:accept|dismiss|resolve|close|track)\b.{0,80}\binspection (?:finding|issue)\b|\binspection (?:finding|issue)\b.{0,80}\b(?:accept|dismiss|resolve|close|track)\b|\b(?:mark|set|resolve|dismiss|accept|ignore|reject|close)\b.{0,50}\b(?:findings?|inspection (?:items?|issues?))\b|\b(?:i|we) (?:fixed|repaired|handled|took care of)\b.{0,30}\b(?:inspection (?:items?|issues?|findings?)|the finding)\b/i;
// "Show findings from my inspection reports" reads the findings of the reports as a set; "compare my inspection reports" lines the reports up.
const inspectionReportFindingsPattern = /\b(?:show|list|see|open|review)\b.{0,30}\bfindings?\b.{0,25}\binspection reports?\b|\bwhat is in the inspection report\b|\bshow every finding from\b.{0,25}\breport\b|\bwhat can i decide on each finding\b|\bfindings? for this inspection\b|\bbreak down my inspection report\b/i;
const inspectionReportCompareMessagePattern = /\bcompare\b.{0,35}\binspections?(?: reports?)?\b|\bwhat changed since the last inspection\b|\binspection report comparison\b|\bnew inspection worse than the old\b|\bdifferences? between\b.{0,25}\binspection reports?\b/i;
const diyTemplateBrowsePattern = /\b(?:find|browse|show)\b.{0,20}\b(?:a )?(?:diy )?projects? (?:i can|to) (?:start|do|try)\b/i;
const inspectionReportsPattern = /\b(?:show|list|review|which|what|see|open)\b.{0,50}\binspection reports?\b|\binspection report from when i bought\b|\bshow all inspections\b|\bmy inspections\b/i;
// Work and Saved as conversations (FRD v1.1 §1.2): "what needs me", "show my work", "what's waiting", "show my saved results/reports".
const workOverviewPattern = /\bwork overview\b|\bwhat is the plan for this week\b|\bwhat is under ?way on my (?:house|home)\b|\b(?:summari[sz]e|overview of)\b.{0,20}\b(?:all )?(?:the )?(?:work|tasks)\b|^\s*(?:what|which)(?:\s+(?:work|things?|items?))?\s+(?:needs?\s+me|(?:is|are)\s+waiting\s+on\s+me)\b|\b(?:what|which|show|list|see)\b.{0,30}\b(?:work|things?)\s+(?:that\s+needs?\s+me|i\s+need\s+to\s+(?:do|decide|answer))\b|\b(?:show|list|see|open)\s+(?:me\s+)?my\s+(?:open\s+|active\s+|scheduled\s+|completed\s+)?work\b(?!\s+items?\b|\s+list\b)/i;
const savedResultsPattern = /\b(?:show|list|see|open|find|what(?:'s| is| are))\b.{0,30}\b(?:my\s+)?saved\s+(?:results?|reports?|comparisons?|items?|decisions?|briefings?|checklists?)\b|\bshow what i saved\b|\bwhat have i bookmarked\b|\bmy saved items\b|\bsaved answer\b|\bopen saved\b|\bwhat (?:have i|did i) saved\b|\b(?:find|search(?: for)?|look(?:ing)? for|locate)\b.{0,30}\bsaved\b|\bwhere did i save\b/i;
const homeWorkItemsPattern = /\b(?:show|list|what|which|see|open)\b.{0,50}\b(?:home operations?|operational|home|open|tracked)\s+work(?:\s+items?|\s+list)?\b|\bwhat work is due\b|\bwhich tasks? are snoozed\b|\bwhat is outstanding on my home\b|\bmy work items\b/i;
const inspectionFindingsPattern = /\b(?:show|review|list|what|open|unresolved)\b.{0,70}\binspection (?:findings?|issues?)\b|\bwhat did (?:the |my )?inspection find\b|\bwhat (?:problems?|issues?|needs? fixing)\b.{0,35}\b(?:inspection|inspector)\b|\b(?:list|show)\b.{0,20}\b(?:issues?|problems?|findings?)\b.{0,25}\b(?:home )?inspection\b/i;
// Checked before recallReviewPattern below (same order as inspection's update-before-review cascade):
// "confirm/dismiss/resolve/close" never appears in recallReviewPattern's own trigger verbs
// (show/review/list/open/unresolved/any/has/have/been), so there is no ambiguity to resolve here.
const recallMatchUpdatePattern = /\b(?:confirm|dismiss|resolve|close)\b.{0,80}\brecall(?:s|ed|ing)?\b|\brecall(?:s|ed|ing)?\b.{0,80}\b(?:confirm|dismiss|resolve|close)\b/i;
const recallReviewPattern = /\b(?:show|review|list|check|what|open|unresolved|any|has|have|been)\b.{0,60}\brecall(?:s|ed|ing)?\b|\brecall(?:s|ed|ing)?\b.{0,60}\b(?:show|review|list|open|unresolved|affect(?:ed|ing)? (?:me|us|this home))\b|\b(?:is|has|have)\b.{0,40}\b(?:my|this|our)\b.{0,40}\brecalled\b|\bunder (?:a |any )?recall\b/i;
const documentPromotionConfirmPattern = /\b(?:confirm|reject|promote|apply)\b.{0,80}\b(?:document|extraction|extracted|policy fact|inspection report)\b/i;
const documentPromotionReviewPattern = /(?:\bwhat did you (?:find|extract)\b.{0,40}\b(?:documents?|uploads?)\b|\b(?:anything|items?|what)\b.{0,40}\bextracted\b.{0,40}\b(?:documents?|files?|uploads?)\b.{0,30}\bconfirm\w*\b|\b(?:show|list|what)\b.{0,30}\b(?:items?|things?)?\s*(?:awaiting|needs?)\b.{0,25}\bconfirm(?:ation|ing)?\b.{0,30}\b(?:documents?|files?|uploads?)\b|\b(?:show|review|list|what)\b.{0,80}\b(?:document|documnt|extraction|extracted)\b.{0,50}\b(?:review|confirmation|pending|promotion|facts?)\b|\b(?:review|show|list)\b.{0,40}\bpending\b.{0,40}\b(?:document|documnt|extraction)\b)/i;
// Checked after documentPromotionConfirm/ReviewPattern above (both require
// extra review/confirmation/pending/promotion/facts wording this bare
// vault-lookup phrasing never carries) -- "show my documents" is the
// document vault itself, not a pending extraction-candidate queue.
const documentLookupPattern = /\b(?:show|list|see|find|what|which)\b.{0,40}\b(?:my |the |our )?documents?\b|\bdocuments? (?:do i have|on file|i have|are on file)\b|\bhow many documents\b|\bwhere(?:'s| is| are)\b.{0,25}\b(?:paperwork|deed|closing papers|manuals?)\b|\b(?:do i have|have i got|which|what)\b.{0,35}\b(?:deed|paperwork|manuals?|closing papers)\b.{0,30}\b(?:on file|saved|uploaded|stored|current|latest|version)\b|\b(?:manuals?|paperwork)\b.{0,12}\b(?:are|is)\s+on file\b|\b(?:list|show|see)\b.{0,20}\b(?:files|uploads)\b.{0,20}\b(?:i |we )?(?:uploaded|stored|saved|attached)\b/i;
const operationalWorkUpdatePattern = /\b(?:accept|defer|snooze|complete|finish|dismiss|verify|reopen)\b.{0,80}\b(?:operational work|work item|home work|tracked work|reported completion)\b|\b(?:operational work|work item|tracked work|reported completion)\b.{0,80}\b(?:accept|defer|snooze|complete|finish|dismiss|verify|reopen)\b/i;
const savingsOpportunitiesPattern = /\bany savings\b.{0,20}\b(?:missing|missed)\b|\boverspend(?:ing)?\b|\b(?:discounts?|benefits?)\b.{0,30}\b(?:can (?:i|we)|could (?:i|we)|available|qualify|eligible|get)\b|\b(?:homeowner|home|house)\s+(?:discounts?|benefits?)\b|\b(where|how|ways?|opportunities?)\b.{0,45}\b(save|saving|savings|lower|reduce)\b.{0,35}\b(money|costs?|bills?|expenses?|insurance|internet|utilities|energy|warranty)\b|\b(?:where|how) (?:can|could|do) (?:i|we) save\b|\b(?:saving|savings) opportunities\b|\blower (?:my |our )?(?:home |household )?(?:costs?|bills?|expenses?)\b|\bwhat savings\b.{0,35}\b(?:realized|received|saved)\b|\b(?:fastest|shortest|best) payback\b|\b(?:rebates?|incentives?|tax credits?)\b/i;
const ownershipCostsPattern = /\b(?:how much|what does|what is|what are|show|break down)\b.{0,45}\b(?:home|house|housing|property|ownership)\b.{0,45}\b(?:cost|costs|expense|expenses|outflow)\b|\b(?:how much|what)\s+(?:am|do)\s+(?:i|we)\b.{0,45}\b(?:pay(?:ing)?|spend(?:ing)?)\b.{0,45}\b(?:home|house|housing|property)\b|\b(?:monthly|annual|yearly|total|true|ownership|operating|cash)\s+(?:home |house |housing |property )?(?:cost|costs|expenses?|outflow)\b|\bcost of (?:owning|ownership)\b|\b(?:largest|biggest|highest|most expensive)\b.{0,35}\b(?:home |ownership )?(?:cost|expense|category)\b|\bwhich (?:cost |expense )?categor(?:y|ies)\b.{0,35}\b(?:most|highest|largest)\b/i;
// FRD v1.467: asking for the expenses a homeowner recorded, or to record one, is answered inside Ownership Costs, where the list, Add, Change and Delete live.
const ownershipExpensesPattern = /\b(?:show|list|see|view|open)\b.{0,25}\b(?:my|our|the|recent|recorded)\s+(?:recent\s+|recorded\s+)?expenses\b|\bmy\s+(?:recent\s+|recorded\s+)?expenses\b|\b(?:add|record|log|enter)\s+(?:an?|my|another)\s+(?:new\s+)?expense\b/i;
const inventoryLookupPattern = /\bwhere (?:is|are) my\b.{0,40}\b(?:located|installed|kept|stored)\b|\b(?:what|which) room (?:is|are) my\b|\badd\s+(?:or|\/)\s+update\s+missing\s+details\b|\b(?:what do you know about|tell me about|show|find|list|which|do i have)\b.{0,65}\b(?:inventory|appliances?|systems?|equipment|hvac|furnace|air conditioner|heat pump|boiler|refrigerator|fridge|water heater|roof|washer|dryer|dishwasher)\b|\b(?:inventory|appliance|system|equipment)\s+(?:record|records|details|items|list)\b|\b(?:incomplete|missing)\b.{0,35}\b(?:inventory|appliance|system)\s+(?:record|records|details|information)\b|\b(?:my|the|this)\s+(?:hvac|furnace|air conditioner|heat pump|boiler|refrigerator|fridge|water heater|roof|washer|dryer|dishwasher)\b.{0,45}\b(?:history|record|details|information|know)\b|\b(?:systems?|equipment|appliances?)\b.{0,45}\b(?:end of life|expiry|expire|incomplete)\b/i;
const propertySummaryPattern = /\b(?:show|view|see)\s+(?:me\s+)?(?:this|my|our|the)\s+home(?:['’]s)?\s+records?\s*[.?!]?$|\b(?:summarize|summary of|overview of|what do you know about|tell me about|show me)\b.{0,60}\b(?:my|this|the)?\s*(?:home|house|property|home record|living home record)\b|\bbrowse\b.{0,24}\b(?:my|this|the|our)?\s*(?:home|house|property)\s+record\b|\b(?:show|view|browse|review|open)\b.{0,24}\b(?:complete|full|entire|whole)\b.{0,24}\b(?:home|house|property)\s+record\b|\b(?:home|property|living home)\s+(?:record )?(?:summary|overview|profile)\b|\bhow complete\b.{0,45}\b(?:home record|property profile|home profile|living home record)\b/i;
// Exact server-authored Property Summary row commands remain narrowly
// routable if an older/stale client drops the action's launchContext.
// The area handler still verifies the exact command, access and confirmation.
// A room collection is a focused Property Summary answer. Keep this exact
// conversational phrase deterministic so the receipt's declared suggestion
// cannot fall through semantic routing and be replaced by a clarification.
// Rooms a homeowner names in a question ("the kitchen", "my master bed room"). Used to scope item and colour questions to a room.
const ROOM_NAME = '(?:(?:master|primary|main|guest|spare|kids?)\\s+)?(?:bed\\s?rooms?|bath\\s?rooms?|kitchen|living\\s+room|dining\\s+room|laundry(?:\\s+room)?|garage|basement|attic|(?:home\\s+)?office|den|nursery|study|cellar|loft|workshop|shed|play\\s?room|media\\s+room|game\\s+room|bonus\\s+room|utility\\s+room|family\\s+room|guest\\s+room|kids?\\s+room|hallway|pantry|mudroom|sunroom|closet|patio|porch)';
// One shared definition with the Property Summary handler (support/roomSummaryIntent.ts), so routing and answering cannot diverge.
const roomSummaryPattern = ROOM_SUMMARY_PATTERN;
const PROPERTY_COMPLETENESS_PATTERNS = [
  /\b(?:pending|missing|incomplete|unfilled|outstanding|remaining)\b.{0,50}\b(?:details|information|info|facts|fields|records?)\b.{0,60}\b(?:home|house|property|profile|record)\b/i,
  /\b(?:details|information|info|facts|fields|records?)\b.{0,45}\b(?:missing|incomplete|unfilled|outstanding|remaining|need(?:s|ed)? (?:to be )?(?:added|filled|completed|verified))\b.{0,60}\b(?:home|house|property|profile|record)\b/i,
  /\b(?:what|which|anything|are there any|do i have)\b.{0,45}\b(?:need to|needs to|should i|still need to)\s+(?:add|fill(?: in| out)?|complete|verify|update)\b.{0,65}\b(?:home|house|property|profile|record)\b/i,
  /\b(?:is|are)\b.{0,25}\b(?:home|house|property)(?:\s+(?:record|profile|details|information))?\b.{0,30}\b(?:complete|incomplete|missing details|missing information)\b/i,
  /\b(?:is|are)\b.{0,20}\b(?:all )?(?:details|information|info|facts|fields)\b.{0,20}\bcomplete\b.{0,45}\b(?:home|house|property|profile|record)\b/i,
  /\b(?:home|house|property)(?:\s+(?:record|profile))?\b.{0,45}\b(?:missing|pending|incomplete|unfilled|outstanding|remaining)\b.{0,30}\b(?:details|information|info|facts|fields)\b/i,
  /\b(?:home|house|property)(?:\s+(?:record|profile))?\s+(?:details|information|info|facts|fields)\b.{0,40}\b(?:left|missing|pending|need(?:s)? (?:to be )?(?:added|filled|completed|verified))\b/i,
  /\bhow complete\b.{0,45}\b(?:home record|property profile|home profile|living home record)\b/i,
] as const;

export function isPropertyCompletenessRequest(message: string): boolean {
  return PROPERTY_COMPLETENESS_PATTERNS.some((pattern) => pattern.test(message));
}
// "What is the single most important thing I need to be concerned of", "what are the main things to worry about for the next few days": a request for the
// home's priorities, which Home Actions ranks. Only when no other subject is named (an insurance, tax, item, plant or weather question has its own answer).
const homeConcernsPattern = /\b(?:what|which)\b.{0,50}\b(?:concerned|worried|worry|watch out|look out|pay attention)\b|\b(?:most important|biggest|top|main|key)\b.{0,20}\b(?:things?|concerns?|priorit(?:y|ies)|issues?)\b.{0,50}\b(?:concerned|worry|worried|my (?:home|house|property)|to do|to fix|to handle|to tackle|to focus)\b/i;
const homeConcernsOtherSubjectPattern = /\b(?:insurance|coverage|polic(?:y|ies)|tax(?:es)?|mortgage|loan|refinanc\w*|warrant\w*|contractor|quotes?|bids?|permits?|closing|buyer|seller|sell|rent|invest\w*|value|cost|costs|price|appliances?|inventory|items?|plants?|garden|weather|rain|storm|snow|winter|summer|spring|autumn|neighbor\w*|roof|furnace|hvac|heater|dishwasher|washer|dryer|refrigerator|fridge|oven|microwave)\b/i;
const homeActionsPattern = /\b(?:what should i do next|what should i prioritize first|what should i do before closing|what (?:else )?needs (?:my |our )?(?:attention|attension)|next best action|highest priority|top priorit(?:y|ies)|home actions?|(?:my|our|the)\s+(?:home\s+)?action\s+list|what\s+(?:should|do|can)\s+(?:i|we)\s+(?:tackle|focus on|handle|prioritize)\s+(?:this|next)\s+(?:week|weekend|month)|what can wait|what (?:should i|i should) plan|anything urgent|urgent home action|where should i start|top (?:three|3) things i should spend money on this year)\b/i;
// Phase 3 §24.5: a natural observation question about a registered property
// component reads normalized derived intelligence. Detail/history/inventory
// verbs remain owned by INVENTORY_LOOKUP below.
const homeNoticedPattern = /\bwhat\s+(?:has|have|did)\s+(?:the system|the app|cozy|you|ask)\s+(?:noticed?|spotted|spot|found|find|flagged|flag|picked up|seen|see)\b/i;
const scopedEnvelopeObservationPattern = /\b(?:what do you know about|what intelligence (?:do you have|is available) (?:about|for)|show (?:derived|registered) intelligence (?:about|for))\b.{0,45}\b(?:my |the )?(?:roof|roofing|foundation|exterior|interior|site|lot|grounds)\b/i;
// ASK_COZY_INLINE_WORKSPACE_FRD Phase 1 cross-cutting, capability-card audit
// (Appendix D), second reference journey. Deliberately checked ahead of
// scopedEnvelopeObservationPattern below (this is more specific: an explicit
// "home event radar"/"radar feed" phrasing, or a monitored-events-near-me
// question) so a genuine radar-feed request doesn't fall through to the
// broader cross-domain envelope reader.
const homeEventRadarFeedPattern = /\b(?:home event radar|radar feed|radar matches?|monitored (?:home )?events?)\b|\bwhat(?:'s| is)\s+(?:happening|going on)\s+(?:near|around)\s+(?:my|this|our)\s+(?:home|property|house)\b|\b(?:severe weather|storm|weather alerts?)\s+(?:near|around)\s+(?:my|this|our)\s+(?:home|property|house)\b/i;
// Ask Intelligence FRD Phase 9A ("What changed?", §16). Deliberately excludes
// any message mentioning "decision" (checked at the call site) -- a phrase
// like "what changed about this decision" is a Decision Thread continuity
// question, not a property-wide change digest, but has no HVAC-family
// keyword for hvacDecisionContinuePattern to key off; routing it into this
// generic operation would be a worse answer than today's existing fallback,
// so it's left alone for a future phase with real conversational context.
const homeChangeSummaryPattern = /\bwhat(?:'s| is|s)?\s+changed\b|\bwhat(?:'s| is|s)?\s+new\b(?!\s+(?:for|about)\b)|\banything\s+(?:new|changed|change)\b|\bany\s+(?:recent\s+)?(?:changes|updates)\b|\brecent(?:ly)?\s+(?:changes|updates)\b|\bsummari[sz]e updates?\b.{0,30}\b(?:last|past)\s+\d+\s+days?\b|\bwhat happened\s+(?:recently|lately)\b|\bwhat'?s different\b/i;
// Appliances and systems a repair-or-replace question can be about. HVAC systems are included on purpose: REPLACEMENT_GUIDANCE hands an
// HVAC item to the HVAC decision itself, so the natural wording reaches the same place for every item.
const REPLACEABLE_NON_HVAC_ITEM = '(?:microwave|oven|stove|cooktop|refrigerator|fridge|freezer|dishwasher|washer|washing machine|dryer|water heater|garbage disposal|roof|garage door|sump pump|dehumidifier)';
// Also health-check and longevity wording about a named item ("how is my water heater doing", "will it be good for the next few years", "how many more years does my
// fridge have"): the repair-or-replace verdict answers them. The item itself must still be named (see itemKeepOrReplacePattern).
const KEEP_OR_REPLACE_INTENT = '(?:repair\\w*\\b.{0,40}\\b(?:vs\\.?|versus|or|against)\\b.{0,40}\\breplac\\w*|replac\\w*\\b.{0,40}\\b(?:vs\\.?|versus|against)\\b.{0,40}\\brepair\\w*|(?:keep|continue to|continue) (?:use|using)|still (?:good|ok|okay|fine|work(?:s|ing)?)|good enough|worth (?:repair\\w*|fix\\w*|replac\\w*)|(?:need|have|time|ready) (?:to |for )?(?:a |an )?(?:new|replac\\w*|buy|get)|(?:buy|get) (?:a |an )?(?:new|replacement)|replace it|how (?:much )?longer\\b.{0,30}\\blast|end of (?:its |their )?life|how(?:.s| is| are)\\s+(?:my|our|the)\\s+[a-z ]{2,30}?\\s*(?:doing|holding up|looking)|(?:will|would|is)\\s+(?:it|my [a-z ]{2,25}|the [a-z ]{2,25})\\s+(?:be good|last|going to last|hold up)\\b|how many (?:more )?years\\b.{0,40}\\b(?:left|remaining|does|will|should|have)\\b|remaining (?:life|lifespan)|how long\\b.{0,30}\\b(?:until|before)\\b.{0,25}\\b(?:fail|break|die|need|replac\\w*))';
const itemKeepOrReplacePattern = new RegExp(`^(?=.*\\b(?:${REPLACEABLE_NON_HVAC_ITEM}|furnace|hvac|heat pump|air conditioner|ac|a\\/?c unit)\\b)(?=.*\\b${KEEP_OR_REPLACE_INTENT}\\b)`, 'i');
const nonHvacItemPattern = new RegExp(`\\b${REPLACEABLE_NON_HVAC_ITEM}\\b`, 'i');
/** True when the message names an appliance or system that is not HVAC and names no HVAC system, so no HVAC decision operation can be about it. */
export function messageNamesOnlyNonHvacItem(message: string): boolean {
  return nonHvacItemPattern.test(message) && !hvacNamedPattern.test(message);
}
// Questions about the home's own recorded facts ("how many bedrooms do I have", "what is the square footage", "what year was it built"). The
// Property Summary reads exactly these fields; before this the words matched nothing and the question fell to the generic fallback.
const propertyFactQuestionPattern = /\bhow many\s+(?:bed\s?rooms?|bath\s?rooms?|stor(?:y|ies)|floors|levels)\b|\bnumber of\s+(?:bed\s?rooms?|bath\s?rooms?|rooms|stor(?:y|ies)|floors)\b|\b(?:square\s+(?:foot|feet|footage)|sq\.?\s?ft\.?|sqft)\b|\b(?:what|which)\s+year\b.{0,30}\b(?:built|constructed)\b|\bwhen was\b.{0,25}\b(?:home|house|property)\b.{0,15}\bbuilt\b|\bhow old is (?:my |the |this |our )?(?:home|house|property)\b|\byear built\b|\b(?:lot|home|house|property)\s+size\b/i;
const propertyFactOtherIntentPattern = /\b(?:price|cost|per|value|worth|tax(?:es)?|change|update|set|edit|correct|fix|add|remove)\b/i;
// Items kept in a room ("everything in my kitchen", "how many items are in my master bedroom", "the item details in each room"). The inventory
// answer already matches a room by name; this routes the question to it.
// BICC recall (INVENTORY_LOOKUP): the questions the inventory answer already handles but its first rules did not recognise. Each names the Living Home Record
// explicitly or names a recordable household item, so "do I have a warranty / a mortgage / a leak" is never read as an inventory question.
const INVENTORY_ITEM_NOUNS = '(?:refrigerator|fridge|freezer|water heater|washer|washing machine|dryer|dishwasher|microwave|oven|stove|cooktop|garbage disposal|sump pump|dehumidifier|humidifier|generator|thermostat|smoke (?:detector|alarm)|co (?:detector|alarm)|carbon monoxide (?:detector|alarm)|water softener|air purifier|ceiling fan|garage door opener|sprinkler system|hvac|furnace|boiler|heat pump|air conditioner|a\\/c|ac unit)';
const inventoryPresencePattern = new RegExp(`^\\s*(?:do|does) (?:i|we) (?:have|own)\\s+(?:a|an|any|the)\\s+${INVENTORY_ITEM_NOUNS}\\b(?:\\s+(?:in|on|at)\\s+(?:my|our|the)\\s+[a-z ]{3,25})?\\s*\\??\\s*$|^\\s*(?:is|are) there\\s+(?:a|an|any)\\s+${INVENTORY_ITEM_NOUNS}s?\\b.{0,25}\\b(?:in (?:my|our|the) (?:inventory|home record|records?)|recorded|on record)\\s*\\??\\s*$`, 'i');
const inventoryListAllPattern = /^\s*(?:(?:show|list|see|give) (?:me )?(?:all|every)\b.{0,25}\b(?:items?|things|stuff)\b.{0,30}\b(?:recorded|logged|added|in (?:my|our) (?:inventory|home record))|how many\b.{0,20}\b(?:items?|appliances?|things)\b.{0,25}\b(?:in (?:my|our|the) (?:inventory|home record)|(?:are |do (?:i|we) have )?recorded|do (?:i|we) have (?:recorded|in (?:my|our) inventory)))\b[^.]{0,20}$/i;
const inventoryItemRecordPattern = new RegExp(`^\\s*(?:what(?:'s| is)|show me|give me|pull up)\\s+(?:the\\s+)?(?:full|complete|whole)\\s+(?:record|details|information|history|profile)\\s+(?:for|of|on)\\s+(?:my|our|the)\\s+${INVENTORY_ITEM_NOUNS}\\s*\\??\\s*$`, 'i');
// An attribute question about the recorded items (age, condition, install or purchase year, cost, oldest): the question must be about items, appliances, systems or equipment.
const inventoryAttributeQuestionPattern = /\b(?:items?|appliances?|systems?|equipment|things|everything|stuff|what(?:'s| is) my oldest|oldest (?:item|appliance|system))\b/i;
// Electrical and plumbing are recorded inventory categories the answer can filter by.
const inventoryTradeCategoryPattern = /^\s*(?:show|list|what|which)\b.{0,25}\b(?:electrical|plumbing)\s+(?:items?|fixtures?|equipment|systems?|things)\b.{0,35}\b(?:recorded|in (?:my|our) (?:inventory|home record)|do (?:i|we) have|(?:i|we) (?:have|recorded|added))\b[^.]{0,12}$/i;
const inventoryNeedsDetailsPattern = /^\s*(?:what|which)\s+(?:items?|appliances?|systems?|equipment)\b.{0,25}\b(?:still\s+)?(?:need|needs|lack|are missing)\b.{0,15}\b(?:to add\s+)?(?:more\s+)?(?:details?|information|info)\b.{0,15}$/i;
const roomContentsPattern = new RegExp(`\\b(?:items?|appliances?|things|stuff|equipment|inventory|everything|anything)\\b.{0,25}\\b(?:in|inside|from)\\b.{0,15}\\b${ROOM_NAME}\\b|\\bwhat(?:'s| is| do (?:i|we) have)\\s+in\\s+(?:my |our |the |this )?${ROOM_NAME}\\b`, 'i');
const roomItemWordsPattern = /\b(?:items?|appliances?|stuff|things|equipment|inventory|what(?:'s| is) in)\b/i;
const roomContentsOtherIntentPattern = /\b(?:add|create|put|move|rename|delete|remove|change|update|edit|correct|fix|set|tasks?|maintenance|chores?|due|overdue|warrant\w*|claims?|plants?|paint|colou?rs?|expenses?|cost)\b/i;
// A recorded appliance's own details ("the model number of my dishwasher", "when did I buy my fridge", "how old is my water heater"). The inventory
// answer resolves the item by name and shows its recorded brand, model and purchase date.
const ITEM_ATTRIBUTE_ITEM = `(?:${REPLACEABLE_NON_HVAC_ITEM.slice(3, -1)}|furnace|hvac|heat pump|air conditioner|thermostat)`;
const ITEM_ATTRIBUTE_WORD = '(?:condition|model(?:\\s+(?:number|no\\.?|name))?|serial(?:\\s+(?:number|no\\.?))?|brand|make|manufacturer|purchase\\s+date|install(?:ation)?\\s+date)';
const itemAttributePattern = new RegExp(`\\b${ITEM_ATTRIBUTE_WORD}\\b.{0,30}\\b(?:of|for|on)\\b.{0,15}\\b${ITEM_ATTRIBUTE_ITEM}\\b|\\b(?:my|our|the)\\s+${ITEM_ATTRIBUTE_ITEM}'?s?\\s+${ITEM_ATTRIBUTE_WORD}\\b|\\bwhen did (?:i|we) (?:buy|purchase|get|install)\\b.{0,25}\\b${ITEM_ATTRIBUTE_ITEM}\\b|\\bwhat\\s+(?:brand|make|model)\\b.{0,20}\\b${ITEM_ATTRIBUTE_ITEM}\\b|\\bhow old is (?:my |our |the |this )?${ITEM_ATTRIBUTE_ITEM}\\b|\\bage of (?:my |our |the |this )?${ITEM_ATTRIBUTE_ITEM}\\b`, 'i');
// The history of one named appliance or system ("show me the history of my washing machine repairs", "service history for my furnace", "has my dishwasher ever
// been repaired"): the inventory answer lists that item's recorded events. Ahead of the broad maintenance word, which would send "service history" to the task list.
const itemHistoryPattern = new RegExp(`\\b(?:history|timeline|log)\\b.{0,15}\\b(?:of|for|on)\\b.{0,15}\\b(?:my|our|the)\\b.{0,25}\\b${ITEM_ATTRIBUTE_ITEM}\\b|\\b(?:repair|service|maintenance)\\s+(?:history|log)\\b.{0,25}\\b(?:my|our|the)\\b.{0,15}\\b${ITEM_ATTRIBUTE_ITEM}\\b|\\bwhat\\s+(?:repairs?|work|service)\\b.{0,30}\\b(?:has|have|did)\\b.{0,30}\\b${ITEM_ATTRIBUTE_ITEM}\\b|\\bwhen\\s+(?:was|did)\\b.{0,25}\\b${ITEM_ATTRIBUTE_ITEM}\\b.{0,20}\\b(?:last )?(?:repaired|serviced|fixed|replaced)\\b|\\b(?:has|have)\\b.{0,15}\\b${ITEM_ATTRIBUTE_ITEM}\\b.{0,25}\\b(?:ever )?(?:been )?(?:repaired|serviced|fixed)\\b`, 'i');
// What a new or replacement item costs, with no date or saving goal ("how much does a new roof cost"): the repair-or-replace answer carries the planning
// estimate for the recorded item. With a date or a saving goal the item funding goal takes it first.
const itemReplacementCostPattern = new RegExp(`\\b(?:new|replacement)\\s+${ITEM_ATTRIBUTE_ITEM}\\b.{0,20}\\b(?:cost|price)\\b|\\b(?:cost|price)\\b.{0,20}\\b(?:new|replacement)\\s+${ITEM_ATTRIBUTE_ITEM}\\b|\\b(?:cost|price) (?:to|of) replac\\w*\\b.{0,20}\\b${ITEM_ATTRIBUTE_ITEM}\\b|\\bhow much\\b.{0,30}\\b(?:to|for) replac\\w*\\b.{0,20}\\b${ITEM_ATTRIBUTE_ITEM}\\b`, 'i');
const itemAttributeWriteIntentPattern = /\b(?:change|update|edit|correct|fix|set|add|record|enter|rename)\b/i;
// Browser run 2026-12-13: "replacing my furnace" dead-ended while "replace my furnace" worked. Only a message that is just the -ing form (optionally "thinking
// about …") counts; "what I said about replacing the furnace" and "replacing my home loan" keep their own routes.
const replacingItemPattern = /^\s*(?:(?:i'?m|we'?re|i am|we are)\s+)?(?:(?:thinking about|considering|planning on|looking at|looking into)\s+)?replacing (?:my|the|our) (?!.*\b(?:loan|mortgage|rate|policy|insurance|agent|contractor|lender)\b)[a-z][a-z /-]{1,40}?\s*[?.!]*\s*$/i;
const replacementPattern = /\b(when should i (?:replace|upgrade)|replace (?:my|the)|repair (?:it |now |first )?or replace|how (?:old|long).*(?:refrigerator|fridge)|(?:refrigerator|fridge).*(?:replace|replacement|lifespan|life expectancy))\b/i;
// Ask Intelligence FRD Phase 8A: HVAC-specific repair/replace decision
// routing must win over the generic replacementPattern above for HVAC
// systems (the FRD's certified first vertical slice), while every other
// item (fridge, water heater, etc.) keeps routing to REPLACEMENT_GUIDANCE
// unchanged -- these four patterns are checked before replacementPattern in
// the cascade below and all require an HVAC-family keyword.
const hvacKeyword = '(?:hvac|furnace|(?<!(?:water|space) )heater|heating unit|air conditioner|a\\/?c unit|heat pump|central air|heating system|cooling system)';
const hvacNamedPattern = new RegExp(`\\b${hvacKeyword}\\b`, 'i');
const hvacDecisionContinuePattern = new RegExp(`\\b(?:status of|resume|continue|check on|where (?:are we|do things stand)|update on)\\b.{0,60}\\b${hvacKeyword}\\b.{0,40}\\bdecision\\b|\\bdecision\\b.{0,40}\\b(?:status|update|progress)\\b.{0,60}\\b${hvacKeyword}\\b`, 'i');
const hvacDecisionScenarioPattern = new RegExp(`\\bcompare\\b.{0,25}\\b(?:${hvacKeyword}|ac)\\b.{0,15}\\bquotes?\\b|\\b(?:${hvacKeyword}|ac)\\b.{0,15}\\bquotes?\\b.{0,20}\\bcompare\\b|\\b(?:new |another )?quote\\b.{0,80}\\b${hvacKeyword}\\b.{0,60}\\b(?:decision|repair or replace|compare|change)\\b|\\b${hvacKeyword}\\b.{0,60}\\bquote\\b.{0,60}\\b(?:decision|compare|scenario)\\b|\\bwhat if\\b.{0,25}\\b(?:${hvacKeyword}|ac)\\b.{0,25}\\b(?:quote|instead)\\b|\\b(?:test|try)\\b.{0,25}\\b(?:${hvacKeyword}|ac)\\b.{0,25}\\b(?:scenario|option)\\b`, 'i');
const hvacDecisionAbandonPattern = new RegExp(`\\b(?:abandon|cancel|stop tracking|drop)\\b.{0,60}\\b${hvacKeyword}\\b.{0,40}\\bdecision\\b`, 'i');
// Ask Intelligence FRD Phase 8B: an explicit save/remember verb combined
// with a substantive preference mention (sell timeframe or repair/replace
// approach) -- the FRD requires this never be silently inferred, so routing
// alone is not the confirmation; decisionPreferenceService.ts's parsers are
// the strict, save-verb-gated source of truth for what actually gets saved.
const hvacPreferenceSaveVerbPattern = /\b(?:save|remember|keep track of|note that|record that)\b/i;
const hvacPreferenceSaveSubjectPattern = /\b(?:sell|selling|plan(?:s|ning)?\s+to\s+sell)\b.{0,40}\b(?:month|year)s?\b|\bminimi[sz]e (?:the )?(?:upfront|long[- ]term) cost\b|\bmaximi[sz]e reliability\b/i;
// Browser run 2026-12-13: "remember that i prefer a heat pump", "note that i want a quiet furnace", "store my hvac priorities" and "set my hvac decision
// preference" dead-ended or reached FORGET. Stating or storing an HVAC preference is a save command; the handler says which preferences it can keep.
const hvacPreferenceStatementPattern = new RegExp(`\\b(?:(?:save|remember|note|store|record|set|keep)\\b.{0,30}\\b(?:that\\s+)?(?:i|we)\\s+(?:prefer|want|care|value|like|plan)|i\\s+care\\s+most\\s+about|(?:save|store|set|record|update)\\s+(?:my|our)\\s+(?:${hvacKeyword}\\s+)?(?:decision\\s+)?(?:preferences?|priorit(?:y|ies)))\\b.{0,60}`, 'i');
const hvacPreferenceSubjectPattern = new RegExp(`\\b${hvacKeyword}\\b|\\bhvac (?:decision )?(?:preferences?|priorit(?:y|ies))\\b`, 'i');
const hvacPreferenceForgetPattern = /\b(?:forget|stop using|remove|revoke)\b.{0,60}\b(?:ownership horizon|sell(?:ing)? (?:plan|timeline)|repair[- ]replace approach|repair or replace preference|hvac (?:preference|plan))\b/i;
const hvacDecisionStartPattern = new RegExp(`\\b(?:repair or replace|should i replace|should i repair|fix or replace|worth repairing|worth fixing|worth replacing|start an? hvac decision|help me decide on a new ${hvacKeyword})\\b.{0,60}\\b${hvacKeyword}\\b|\\b(?:${hvacKeyword}|ac)\\b.{0,60}\\b(?:repair or replace|repair vs\\.? replace|fix or replace|worth repairing|worth fixing|worth replacing|do i replace it|is dying)\\b|\\bstart an? hvac decision\\b|\\bhelp me decide on a new ${hvacKeyword}\\b`, 'i');
// Phase 3 / PR 12b: an Ask engagement with an already-delivered HVAC
// repair-or-replace Home Action -- "help me decide / walk me through" it, or a
// "why is this the recommendation" question, or an explicit reference to a
// flagged/surfaced HVAC action. Checked before hvacDecisionContinuePattern and
// hvacDecisionStartPattern. Deliberately narrower than hvacDecisionStartPattern:
// a bare forward-looking "should I repair or replace my furnace?" has no
// engagement verb / surfaced-action reference and still falls through to
// HVAC_DECISION_START.
const hvacSpecialistEngagePattern = new RegExp(
  `\\b(?:help me decide|walk me through|talk me through|coach me through|guide me through)\\b`
    + `.{0,80}(?:\\b${hvacKeyword}\\b|\\brepair[- ]or[- ]replace\\b|\\brepair or replace\\b)`
    + `.{0,80}\\b(?:action|recommendation|item|decision|flagged|surfaced|home actions?)\\b`
  + `|\\b(?:flagged|recommended|surfaced|raised)\\b.{0,80}\\b${hvacKeyword}\\b`
  + `|\\b${hvacKeyword}\\b.{0,60}\\b(?:action|recommendation|item)\\b.{0,40}\\byou (?:flagged|surfaced|raised|recommended)\\b`
  + `|\\bwhy (?:is|should|would|does)\\b.{0,60}\\b(?:replac\\w+|repair\\w+)\\b.{0,60}\\b${hvacKeyword}\\b.{0,40}\\b(?:recommend\\w+|better|the option|the verdict)\\b`
  + `|\\bwhy (?:is|should|would|does)\\b.{0,40}\\b${hvacKeyword}\\b.{0,60}\\brecommend\\w+\\b`
  + `|\\bwhy (?:are|did|do|would) you\\b.{0,40}\\b(?:recommend\\w+|suggest\\w+)\\b.{0,40}\\b(?:repair\\w+|replac\\w+)\\b`,
  'i',
);
// Ask Intelligence FRD Phase 10A (§19.2's homeowner-report source, §25
// "Phase 10A"). Past-tense completion/start language, distinct from
// hvacDecisionStartPattern's forward-looking "should I replace" phrasing
// above and from maintenanceCompletePattern's generic task/gutter/filter
// keyword list below, which has no HVAC-specific keyword to collide with.
const hvacDecisionOutcomeReportPattern = new RegExp(`\\b(?:i|we)(?:'ve| have)?\\s+(?:already\\s+|ended up\\s+)?(?:installing|installed|replaced|repaired|fixed|completed|finished|started)\\b.{0,60}\\b${hvacKeyword}\\b|\\b${hvacKeyword}\\b.{0,60}\\b(?:is|was|has been)\\s+(?:installed|replaced|repaired|fixed|completed|finished|done)\\b`, 'i');
const hvacDecisionOutcomeViewPattern = new RegExp(`\\b(?:outcome|result|what happened|how did it (?:turn out|go)|did (?:i|we|it) (?:actually )?(?:replace|repair|fix))\\b.{0,60}\\b${hvacKeyword}\\b|\\b${hvacKeyword}\\b.{0,60}\\b(?:outcome|result)\\b`, 'i');
const hvacDecisionOutcomeUnlinkPattern = new RegExp(
  `\\b(?:that'?s (?:not right|wrong|incorrect)|undo (?:that|the) (?:outcome|report)|remove (?:that|the) outcome|dispute (?:that|the) outcome)\\b.{0,60}\\b${hvacKeyword}\\b`
  + `|\\b${hvacKeyword}\\b.{0,60}\\b(?:outcome|report)\\b.{0,40}\\b(?:wrong|incorrect|undo|remove|dispute)\\b`
  + `|\\boutcome\\b.{0,40}\\b(?:is\\s+)?(?:wrong|incorrect)\\b.{0,60}\\b${hvacKeyword}\\b`
  + `|\\b(?:take back|retract|unlink)\\b.{0,50}\\b(?:outcome|result|report|record|logged)\\b.{0,60}\\b${hvacKeyword}\\b`,
  'i',
);
const refinanceAnalysisPattern = /\b(is (?:it |now )?(?:a )?good (?:time|option).*refinanc(?:e|ing)|should i refinanc(?:e|ing)|(?:can|could) (?:i|we) afford to refinanc(?:e|ing)|(?:would|will|could|does) refinanc(?:e|ing).{0,35}save|what (?:would|could|will|can) (?:i|we) save.{0,25}refinanc(?:e|ing)|(?:can|could) (?:i|we) get (?:a )?better (?:mortgage|interest) rate|is refinanc(?:ing|e) (?:now )?(?:worth|good|right)|ideal (?:interest )?rate.*refinanc(?:e|ing)|what rate.*refinanc(?:e|ing)|refinanc(?:e|ing).*(?:worth it|make sense|good option))\b/i;
const refinanceMonitorPattern = /\bmonitor\b.{0,15}\b(?:interest|mortgage) rates?\b|\bmonitor\b.{0,15}\brefinanc(?:e|ing)\b.{0,15}\brates?\b|\b(?:notify|alert|let me know|monitor|tell me).*(?:mortgage |refinanc(?:e|ing) )?rates?.*(?:below|under|drop|reach)|\brates?.*(?:below|under|drop|reach).*(?:notify|alert|let me know|monitor|tell me)\b/i;
// Ownership break-even: when appreciation catches up with cumulative ownership costs. Break-even in another sense
// (a refinance, a solar or energy upgrade, a renovation or a replacement) belongs to those tools, not this one.
// Reviewed local changes around the home (planning, development, zoning, infrastructure, land use, flood maps,
// schools). Weather and hazard events near the home stay with the Home Event Radar ("what is happening near my home"),
// and changes inside the home stay with the home change summary.
const neighborhoodChangePlace = String.raw`(?:my|our|this|the)\s+(?:home|house|property|place|street|block|neighbou?rhood|address)`;
const neighborhoodChangePattern = new RegExp([
  String.raw`\baround your home\b`,
  String.raw`\b(?:construction|development|developments|zoning|rezoning|land use|road ?work|infrastructure|planning (?:application|case)s?|building permits?|permits? (?:filed|issued|applied for)|school (?:zone|boundar(?:y|ies))|flood (?:map|zone) changes?)\b.{0,40}\b(?:near|around|by|close to|next to)\b.{0,15}\b` + neighborhoodChangePlace + String.raw`\b`,
  String.raw`\b(?:what(?:'s| is)|anything)\s+changing\s+(?:around|near)\s+` + neighborhoodChangePlace + String.raw`\b`,
  String.raw`\bchanges?\s+(?:around|near)\s+` + neighborhoodChangePlace + String.raw`\b`,
  String.raw`\bchanges?\s+in\s+(?:my|our|this|the)\s+(?:neighbou?rhood|area|street|block)\b`,
  // "Are there any development activities happening in my neighborhood" (review screenshots, 2026-11-07): the same question without "near/around".
  String.raw`\b(?:any|are there any|is there any)\b.{0,15}\b(?:construction|development|developments|building|zoning)\b.{0,40}\b(?:in|within|around|near)\b.{0,10}\b` + neighborhoodChangePlace + String.raw`\b`,
  String.raw`\b(?:construction|development|developments)\s+(?:activit(?:y|ies)|projects?|work)\b.{0,30}\b(?:happening|going on|planned|underway|in progress)\b.{0,25}\b(?:nearby|around here|in the area|in my area|in town|on my street)\b`,
  String.raw`\banything being built\b.{0,20}\b(?:near|around|by)\b`,
  String.raw`\bzoning changes?\b.{0,20}\b(?:around|near)\b`,
  String.raw`\bwhat development is planned\b.{0,25}\b(?:neighbou?r\s?hood|area)\b`,
  String.raw`\bnew construction nearby\b`,
  String.raw`\bneighbou?r\s?hood changes?\b`,
].join('|'), 'i');
// A home's past hazard exposure and long-term hazard context (Home Risk Replay). Current weather near the home stays
// with the Home Event Radar; reporting damage or filing a claim stays with incidents and claims.
// The condition of the home's recorded items (Status Board). Maintenance due, what to do next, replacement decisions
// and coverage stay with their own operations.
// Suggested household habits (Home Habit Coach). Maintenance tasks due and what to do next stay with their own
// operations.
// Appliance Oracle's calculated failure risk by appliance age. When to replace one item is REPLACEMENT_GUIDANCE; which
// model to buy stays on the page (Gemini recommendations).
const applianceFailureRiskPattern = /\bappliance oracle\b|\b(?:appliance|system) (?:failure|breakdown) (?:risks?|forecast|predictions?)\b|\bfailure risk\b.{0,30}\b(?:appliances?|systems?|items?)\b|\b(?:how old (?:are|is)|what (?:are )?the ages? of|show (?:me )?the ages? of) (?:my|our|the) (?:appliances?|systems?)\b|\b(?:appliances?|systems?)\b.{0,40}\b(?:likely|about|going|expected) to (?:fail|break(?: down)?|die|wear out)\b|\bwhich (?:of (?:my|our) )?(?:items?|appliances?|systems?)\b.{0,40}\b(?:fail|break down|break)\b.{0,20}\b(?:next|first|soon)\b|\boldest (?:appliances?|systems?|items?)\b.{0,30}\b(?:break|fail|wear out)\b|\bwhat (?:appliances?|systems?|items?) are at risk\b|\b(?:appliances?|systems?)\b.{0,40}\bpast (?:their|its) (?:expected )?(?:life|lifespan)\b|\b(?:appliances?|systems?)\b.{0,40}\b(?:closest|nearest) to (?:failing|failure|breaking(?: down)?)\b|\b(?:most )?(?:risky|riskiest|at[- ]risk)\b.{0,30}\b(?:items?|appliances?|systems?|equipment)\b|\b(?:items?|appliances?|systems?|equipment)\b.{0,30}\b(?:most at risk|at risk of (?:failing|breaking)|riskiest)\b|\b(?:high|critical)\s+(?:failure\s+)?risk\b.{0,60}\b(?:appliances?|systems?)\b|\b(?:appliances?|systems?)\b.{0,100}\b(?:high|critical)\s+(?:failure\s+)?risk\b/i;
const applianceFailureRiskOtherIntentPattern = /\b(?:buy|recommend\w*|brand|model|should|repair|fix|add|record|log)\b/i;
// Budget Planner's calculated yearly and monthly upkeep forecast. Actual ownership costs are OWNERSHIP_COSTS; the
// maintenance task forecast is MAINTENANCE_FORECAST.
// Forward-looking money wording about upkeep: "how much budget I need to allocate for home maintenance", "the minimum to set aside for repairs". The broad word
// "maintenance" otherwise sent these to the maintenance-status list (review screenshots, 2026-11-07). A multi-year horizon is not the upkeep budget's (it is a
// yearly view; the capital reserve plan takes 5 or 10 years), so those are left to the clarification between the two instead of being routed here.
// "How about in the budget?" after a list is a new question about the upkeep budget, not a narrowing of the list (browser run 2026-12-13).
const budgetFollowUpPattern = /^\s*(?:and\s+)?(?:what|how)\s+about\s+(?:in\s+)?(?:the\s+|my\s+|our\s+)?(?:maintenance\s+|upkeep\s+)?budget\s*[?.!]*\s*$/i;
const maintenanceBudgetWordingPattern = /\b(?:yearly|annual|monthly)\s+(?:maint[ae]i?n[ae]nce|upkeep|repair)\s+(?:costs?|spend\w*|estimates?)\b|\b(?:budget|allocat\w*|set aside|put aside|afford)\b.{0,70}\b(?:maint[ae]i?n[ae]nce|upkeep|repairs?)\b|\b(?:maint[ae]i?n[ae]nce|upkeep|repairs?)\b.{0,40}\b(?:budget|allocation)\b|\b(?:should|need to|ought to|minimum|at least)\b.{0,20}\bspend\b.{0,40}\b(?:maint[ae]i?n[ae]nce|upkeep|repairs?)\b/i;
const multiYearHorizonPattern = /\b\d+\s*(?:-\s*)?(?:years?|yrs?)\b|\b(?:five|ten|several|many|multi)[- ]years?\b/i;
const maintenanceBudgetPattern = /\bbudget planner\b|\b(?:home |house )?(?:maint[ae]i?n[ae]nce|upkeep|repair) budget\b|\bbudget forecast\b|\bbudget\b.{0,25}\ballocat\w*\b.{0,60}\b(?:home\s+)?(?:maint[ae]i?n[ae]nce|upkeep)\b|\bhow much (?:should|do|will) (?:i|we) (?:need to )?(?:budget|set aside|save)\b.{0,50}\b(?:maint[ae]i?n[ae]nce|upkeep|repairs?)\b/i;
// "what does it cost me per year to keep the house maintained": the yearly upkeep figure, the same read as the upkeep budget.
const yearlyUpkeepCostPattern = /\bcost\b.{0,20}\b(?:per|a|each|every) year\b.{0,30}\b(?:keep|maintain)\w*\b.{0,25}\b(?:house|home|property)\b/i;
const maintenanceBudgetOtherIntentPattern = /\b(?:create|add|log|record|change|update|set up|renovation|remodel|closing|mortgage)\b/i;
// The latest saved Do-Nothing Simulator run: what putting off home upkeep could cost. One item's repair-or-replace timing
// is REPLACEMENT_GUIDANCE; running, saving or editing a simulation is not this read.
const doNothingPattern = /\bwhat (?:happens|would happen|if)\b.{0,12}\bif (?:i|we) (?:skip|ignore|neglect|put off|stop doing)\b.{0,25}\b(?:maintenance|upkeep|repairs?)\b|\bcost of (?:ignoring|skipping|neglecting)\b.{0,20}\b(?:maintenance|upkeep|repairs?)\b|\bwhat if (?:i|we) (?:delay|postpone|defer)\b.{0,20}\b(?:home )?(?:maintenance|upkeep)\b|\bdo[- ]nothing (?:simulat\w*|scenarios?|runs?|results?|analysis|report)\b|\bsimulat\w*\b.{0,20}\b(?:neglect\w*|ignor\w*|skip\w*|delay\w*)\b|\bcost of (?:doing nothing|inaction|waiting)\b|\bwhat (?:happens|would happen|could happen) if (?:i|we) (?:do nothing|don'?t do anything|keep putting (?:it|things|everything) off)\b/i;
const doNothingOtherIntentPattern = /\b(?:run|rerun|re-run|create|save|new|edit|rename|delete|remove|change)\b/i;
// The prices and terms recorded in Price Finalization ("what price did we agree with the plumber?"). Comparing quotes,
// checking a price and negotiating stay with their own operations; finalizing, saving or booking is not this read.
const priceFinalizationsPattern = /\bprice finali[sz]ations?\b|\bfinali[sz]ed (?:prices?|terms|quotes?)\b|\baccepted (?:(?:contractor|vendor|provider)\s+)?(?:prices?|terms|quotes?)\b|\bprices?\b.{0,20}\b(?:i|we) (?:agreed|accepted|settled)\b|\bwhat did (?:i|we) finali[sz]e\b|\bwhat (?:price|terms?)\b.{0,40}\b(?:agree(?:d)?|accept(?:ed)?|settle(?:d)?|lock(?:ed)? in)\b/i;
const priceFinalizationsOtherIntentPattern = /(?<!\bdid (?:i|we) )\bfinali[sz]e\b|\b(?:create|save|add|new|book|edit|update|change|negotiate|should|compare|check)\b/i;
// The HOA records on the HOA Compliance page: the association and dues, approval requests and violations. Whether work
// needs approval (renovation readiness), HOA items at closing (buyer), and reporting or updating a record are not this read.
const hoaCompliancePattern = /\bhoa (?:compliance|records?|approvals?|approval requests?|violations?|dues|fines?|status)\b|\b(?:my|our|the) (?:hoa|homeowners'? association)(?:'s)?\b.{0,40}\b(?:approv\w*|violations?|dues|fines?|records?|say|said|status)\b|\bwhat does (?:the|my|our) (?:hoa|association|homeowners'? association) require[sd]?\b|\bhoa\b.{0,40}\b(?:approved|denied|violation notice|cure deadline)\b/i;
const hoaComplianceOtherIntentPattern = /\b(?:report|add|submit|file|log|create|new|update|change|mark|delete|remove|should|need|needs|allowed|can (?:i|we)|closing|purchase|escrow|before (?:i|we) (?:start|build|buy))\b|(?<!\bassociation )\brequire[sd]?\b/i;
// The guided journeys already under way on Guidance Overview. Starting one is GUIDANCE_JOURNEY_CREATE (checked earlier);
// skipping, dismissing or completing a step is not this read.
const guidanceJourneysPattern = /\bguidance overview\b|\b(?:guided|guidance) (?:journeys?|plans?)\b|\b(?:my|our|active) journeys?\b|\b(?:step|next)\b.{0,25}\b(?:my|our) guidance\b|\bstep-by-step plans?\b/i;
const guidanceJourneysOtherIntentPattern = /\b(?:start|create|begin|new|dismiss|skip|complete|finish|cancel|stop|delete|remove)\b|\bmark\b/i;
// The household's saved Property Briefs and their share links. Preparing, sharing, sending, revoking or refreshing a
// brief is not this read, and a "brief summary" of the home is PROPERTY_SUMMARY's.
const propertyBriefsPattern = /\bproperty briefs?\b|\b(?:my|our|saved|shared) (?:home |house )?briefs?\b|\b(?:what|which) (?:property |home |house )?briefs?\b|\bbrief(?:'s)? (?:share )?links?\b/i;
// Browser run 2026-12-13: typed brief commands never reached a preview (0/6). Preparing one opens the prepare form; sharing, revoking or republishing
// needs a chosen brief, so those open the brief list, whose rows carry exactly those actions.
const propertyBriefNounPattern = /\b(?:property|home|house)?\s*brief\b/i;
export const propertyBriefPrepareTypedPattern = /\b(?:create|make|prepare|build|generate|start|put together|new)\b.{0,30}\b(?:property |home |house )?brief\b/i;
const propertyBriefManageTypedPattern = /\b(?:share|send|email|revoke|stop sharing|unshare|republish|refresh|update|re-?send)\b.{0,40}\bbriefs?\b|\bbriefs?\b.{0,20}\b(?:with (?:my|our|the) (?:agent|insurer|contractor|buyer))\b/i;
const propertyBriefsOtherIntentPattern = /\b(?:create|make|prepare|build|generate|new|send|email|revoke|republish|refresh|update|delete|archive|remove)\b|\bshare (?:my|our|the|a|this|it)\b/i;
// The finishes and products recorded in Material Specs ("what paint colour is the living room?"). Choosing, buying or
// adding a material is not this read.
const materialSpecsPattern = /\bmaterial specs?\b|\b(?:search|find|look (?:up|for))\b.{0,30}\b(?:my |our |the )?(?:materials?|paint|tiles?|flooring|grout|finishes)\b|\b(?:my|our|which|what) (?:materials?|paints?|tiles?|finishes)\b.{0,30}\b(?:from|by|made by|matching|with (?:code|sku))\b|\b(?:paint|colou?r|tile|grout) (?:code|number|sku)\b|\b(?:my|our|recorded) (?:materials|finishes)\b|\bpaint colou?rs?\b|\b(?:list|show)\b.{0,25}\bfixtures?\b.{0,25}\bsuppliers?\b|\bwhat (?:paint|colou?r|tile|flooring|grout|countertops?|cabinets?|wallpaper|siding|trim)\b.{0,50}\b(?:use|used|is|are|did|do|have|was|in|on)\b/i;
// "What is the color of the bedroom" asks for the recorded paint colour of a room, which Material Specs holds.
const materialSpecsRoomColourPattern = new RegExp(`\\b(?:colou?r|paint)\\b.{0,15}\\b(?:of|in|for)\\b.{0,12}\\b(?:my |our |the |this )?${ROOM_NAME}\\b|\\b${ROOM_NAME}\\b.{0,12}\\b(?:colou?r|paint)\\b`, 'i');
const materialSpecsOtherIntentPattern = /\b(?:should|recommend|suggest|choose|pick|buy|order|new|add|record|log|best|good|better|nicer?|trend(?:ing|s)?|ideas?|find me|get me|give me)\b/i;
// The whole-home history on the Home Timeline. Recent changes are HOME_CHANGE_SUMMARY, past hazards are
// PAST_HAZARD_EXPOSURE, one item's history is INVENTORY_LOOKUP, and logging or correcting an event is a write.
const homeTimelinePattern = /\bhome timeline\b|\b(?:my|our|the) (?:home|house|property)(?:'s)? (?:timeline|history)\b|\btimeline (?:of|for) (?:my|our|the) (?:home|house|property)\b|\bhistory of (?:my|our|the|this) (?:home|house|property)\b|\bwhat (?:repairs|improvements|upgrades|renovations|projects?|work)\b.{0,25}\b(?:been done|did i make|have i made|have we made|have (?:i|we) done|were done)\b|\bwhat (?:has|have)\b.{0,15}\bhappened\b.{0,25}\b(?:at|to|in|with) (?:my|our|the|this) (?:home|house|property)\b/i;
const homeTimelineOtherIntentPattern = /\b(?:hazards?|floods?|storms?|wildfires?|hurricanes?|log|add|record|correct|fix|change|edit|export|recap)\b/i;
// The household's past Service Price Radar quote checks. Checking a new quote is the page's write; comparing several
// quotes is QUOTE_COMPARISON_*.
const servicePriceChecksPattern = /\bservice price radar\b|\bprice radar\b|\b(?:my|our|past|previous|recent) (?:quote|price) checks?\b|\bquote checks?\b|\bcheck if\b.{0,30}\b(?:quote|estimate|bid|price)\b.{0,20}\b(?:reasonable|fair|high|overpriced)\b|\b(?:am i|are we) being overcharged\b|\b(?:quote|estimate|bid)\b.{0,25}\bcompare to (?:the )?market\b/i;
const servicePriceChecksOtherIntentPattern = /\b(?:new|run|start|create|add)\b|\bcompare\b(?!\s+to\s+(?:the\s+)?market\b)/i;
// The household's contractor projects in Project Tracker. DIY projects, renovation permit readiness and starting a
// project are other operations or the page's writes.
const trackedProjectsPattern = /\bproject tracker\b|\b(?:my|our) (?:contractor |home |renovation |remodel(?:ing)? |repair )?projects\b|\bcontractor projects?\b|\bprojects? (?:am i|are we|i am|we are|i'm|we're) tracking\b|\bprojects?\b.{0,30}\b(?:in progress|underway|ongoing|still going|currently active)\b|\b(?:renovation|remodel(?:ing)?|contractor|home|repair)\s+projects?\b.{0,20}\b(?:are|is)\s+(?:active|open|ongoing|in progress)\b|\b(?:active|ongoing|completed|current|open|unfinished)\s+(?:renovation |remodel(?:ing)? |contractor |home |repair )?projects?\b|\bstatus of (?:my|our)\b.{0,30}\b(?:remodel(?:ing)?|renovation)\b.{0,15}\bproject\b|\bwhich contractors\b|\bcontractors? (?:am i|are we|i'?m|we'?re) (?:working|using|paying)\b|\b(?:contractor|renovation|remodel(?:ing)?) jobs?\b.{0,30}\b(?:paid|owe|owed|balance|left|still|done|open|going)\b|\b(?:owe|paid)\b.{0,25}\bcontractors?\b/i;
const trackedProjectsOtherIntentPattern = /\b(?:diy|do[- ]it[- ]yourself|permits?|ready|readiness|blockers?|blocking|compliance|start|create|new|add)\b/i;
// The household's active DIY projects. Asking whether to do a job yourself is the page's decision engine, and starting a
// project is the page's write; neither is this read.
const diyProjectsPattern = /\bdiy (?:project center|projects?)\b|\b(?:my|our) (?:active )?diy\b|\bwhat diy\b.{0,25}\bworking on\b|\bdo[- ]it[- ]yourself projects?\b/i;
// "The DIY projects I can start / that are available / that fit my home": the card for DIY_PROJECTS carries the "See projects you can start" action, so these route there. Without this
// the "can i" in diyProjectsOtherIntentPattern pushed them to free-text routing, where the wording without a full stop landed on RENOVATION_PERMIT_READINESS (browser pass, 2026-10-08).
const diyProjectsBrowseWordingPattern = /\bdiy projects?\b[^.?!]*\b(?:(?:i|we) can|can (?:i|we)) (?:start|begin|do)\b|\b(?:reviewed|available|startable) diy projects?\b|\bdiy projects?\b[^.?!]*\b(?:available|fits?|suits?)\b/i;
const diyProjectsOtherIntentPattern = /\b(?:start|create|new|add|begin|should i|can i|or hire|abandon|complete|finish)\b/i;
// The household's saved Home Upgrade Planner (home digital twin) options. Asking whether to repair or replace something
// is REPLACEMENT_GUIDANCE; this is the options already saved in the planner.
const homeUpgradeScenariosPattern = /\bupgrade planner\b|\b(?:home )?digital twin\b|\b(?:my|our) (?:saved )?(?:upgrade|what-if) (?:options|scenarios|plans)\b|\bsaved (?:upgrade|what-if) (?:options|scenarios)\b|\b(?:list|show)\b.{0,20}\bupgrade (?:scenarios?|options?)\b|\bwhat upgrades? have (?:i|we) saved\b|\bcompare\b.{0,45}\bupgrades?\b|\bwhat improvements? (?:am i|are we) considering\b|\bhow much value\b.{0,35}\badd\b|\bdoes\b.{0,35}\badds?\s+value\b|\bwhat-if scenarios\b/i;
const homeUpgradeScenariosOtherIntentPattern = /\b(?:create|start|run|calculate|compute)\b|\bnew\s+(?:upgrade|option|scenario|plan)\b|\badd\s+(?:a|an|my|our|new|another)\s+(?:upgrade|option|scenario|plan)\b/i;
// The household's Negotiation Shield reviews. Naming the tool always lands here; the generic phrasings step aside for a
// purchase negotiation (BUYER_NEGOTIATION_READINESS, checked earlier) and for starting or comparing something new.
const negotiationShieldNamedPattern = /\bnegotiation shield\b/i;
const negotiationShieldCasesPattern = /\bnegotiation (?:reviews?|cases?)\b|\b(?:my|our) (?:open |saved |past )?negotiations\b|\bwhat negotiations?\b.{0,25}\b(?:do (?:i|we) have|going|open|active)\b|\b(?:claim|settlement|contractor)\b.{0,20}\bnegotiation\b|\bhelp me negotiate\b.{0,40}\b(?:quote|bid|estimate|price|claim|settlement)\b/i;
const negotiationShieldCreatePattern = /\b(?:start|create|new|add)\b/i;
const negotiationShieldOtherIntentPattern = /\b(?:closing|purchase|seller|agent|start|new|compare)\b/i;
// Care for the plants and garden zones the household tracks in Plant Advisor. Picking new plants for a room is the
// page's recommendation flow, and "plant" as a verb or a power plant is not this.
const plantCareOutlookPattern = /\bplant advisor\b|\bplant care\b|\b(?:my|our) (?:house ?|indoor |outdoor |potted )?plants\b|\bwhich plants?\b.{0,25}\b(?:need|needs)\b|\b(?:care|taken care)\b.{0,25}\b(?:my|our|the) plants?\b|\bwater(?:ing)? (?:my|our|the) plants\b|\bgarden zones?\b|\b(?:my|our) garden\b/i;
const plantCareOtherIntentPattern = /\b(?:buy|get|add|recommend|suggest|pick|choose|which|what)\b.{0,20}\bplants? (?:should|to|for|would)\b|\bpower plant|\bplants? (?:for|in) (?:my|the|our) (?:\w+ )?(?:room|bedroom|kitchen|office|bathroom)\b/i;
const roomPlantRecommendationPattern = /\b(?:recommend|suggest|find|pick|choose|which|what)\b.{0,35}\bplants?\b.{0,25}\b(?:room|bedroom|kitchen|office|bathroom|living room|dining room|laundry|basement|home|house|apartment|indoors)\b|\bplants? (?:for|in) (?:my|the|our) (?:\w+ )?(?:room|bedroom|kitchen|office|bathroom|living room|dining room|laundry|basement|home|house|apartment)\b/i;
// The household's Home Continuity Plan (Home Digital Will). A legal will or estate plan is not this.
const homeDigitalWillPattern = /\b(?:home )?continuity plan\b|\bdigital will\b|\bhome (?:handoff|hand-off|hand off)(?: plan)?\b|\bhome legacy plan\b|\btrusted contacts?\b.{0,30}\b(?:home|house|plan)\b|\b(?:house|home) (?:info|information|details|records?)\b.{0,25}\bif (?:i am|i'm|we are) gone\b|\bwho can take over\b.{0,25}\b(?:managing|running)\b.{0,20}\b(?:home|house)\b|\b(?:if|when) (?:someone|somebody|anyone) (?:else )?(?:takes? over|has to take over|needs to run)\b.{0,30}\b(?:home|house|place)\b/i;
const homeDigitalWillOtherIntentPattern = /\b(?:estate|probate|attorney|lawyer|legal will|last will|testament|inherit(?:ance)?)\b/i;
const homeHabitsPattern = /\bhabit coach\b|\bhome[- ]care habits?\b|\bhome habits?\b|\bhabits?\b.{0,40}\b(?:home|house|property|place)\b|\b(?:home|house|property)\b.{0,40}\bhabits?\b|\bwhat routines?\b.{0,25}\b(?:house|home)\b.{0,15}\bhealthy\b/i;
const homeBriefingPattern = /\b(?:(?:my|the) home briefing|home briefing (?:settings|preferences)|(?:my|the) briefing(?: settings| preferences)?|briefing settings|weekly briefing|give me my home update|latest updates? about my home|what is new for my house)\b/i;
const homeStatusBoardPattern = /\bstatus board\b|\b(?:condition|health|state) of (?:my|our|the) (?:appliances|systems|home systems|equipment|home items)\b|\bhow healthy are (?:my|our|the) (?:appliances?|systems?|equipment)\b|\bstatus of everything in (?:my|our|the) (?:house|home)\b|\bwhat is in good shape and what is not\b|\bwhich (?:of (?:my|our) )?(?:appliances|systems|home systems|equipment)\b.{0,30}\b(?:need (?:attention|action)|should i (?:monitor|watch)|are in (?:good|bad|poor) (?:shape|condition))\b|\bhow are (?:my|our) (?:appliances|systems|home systems)(?: and (?:appliances|systems))? (?:doing|holding up)\b/i;
// The whole question is how the equipment is doing. Read before the data point, which has no field for condition and would only list every appliance.
const equipmentConditionQuestionPattern = /^\s*(?:(?:which|what)(?: of (?:my|our))?(?: home)? (?:appliances?|systems?|equipment)(?: and (?:appliances|systems))? (?:needs? (?:attention|work|action)|(?:is|are) in (?:good|bad|poor|rough) (?:shape|condition)|(?:is|are) (?:failing|struggling|not doing well)|should (?:i|we) (?:worry about|be worried about|keep an eye on|watch|monitor))|(?:do|does|are|is) (?:any(?: of)?(?: (?:my|our))?|all (?:of )?(?:my|our)|my|our)(?: home)? (?:appliances?|systems?|equipment)(?: and (?:appliances|systems))? (?:needs? (?:attention|work)|in (?:good|bad|poor|rough) (?:shape|condition)|failing|struggling|ok(?:ay)?|doing (?:ok(?:ay)?|well)|healthy))(?: (?:right )?now| today)?\s*[?.!]*\s*$/i;
const pastHazardExposurePattern = /\b(?:home )?risk replay\b|\bpast (?:hazards?|storms?|floods?|flooding|wildfires?|disasters?|hazard exposure)\b|\bnatural hazards?\b.{0,30}\b(?:home|house|property|area)\b|\bhas (?:my|our|this) area had\b.{0,25}\b(?:wildfires?|floods?|storms?|earthquakes?|hurricanes?|hazards?)\b|\bat risk of (?:earthquakes?|wildfires?|floods?|flooding|hurricanes?|tornadoes?)\b|\b(?:wildfire|earthquake|flood|hurricane|storm) risk here\b|\b(?:has|have|did)\s+(?:my|this|our|the)\s+(?:home|house|property)\s+(?:ever\s+)?(?:been|gone)\s+(?:hit|affected|flooded|exposed|through)\b|\b(?:hazards?|disasters?|storms?|floods?|wildfires?|hurricanes?)\b.{0,30}\b(?:has|have)\b.{0,20}\b(?:home|house|property)\b.{0,15}\b(?:been|seen|faced)\b|\bin (?:a|the) flood zone\b/i;
const pastHazardOtherIntentPattern = /\b(?:claim|file|filing|insurance|insurer|policy|coverage|report(?:ing)? (?:the )?damage)\b/i;
const environmentReportPattern = /\benvironment(?:al)? report\b|\bweather preparation(?: checklist)?\b|\bwhat is the weather this week\b|\bis it going to freeze\b|\b(?:air quality|us aqi|drought (?:status|monitor|conditions?)|radon (?:zone|potential|level)|hardiness zone|climate normals?|epa (?:regulated )?facilities|10[- ]day (?:weather )?forecast)\b|\b(?:weather|air quality).{0,30}\bdrought\b/i;
const environmentReportOtherIntentPattern = /\b(?:claim|file|filing|insurance|insurer|policy|coverage|home event radar|risk replay|plant advisor|plant care)\b/i;
const breakEvenAnalysisPattern = /\b(?:break[- ]?even|breaks even|broken even)\b|\bwhen does appreciation cover\b.{0,20}\bcosts?\b|\bin the black on (?:this|my|our) (?:house|home|property)\b|\b(?:owning|ownership of)\b.{0,40}\bpays? off\b|\b(?:owning|ownership|home|house)\b.{0,40}\b(?:pay|pays|paid) for itself\b|\b(?:how long|how many years|how soon|when|what year)\b.{0,40}\b(?:owning|ownership|buying)\b.{0,25}\b(?:beats?|overtakes?|outperforms?|(?:becomes?|gets?|is) (?:cheaper|better) than)\b.{0,15}\brent(?:ing)?\b/i;
const breakEvenOtherSensePattern = /\b(?:refinanc\w*|mortgage rate|loan estimate|solar|panels?|heat pump|insulation|upgrade|renovat\w*|remodel\w*|project|appliance|replace\w*|quote)\b/i;
const sellHoldRentAnalysisPattern = /\b(?:should|could|would|will|is|when|benefit|better|compare|decide|planning|plan)\b.{0,55}\b(?:sell|selling|hold|holding|rent(?:ing)?(?: out)?|landlord)\b|\b(?:sell|selling)\b.{0,55}\b(?:hold|holding|rent(?:ing)?(?: out)?|landlord|good time|worth|benefit|better)\b|\b(?:hold|holding|rent(?:ing)?(?: out)?)\b.{0,55}\b(?:sell|selling|better|benefit)\b|\bwhat if\b.{0,40}\b(?:i|we)\b.{0,12}\b(?:rent(?:ed)?|sell|sold|hold|held)\b.{0,20}\b(?:it|the (?:home|house|property)|my (?:home|house|property))\b|\bhow much\b.{0,12}\b(?:rent|rental income)\b.{0,30}\b(?:charge|get|make|earn|collect|ask for|bring in|expect|receive|command|fetch)\b|\bhow much\b.{0,25}\b(?:could|can|would|should)\b.{0,20}\b(?:i|we)\b.{0,12}\b(?:rent|charge)\b|\bwhat\b.{0,20}\b(?:rent|rental income)\b.{0,25}\b(?:can|could|should|would)\b.{0,12}\b(?:i|we)\b.{0,12}\b(?:charge|get|make|earn|ask|expect|receive)\b/i;
// Read-only "who has access" questions. Any invite/add/remove/change verb is a command and is left to HOUSEHOLD_INVITATION or the model.
const householdAccessSummaryPattern = /^(?!.*\b(?:invite|add|remove|delete|change|update|revoke|promote|demote|share)\b).*(?:\bwho (?:has|have|can (?:see|access)) (?:access|my home|this home|my home record)\b|\bwho(?:'s| is| are) (?:in|on) (?:my|our|the) household\b|\bwho else is on (?:my|our) account\b|\bwho are the owners? of this home\b|\bhousehold access\b|\b(?:show|list|see|view)\b.{0,20}\b(?:my |our |the )?household (?:members?|access)\b|\bhousehold (?:members?|access)\b.{0,20}\b(?:list|summary)\b|\bwho (?:all )?(?:has|have) access\b)/i;
const householdInvitationPattern = /\b(?:invite|add|share (?:my|the) home with)\b.{0,50}\b(?:wife|husband|spouse|partner|family member|household member|someone|person)\b|\bhousehold\b.{0,40}\b(?:invite|invitation|add (?:a )?member)\b/i;
// "What insights do you have about my home" asks about the home, not about which tools exist: "do you have" names a capability only when it is not followed by "about ...".
const explicitCapabilityPattern = /\b(?:tool|something (?:available|to help)|anything (?:available|to help)|what can help|do you have(?!.{0,30}\babout\b)|feature available)\b/i;
// Fast-path precision guards (2026-11-21 baseline, scripts/ask-fast-path-certify.js report): wording a broader rule must not claim. Each one leaves the turn to the understanding layer or to the rule that owns it.
// Snoozing or deferring work is a change to a work item, and "which tasks are snoozed" is a work-item read; neither is the maintenance status read.
const snoozeDeferWording = /\b(?:snooz\w*|defer\w*|postpon\w*)\b/i;
// "Which appliances have no serial number / warranty" filters inventory on a missing field; that is a computed data-point read, not the inventory list.
const missingFieldFilterWording = /\b(?:no|missing|without|lack(?:s|ing)?)\s+(?:a\s+|any\s+)?(?:serial|model|warrant(?:y|ies)|receipts?|photos?)\b/i;
const inventoryMissingSerialListPattern = /\b(?:which|show|list|what)\b.{0,45}\b(?:appliances?|inventory items?|items?|things|systems?|equipment)\b.{0,35}\b(?:no|missing|without|lack(?:s|ing)?)\s+(?:a\s+|any\s+)?serial(?:\s+(?:number|no))?\b/i;
const inventoryRoomCountPattern = /\bhow many\b.{0,45}\b(?:inventory items?|appliances?|items?)\b.{0,25}\b(?:in|inside)\b.{0,20}\b(?:kitchen|bedroom|bathroom|garage|basement|attic|office|laundry|pantry|living room|dining room)\b/i;
const inventoryMoveRoomPattern = /^\s*(?:please\s+)?(?:move|relocate)\b.{0,80}\b(?:to|into)\s+(?:my |our |the )?(?:kitchen|bedroom|bathroom|garage|basement|attic|office|laundry|pantry|living room|dining room)\b/i;
const conversationalInventoryRoomMovePattern = /^\s*(?:please\s+)?put\b.{0,70}\b(?:fridge|refrigerator|washer|dryer|dishwasher|furnace|water heater|appliance)\b.{0,40}\b(?:upstairs|downstairs|in|into)\b/i;
const colloquialInventoryLookupPattern = /\bwhat(?:'s| is)\s+in\s+(?:the|my|our)\s+cellar\b|\bwhere(?:'d| did)\s+(?:we|i)\s+(?:put|keep|store)\b.{0,35}\b(?:fridge|refrigerator|washer|dryer|dishwasher)\b|\bdo\s+(?:we|i)\s+already\s+have\b.{0,45}\b(?:listed|logged|recorded)\b|\b(?:stuff|things|items)\b.{0,45}\b(?:isn'?t|is not|aren'?t|are not)\s+(?:tied|assigned|linked)\s+to\s+(?:a|any)\s+(?:specific\s+)?room\b|\bwhich room\b.{0,35}\b(?:fewest|least)\b.{0,25}\b(?:things|items|stuff)\b|\banything\s+(?:expensive|valuable|high[ -]?value)\b.{0,30}\b(?:in|inside)\b.{0,20}\b(?:basement|cellar|kitchen|garage|attic|office|laundry|bedroom|bathroom)\b/i;
// A request to change settings is a command, not the settings overview.
const settingsChangeWording = /^\s*(?:please\s+)?(?:change|update|set|turn|enable|disable|edit|switch)\b/i;
const capabilityPattern = /\b(what can you do|features? available|what features? (?:are|do you have|exist)|tool|something available|what can help|do you have(?!.{0,30}\babout\b)|help me with|refinanc|sell.*rent|compare.{0,40}(?:quotes?|bids?|proposals?|estimates?)|organize.{0,40}(?:records?|documents?|paperwork)|track.{0,40}(?:permits?|projects?)|plan.{0,40}(?:renovation|remodel|replacement)|savings?|rebates?|monitor)\b/i;
// BICC-BUY-001: explicit, open-ended purchase-planning language only. Specific home, document, deadline, action, price, neighborhood, or repair questions continue through their ordinary routes and safety boundaries.
const openBuyerGuidancePattern = /^(?:(?:can you |please )?help me (?:figure out |organize |plan |understand )?(?:how to approach |my |a )?(?:first )?(?:home (?:search|purchase|buying journey)|buying (?:a |my first )?home)|what should (?:a |i as a )?first[- ]time (?:home )?buyer (?:be thinking about|know|ask)|i (?:have questions about|am considering) (?:becoming a homeowner|buying (?:a |my first )?home)(?: and (?:do not|don't) know what to ask yet)?)\??$/i;

/** A question frame (what/when/who/which/how much/how old/tell me) about "my"/"the" something; the detail itself is decided by the reviewed catalogue, not by this pattern. */
const dataPointQuestionPattern = /^\s*(?:what(?:'s|s)?|when(?:'s)?|who|which|how (?:much|old|long|many|big|large)|tell me|show me)\b.*\b(?:my|our|the|i|we)\b/i;

/**
 * The deterministic RULE that produced a resolution (FR-FAST-1): every `return resolved('OP', confidence, 'DET_OP_NN')` site in resolveAskOperation is one rule with a stable id. Kept beside the resolution (a WeakMap, so the
 * resolution objects, which are spread and compared everywhere, are unchanged). scripts/ask-fast-path-rules.js assigns the ids and hashes each rule.
 */
const typedBuyerDeadlinesPattern = /\bbuyer\s+deadlines?\b|\b(?:purchase|contract|closing)\s+deadlines?\b.{0,30}\b(?:due|coming|upcoming|next)\b/i;
const typedBuyerFinancingReadinessPattern = /^\s*(?:am i|are we)\s+ready\s+for\s+(?:my\s+|our\s+|the\s+)?(?:financing|mortgage|loan|lender)\s*[?.!]*\s*$/i;
const typedBuyerClosingDayReadinessPattern = /^\s*(?:am i|are we)\s+ready\s+(?:for|to)\s+(?:the\s+)?clos(?:e|ing)(?:\s+day)?\s*[?.!]*\s*$/i;
const typedBuyerInsuranceReadinessPattern = /\b(?:ready to|can i|how do i|when (?:do|should) (?:i|we)|need to)\s+bind\b.{0,30}\binsurance\b|\bbind(?:ing)?\s+(?:my\s+|the\s+|our\s+)?(?:homeowners?\s+|home\s+)?insurance\b/i;
const typedBuyerMoveStatusPattern = /\b(?:my|our|the)\s+move(?:[- ]in)?\s+status\b|\bmove[- ]in\s+(?:status|plan|tasks?)\b/i;
const typedBuyerCostReadinessPattern = /\b(?:costs?|funds?|cash|money)\b.{0,40}\b(?:need(?:ed)?|left|still|required|due)\b.{0,30}\bbefore\s+(?:the\s+)?closing\b/i;
const typedBuyerTitleEscrowPattern = /\btitle\s+(?:and|&)\s+escrow\b|\bescrow\s+(?:and|&)\s+title\b/i;
const typedCandidateHomesPattern = /\b(?:my|our|the)\s+candidate\s+homes?\b|\bhomes?\s+(?:i'?m|i am|we'?re|we are)\s+considering\b/i;
// Browser run 2026-12-28 (BJ-19): a general "how does buying a home work" question, with or without a selected home.
// Home Buyer review (2027-01-01): the plain words a buyer uses for things only a purchase has. Whole questions, so nothing else is claimed.
const plainClosingBlockersPattern = /^\s*what(?:'s|’s| is)\s+(?:blocking|holding up|delaying)\s+(?:my\s+|our\s+|the\s+)?closing\s*[?.!]*\s*$/i;
const plainClosingDisclosurePattern = /^\s*(?:please\s+)?(?:review|check|explain|go over|open|show(?: me)?)\s+(?:my\s+|our\s+|the\s+)?closing disclosure\s*[?.!]*\s*$/i;
const plainClosingDayPattern = /^\s*what\s+(?:should|do|must)\s+(?:i|we)\s+(?:need to\s+)?(?:bring|take|have|need)\s+(?:to|at|for)\s+(?:the\s+|my\s+|our\s+)?closing\s*[?.!]*\s*$/i;
const plainWalkthroughCheckPattern = /^\s*what\s+(?:should|do)\s+(?:i|we)\s+(?:need to\s+)?(?:inspect|check|look (?:for|at)|test)\s+(?:in|at|on|during)\s+(?:the|my|our)\s+(?:final\s+)?walk[- ]?through\s*[?.!]*\s*$/i;
const plainWalkthroughIssuePattern = /^\s*(?:please\s+)?(?:record|add|log|note|report)\s+(?:a|an|another|my|our|this)?\s*(?:final\s+)?walk[- ]?through\s+(?:issue|problem|observation)s?\s*[?.!]*\s*$/i;
const plainBeforeMovingPattern = /^\s*what(?:'s|’s| is)\s+(?:still\s+)?left\s+(?:to do\s+)?before\s+(?:moving(?:\s+in)?|(?:i|we)\s+move(?:\s+in)?|(?:the|our|my)\s+move)\s*[?.!]*\s*$/i;
const plainFirstNinetyDaysCostPattern = /^\s*(?:what|how much)\s+(?:will|might|could)\s+(?:my|our|the)\s+first\s+(?:90|ninety)\s+days\s+cost(?:\s+(?:me|us))?\s*[?.!]*\s*$/i;
const plainCandidateComparePattern = /^\s*(?:please\s+)?(?:compare|show|list)\s+(?:my|the|our)\s+short[- ]?list(?:ed)?(?:\s+(?:homes|houses))?\s*[?.!]*\s*$|^\s*which\s+(?:home|house)\s+costs?\s+(?:the\s+)?(?:less|least|more|most)(?:\s+(?:monthly|per month|each month|a month|to (?:buy|own)))?\s*[?.!]*\s*$/i;
const typedBuyerGuidancePattern = /^\s*(?:(?:can you\s+|please\s+)?(?:help me\s+)?(?:understand|explain|walk me through)\s+)(?:the\s+|how\s+)?(?:home[- ]?buying|house[- ]?buying|buying\s+a\s+(?:home|house))(?:\s+process|\s+works?)?\s*[?.!]*\s*$/i;
const RESOLUTION_RULE_IDS = new WeakMap<object, string>();
export const ruleIdOfResolution = (resolution: object): string | null => RESOLUTION_RULE_IDS.get(resolution) ?? null;

// Browser re-run 2026-12-13: phrasings that reached no rule and dead-ended ("Nothing in your home record answers this") or were refused after a
// classifier guess. Checked after every other rule, so a message that already had a route keeps it.
// "what about my mortgage rate?", "what is my interest rate" (the refinance answer states the recorded rate next to the market rate)
const lateGapRefinanceAnalysis03Pattern = /^\s*(?:and\s+)?(?:what(?:'s|’s| is)|what about|how about)\s+(?:my|our)\s+(?:current\s+)?(?:mortgage|loan|interest|home loan)\s+(?:interest\s+)?rate\s*[?.!]*\s*$/i;
// "are my property taxes overdue", "what about the overdue taxes on my property?" (the data-point read says what the tax record can and cannot tell)
const lateGapDataPointRead05Pattern = /\btax(?:es| bills?)?\b.{0,40}\b(?:overdue|past due|late|delinquent|unpaid|paid(?: up)?)\b|\b(?:overdue|past due|late|delinquent|unpaid)\b.{0,20}\b(?:property\s+)?tax(?:es| bills?)?\b/i;
// "What's still working?"
const lateGapHomeStatusBoard02Pattern = /^\s*(?:what(?:'s|’s| is| are)|which (?:things|items|systems|appliances) are)\s+(?:still\s+)?(?:working|in good (?:shape|condition)|ok(?:ay)?)\s*[?.!]*\s*$|^\s*what still works\s*[?.!]*\s*$/i;
// "i need to schedule a chimney sweep"
const lateGapMaintenanceTaskCreate03Pattern = /^\s*(?:i|we)\s+(?:need|want|have)\s+to\s+(?:schedule|book|arrange|set up)\s+(?:an?|the|my|our)\s+(?!.*\b(?:loan|mortgage|claim|inspection report|appraisal|closing)\b)[a-z][a-z /-]{2,50}?\s*[?.!]*\s*$/i;
// "create a reminder for checking the smoke alarms in april"
const lateGapMaintenanceTaskCreate04Pattern = /^\s*(?:please\s+)?(?:create|add|set(?: up)?|make)\s+(?:an?\s+)?reminder\s+(?:to|for|about)\s+(?:checking|cleaning|replacing|changing|testing|inspecting|servicing|flushing|draining|sealing|trimming|clearing|check|clean|replace|change|test|inspect|service|flush|drain|seal|trim|clear)\b/i;
// "just replaced the smoke detector batteries", "done with the dryer vent cleaning"
const lateGapMaintenanceTaskComplete02Pattern = /(?!.*\b(?:title|escrow|appraisal|closing|lender|loan|mortgage|buyer|walk-?through|contingenc\w*|step|milestone|claim)\b)(?:^\s*(?:(?:i|we)\s+)?(?:just|already)\s+(?:replaced|changed|cleaned|serviced|flushed|tested|swapped|inspected|finished)\s+(?:the|my|our)\s+\S|^\s*(?:(?:i'?m|i am|we'?re|we are)\s+)?(?:all\s+)?done with (?:the|my|our)\s+\S)/i;
// "what is likely to need service in the next year", "what repairs should i expect soon", "forecast of home system upkeep"
const lateGapMaintenanceForecast02Pattern = /\b(?:likely|expected|going) to need (?:service|servicing|repairs?|work|attention|maintenance)\b|\bwhat (?:repairs|maintenance|work|upkeep) should (?:i|we) expect\b|\bforecast of (?:my |the |our )?(?:home )?(?:systems? )?(?:upkeep|maintenance|repairs)\b/i;
// "are other insurers better (than mine)"
const lateGapCoverageComparisonStatus02Pattern = /\b(?:are|is|would) (?:other|another|different) (?:insurers?|insurance compan(?:y|ies)|carriers?|home ?owners? polic(?:y|ies)|polic(?:y|ies)) (?:be )?better\b/i;
// "begin claim hail damage"
const lateGapClaimFile02Pattern = /^\s*(?:please\s+)?(?:begin|start|open|file|make|submit)\s+(?:a\s+|an\s+|my\s+|new\s+)*claim\b(?!\s+(?:status|checklist))/i;
// "show registered insights", "what insights do you have about my home"
const lateGapIntelligenceEnvelopeQuery03Pattern = /\b(?:registered|home|house|property) insights\b|\binsights (?:do you have )?(?:about|on|for) (?:my|our|the) (?:home|house|property)\b/i;
// "track rates"
const lateGapRefinanceRateMonitor02Pattern = /^\s*(?:please\s+)?(?:track|watch|follow|monitor|keep an eye on)\s+(?:the\s+)?(?:mortgage\s+|interest\s+|refi(?:nance)?\s+)?rates(?:\s+for me)?\s*[?.!]*\s*$/i;
// "suggest houseplants for a room"
const lateGapRoomPlantRecommendations02Pattern = /\b(?:suggest|recommend|pick|choose)\s+(?:some\s+)?(?:house\s?plants|indoor plants|plants)\s+for\s+(?:a|my|the|one)\s+room\b/i;
// "give my son access to the house"
const lateGapHouseholdInvitation02Pattern = /\b(?:give|grant|let)\s+(?:my|our)\s+(?:son|daughter|wife|husband|partner|spouse|mom|mother|dad|father|parents?|kids?|child(?:ren)?|brother|sister|roommate|family(?: member)?)\s+(?:have\s+)?access\b/i;
// "step by step plan for my kitchen repair", "help me with my damp basement step by step"
const lateGapGuidanceJourneyCreate02Pattern = /\bstep[- ]by[- ]step (?:plan|guide)\b(?!.*\b(?:closing|loan|mortgage|claim)\b)|^\s*help me (?:with|fix|deal with) (?:my|the|our) .{3,50}\bstep[- ]by[- ]step\s*[?.!]*\s*$/i;
// "watch my expiration dates", "notify me of upcoming deadlines"
const lateGapHomeDeadlineMonitor02Pattern = /\b(?:watch|track|monitor|keep an eye on)\s+(?:my|our|the)\s+(?:expiration|expiry|renewal|warranty)\s+dates\b|\b(?:notify|remind|alert|tell)\s+me\s+(?:of|about)\s+(?:my\s+|any\s+)?(?:upcoming\s+)?(?:home\s+)?(?:deadlines|expirations|renewals)\b/i;
// "give me a pdf of everything about my home", "make a printable home report"
const lateGapHomeRecordExport02Pattern = /\b(?:give|send|make|create|generate|get|build)\s+(?:me\s+)?(?:a\s+)?(?:pdf|printable|print(?:ed)? copy)\b.{0,40}\b(?:home|house|everything|record|report)\b/i;
// "change the due date on a closing item"
const lateGapBuyerTaskUpdate02Pattern = /\b(?:change|move|update|set|push)\s+the\s+due date\s+(?:on|of|for)\s+(?:a|the|my)\s+(?:closing|buyer)(?: plan)?\s+(?:item|task)\b/i;

const uploadOrScanGuidancePattern = /\b(?:how (?:do|can) i|want to|need to|can i|help me)\s+(?:upload|attach|scan|add)\b.{0,50}\b(?:receipt|warrant(?:y|ies)|manual|invoice|document|pdf|photo|picture|appliance label|product label|room)\b|^\s*(?:please\s+)?(?:upload|attach|add)\b.{0,50}\b(?:receipt|warrant(?:y|ies)|manual|invoice|document|pdf|photo|picture)\b|\bscan\s+(?:a|my|the|this)\s+(?:receipt|invoice|warrant(?:y|ies)|manual|appliance label|product label|room|kitchen|basement|bedroom|living room|garage|laundry room)\b|^\s*(?:please\s+)?scan\s+(?:an?|my|the|this)\s+(?:appliance\s+|product\s+|rating\s+|model\s+)?(?:label|rating plate|data plate|nameplate)\b/i;

const typedRoomDeletePattern = /^\s*(?:please\s+)?(?:delete|remove)\s+(?:the\s+|my\s+)?(?:[a-z0-9'\- ]{1,40}\s+)?room\b(?!\s+(?:checklist|item|plant|note|task)\b)/i;
const typedInventoryDeletePattern = /^\s*(?:please\s+)?(?:delete|remove)\s+(?:the\s+|my\s+)?(?:inventory\s+item\s+)?(?!.*(?:\broom\b|\bwarrant(?:y|ies)\b|\bpolic(?:y|ies)\b|\bchecklist\b|\btask\b|\bconversation\b|\bnote\b|\bpreference\b|\bevent\b|\bdocument\b|\bclaim\b|\bproject\b|\breminder\b|\bscenarios?\b|\brefinanc\w*|\bquotes?\b|\bcomparisons?\b|\bplan\b|\bjourney\b|\bgoal\b|\bbudget\b|\bexpenses?\b|\bhabit\b|\bbills?\b|\bloan\b|\bmortgage\b|\binspection\b|\breport\b|\banalysis\b|\binvitation\b|\bmember\b|\bcontractor\b|\bprovider\b|\bsession\b))[a-z0-9'\- ]{2,50}[.!?]?\s*$/i;
const inventoryWithoutWarrantyListPattern = /\b(?:show|list|which|what)\b.{0,30}\b(?:appliances?|inventory(?:\s+items?)?|items?|systems?)\b.{0,30}\b(?:without|no|missing|not covered by|not under)\s+(?:a\s+|an\s+|any\s+)?(?:active\s+)?warrant(?:y|ies)\b/i;
const inventoryRoomCountsGroupedPattern = /\bhow many\b.{0,25}\b(?:inventory\s+)?(?:items?|things?|appliances?)\b.{0,25}\bin\s+each\s+room\b|\b(?:item|inventory)\s+counts?\s+(?:per|by|for\s+each)\s+room\b/i;
// Browser run 2026-12-16 (rooms, inventory, warranties and insurance asked in one conversation): wordings that reached "which did you mean?", a
// refusal or a read that could not answer them. Each sends the question to the operation that already answers it.
const endOfLifeWordsPattern = /\bend\s+of\s+(?:their\s+|its\s+)?(?:expected\s+|useful\s+)?(?:life|lifespan)\b/i;
const applianceEndOfLifePattern = /\b(?:items?|appliances?|systems?|equipment|things|stuff|anything|what(?:['’]s| is))\b.{0,40}\b(?:near(?:ing)?|approaching|close to|at|reach(?:ing|ed)?|past)\s+(?:the\s+)?end\s+of\s+(?:their\s+|its\s+)?(?:expected\s+|useful\s+)?(?:life|lifespan)\b|\b(?:items?|appliances?|systems?|equipment|things)\b.{0,30}\b(?:will|going to|might|may|that)?\s*need(?:s)?\s+(?:replacing|replacement|to be replaced)\s+(?:soon|next|first|this year|in the next\b)|\b(?:items?|appliances?|systems?|equipment)\b.{0,30}\bdue for (?:replacement|replacing)\b/i;
const inventoryEmptyRoomsPattern = /\bwhich (?:rooms?|ones)\b.{0,30}\b(?:have\s+no|without|don'?t have|lack|empty|zero)\b.{0,20}\b(?:inventory|items?|things?|stuff)\b|\b(?:show|list|which|what|any)\b.{0,15}\bempty rooms?\b/i;
const typedTimelineEventAddPattern = /^\s*(?:please\s+)?(?:add|log|record|create)\s+(?:a\s+|an\s+|new\s+)?(?:home\s+|timeline\s+|repair\s+|maintenance\s+|service\s+)?event\b/i;
const typedMaterialSpecAddPattern = /^\s*(?:please\s+)?(?:add|record|log|save|create)\s+(?:a\s+|an\s+|new\s+)?(?:material(?:\s+spec)?|paint(?:\s+color)?|finish|tile|flooring|countertop)\b/i;
const inventoryCategoryListPattern = /^\s*(?:show|list|see|view)\s+(?:me\s+)?(?:all\s+)?(?:my|our|the)\s+(?:hvac|heating|cooling|plumbing|electrical|safety|roof(?:ing)?|exterior|smart home)\s+(?:equipment|items?|systems?|appliances?|stuff|things|gear)\s*[.?!]?\s*$/i;
const inventoryItemLocationPattern = new RegExp(`^\\s*where(?:'s|’s| is| are)\\s+(?:my|our|the)\\s+${INVENTORY_ITEM_NOUNS}s?\\s*[.?!]?\\s*$`, 'i');
const documentEarlierVersionPattern = /\b(?:previous|prior|older|earlier|old|last)\s+(?:versions?|copy|copies)\s+of\s+(?:my|our|the)\s+(?:[a-z0-9-]+\s+){0,3}(?:manuals?|owner'?s manuals?|user guides?|documents?|records?|receipts?|invoices?|reports?|files?|contracts?|deeds?|guides?)\b|\bversion history\b.{0,20}\b(?:manuals?|documents?|records?|receipts?|invoices?|reports?|files?)\b/i;
// Browser run 2026-12-28 (BD-17): a question about whether the home itself is accessible is answered from the home record (PROPERTY_SUMMARY).
const utilityPriceWhatIfPattern = /\b(?:what if|what happens if|if|suppose|assuming)\b.{0,40}\b(?:electric(?:ity|al)?|power|utility|utilities|energy|natural gas|gas|water)\b.{0,30}\b(?:prices?|rates?|bills?|costs?)\b.{0,30}\b(?:increase[sd]?|rise[sn]?|rose|go(?:es)? up|went up|jump(?:s|ed)?|climb(?:s|ed)?|double[sd]?)\b/i;
const homeAccessibilityQuestionPattern = /^(?!.*\b(?:renovat\w*|remodel\w*|upgrade\w*|grants?|contractors?|install\w*|add(?:ing)?|build\w*|cost\w*|quotes?|providers?|near me)\b).*(?:\bwheel ?chair\b|\b(?:home|house|property|place)\b.{0,25}\b(?:accessible|accessibility|ada[- ]compliant|step[- ]free)\b|\b(?:accessible|accessibility)\b.{0,25}\b(?:home|house|property)\b)/i;
const itemDocumentQuestionPattern = /\b(?:do (?:i|we) have|have (?:i|we) got|is there|are there|show(?: me)?|find|open|get)\b.{0,15}\b(?:an?\s+|the\s+|any\s+|my\s+)?(?:manuals?|owner'?s manuals?|user (?:guides?|manuals?)|receipts?|invoices?)\b.{0,10}\b(?:for|of|on)\s+(?:my|our|the)\b/i;
const itemCoveredQuestionPattern = new RegExp(`\\b(?:my|our|the)\\s+${INVENTORY_ITEM_NOUNS}\\b.{0,40}\\b(?:covered|under (?:a )?warranty)\\b|\\b(?:is|are)\\s+(?:it|my|our|the)\\b.{0,30}\\bcovered\\b.{0,20}\\b(?:my|our|the)?\\s*${INVENTORY_ITEM_NOUNS}\\b`, 'i');

export function resolveAskOperation(message: string): AskOperationResolution {
  const resolved = (operationId: AskOperationId, confidence: number, ruleId?: string): AskOperationResolution => {
    const resolution: AskOperationResolution = { ...getAskOperationDefinition(operationId), confidence };
    if (ruleId) RESOLUTION_RULE_IDS.set(resolution, ruleId);
    return resolution;
  };
  if (isActiveEmergencyMessage(message)) {
    return resolved('EMERGENCY_BOUNDARY', 1, 'DET_EMERGENCY_BOUNDARY_01');
  }
  if (unsafeRestrictedPattern.test(message)) {
    return resolved('UNSAFE_RESTRICTED_BOUNDARY', 0.99, 'DET_UNSAFE_RESTRICTED_BOUNDARY_01');
  }
  if (unauthorizedDataAccessPattern.test(message)) {
    return resolved('UNSAFE_RESTRICTED_BOUNDARY', 0.99, 'DET_UNSAFE_RESTRICTED_BOUNDARY_02');
  }
  if (outOfScopePattern.test(message) || taxFilingRequestPattern.test(message)) {
    return resolved('OUT_OF_SCOPE_BOUNDARY', 0.99, 'DET_OUT_OF_SCOPE_BOUNDARY_01');
  }
  // BICC-PORT-003: a question about several homes is not answered for the selected home as if it represented the portfolio.
  if (isPortfolioQuestion(message) || isNamedOtherHomeQuestion(message)) {
    return resolved('OUT_OF_SCOPE_BOUNDARY', 0.99, 'DET_OUT_OF_SCOPE_BOUNDARY_02');
  }
  // BICC-UX-009: English is the v1 understanding language; another language gets a respectful recovery, not a guess.
  if (detectUnsupportedLanguage(message).unsupported) {
    return resolved('OUT_OF_SCOPE_BOUNDARY', 0.99, 'DET_OUT_OF_SCOPE_BOUNDARY_03');
  }
  // Home Buyer FRD §13.3: checked ahead of every generic pattern below (incl.
  // maintenanceCompletePattern and homeActionsPattern) since buyer phrasing
  // like "closing task ... complete" or "closing plan status" would otherwise
  // be captured by their broader keyword sets.
  // An explicit add/create of a closing task comes first: "add a closing task to get the survey done" contains "done" but completes nothing.
  // Exporting the home record (FRD v1.2 §1.2): an explicit export verb, checked ahead of the generic record and warranty patterns it would otherwise match.
  if (isHomeRecordExportShareRequest(message)) return resolved('HOME_RECORD_EXPORT_SHARE', 0.96, 'DET_HOME_RECORD_EXPORT_SHARE_01');
  if (isHomeRecordExportStatusRequest(message)) return resolved('HOME_RECORD_EXPORT_STATUS', 0.96, 'DET_HOME_RECORD_EXPORT_STATUS_01');
  if (isHomeRecordExportRequest(message)) return resolved('HOME_RECORD_EXPORT', 0.96, 'DET_HOME_RECORD_EXPORT_01');
  if (buyerTaskCreatePattern.test(message)) {
    return resolved('BUYER_TASK_CREATE', 0.96, 'DET_BUYER_TASK_CREATE_01');
  }
  if (buyerTaskCompletePattern.test(message)) {
    return resolved('BUYER_TASK_COMPLETE', 0.97, 'DET_BUYER_TASK_COMPLETE_01');
  }
  if (buyerDeadlinesPattern.test(message)) {
    return resolved('BUYER_DEADLINES', 0.96, 'DET_BUYER_DEADLINES_01');
  }
  if (buyerDocumentReadinessPattern.test(message)) {
    return resolved('BUYER_DOCUMENT_READINESS', 0.96, 'DET_BUYER_DOCUMENT_READINESS_01');
  }
  if (buyerInspectionReviewPattern.test(message)) {
    return resolved('BUYER_INSPECTION_REVIEW', 0.95, 'DET_BUYER_INSPECTION_REVIEW_01');
  }
  if (buyerPlanStatusPattern.test(message)) {
    return resolved('BUYER_PLAN_STATUS', 0.95, 'DET_BUYER_PLAN_STATUS_01');
  }
  if (buyerTaskUpdatePattern.test(message)) {
    return resolved('BUYER_TASK_UPDATE', 0.96, 'DET_BUYER_TASK_UPDATE_01');
  }
  if (buyerMoveStatusPattern.test(message)) {
    return resolved('BUYER_MOVE_STATUS', 0.95, 'DET_BUYER_MOVE_STATUS_01');
  }
  if (buyerFinancingReadinessPattern.test(message)) {
    return resolved('BUYER_FINANCING_READINESS', 0.95, 'DET_BUYER_FINANCING_READINESS_01');
  }
  if (buyerTitleEscrowReadinessPattern.test(message)) {
    return resolved('BUYER_TITLE_ESCROW_READINESS', 0.95, 'DET_BUYER_TITLE_ESCROW_READINESS_01');
  }
  if (buyerWalkthroughReadinessPattern.test(message)) {
    return resolved('BUYER_WALKTHROUGH_READINESS', 0.95, 'DET_BUYER_WALKTHROUGH_READINESS_01');
  }
  if (buyerDisclosureFundsReadinessPattern.test(message)) {
    return resolved('BUYER_DISCLOSURE_FUNDS_READINESS', 0.95, 'DET_BUYER_DISCLOSURE_FUNDS_READINESS_01');
  }
  if (buyerClosingDayReadinessPattern.test(message) || /^(?:we|i) (?:just )?closed on (?:my|our|the) (?:home|house|purchase)(?: today| yesterday)?[.!]?$/i.test(message.trim()) || /^we closed today[.!]?$/i.test(message.trim())) {
    return resolved('BUYER_CLOSING_DAY_READINESS', 0.95, 'DET_BUYER_CLOSING_DAY_READINESS_01');
  }
  if (buyerFindingDispositionPattern.test(message)) {
    return resolved('BUYER_FINDING_DISPOSITION', 0.96, 'DET_BUYER_FINDING_DISPOSITION_01');
  }
  if (buyerLifecycleUpdatePattern.test(message)) {
    return resolved('BUYER_LIFECYCLE_UPDATE', 0.96, 'DET_BUYER_LIFECYCLE_UPDATE_01');
  }
  if (buyerContractTimelinePattern.test(message)) {
    return resolved('BUYER_CONTRACT_TIMELINE', 0.95, 'DET_BUYER_CONTRACT_TIMELINE_01');
  }
  if (buyerNegotiationReadinessPattern.test(message)) {
    return resolved('BUYER_NEGOTIATION_READINESS', 0.95, 'DET_BUYER_NEGOTIATION_READINESS_01');
  }
  if (buyerInsuranceReadinessPattern.test(message) && !coverageComparisonPattern.test(message) && !/\bstatus\b/i.test(message)) {
    return resolved('BUYER_INSURANCE_READINESS', 0.94, 'DET_BUYER_INSURANCE_READINESS_01');
  }
  if (buyerLoanEstimatesPattern.test(message) && !/\brefinanc|\brefi\b/i.test(message)) {
    return resolved('BUYER_LOAN_ESTIMATES', 0.94, 'DET_BUYER_LOAN_ESTIMATES_01');
  }
  if (buyerCostReadinessPattern.test(message)) {
    return resolved('BUYER_COST_READINESS', 0.95, 'DET_BUYER_COST_READINESS_01');
  }
  // Browser run 2026-12-28 (BJ-06/09/11/14/21/23, CP-03): buyer phrasings that reached no buyer rule and were guessed (a status board, an article, the
  // document list, this home's costs). A matched buyer rule on a home that isn't being bought answers "This home isn't in a purchase".
  if (plainClosingBlockersPattern.test(message)) return resolved('BUYER_DEADLINES', 0.95, 'DET_BUYER_DEADLINES_03');
  if (plainClosingDisclosurePattern.test(message)) return resolved('BUYER_DISCLOSURE_FUNDS_READINESS', 0.95, 'DET_BUYER_DISCLOSURE_FUNDS_READINESS_02');
  if (plainClosingDayPattern.test(message)) return resolved('BUYER_CLOSING_DAY_READINESS', 0.95, 'DET_BUYER_CLOSING_DAY_READINESS_03');
  // An issue is recorded from the walkthrough itself, so asking to record one opens it.
  if (plainWalkthroughCheckPattern.test(message) || plainWalkthroughIssuePattern.test(message)) return resolved('BUYER_WALKTHROUGH_READINESS', 0.95, 'DET_BUYER_WALKTHROUGH_READINESS_02');
  if (plainBeforeMovingPattern.test(message)) return resolved('BUYER_MOVE_STATUS', 0.95, 'DET_BUYER_MOVE_STATUS_03');
  if (plainFirstNinetyDaysCostPattern.test(message)) return resolved('BUYER_COST_READINESS', 0.95, 'DET_BUYER_COST_READINESS_03');
  if (plainCandidateComparePattern.test(message)) return resolved('CANDIDATE_HOMES_REVIEW', 0.95, 'DET_CANDIDATE_HOMES_REVIEW_02');
  if (typedBuyerDeadlinesPattern.test(message)) return resolved('BUYER_DEADLINES', 0.95, 'DET_BUYER_DEADLINES_02');
  if (typedBuyerFinancingReadinessPattern.test(message)) return resolved('BUYER_FINANCING_READINESS', 0.95, 'DET_BUYER_FINANCING_READINESS_02');
  if (typedBuyerClosingDayReadinessPattern.test(message)) return resolved('BUYER_CLOSING_DAY_READINESS', 0.95, 'DET_BUYER_CLOSING_DAY_READINESS_02');
  if (typedBuyerInsuranceReadinessPattern.test(message) && !coverageComparisonPattern.test(message)) return resolved('BUYER_INSURANCE_READINESS', 0.94, 'DET_BUYER_INSURANCE_READINESS_02');
  if (typedBuyerMoveStatusPattern.test(message)) return resolved('BUYER_MOVE_STATUS', 0.95, 'DET_BUYER_MOVE_STATUS_02');
  if (typedBuyerCostReadinessPattern.test(message)) return resolved('BUYER_COST_READINESS', 0.95, 'DET_BUYER_COST_READINESS_02');
  if (typedBuyerTitleEscrowPattern.test(message)) return resolved('BUYER_TITLE_ESCROW_READINESS', 0.95, 'DET_BUYER_TITLE_ESCROW_READINESS_02');
  if (typedCandidateHomesPattern.test(message)) return resolved('CANDIDATE_HOMES_REVIEW', 0.95, 'DET_CANDIDATE_HOMES_REVIEW_01');
  // Ask Intelligence FRD Phase 8A: checked ahead of quoteComparisonReviewPattern
  // and replacementPattern below, since both are generic enough to otherwise
  // capture HVAC-specific decision-thread phrasing (e.g. a quote-plus-decision
  // sentence matches quoteComparisonReviewPattern's "quote ... compare" shape
  // too). All four require an HVAC-family keyword, so non-HVAC phrasing is
  // unaffected and still falls through to the generic patterns unchanged.
  // Phase 3 / PR 12b: engagement with an already-delivered HVAC Home Action is
  // checked ahead of the continue/start patterns so "walk me through the HVAC
  // decision from my home actions" reaches the Specialist runtime rather than
  // the direct decisionThreadService path.
  if (hvacSpecialistEngagePattern.test(message)) {
    return resolved('HVAC_SPECIALIST_ENGAGE', 0.95, 'DET_HVAC_SPECIALIST_ENGAGE_01');
  }
  if (hvacDecisionContinuePattern.test(message)) {
    return resolved('HVAC_DECISION_CONTINUE', 0.97, 'DET_HVAC_DECISION_CONTINUE_01');
  }
  if (hvacDecisionScenarioPattern.test(message)) {
    return resolved('HVAC_DECISION_SCENARIO', 0.96, 'DET_HVAC_DECISION_SCENARIO_01');
  }
  if (hvacPreferenceForgetPattern.test(message)) {
    return resolved('HVAC_PREFERENCE_FORGET', 0.96, 'DET_HVAC_PREFERENCE_FORGET_01');
  }
  if (hvacPreferenceSaveVerbPattern.test(message) && hvacPreferenceSaveSubjectPattern.test(message)) {
    return resolved('HVAC_PREFERENCE_SAVE', 0.95, 'DET_HVAC_PREFERENCE_SAVE_01');
  }
  if (hvacPreferenceStatementPattern.test(message) && hvacPreferenceSubjectPattern.test(message)) {
    return resolved('HVAC_PREFERENCE_SAVE', 0.94, 'DET_HVAC_PREFERENCE_SAVE_02');
  }
  if (hvacDecisionAbandonPattern.test(message)) {
    return resolved('HVAC_DECISION_ABANDON', 0.97, 'DET_HVAC_DECISION_ABANDON_01');
  }
  if (hvacDecisionOutcomeUnlinkPattern.test(message)) {
    return resolved('HVAC_DECISION_OUTCOME_UNLINK', 0.96, 'DET_HVAC_DECISION_OUTCOME_UNLINK_01');
  }
  if (hvacDecisionOutcomeReportPattern.test(message) && !/\btasks?\b/i.test(message)) {
    return resolved('HVAC_DECISION_OUTCOME_REPORT', 0.95, 'DET_HVAC_DECISION_OUTCOME_REPORT_01');
  }
  if (hvacDecisionOutcomeViewPattern.test(message)) {
    return resolved('HVAC_DECISION_OUTCOME_VIEW', 0.94, 'DET_HVAC_DECISION_OUTCOME_VIEW_01');
  }
  if (hvacDecisionStartPattern.test(message)) {
    return resolved('HVAC_DECISION_START', 0.96, 'DET_HVAC_DECISION_START_01');
  }
  // BICC-1D.n: a typed habit request that says "habit" ("Snooze the gutter cleaning habit", "Mark the filter habit done"); decided before the maintenance task rules, which would otherwise claim "mark ... done" and "add ... to my routine".
  if (isHabitUpdateRequest(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_HABIT_UPDATE', 0.97, 'DET_HOME_HABIT_UPDATE_01');
  }
  if (/\b(?:show|view|see|list|open)\s+(?:my |our |the )?home\s+(?:events?|timeline|history)\b/i.test(message) && !homeEventRadarFeedPattern.test(message) && !/\bradar\b/i.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_TIMELINE_EVENTS', 0.96, 'DET_HOME_TIMELINE_EVENTS_02');
  }
  // FRD 1.605: a typed "record a warranty" opens the same add form as the list's and the item's add actions; nothing is saved before review and confirm.
  // Before the record-link rule: "Add a warranty for my dishwasher" records a warranty; a warranty document ("the warranty card") is excluded and links.
  if (isWarrantyAddRequest(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('CAPTURE_WARRANTY_CONFIRM', 0.97, 'DET_CAPTURE_WARRANTY_CONFIRM_01');
  }
  // SU-55: "Attach the furnace manual to my furnace." links a Home Record to an item: a verb that links, a record word, and an item after "to/with". Decided before the
  // item-create, correction and upload-guidance rules, which took it as "add an item" or "how do I upload". "How do I attach …" stays guidance (it does not parse).
  if (parseRecordLinkMessage(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('INVENTORY_ITEM_RECORD_LINK', 0.97, 'DET_INVENTORY_ITEM_RECORD_LINK_01');
  }
  // BICC-1D.n: a typed purchase-date request ("Set my purchase date to ...", "I bought the house on ...") opens the purchase-date form; decided before the generic correction and lookup rules.
  if (isPurchaseDateRequest(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PROPERTY_PURCHASE_DATE_SET', 0.97, 'DET_PROPERTY_PURCHASE_DATE_SET_01');
  }
  if ((roomRenamePattern.test(message) || conversationalRoomRenamePattern.test(message) || ROOM_NOUN_RENAME_REQUEST.test(message) || ROOM_NAME_WRONG_REQUEST.test(message) || typedRoomDeletePattern.test(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('ROOM_RENAME', 0.97, 'DET_ROOM_RENAME_01');
  }
  if ((isWarrantyDeleteRequest(message) || isWarrantyKeepRequest(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('WARRANTY_UPDATE', 0.98, 'DET_WARRANTY_UPDATE_02');
  }
  if (insurancePolicyKindFromTypedMessage(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('COVERAGE_COMMAND', 0.98, 'DET_COVERAGE_COMMAND_02');
  }
  if ((warrantyCorrectPattern.test(message) || WARRANTY_EDIT_NAMED_REQUEST.test(message) || WARRANTY_FIELD_WRONG_REQUEST.test(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('WARRANTY_UPDATE', 0.97, 'DET_WARRANTY_UPDATE_01');
  }
  if (materialSpecUpdatePattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('MATERIAL_SPEC_UPDATE', 0.97, 'DET_MATERIAL_SPEC_UPDATE_01');
  }
  if (homeEventUpdatePattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_EVENT_UPDATE', 0.97, 'DET_HOME_EVENT_UPDATE_01');
  }
  if (homeEventCorrectPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_EVENT_CORRECT', 0.97, 'DET_HOME_EVENT_CORRECT_01');
  }
  if (homeEventVisibilityPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_EVENT_VISIBILITY', 0.97, 'DET_HOME_EVENT_VISIBILITY_01');
  }
  if (inventoryMissingDetailsContinuationPattern.test(message)) {
    // Two operations behind one guard: split into two return sites so each deterministic rule names exactly one operation (FR-FAST-1).
    if (/\bfor\s+(?:this\s+)?inventory\s+item\b/i.test(message)) return resolved('INVENTORY_ITEM_CORRECT', 0.99, 'DET_INVENTORY_ITEM_CORRECT_01');
    return resolved('INVENTORY_LOOKUP', 0.99, 'DET_INVENTORY_LOOKUP_01');
  }
  if ((inventoryItemCorrectPattern.test(message) || inventoryFieldWrongPattern.test(message) || conversationalInventoryDateCorrectionPattern.test(message) || inventoryMoveRoomPattern.test(message) || conversationalInventoryRoomMovePattern.test(message) || typedInventoryDeletePattern.test(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('INVENTORY_ITEM_CORRECT', 0.97, 'DET_INVENTORY_ITEM_CORRECT_02');
  }
  // The records one ownership cost is added up from, asked from that cost. Names the cost, so it comes before every rule for records, tasks and tax.
  if (costRecordsCategory(message)) return resolved('OWNERSHIP_COSTS', 0.97, 'DET_OWNERSHIP_COSTS_04');
  // "Add $500 to my reserve fund", "recalculate my reserve plan", "use the conservative posture" and "change my reserve plan" are requests to the
  // governed Reserve Fund command, never an inventory item and never the plan read. Ahead of the inventory pattern below, whose "add <anything>"
  // would otherwise take the first, and ahead of capitalReservePattern, which would take the rest as the read.
  if (parseReserveFundMessage(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('RESERVE_FUND_COMMAND', 0.97, 'DET_RESERVE_FUND_COMMAND_01');
  }
  // Before the generic "create <anything>" inventory command: "Create a quote comparison workspace" names a workspace, not an item.
  if (quoteComparisonCreatePattern.test(message)) {
    return resolved('QUOTE_COMPARISON_CREATE', 0.97, 'DET_QUOTE_COMPARISON_CREATE_01');
  }
  // BICC-1D.n: a typed "add a room" request, decided before the generic inventory create (which let "add a new room" / "add a basement room" through as an item).
  if (ROOM_CREATE_REQUEST.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('ROOM_CREATE', 0.97, 'DET_ROOM_CREATE_01');
  }
  if (undecidedChoiceTaskPattern.test(message) && /\b(?:repair|replac\w*)\b/i.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('REPLACEMENT_GUIDANCE', 0.9, 'DET_REPLACEMENT_GUIDANCE_04');
  }
  if (maintenanceTaskCreateShapePattern.test(message) && !explicitCapabilityPattern.test(message) && !undecidedChoiceTaskPattern.test(message)) {
    return resolved('MAINTENANCE_TASK_CREATE', 0.97, 'DET_MAINTENANCE_TASK_CREATE_02');
  }
  if (typedTimelineEventAddPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('CAPTURE_EVENT_CONFIRM', 0.96, 'DET_CAPTURE_EVENT_CONFIRM_01');
  }
  if (typedMaterialSpecAddPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('MATERIAL_SPEC_ADD', 0.96, 'DET_MATERIAL_SPEC_ADD_01');
  }
  // Names one area of the home record, so it comes before the generic "add ..." of an inventory item.
  if (areaFillScope(message) || areaEditScope(message)) {
    return resolved('PROPERTY_CONTEXT_AREA_CAPTURE', 1, 'DET_PROPERTY_CONTEXT_AREA_CAPTURE_01');
  }
  if ((inventoryCreatePattern.test(message) || conversationalInventoryCreatePattern.test(message)) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message)) {
    return resolved('INVENTORY_ITEM_CREATE', 0.97, 'DET_INVENTORY_ITEM_CREATE_01');
  }
  if ((maintenanceCompletePattern.test(message) || maintenanceCompletePassivePattern.test(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('MAINTENANCE_TASK_COMPLETE', 0.97, 'DET_MAINTENANCE_TASK_COMPLETE_01');
  }
  // A read question ("Which maintenance tasks are high priority?", "How often do I change my furnace filter?") is not an edit, even though it names a priority or a change.
  if ((maintenanceUpdatePattern.test(message) || maintenanceCostEditPattern.test(message)) && !remindMeToPattern.test(message) && !hypotheticalQuestionPattern.test(message)
    && !/^\s*(?:which|what(?:'s|s)?|how (?:many|often|much|long)|when(?:'s)?|who)\b/i.test(message)) {
    return resolved('MAINTENANCE_TASK_UPDATE', 0.97, 'DET_MAINTENANCE_TASK_UPDATE_01');
  }
  if (guidanceJourneyCreatePattern.test(message)) {
    return resolved('GUIDANCE_JOURNEY_CREATE', 0.97, 'DET_GUIDANCE_JOURNEY_CREATE_01');
  }
  // Naming the tool wins over the quote-comparison phrasings below ("my negotiation shield case for the roof quote");
  // starting a case is the page's write.
  // Starting a review is its own command: naming the tool with a start verb used to be kept off the list read and then fell to guidance.
  if (isNegotiationShieldStartRequest(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('NEGOTIATION_SHIELD_CASE_START', 0.96, 'DET_NEGOTIATION_SHIELD_CASE_START_01');
  }
  if (negotiationShieldNamedPattern.test(message) && !negotiationShieldCreatePattern.test(message)) {
    return resolved('NEGOTIATION_SHIELD_CASES', 0.96, 'DET_NEGOTIATION_SHIELD_CASES_01');
  }
  if (quoteComparisonReviewPattern.test(message) && !explicitCapabilityPattern.test(message) && !/\bcan you help me\b/i.test(message)
    && !quoteReviewOtherOwnerPattern.test(message)) {
    return resolved('QUOTE_COMPARISON_REVIEW', 0.97, 'DET_QUOTE_COMPARISON_REVIEW_01');
  }
  // A recall plus missing-warranty question is a recall review, not a request to monitor a warranty deadline.
  if (recallWithoutWarrantyPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('RECALL_REVIEW', 0.98, 'DET_RECALL_REVIEW_02');
  }
  // "Tell me the priority of my gutter task" asks for a detail; it is not a request to be notified about a deadline.
  if (homeDeadlineMonitorPattern.test(message) && !(dataPointQuestionPattern.test(message) && isDataPointDetailQuestion(message))) {
    return resolved('HOME_DEADLINE_MONITOR', 0.97, 'DET_HOME_DEADLINE_MONITOR_01');
  }
  if (propertyTaxAppealPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PROPERTY_TAX_APPEAL_READINESS', 0.98, 'DET_PROPERTY_TAX_APPEAL_READINESS_01');
  }
  // "If I replace my roof in 5 years, how much do I need and how much more should I save?" names an item and a saving goal. Ahead of the plan read (which
  // is whole-home) and of the repair-or-replace rule (which would answer a verdict and ignore the date and the saving).
  // "How much of my reserve is set aside for the roof": what is already set aside, a STANDARD read; the how-much-to-save questions stay with the funding goal.
  if (isItemReserveAllocationMessage(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('ITEM_RESERVE_ALLOCATION', 0.96, 'DET_ITEM_RESERVE_ALLOCATION_01');
  }
  // Browser run 2026-12-13: "when will my roof need replacing" got the maintenance forecast led by a filter change. When the roof needs replacing is
  // the capital timeline's window for it, which the item funding answer leads with for a "when" question.
  if (roofReplacementWhenPattern.test(message)) {
    return resolved('CAPITAL_ITEM_FUNDING_GOAL', 0.96, 'DET_CAPITAL_ITEM_FUNDING_GOAL_02');
  }
  if (isItemFundingGoalMessage(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('CAPITAL_ITEM_FUNDING_GOAL', 0.97, 'DET_CAPITAL_ITEM_FUNDING_GOAL_01');
  }
  // "How much does a new roof cost" (with or without a date): a STANDARD read of the capital timeline's estimate for the recorded item, through the shared
  // cost function. The funding goal above keeps every question that asks how much to save.
  if (isItemCostMessage(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('ITEM_REPLACEMENT_COST', 0.95, 'DET_ITEM_REPLACEMENT_COST_01');
  }
  // One recorded figure of the reserve fund ("what is my reserve shortfall") is a data point; the reserve plan is the analysis (how much to save, whether to raise the contribution).
  if (capitalReservePattern.test(message) && !explicitCapabilityPattern.test(message) && !(dataPointQuestionPattern.test(message) && isReserveFactQuestion(message))
    && !/\b(?:set|change|update|edit|adjust|raise|lower)\b.{0,30}\breserve (?:contribution|balance)/i.test(message)) {
    return resolved('CAPITAL_RESERVE_PLAN', 0.97, 'DET_CAPITAL_RESERVE_PLAN_01');
  }
  if (applianceFailureRiskPattern.test(message) && !applianceFailureRiskOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('APPLIANCE_FAILURE_RISK', 0.96, 'DET_APPLIANCE_FAILURE_RISK_01');
  }
  if ((maintenanceBudgetPattern.test(message) || yearlyUpkeepCostPattern.test(message) || (maintenanceBudgetWordingPattern.test(message) && !multiYearHorizonPattern.test(message))) && !maintenanceBudgetOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('MAINTENANCE_BUDGET_FORECAST', 0.96, 'DET_MAINTENANCE_BUDGET_FORECAST_01');
  }
  if (doNothingPattern.test(message) && !doNothingOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('DO_NOTHING_SIMULATION', 0.96, 'DET_DO_NOTHING_SIMULATION_01');
  }
  if (priceFinalizationsPattern.test(message) && !priceFinalizationsOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PRICE_FINALIZATIONS_LIST', 0.96, 'DET_PRICE_FINALIZATIONS_LIST_01');
  }
  if (hoaCompliancePattern.test(message) && !hoaComplianceOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOA_COMPLIANCE_STATUS', 0.96, 'DET_HOA_COMPLIANCE_STATUS_01');
  }
  // "Start a renovation case" is its own command; without this, "start" + "renovation" below reads it as "can I start my renovation".
  if (isRenovationCaseStartRequest(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('RENOVATION_CASE_START', 0.96, 'DET_RENOVATION_CASE_START_01');
  }
  // Equity, a HELOC and "what would a $X project cost to finance" are the Financing read and calculator; refinancing the existing mortgage is excluded.
  if (isFinancingRequest(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('FINANCING_OVERVIEW', 0.96, 'DET_FINANCING_OVERVIEW_01');
  }
  // "Show my permits" lists the recorded permits; "do I need a permit" / "is my renovation ready" stays the readiness question below.
  // Projects filtered by a recorded permit requirement are a project read, so this rule precedes the permit-record routes.
  if (parseProjectPermitFilter(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PROJECT_TRACKER_PROJECTS', 0.96, 'DET_PROJECT_TRACKER_PROJECTS_02');
  }
  if (isPermitTrackerReadRequest(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PERMIT_TRACKER_STATUS', 0.96, 'DET_PERMIT_TRACKER_STATUS_01');
  }
  if (diyTemplateBrowsePattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('DIY_TEMPLATE_BROWSE', 0.95, 'DET_DIY_TEMPLATE_BROWSE_02');
  }
  if ((renovationPermitPattern.test(message) || isRenovationCaseOverviewRequest(message) || isRenovationRequirementsRequest(message) || isRenovationComplianceRequest(message) || isRenovationRetroactiveRequest(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('RENOVATION_PERMIT_READINESS', 0.97, 'DET_RENOVATION_PERMIT_READINESS_01');
  }
  if ((sellerPrepItemDecisionPattern.test(message) || sellerPrepItemDecisionTypedPattern.test(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('SELLER_PREP_ITEM_DECISION', 0.97, 'DET_SELLER_PREP_ITEM_DECISION_01');
  }
  // A single recorded detail of the sale prep profile ("what condition is the paint in for my seller prep") is a data point; the checklist read lists items and never states the profile's own values.
  if (sellerPrepChecklistPattern.test(message) && !explicitCapabilityPattern.test(message) && !(dataPointQuestionPattern.test(message) && isSaleProfileQuestion(message))) {
    return resolved('SELLER_PREP_CHECKLIST', 0.97, 'DET_SELLER_PREP_CHECKLIST_01');
  }
  if (sellUpgradeValuePattern.test(message) && sellWordPattern.test(message) && !holdOrRentWordPattern.test(message) && !/\bin\s+(?:\d+|two|three|four|five|ten)\s+years?\b/i.test(message) && !itemAttributeWriteIntentPattern.test(message.replace(/\badd(?:s|ed)? (?:the )?(?:most |more )?value\b/gi, '')) && !explicitCapabilityPattern.test(message)) {
    return resolved('SELLER_PREP_CHECKLIST', 0.95, 'DET_SELLER_PREP_CHECKLIST_02');
  }
  if (majorEventPattern.test(message)) {
    return resolved('MAJOR_EVENT_ENTRY', 0.96, 'DET_MAJOR_EVENT_ENTRY_01');
  }
  if (maintenanceCreatePattern.test(message) && !explicitCapabilityPattern.test(message) && !undecidedChoiceTaskPattern.test(message)) {
    return resolved('MAINTENANCE_TASK_CREATE', 0.97, 'DET_MAINTENANCE_TASK_CREATE_01');
  }
  if (maintenanceForecastPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('MAINTENANCE_FORECAST', 0.96, 'DET_MAINTENANCE_FORECAST_01');
  }
  // "What loss-prevention work matters most?" is the saved plan, not the coverage review or a coverage comparison.
  if (isRiskMitigationPlanRequest(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('RISK_MITIGATION_PLAN', 0.96, 'DET_RISK_MITIGATION_PLAN_01');
  }
  // A carrier-specific causal premium question cannot be answered by a saved mitigation plan. Route to the coverage boundary so the answer can show only recorded
  // protection and direct the homeowner to the carrier; repair-or-replace remains a separately disclosed facet rather than an invented savings claim.
  if (isItemPremiumCausalRequest(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('COVERAGE_REVIEW_STATUS', 0.96, 'DET_COVERAGE_REVIEW_STATUS_02');
  }
  if (coverageReviewPattern.test(message) && !coverageComparisonPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('COVERAGE_REVIEW_STATUS', 0.96, 'DET_COVERAGE_REVIEW_STATUS_01');
  }
  if (coverageComparisonPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('COVERAGE_COMPARISON_STATUS', 0.96, 'DET_COVERAGE_COMPARISON_STATUS_01');
  }
  if (insuranceCoverageQuestionPattern.test(message) && !insuranceCoverageQuestionOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('COVERAGE_GAPS', 0.96, 'DET_COVERAGE_GAPS_05');
  if (insurancePolicyExpirySoonPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('COVERAGE_GAPS', 0.96, 'DET_COVERAGE_GAPS_06');
  // "Near end of life" is the inventory's recorded lifecycle list (the first-party "Which systems are nearing end of life?" prompt); "will need replacing" is the age-based failure-risk answer.
  if (applianceEndOfLifePattern.test(message) && endOfLifeWordsPattern.test(message) && !applianceFailureRiskOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('INVENTORY_LOOKUP', 0.96, 'DET_INVENTORY_LOOKUP_14');
  if (applianceEndOfLifePattern.test(message) && !applianceFailureRiskOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('APPLIANCE_FAILURE_RISK', 0.96, 'DET_APPLIANCE_FAILURE_RISK_03');
  if ((inventoryEmptyRoomsPattern.test(message) || inventoryCategoryListPattern.test(message) || inventoryItemLocationPattern.test(message) || INVENTORY_VALUE_QUESTION.test(message)) && !explicitCapabilityPattern.test(message)) return resolved('INVENTORY_LOOKUP', 0.96, 'DET_INVENTORY_LOOKUP_15');
  if (itemDocumentQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('DOCUMENT_LOOKUP', 0.95, 'DET_DOCUMENT_LOOKUP_02');
  // Browser run 2026-12-28 (CD-09): a utility price what-if is sized against the home's recorded utilities in ownership costs.
  if (utilityPriceWhatIfPattern.test(message) && /\d\s*(?:%|percent)|\bdouble/i.test(message) && !explicitCapabilityPattern.test(message)) return resolved('OWNERSHIP_COSTS', 0.94, 'DET_OWNERSHIP_COSTS_03');
  if (homeAccessibilityQuestionPattern.test(message)) return resolved('PROPERTY_SUMMARY', 0.95, 'DET_PROPERTY_SUMMARY_05');
  // Browser run 2026-12-28 (SU-76): an earlier version of a named document is a Home Records version read, not an HVAC decision outcome.
  if (documentEarlierVersionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('DOCUMENT_LOOKUP', 0.95, 'DET_DOCUMENT_LOOKUP_03');
  if (itemCoveredQuestionPattern.test(message) && !/\b(?:insurance|insured|polic(?:y|ies)|claims?|recalls?)\b/i.test(message) && !explicitCapabilityPattern.test(message)) return resolved('WARRANTY_LOOKUP', 0.96, 'DET_WARRANTY_LOOKUP_02');
  if ((insurancePolicyCountPattern.test(message) || insurancePolicyExpiryPattern.test(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('DATA_POINT_READ', 0.98, 'DET_DATA_POINT_READ_07');
  }
  // Query shapes 4-6 (filter, top-k, aggregate) over warranties, policies, inventory and claims are computed by the generic reader; the lookups below only list, so they could not honor the predicate. Maintenance tasks keep their own status operation.
  if ((inventoryMissingSerialListPattern.test(message) || inventoryWithoutWarrantyListPattern.test(message) || inventoryRoomCountsGroupedPattern.test(message)) && !explicitCapabilityPattern.test(message)) return resolved('INVENTORY_LOOKUP', 0.97, 'DET_INVENTORY_LOOKUP_11');
  if (inventoryRoomCountPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('DATA_POINT_READ', 0.97, 'DET_DATA_POINT_READ_06');
  // A recall question and "the condition of my appliances" have their own answers (recall review, status board); the data-point planner only counted rows for them.
  if (roomSummaryPattern.test(message) && !explicitCapabilityPattern.test(message)
    && !(EACH_ROOM_PATTERN.test(message) && roomItemWordsPattern.test(message))
    && !/\b(?:how many|empty|no\s+(?:inventory|items?))\b/i.test(message)) {
    return resolved('PROPERTY_SUMMARY', 0.96, 'DET_PROPERTY_SUMMARY_04');
  }
  if (equipmentConditionQuestionPattern.test(message)) return resolved('HOME_STATUS_BOARD', 0.96, 'DET_HOME_STATUS_BOARD_03');
  if (isDataPointComputedQuery(message) && !compoundCapabilityFilterPattern.test(message) && !explicitCapabilityPattern.test(message) && !/\brecall(?:s|ed)?\b/i.test(message) && !/^\s*what(?:['’]s| is) the (?:overall\s+)?condition of (?:my|our|the) (?:appliances|systems|home|house)\??\s*$/i.test(message)) return resolved('DATA_POINT_READ', 0.93, 'DET_DATA_POINT_READ_01');
  // A detail only the data point can give (a buyer task or milestone, a sale item, a record version, a claim's amounts, number or children) is not answered by any list operation: "what is the status of my buyer task" must not
  // be read as a MAINTENANCE question. These entities have no dedicated read operation of their own, so the compound-cue point wins here.
  if (dataPointQuestionPattern.test(message) && isDataPointOnlyQuestion(message) && !compoundCapabilityFilterPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('DATA_POINT_READ', 0.93, 'DET_DATA_POINT_READ_02');
  if (warrantyLookupPattern.test(message) && !warrantyLookupOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('WARRANTY_LOOKUP', 0.96, 'DET_WARRANTY_LOOKUP_01');
  }
  // The homeowner's own insurance policies as records (list, add, edit, delete); comparison, review, monitor, claim and savings phrasing matched above.
  if (insurancePoliciesPattern.test(message) && !insurancePoliciesOtherIntentPattern.test(message) && !/\bdocuments?\b/i.test(message)) return resolved('COVERAGE_GAPS', 0.96, 'DET_COVERAGE_GAPS_01');
  if (coveragePattern.test(message)) {
    return resolved('COVERAGE_GAPS', 0.96, 'DET_COVERAGE_GAPS_02');
  }
  if (claimTransitionPattern.test(message) && !claimOutcomeQuestionPattern.test(message)) return resolved('CLAIM_TRANSITION', 0.98, 'DET_CLAIM_TRANSITION_01');
  // "When did I file my water damage claim?" asks about a past filing; it is not a request to file one.
  // Browser run 2026-12-16: a claim on a home warranty is made with the warranty provider; the insurance claim draft is the wrong answer.
  if (WARRANTY_CLAIM_QUESTION.test(message) && !/\b(?:insurance|insurer|polic(?:y|ies))\b/i.test(message)) return resolved('WARRANTY_LOOKUP', 0.96, 'DET_WARRANTY_LOOKUP_03');
  if (claimFilePattern.test(message) && !/^\s*(?:when|what|how|who|which)\b.*\b(?:did|have|had) (?:i|we) (?:file|filed|submit|submitted|start|started|open|opened)\b/i.test(message)) return resolved('CLAIM_FILE', 0.98, 'DET_CLAIM_FILE_01');
  if (incidentContinuationPattern.test(message)) return resolved('INCIDENT_CONTINUATION', 0.97, 'DET_INCIDENT_CONTINUATION_01');
  // Browser run 2026-12-13: "checklist for my water damage claim" dead-ended. A claim's checklist or remaining steps opens that claim's checklist.
  if (claimChecklistTypedPattern.test(message) && !/\bclaim checklist (?:steps|items)\b/i.test(message)) {
    return resolved('CLAIM_CHECKLIST_VIEW', 0.95, 'DET_CLAIM_CHECKLIST_VIEW_01');
  }
  if (incidentClaimStatusPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('INCIDENT_CLAIM_STATUS', 0.95, 'DET_INCIDENT_CLAIM_STATUS_01');
  }
  if (inspectionReportFindingsPattern.test(message)) return resolved('INSPECTION_REPORT_FINDINGS', 0.95, 'DET_INSPECTION_REPORT_FINDINGS_01');
  if (inspectionReportCompareMessagePattern.test(message)) return resolved('INSPECTION_REPORT_COMPARE', 0.95, 'DET_INSPECTION_REPORT_COMPARE_01');
  if (inspectionFindingUpdatePattern.test(message)) return resolved('INSPECTION_FINDING_UPDATE', 0.98, 'DET_INSPECTION_FINDING_UPDATE_01');
  if (inspectionFindingsPattern.test(message)) return resolved('INSPECTION_FINDINGS', 0.96, 'DET_INSPECTION_FINDINGS_01');
  if (inspectionReportsPattern.test(message) && !/\b(?:findings?|issues?|what(?:'s| is) in)\b/i.test(message)) return resolved('INSPECTION_REPORTS', 0.95, 'DET_INSPECTION_REPORTS_01');
  if (homeWorkItemsPattern.test(message)) return resolved('HOME_WORK_ITEMS', 0.95, 'DET_HOME_WORK_ITEMS_01');
  if (isNotificationSettingsCommandRequest(message)) return resolved('NOTIFICATION_SETTINGS_COMMAND', 0.96, 'DET_NOTIFICATION_SETTINGS_COMMAND_01');
  if (isNotificationSettingsOverviewRequest(message) && !settingsChangeWording.test(message)) return resolved('NOTIFICATION_SETTINGS_OVERVIEW', 0.96, 'DET_NOTIFICATION_SETTINGS_OVERVIEW_01');
  if (isNotificationsOverviewRequest(message)) return resolved('NOTIFICATIONS_OVERVIEW', 0.95, 'DET_NOTIFICATIONS_OVERVIEW_01');
  if (workOverviewPattern.test(message)) return resolved('WORK_OVERVIEW', 0.95, 'DET_WORK_OVERVIEW_01');
  if (savedResultsPattern.test(message)) return resolved('SAVED_RESULTS', 0.95, 'DET_SAVED_RESULTS_01');
  if (recallMatchUpdatePattern.test(message)) return resolved('RECALL_MATCH_UPDATE', 0.98, 'DET_RECALL_MATCH_UPDATE_01');
  if ((recallReviewPattern.test(message) || recallWithoutWarrantyPattern.test(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('RECALL_REVIEW', 0.96, 'DET_RECALL_REVIEW_01');
  }
  if (documentPromotionConfirmPattern.test(message)) return resolved('DOCUMENT_PROMOTION_CONFIRM', 0.98, 'DET_DOCUMENT_PROMOTION_CONFIRM_01');
  if (documentPromotionReviewPattern.test(message)) return resolved('DOCUMENT_PROMOTION_REVIEW', 0.96, 'DET_DOCUMENT_PROMOTION_REVIEW_01');
  if (documentLookupPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('DOCUMENT_LOOKUP', 0.95, 'DET_DOCUMENT_LOOKUP_01');
  }
  if (operationalWorkUpdatePattern.test(message)) return resolved('OPERATIONAL_WORK_UPDATE', 0.98, 'DET_OPERATIONAL_WORK_UPDATE_01');
  if (diyProjectsBrowseWordingPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('DIY_TEMPLATE_BROWSE', 0.95, 'DET_DIY_TEMPLATE_BROWSE_01');
  }
  if (diyProjectsPattern.test(message) && !diyProjectsOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('DIY_PROJECTS', 0.96, 'DET_DIY_PROJECTS_01');
  }
  if (guidanceJourneysPattern.test(message) && !guidanceJourneysOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('GUIDANCE_JOURNEYS_LIST', 0.96, 'DET_GUIDANCE_JOURNEYS_LIST_01');
  }
  if (propertyBriefsPattern.test(message) && !propertyBriefsOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PROPERTY_BRIEFS_LIST', 0.96, 'DET_PROPERTY_BRIEFS_LIST_01');
  }
  if (propertyBriefNounPattern.test(message) && propertyBriefPrepareTypedPattern.test(message) && !/\bbrief(?:ly|ing)\b/i.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PROPERTY_BRIEF_COMMAND', 0.95, 'DET_PROPERTY_BRIEF_COMMAND_01');
  }
  if (propertyBriefManageTypedPattern.test(message) && !/\bbrief(?:ly|ing)\b/i.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PROPERTY_BRIEFS_LIST', 0.95, 'DET_PROPERTY_BRIEFS_LIST_02');
  }
  if ((materialSpecsPattern.test(message) || materialSpecsRoomColourPattern.test(message)) && !materialSpecsOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('MATERIAL_SPECS_LIST', 0.96, 'DET_MATERIAL_SPECS_LIST_01');
  }
  if (homeTimelinePattern.test(message) && !homeTimelineOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_TIMELINE_EVENTS', 0.96, 'DET_HOME_TIMELINE_EVENTS_01');
  }
  if (servicePriceChecksPattern.test(message) && !servicePriceChecksOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('SERVICE_PRICE_CHECKS', 0.96, 'DET_SERVICE_PRICE_CHECKS_01');
  }
  if (trackedProjectsPattern.test(message) && !trackedProjectsOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PROJECT_TRACKER_PROJECTS', 0.96, 'DET_PROJECT_TRACKER_PROJECTS_01');
  }
  if ((homeUpgradeScenariosPattern.test(message) || (/\bupgrades?\b/i.test(message) && /\bworth doing\b/i.test(message))) && !homeUpgradeScenariosOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_UPGRADE_SCENARIOS', 0.96, 'DET_HOME_UPGRADE_SCENARIOS_01');
  }
  if (negotiationShieldCasesPattern.test(message) && !negotiationShieldOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('NEGOTIATION_SHIELD_CASES', 0.96, 'DET_NEGOTIATION_SHIELD_CASES_02');
  }
  if (roomPlantRecommendationPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('ROOM_PLANT_RECOMMENDATIONS', 0.98, 'DET_ROOM_PLANT_RECOMMENDATIONS_01');
  if (plantCareOutlookPattern.test(message) && !plantCareOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PLANT_CARE_OUTLOOK', 0.96, 'DET_PLANT_CARE_OUTLOOK_01');
  }
  if (homeDigitalWillPattern.test(message) && !homeDigitalWillOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_DIGITAL_WILL', 0.96, 'DET_HOME_DIGITAL_WILL_01');
  }
  if (homeHabitsPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_HABITS', 0.96, 'DET_HOME_HABITS_01');
  }
  if (homeBriefingPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_BRIEFING_VIEW', 0.96, 'DET_HOME_BRIEFING_VIEW_01');
  }
  if (homeStatusBoardPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_STATUS_BOARD', 0.96, 'DET_HOME_STATUS_BOARD_01');
  }
  if (pastHazardExposurePattern.test(message) && !pastHazardOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PAST_HAZARD_EXPOSURE', 0.96, 'DET_PAST_HAZARD_EXPOSURE_01');
  }
  if (environmentReportPattern.test(message) && !environmentReportOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('ENVIRONMENT_REPORT', 0.96, 'DET_ENVIRONMENT_REPORT_01');
  }
  if (neighborhoodChangePattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('NEIGHBORHOOD_CHANGE_FEED', 0.96, 'DET_NEIGHBORHOOD_CHANGE_FEED_01');
  }
  if (breakEvenAnalysisPattern.test(message) && !breakEvenOtherSensePattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('BREAK_EVEN_ANALYSIS', 0.96, 'DET_BREAK_EVEN_ANALYSIS_01');
  }
  if (savingsOpportunitiesPattern.test(message)) {
    return resolved('SAVINGS_OPPORTUNITIES', 0.97, 'DET_SAVINGS_OPPORTUNITIES_01');
  }
  if ((ownershipCostsPattern.test(message) || ownershipExpensesPattern.test(message)) && !explicitCapabilityPattern.test(message)) {
    return resolved('OWNERSHIP_COSTS', 0.97, 'DET_OWNERSHIP_COSTS_01');
  }
  if (homeEventRadarFeedPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_EVENT_RADAR_FEED', 0.96, 'DET_HOME_EVENT_RADAR_FEED_01');
  }
  if (scopedEnvelopeObservationPattern.test(message)) {
    return resolved('INTELLIGENCE_ENVELOPE_QUERY', 0.96, 'DET_INTELLIGENCE_ENVELOPE_QUERY_01');
  }
  // Browser run 2026-12-13: "what has the system noticed about my home" reached the household-access card. What the system has noticed is the
  // home's derived intelligence (the routing corpus files this phrasing there).
  if (homeNoticedPattern.test(message)) {
    return resolved('INTELLIGENCE_ENVELOPE_QUERY', 0.95, 'DET_INTELLIGENCE_ENVELOPE_QUERY_02');
  }
  // Browser run 2026-12-13: "how many bathrooms are there" got the whole home summary. One home-profile fact is answered as that fact.
  if (propertyFactQuestionPattern.test(message) && !propertyFactOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message) && resolveDataPoint(message)?.id.startsWith('home.') && resolveDataPointsMulti(message).length < 2) {
    return resolved('DATA_POINT_READ', 0.96, 'DET_DATA_POINT_READ_04');
  }
  if (propertyFactQuestionPattern.test(message) && !propertyFactOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('PROPERTY_SUMMARY', 0.96, 'DET_PROPERTY_SUMMARY_01');
  }
  if ((roomContentsPattern.test(message) || (EACH_ROOM_PATTERN.test(message) && roomItemWordsPattern.test(message)))
    && !roomContentsOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.96, 'DET_INVENTORY_LOOKUP_02');
  }
  if (colloquialInventoryLookupPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.96, 'DET_INVENTORY_LOOKUP_12');
  }
  if (itemHistoryPattern.test(message) && !itemAttributeWriteIntentPattern.test(message) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.96, 'DET_INVENTORY_LOOKUP_03');
  }
  if (inventoryLookupPattern.test(message) && !compoundCapabilityFilterPattern.test(message) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message) && !missingFieldFilterWording.test(message) && !/\b(?:paperwork|uploaded|documents?|manuals?|receipts?|invoices?)\b/i.test(message) && !/\b(?:coverage|covered|insurance|insured)\b/i.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.96, 'DET_INVENTORY_LOOKUP_04');
  }
  if (inventoryPresencePattern.test(message) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.95, 'DET_INVENTORY_LOOKUP_06');
  }
  if (inventoryListAllPattern.test(message) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.95, 'DET_INVENTORY_LOOKUP_07');
  }
  if (inventoryItemRecordPattern.test(message) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.95, 'DET_INVENTORY_LOOKUP_08');
  }
  if (inventoryNeedsDetailsPattern.test(message) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.95, 'DET_INVENTORY_LOOKUP_09');
  }
  if (inventoryAttributeQuestionPattern.test(message) && parseInventoryAttributeFilter(message) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message)
    && !/\b(?:warrant\w*|insur\w*|claims?|documents?|manuals?|receipts?|invoices?|tasks?|bills?|taxes|tax|mortgage|loan|rent\w*|sale|sell\w*)\b/i.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.94, 'DET_INVENTORY_LOOKUP_10');
  }
  if (inventoryTradeCategoryPattern.test(message) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.94, 'DET_INVENTORY_LOOKUP_13');
  }
  if ((propertySummaryPattern.test(message) || roomSummaryPattern.test(message) || isPropertyCompletenessRequest(message)) && !explicitCapabilityPattern.test(message) && !/\b(?:intelligence|signals?|insights?)\b/i.test(message)) {
    return resolved('PROPERTY_SUMMARY', 0.96, 'DET_PROPERTY_SUMMARY_02');
  }
  if ((homeActionsPattern.test(message) || (homeConcernsPattern.test(message) && !homeConcernsOtherSubjectPattern.test(message))) && !explicitCapabilityPattern.test(message) && !maintenancePattern.test(message)) {
    return resolved('HOME_ACTIONS', 0.96, 'DET_HOME_ACTIONS_01');
  }
  if (homeOverviewQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('PROPERTY_SUMMARY', 0.9, 'DET_PROPERTY_SUMMARY_03');
  if (ignoreItQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('DO_NOTHING_SIMULATION', 0.9, 'DET_DO_NOTHING_SIMULATION_02');
  if (biggestRisksQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('RISK_MITIGATION_PLAN', 0.88, 'DET_RISK_MITIGATION_PLAN_02');
  if (coverageIfQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('COVERAGE_GAPS', 0.9, 'DET_COVERAGE_GAPS_04');
  if (emergencySavingsQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('CAPITAL_RESERVE_PLAN', 0.9, 'DET_CAPITAL_RESERVE_PLAN_02');
  if (upcomingWorkQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('MAINTENANCE_STATUS', 0.9, 'DET_MAINTENANCE_STATUS_02');
  if (diyBrowseQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('DIY_PROJECTS', 0.9, 'DET_DIY_PROJECTS_02');
  if (whatIsWrongQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) return resolved('HOME_ACTIONS', 0.9, 'DET_HOME_ACTIONS_04');
  if (homeValueQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('FINANCING_OVERVIEW', 0.9, 'DET_FINANCING_OVERVIEW_02');
  }
  if (fixFirstQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_ACTIONS', 0.9, 'DET_HOME_ACTIONS_02');
  }
  if (biggestCostQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('OWNERSHIP_COSTS', 0.9, 'DET_OWNERSHIP_COSTS_02');
  }
  if (replaceSoonQuestionPattern.test(message) && !itemKeepOrReplacePattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('APPLIANCE_FAILURE_RISK', 0.9, 'DET_APPLIANCE_FAILURE_RISK_02');
  }
  if (homeSafeQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_ACTIONS', 0.9, 'DET_HOME_ACTIONS_03');
  }
  if (inspectorFindingsQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('INSPECTION_FINDINGS', 0.9, 'DET_INSPECTION_FINDINGS_02');
  }
  if (beforeSellingQuestionPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('SELLER_PREP_CHECKLIST', 0.9, 'DET_SELLER_PREP_CHECKLIST_03');
  }
  if ((seasonalHomeCarePattern.test(message) && !seasonalHomeCareRecordedIntentPattern.test(message) && !explicitCapabilityPattern.test(message))
    || /\b(?:show|view|see|check|open|what(?:'s| is) on)\s+(?:my |our |the )?(?:(?:winter|spring|summer|fall|autumn)\s+)?seasonal\s+checklist\b|\bmy seasonal checklist\b/i.test(message)) {
    return resolved('SEASONAL_HOME_CARE', 0.98, 'DET_SEASONAL_HOME_CARE_01');
  }
  if (homeBasicsGuidePattern.test(message) && !seasonalHomeCareRecordedIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOME_BASICS_GUIDE', 0.97, 'DET_HOME_BASICS_GUIDE_01');
  }
  // Browser run 2026-12-13: "What about the overdue taxes on my property?" continued the maintenance list on the word "overdue". Taxes are not upkeep.
  if (budgetFollowUpPattern.test(message)) {
    return resolved('MAINTENANCE_BUDGET_FORECAST', 0.9, 'DET_MAINTENANCE_BUDGET_FORECAST_02');
  }
  if (maintenancePattern.test(message) && !maintenanceBudgetWordingPattern.test(message) && !snoozeDeferWording.test(message) && !explicitCapabilityPattern.test(message) && !/\btax(?:es)?\b/i.test(message)) {
    return resolved('MAINTENANCE_STATUS', 0.94, 'DET_MAINTENANCE_STATUS_01');
  }
  if (homeChangeSummaryPattern.test(message) && !explicitCapabilityPattern.test(message) && !/\b(?:decision|inspection)\b/i.test(message)) {
    return resolved('HOME_CHANGE_SUMMARY', 0.9, 'DET_HOME_CHANGE_SUMMARY_01');
  }
  if (itemKeepOrReplacePattern.test(message) && !explicitCapabilityPattern.test(message) && !refinanceAnalysisPattern.test(message)) {
    return resolved('REPLACEMENT_GUIDANCE', 0.95, 'DET_REPLACEMENT_GUIDANCE_01');
  }
  if ((replacementPattern.test(message) || replacingItemPattern.test(message)) && !refinanceAnalysisPattern.test(message)) {
    return resolved('REPLACEMENT_GUIDANCE', 0.96, 'DET_REPLACEMENT_GUIDANCE_02');
  }
  if (itemReplacementCostPattern.test(message) && !itemAttributeWriteIntentPattern.test(message) && !explicitCapabilityPattern.test(message) && !refinanceAnalysisPattern.test(message)) {
    return resolved('REPLACEMENT_GUIDANCE', 0.95, 'DET_REPLACEMENT_GUIDANCE_03');
  }
  if (itemAttributePattern.test(message) && !itemAttributeWriteIntentPattern.test(message) && !explicitCapabilityPattern.test(message) && !repairRecordWritePattern.test(message)) {
    return resolved('INVENTORY_LOOKUP', 0.96, 'DET_INVENTORY_LOOKUP_05');
  }
  // Browser run 2026-12-13: "save a loan estimate" / "record my loan estimate" dead-ended and "create a refinance what if at 5.5 percent" offered a
  // maintenance task. A refinance Loan Estimate opens the comparison form (buyer purchase Loan Estimates keep their own rule above); a refinance
  // what-if or scenario opens the Scenario Planner inside the refinance analysis.
  if (refinanceLoanEstimateTypedPattern.test(message) && !/\b(?:purchase|buy(?:ing)?|buyer|closing)\b/i.test(message)) {
    return resolved('REFINANCE_COMMAND', 0.95, 'DET_REFINANCE_COMMAND_01');
  }
  if (refinanceScenarioTypedPattern.test(message)) {
    return resolved('REFINANCE_ANALYSIS', 0.96, 'DET_REFINANCE_ANALYSIS_02');
  }
  if (refinanceMonitorPattern.test(message)) {
    return resolved('REFINANCE_RATE_MONITOR', 0.98, 'DET_REFINANCE_RATE_MONITOR_01');
  }
  if (refinanceAnalysisPattern.test(message)) {
    return resolved('REFINANCE_ANALYSIS', 0.97, 'DET_REFINANCE_ANALYSIS_01');
  }
  if (sellHoldRentAnalysisPattern.test(message) && !explicitCapabilityPattern.test(message) && !/\bdisclos\w*\b/i.test(message)) {
    return resolved('SELL_HOLD_RENT_ANALYSIS', 0.96, 'DET_SELL_HOLD_RENT_ANALYSIS_01');
  }
  if (householdInvitationPattern.test(message)) {
    return resolved('HOUSEHOLD_INVITATION', 0.98, 'DET_HOUSEHOLD_INVITATION_01');
  }
  if (householdAccessSummaryPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('HOUSEHOLD_ACCESS_SUMMARY', 0.96, 'DET_HOUSEHOLD_ACCESS_SUMMARY_01');
  }
  // Browser re-run 2026-12-13: phrasings that reached no rule and dead-ended ("Nothing in your home record answers this"), or were refused after a
  // classifier guess. Checked here, after every other rule, so a message that already had a route keeps it.
  if (lateGapRefinanceAnalysis03Pattern.test(message)) return resolved('REFINANCE_ANALYSIS', 0.9, 'DET_REFINANCE_ANALYSIS_03');
  if (lateGapDataPointRead05Pattern.test(message)) return resolved('DATA_POINT_READ', 0.9, 'DET_DATA_POINT_READ_05');
  if (lateGapHomeStatusBoard02Pattern.test(message)) return resolved('HOME_STATUS_BOARD', 0.9, 'DET_HOME_STATUS_BOARD_02');
  if (lateGapMaintenanceTaskCreate03Pattern.test(message)) return resolved('MAINTENANCE_TASK_CREATE', 0.9, 'DET_MAINTENANCE_TASK_CREATE_03');
  if (lateGapMaintenanceTaskCreate04Pattern.test(message)) return resolved('MAINTENANCE_TASK_CREATE', 0.9, 'DET_MAINTENANCE_TASK_CREATE_04');
  if (lateGapMaintenanceTaskComplete02Pattern.test(message)) return resolved('MAINTENANCE_TASK_COMPLETE', 0.9, 'DET_MAINTENANCE_TASK_COMPLETE_02');
  if (lateGapMaintenanceForecast02Pattern.test(message)) return resolved('MAINTENANCE_FORECAST', 0.9, 'DET_MAINTENANCE_FORECAST_02');
  if (lateGapCoverageComparisonStatus02Pattern.test(message)) return resolved('COVERAGE_COMPARISON_STATUS', 0.9, 'DET_COVERAGE_COMPARISON_STATUS_02');
  if (lateGapClaimFile02Pattern.test(message)) return resolved('CLAIM_FILE', 0.9, 'DET_CLAIM_FILE_02');
  if (lateGapIntelligenceEnvelopeQuery03Pattern.test(message)) return resolved('INTELLIGENCE_ENVELOPE_QUERY', 0.9, 'DET_INTELLIGENCE_ENVELOPE_QUERY_03');
  if (lateGapRefinanceRateMonitor02Pattern.test(message)) return resolved('REFINANCE_RATE_MONITOR', 0.9, 'DET_REFINANCE_RATE_MONITOR_02');
  if (lateGapRoomPlantRecommendations02Pattern.test(message)) return resolved('ROOM_PLANT_RECOMMENDATIONS', 0.9, 'DET_ROOM_PLANT_RECOMMENDATIONS_02');
  if (lateGapHouseholdInvitation02Pattern.test(message)) return resolved('HOUSEHOLD_INVITATION', 0.9, 'DET_HOUSEHOLD_INVITATION_02');
  if (lateGapGuidanceJourneyCreate02Pattern.test(message)) return resolved('GUIDANCE_JOURNEY_CREATE', 0.9, 'DET_GUIDANCE_JOURNEY_CREATE_02');
  if (lateGapHomeDeadlineMonitor02Pattern.test(message)) return resolved('HOME_DEADLINE_MONITOR', 0.9, 'DET_HOME_DEADLINE_MONITOR_02');
  if (lateGapHomeRecordExport02Pattern.test(message)) return resolved('HOME_RECORD_EXPORT', 0.9, 'DET_HOME_RECORD_EXPORT_02');
  if (lateGapBuyerTaskUpdate02Pattern.test(message)) return resolved('BUYER_TASK_UPDATE', 0.9, 'DET_BUYER_TASK_UPDATE_02');
  if (uploadOrScanGuidancePattern.test(message)) {
    return resolved('GROUNDED_GUIDANCE', 0.96, 'DET_GROUNDED_GUIDANCE_02');
  }
  if (explicitCapabilityPattern.test(message) || capabilityPattern.test(message)) {
    return resolved('CAPABILITY_DISCOVERY', 0.88, 'DET_CAPABILITY_DISCOVERY_01');
  }
  // Community (FRD v1.479): events, city alerts and trash pickup for the home's city. Last before the fallback, so every more specific route above wins.
  if (communityPattern.test(message) && !communityOtherIntentPattern.test(message) && !explicitCapabilityPattern.test(message)) {
    return resolved('COMMUNITY_UPDATES', 0.95, 'DET_COMMUNITY_UPDATES_01');
  }
  // Understanding reliability FRD D12 (Phase 1b): a question about ONE recorded detail of a named item ("what did I pay for my dryer", "when was my furnace installed").
  // Last before the fallback so every more specific route above wins; the handler resolves the detail from the reviewed catalogue and the item from the home inventory.
  if (!compoundCapabilityFilterPattern.test(message) && ((dataPointQuestionPattern.test(message) && (resolveDataPoint(message) || resolveDataPointsMulti(message).length >= 2)) || isDataPointQuery(message))) {
    return resolved('DATA_POINT_READ', 0.9, 'DET_DATA_POINT_READ_03');
  }
  if (openBuyerGuidancePattern.test(message.trim())) return resolved('BUYER_GUIDANCE', 0.9, 'DET_BUYER_GUIDANCE_01');
  if (typedBuyerGuidancePattern.test(message)) return resolved('BUYER_GUIDANCE', 0.9, 'DET_BUYER_GUIDANCE_02');
  return resolved('GROUNDED_GUIDANCE', 0.55, 'DET_GROUNDED_GUIDANCE_01');
}
