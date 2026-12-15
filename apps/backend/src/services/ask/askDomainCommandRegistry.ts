export const ASK_DOMAIN_COMMAND_IDS = [
  'MAINTENANCE_CREATE',
  'MAINTENANCE_COMPLETE',
  'MAINTENANCE_UPDATE',
  'HOUSEHOLD_INVITE',
  'GUIDANCE_JOURNEY_CREATE',
  'QUOTE_COMPARISON_CREATE',
  'REFINANCE_MONITOR_CREATE',
  'REFINANCE_COMMAND',
  'HOME_DEADLINE_MONITOR_CREATE',
  'HVAC_DECISION_START',
  'HVAC_DECISION_SCENARIO',
  'HVAC_DECISION_ABANDON',
  'HVAC_PREFERENCE_SAVE',
  'HVAC_PREFERENCE_FORGET',
  'HVAC_DECISION_OUTCOME_REPORT',
  'HVAC_DECISION_OUTCOME_UNLINK',
  'BUYER_TASK_COMPLETE',
  'BUYER_TASK_CREATE',
  'BUYER_TASK_UPDATE',
  'BUYER_FINDING_DISPOSITION',
  'BUYER_LIFECYCLE_UPDATE',
  'CLAIM_FILE',
  'CLAIM_TRANSITION',
  'INSPECTION_FINDING_UPDATE',
  // Group B recall-mutation follow-up (gap audit §17; FRD v1.163), deferred by the RECALL_REVIEW
  // read slice (FRD v1.161): confirm/dismiss/resolve a RecallMatch, mirroring
  // INSPECTION_FINDING_UPDATE's shape one entry above.
  'RECALL_MATCH_UPDATE',
  'DOCUMENT_PROMOTION_CONFIRM',
  // Ask Cozy Stage 3, Phase 7 (implementation plan §13; FRD §31). The real
  // write path PropertySaleCaseService.setItemDecision exposes -- WAIVE/
  // PURSUE/REOPEN/UNPURSUE on a SaleReadinessItem -- deliberately scoped
  // out of the read-only Slice 1 (SELLER_PREP_CHECKLIST).
  'SELLER_PREP_ITEM_DECISION',
  'INVENTORY_ITEM_CORRECT',
  'HOME_EVENT_CORRECT',
  'HOME_EVENT_UPDATE',
  'HOME_EVENT_VISIBILITY',
  'WARRANTY_UPDATE',
  'ROOM_RENAME',
  'ROOM_CREATE',
  'PROPERTY_PURCHASE_DATE_SET',
  'HOME_JOURNEY_SET',
  'MATERIAL_SPEC_ADD',
  'MATERIAL_SPEC_UPDATE',
  'NEGOTIATION_SHIELD_CASE_START',
  'NEGOTIATION_SHIELD_CASE_ANALYZE',
  'NEGOTIATION_SHIELD_CASE_UPDATE',
  'NEGOTIATION_SHIELD_CASE_ATTACH',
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
  'SEASONAL_ITEM_COMMAND',
  'HOME_WORK_ITEM_COMMAND',
  'HOME_RECORD_EXPORT',
  'HOME_RECORD_EXPORT_SHARE',
  'WORK_REQUEST_COMMAND',
  'SAVED_ARCHIVE_COMMAND',
  'NOTIFICATION_COMMAND',
  'NOTIFICATION_SETTINGS_COMMAND',
  'INSPECTION_FINDING_DECISION_COMMAND',
  'INSPECTION_REPORT_COMMAND',
  'SELLER_PREP_CASE_COMMAND',
  'CLAIM_ACTIVITY_COMMAND',
  'DO_NOTHING_SCENARIO_COMMAND',
  'HOME_HABIT_PREFERENCES_COMMAND',
  'FINANCING_PROFILE_COMMAND',
  'SELL_HOLD_RENT_COMMAND',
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
  'HOME_PLANT_ADD',
  'ROOM_PLANT_RECOMMENDATIONS',
  'OWNERSHIP_COST_COMMAND',
  'RESERVE_FUND_COMMAND',
  'PROPERTY_BRIEF_COMMAND',
  'PROJECT_TRACKER_CREATE',
  'PROJECT_TRACKER_COMMAND',
  'HOME_HABITS_GENERATE',
  // Home Continuity Plan authoring (create, details, publish, entry/contact/section CRUD): every write is confirmation-gated.
  'HOME_DIGITAL_WILL_CREATE',
  'DO_NOTHING_SIMULATION_RUN',
  'SERVICE_PRICE_CHECK_RUN',
  'INVENTORY_ITEM_CREATE',
  'PROPERTY_CONTEXT_AREA_CAPTURE',
  'OPERATIONAL_WORK_UPDATE',
  // Ask Cozy Stage 3, Phase 2 (implementation plan §8; FRD §19/§20).
  'CAPTURE_FACT_CONFIRM',
  'CAPTURE_EVENT_CONFIRM',
  // Ask Cozy Stage 3, Phase 3 warranty capture writer (implementation plan
  // §9/§22).
  'CAPTURE_WARRANTY_CONFIRM',
  // Ask Cozy Stage 3, Phase 2 external review (implementation plan §8/§4.2;
  // FRD §23's UPLOAD_EVIDENCE resolution).
  'CAPTURE_EVIDENCE_CONFIRM',
  // Home Event Radar writes (FRD v1.40). The third, HOME_EVENT_RADAR_STATE, is deliberately NOT a domain command:
  // it is a direct write (per-user, reversible, no property-level effect) under a recorded FRD exception.
  'HOME_EVENT_RADAR_MARK_DONE',
  // Home Habit Coach review actions: add to routine, mark done, snooze, skip, stop suggesting (all confirmation-gated).
  'HOME_HABIT_UPDATE',
  // Seasonal home care: set up the home's checklist for a season and add its tasks to Maintenance (owner-only, confirmation-gated).
  'SEASONAL_CHECKLIST_SETUP',
  'HOME_EVENT_RADAR_FEEDBACK',
  // Home Event Radar task create-or-link and notification settings (FRD v1.41).
  'HOME_EVENT_RADAR_TASK',
  'HOME_EVENT_RADAR_PREFERENCES',
  // Guided journey continuation Phase 3: skip a step, dismiss a journey (both confirmation-gated).
  'GUIDANCE_STEP_SKIP',
  'GUIDANCE_STEP_ACKNOWLEDGE',
  'GUIDANCE_JOURNEY_DISMISS',
  // DIY step command (ASK_COZY_DIY_STEP_COMMANDS_PLAN): mark the current step of a guided project done, or skip it (confirmation-gated).
  'DIY_STEP_UPDATE',
  // DIY project commands (step 7B): finish a project; stop it or hand it off. Irreversible in Cozy, so no correction mode is declared.
  'DIY_PROJECT_COMPLETE',
  'DIY_PROJECT_ABANDON',
  // DIY completion recovery (step 7C): queue the failed records of a completion, or of a linked task, again. No correction mode: a re-queue of an idempotent request cannot be taken back.
  'DIY_COMPLETION_RECOVER',
  // DIY project start (step 8): create a project from a reviewed template. Stoppable (Stop / Hand off on the guide), but not undoable or deletable.
  'DIY_PROJECT_START',
] as const;

export type AskDomainCommandId = typeof ASK_DOMAIN_COMMAND_IDS[number];
export type AskCommandRole = 'VIEWER' | 'CONTRIBUTOR' | 'OWNER';
/**
 * How a command is authorized (owner ruling 2026-10-13, FRD v1.329). PROPERTY_ROLE is the household role floor and is never VIEWER. CALLER_SCOPED is the only
 * class that admits a viewer, and only for state scoped exclusively to the authenticated account: the user id comes from the session, never from the
 * request or the command parameters; no property-shared row changes; no other member's notifications, preferences or reading state changes. A command
 * must declare it by being built with callerScopedCommand, and `command` cannot produce a VIEWER floor.
 */
export type AskCommandAuthorization = 'PROPERTY_ROLE' | 'CALLER_SCOPED';

export interface AskDomainCommandDefinition {
  id: AskDomainCommandId;
  operationId: string;
  adapterKey: string;
  roleFloor: AskCommandRole;
  authorization: AskCommandAuthorization;
  material: boolean;
  artifactType: string;
  supportsCancelBeforeExecution: boolean;
  correctionModes: readonly ('EDIT' | 'PAUSE' | 'RESUME' | 'STOP' | 'REVERSE' | 'REOPEN' | 'REVOKE')[];
  cancellation: {
    title: string;
    body: string;
    suggestion: string;
  };
}

const command = (
  id: AskDomainCommandId,
  operationId: string,
  adapterKey: string,
  roleFloor: Exclude<AskCommandRole, 'VIEWER'>,
  artifactType: string,
  correctionModes: AskDomainCommandDefinition['correctionModes'] = [],
  cancellation: AskDomainCommandDefinition['cancellation'],
): AskDomainCommandDefinition => ({
  id,
  operationId,
  adapterKey,
  roleFloor,
  authorization: 'PROPERTY_ROLE',
  material: true,
  artifactType,
  supportsCancelBeforeExecution: true,
  correctionModes,
  cancellation,
});

/** A command whose every write is to state scoped exclusively to the caller's own account. The floor is VIEWER by construction. */
const callerScopedCommand = (
  id: AskDomainCommandId,
  operationId: string,
  adapterKey: string,
  artifactType: string,
  correctionModes: AskDomainCommandDefinition['correctionModes'] = [],
  cancellation: AskDomainCommandDefinition['cancellation'],
): AskDomainCommandDefinition => ({ ...command(id, operationId, adapterKey, 'CONTRIBUTOR', artifactType, correctionModes, cancellation), roleFloor: 'VIEWER', authorization: 'CALLER_SCOPED' });

export const ASK_DOMAIN_COMMAND_REGISTRY: Readonly<Record<AskDomainCommandId, AskDomainCommandDefinition>> = Object.freeze({
  MAINTENANCE_CREATE: command('MAINTENANCE_CREATE', 'MAINTENANCE_TASK_CREATE', 'maintenance.create', 'CONTRIBUTOR', 'PROPERTY_MAINTENANCE_TASK', ['EDIT', 'STOP'], { title: 'Maintenance task not created', body: 'No task or shared home record was changed.', suggestion: 'What maintenance is pending?' }),
  MAINTENANCE_COMPLETE: command('MAINTENANCE_COMPLETE', 'MAINTENANCE_TASK_COMPLETE', 'maintenance.complete', 'CONTRIBUTOR', 'PROPERTY_MAINTENANCE_TASK_COMPLETION', ['REOPEN'], { title: 'Task not completed', body: 'Task status, cost, recurring schedule, and downstream records were not changed.', suggestion: 'What maintenance is pending?' }),
  MAINTENANCE_UPDATE: command('MAINTENANCE_UPDATE', 'MAINTENANCE_TASK_UPDATE', 'maintenance.update', 'CONTRIBUTOR', 'PROPERTY_MAINTENANCE_TASK', ['EDIT', 'REOPEN', 'STOP'], { title: 'Maintenance task not updated', body: 'The task, schedule, assignment, and status were not changed.', suggestion: 'What maintenance is pending?' }),
  HOUSEHOLD_INVITE: command('HOUSEHOLD_INVITE', 'HOUSEHOLD_INVITATION', 'household.invitation', 'OWNER', 'HOUSEHOLD_INVITE', ['REVOKE'], { title: 'Invitation not created', body: 'No invitation or household access was created.', suggestion: 'Review household access' }),
  GUIDANCE_JOURNEY_CREATE: command('GUIDANCE_JOURNEY_CREATE', 'GUIDANCE_JOURNEY_CREATE', 'guidance.journey.create', 'CONTRIBUTOR', 'GUIDANCE_JOURNEY', ['STOP'], { title: 'Guided plan not started', body: 'No journey, milestones, or follow-up work was created.', suggestion: 'Show available home tools' }),
  QUOTE_COMPARISON_CREATE: command('QUOTE_COMPARISON_CREATE', 'QUOTE_COMPARISON_CREATE', 'quote-comparison.create', 'CONTRIBUTOR', 'QUOTE_COMPARISON_WORKSPACE', ['EDIT', 'STOP'], { title: 'Comparison workspace not created', body: 'No quote workspace or provider comparison was created.', suggestion: 'Show quote comparison tools' }),
  REFINANCE_MONITOR_CREATE: command('REFINANCE_MONITOR_CREATE', 'REFINANCE_RATE_MONITOR', 'refinance.monitor', 'CONTRIBUTOR', 'REFINANCE_RATE_MONITOR', ['EDIT', 'PAUSE', 'RESUME', 'STOP'], { title: 'Monitor not created', body: 'No mortgage-rate notification preference or threshold was changed.', suggestion: 'Set a different rate threshold' }),
  REFINANCE_COMMAND: command('REFINANCE_COMMAND', 'REFINANCE_COMMAND', 'refinance.command', 'CONTRIBUTOR', 'REFINANCE_SCENARIO', ['EDIT', 'STOP'], { title: 'Refinance record not changed', body: 'No scenario, comparison, decision, or alert preference was changed.', suggestion: 'Review my refinance outlook' }),
  HOME_DEADLINE_MONITOR_CREATE: command('HOME_DEADLINE_MONITOR_CREATE', 'HOME_DEADLINE_MONITOR', 'home-deadline.monitor', 'CONTRIBUTOR', 'PROPERTY_MAINTENANCE_TASK', ['EDIT', 'STOP', 'REOPEN'], { title: 'Deadline reminder not created', body: 'No maintenance reminder or notification preference was changed.', suggestion: 'Review expiring coverage' }),
  HVAC_DECISION_START: command('HVAC_DECISION_START', 'HVAC_DECISION_START', 'decision-platform.hvac.start', 'CONTRIBUTOR', 'DECISION_THREAD', ['STOP'], { title: 'Decision thread not created', body: 'No durable HVAC repair/replace decision or recommendation snapshot was created.', suggestion: 'What needs my attention?' }),
  HVAC_DECISION_SCENARIO: command('HVAC_DECISION_SCENARIO', 'HVAC_DECISION_SCENARIO', 'decision-platform.hvac.scenario', 'CONTRIBUTOR', 'SCENARIO', ['STOP'], { title: 'Scenario not created', body: 'No counterfactual quote scenario was recorded; the current decision recommendation is unchanged.', suggestion: 'Show my HVAC decision' }),
  HVAC_DECISION_ABANDON: command('HVAC_DECISION_ABANDON', 'HVAC_DECISION_ABANDON', 'decision-platform.hvac.abandon', 'CONTRIBUTOR', 'DECISION_THREAD', ['REOPEN'], { title: 'Decision thread not abandoned', body: 'The decision thread remains active with its current recommendation.', suggestion: 'Show my HVAC decision' }),
  HVAC_PREFERENCE_SAVE: command('HVAC_PREFERENCE_SAVE', 'HVAC_PREFERENCE_SAVE', 'decision-platform.hvac.preference.save', 'CONTRIBUTOR', 'DECISION_PREFERENCE_VALUE', ['EDIT', 'REVOKE'], { title: 'Preference not saved', body: 'No decision preference was created or changed.', suggestion: 'Show my HVAC decision' }),
  HVAC_PREFERENCE_FORGET: command('HVAC_PREFERENCE_FORGET', 'HVAC_PREFERENCE_FORGET', 'decision-platform.hvac.preference.forget', 'CONTRIBUTOR', 'DECISION_PREFERENCE_VALUE', ['REOPEN'], { title: 'Preference not forgotten', body: 'The preference remains active and in use.', suggestion: 'Show my HVAC decision' }),
  HVAC_DECISION_OUTCOME_REPORT: command('HVAC_DECISION_OUTCOME_REPORT', 'HVAC_DECISION_OUTCOME_REPORT', 'decision-platform.hvac.outcome.report', 'CONTRIBUTOR', 'OUTCOME_OBSERVATION', ['EDIT'], { title: 'Outcome not recorded', body: 'No reported outcome or attribution was created; the decision thread is unchanged.', suggestion: 'Show my HVAC decision' }),
  HVAC_DECISION_OUTCOME_UNLINK: command('HVAC_DECISION_OUTCOME_UNLINK', 'HVAC_DECISION_OUTCOME_UNLINK', 'decision-platform.hvac.outcome.unlink', 'CONTRIBUTOR', 'OUTCOME_OBSERVATION', ['REOPEN'], { title: 'Outcome not disputed', body: 'The reported outcome remains as recorded.', suggestion: 'Show my HVAC decision' }),
  BUYER_TASK_COMPLETE: command('BUYER_TASK_COMPLETE', 'BUYER_TASK_COMPLETE', 'buyer.task.complete', 'CONTRIBUTOR', 'HOME_BUYER_TASK', ['REOPEN'], { title: 'Buyer Plan task not completed', body: 'Task status and closing readiness were not changed.', suggestion: 'What should I do next for this purchase?' }),
  BUYER_TASK_CREATE: command('BUYER_TASK_CREATE', 'BUYER_TASK_CREATE', 'buyer.task.create', 'CONTRIBUTOR', 'HOME_BUYER_TASK', ['EDIT', 'STOP'], { title: 'Closing checklist item not created', body: 'No task or shared Buyer Plan record was changed.', suggestion: 'What should I do next for this purchase?' }),
  BUYER_TASK_UPDATE: command('BUYER_TASK_UPDATE', 'BUYER_TASK_UPDATE', 'buyer.task.update', 'CONTRIBUTOR', 'HOME_BUYER_TASK', ['EDIT', 'STOP'], { title: 'Closing checklist item not updated', body: 'The task, due date, and assignment were not changed.', suggestion: 'What should I do next for this purchase?' }),
  BUYER_FINDING_DISPOSITION: command('BUYER_FINDING_DISPOSITION', 'BUYER_FINDING_DISPOSITION', 'buyer.finding.disposition', 'CONTRIBUTOR', 'INSPECTION_FINDING', ['EDIT'], { title: 'Finding not reclassified', body: 'The finding disposition, linked task, and journey were not changed.', suggestion: 'Which inspection findings still need a decision?' }),
  BUYER_LIFECYCLE_UPDATE: command('BUYER_LIFECYCLE_UPDATE', 'BUYER_LIFECYCLE_UPDATE', 'buyer.lifecycle.update', 'CONTRIBUTOR', 'HOME_BUYER_CHECKLIST', ['EDIT'], { title: 'Purchase lifecycle not changed', body: 'No cancellation or date change was recorded.', suggestion: 'What should I do next for this purchase?' }),
  CLAIM_FILE: command('CLAIM_FILE', 'CLAIM_FILE', 'incident-claim.file', 'CONTRIBUTOR', 'CLAIM', ['EDIT', 'STOP'], { title: 'Claim not created', body: 'No claim, checklist, Operational Work Item, or timeline event was created.', suggestion: 'Show my recorded claims' }),
  CLAIM_TRANSITION: command('CLAIM_TRANSITION', 'CLAIM_TRANSITION', 'incident-claim.transition', 'CONTRIBUTOR', 'CLAIM', ['EDIT', 'REOPEN'], { title: 'Claim status not changed', body: 'The claim, timeline, and linked Operational Work Item were not changed.', suggestion: 'Show my recorded claims' }),
  INSPECTION_FINDING_UPDATE: command('INSPECTION_FINDING_UPDATE', 'INSPECTION_FINDING_UPDATE', 'inspection-findings.update', 'CONTRIBUTOR', 'INSPECTION_FINDING', ['EDIT', 'REOPEN'], { title: 'Inspection finding not changed', body: 'The finding and any linked Operational Work Item remain unchanged.', suggestion: 'Show my open inspection findings' }),
  RECALL_MATCH_UPDATE: command('RECALL_MATCH_UPDATE', 'RECALL_MATCH_UPDATE', 'recalls.update', 'CONTRIBUTOR', 'RECALL_MATCH', ['EDIT', 'REOPEN'], { title: 'Recall match not changed', body: 'The recall match record was not changed.', suggestion: 'Show my open recall matches' }),
  DOCUMENT_PROMOTION_CONFIRM: command('DOCUMENT_PROMOTION_CONFIRM', 'DOCUMENT_PROMOTION_CONFIRM', 'document-promotion.confirm', 'CONTRIBUTOR', 'DOCUMENT_PROMOTION', ['EDIT'], { title: 'Document candidate not promoted', body: 'No extracted candidate became canonical Home Record truth.', suggestion: 'Show pending document reviews' }),
  OPERATIONAL_WORK_UPDATE: command('OPERATIONAL_WORK_UPDATE', 'OPERATIONAL_WORK_UPDATE', 'home-operations.update', 'CONTRIBUTOR', 'OPERATIONAL_WORK_ITEM', ['EDIT', 'REOPEN', 'STOP'], { title: 'Operational Work not changed', body: 'The work item lifecycle, schedule, and evidence remain unchanged.', suggestion: 'Show my home operations' }),
  ROOM_CREATE: command('ROOM_CREATE', 'ROOM_CREATE', 'room.create', 'CONTRIBUTOR', 'INVENTORY_ROOM', ['EDIT', 'STOP'], { title: 'Room not added', body: 'No room was added.', suggestion: 'Show my rooms' }),
  PROPERTY_PURCHASE_DATE_SET: command('PROPERTY_PURCHASE_DATE_SET', 'PROPERTY_PURCHASE_DATE_SET', 'property-purchase-date.set', 'OWNER', 'PROPERTY_FINANCING_PROFILE', ['EDIT', 'STOP'], { title: 'Purchase date not saved', body: 'The purchase date was not changed.', suggestion: 'What maintenance is due?' }),
  MATERIAL_SPEC_ADD: command('MATERIAL_SPEC_ADD', 'MATERIAL_SPEC_ADD', 'material-spec.add', 'CONTRIBUTOR', 'MATERIAL_SPEC', ['EDIT', 'STOP'], { title: 'Material not recorded', body: 'No material was recorded.', suggestion: 'Show my material specs' }),
  RENOVATION_CASE_START: command('RENOVATION_CASE_START', 'RENOVATION_CASE_START', 'renovation-case.start', 'CONTRIBUTOR', 'RENOVATION_CASE', ['EDIT', 'STOP'], { title: 'Renovation case not started', body: 'No renovation case was saved.', suggestion: 'Is my renovation ready to start?' }),
  HOME_RECORD_STATE_COMMAND: command('HOME_RECORD_STATE_COMMAND', 'HOME_RECORD_STATE_COMMAND', 'home-record-state.command', 'CONTRIBUTOR', 'PROPERTY_RECORD', ['EDIT', 'STOP'], { title: 'Record not changed', body: 'The home record was not changed.', suggestion: 'Show my documents' }),
  BUYER_CONTRACT_COMMAND: command('BUYER_CONTRACT_COMMAND', 'BUYER_CONTRACT_COMMAND', 'buyer-contract.command', 'CONTRIBUTOR', 'BUYER_CONTRACT_REVISION', ['EDIT', 'STOP'], { title: 'Contract revision not changed', body: 'The contract revision was not changed.', suggestion: 'Show my contract timeline' }),
  BUYER_CLOSING_DISCLOSURE_COMMAND: command('BUYER_CLOSING_DISCLOSURE_COMMAND', 'BUYER_CLOSING_DISCLOSURE_COMMAND', 'buyer-closing-disclosure.command', 'CONTRIBUTOR', 'BUYER_CLOSING_DISCLOSURE', ['EDIT', 'STOP'], { title: 'Closing Disclosure not changed', body: 'The Closing Disclosure record was not changed.', suggestion: 'What changed in my Closing Disclosure?' }),
  BUYER_LOAN_ESTIMATE_COMMAND: command('BUYER_LOAN_ESTIMATE_COMMAND', 'BUYER_LOAN_ESTIMATE_COMMAND', 'buyer-loan-estimate.command', 'CONTRIBUTOR', 'BUYER_LOAN_ESTIMATE', ['EDIT', 'STOP'], { title: 'Loan Estimate not changed', body: 'The lender offer was not changed.', suggestion: 'Show my lender offers' }),
  BUYER_PLAN_SETUP_COMMAND: command('BUYER_PLAN_SETUP_COMMAND', 'BUYER_PLAN_SETUP_COMMAND', 'buyer-plan-setup.command', 'CONTRIBUTOR', 'BUYER_PLAN_SETUP', ['EDIT', 'STOP'], { title: 'Purchase plan not changed', body: 'The purchase plan was not changed.', suggestion: 'What should I do next for this purchase?' }),
  BUYER_INSURANCE_COMMAND: command('BUYER_INSURANCE_COMMAND', 'BUYER_INSURANCE_COMMAND', 'buyer-insurance.command', 'CONTRIBUTOR', 'BUYER_INSURANCE', ['EDIT', 'STOP'], { title: 'Insurance record not changed', body: 'The closing insurance record was not changed.', suggestion: 'Show my insurance quotes for closing' }),
  BUYER_CLOSING_ITEM_COMMAND: command('BUYER_CLOSING_ITEM_COMMAND', 'BUYER_CLOSING_ITEM_COMMAND', 'buyer-closing-item.command', 'CONTRIBUTOR', 'BUYER_CLOSING_ITEM', ['EDIT', 'STOP'], { title: 'Closing item not changed', body: 'The lender condition or title issue was not added or changed.', suggestion: 'Show my financing readiness' }),
  BUYER_WALKTHROUGH_COMMAND: command('BUYER_WALKTHROUGH_COMMAND', 'BUYER_WALKTHROUGH_COMMAND', 'buyer-walkthrough.command', 'CONTRIBUTOR', 'BUYER_WALKTHROUGH', ['EDIT', 'STOP'], { title: 'Walkthrough not changed', body: 'The final walkthrough record was not changed.', suggestion: 'Show my final walkthrough readiness' }),
  DIY_PROJECT_NOTE_COMMAND: command('DIY_PROJECT_NOTE_COMMAND', 'DIY_PROJECT_NOTE_COMMAND', 'diy-project-note.command', 'CONTRIBUTOR', 'DIY_PROJECT', ['EDIT', 'STOP'], { title: 'Note not added', body: 'The DIY project note was not added.', suggestion: 'Show my DIY projects' }),
  DIY_SKILL_PROFILE_COMMAND: callerScopedCommand('DIY_SKILL_PROFILE_COMMAND', 'DIY_SKILL_PROFILE_COMMAND', 'diy-skill-profile.command', 'DIY_SKILL_PROFILE', ['EDIT', 'STOP'], { title: 'Skill levels not changed', body: 'Your DIY skill levels were not changed.', suggestion: 'Show my DIY projects' }),
  SEASONAL_ITEM_COMMAND: command('SEASONAL_ITEM_COMMAND', 'SEASONAL_ITEM_COMMAND', 'seasonal-item.command', 'CONTRIBUTOR', 'SEASONAL_CHECKLIST_ITEM', ['EDIT', 'STOP'], { title: 'Seasonal task not changed', body: 'The seasonal task was not added, snoozed, set aside or brought back.', suggestion: 'Show my seasonal maintenance tasks' }),
  WORK_REQUEST_COMMAND: callerScopedCommand('WORK_REQUEST_COMMAND', 'WORK_REQUEST_COMMAND', 'work-request.command', 'ASK_EXECUTION', ['STOP'], { title: 'Request not changed', body: 'The request was not retried or dismissed.', suggestion: 'What needs me?' }),
  SAVED_ARCHIVE_COMMAND: callerScopedCommand('SAVED_ARCHIVE_COMMAND', 'SAVED_ARCHIVE_COMMAND', 'saved-archive.command', 'SAVED_ARTIFACT_PREFERENCE', ['STOP'], { title: 'Saved list not changed', body: 'The saved result was not archived or restored.', suggestion: 'Show my saved results' }),
  NOTIFICATION_COMMAND: callerScopedCommand('NOTIFICATION_COMMAND', 'NOTIFICATION_COMMAND', 'notification.command', 'NOTIFICATION', ['STOP'], { title: 'Inbox not changed', body: 'The notification was not marked, dismissed or brought back.', suggestion: "What's new?" }),
  NOTIFICATION_SETTINGS_COMMAND: callerScopedCommand('NOTIFICATION_SETTINGS_COMMAND', 'NOTIFICATION_SETTINGS_COMMAND', 'notification.settings.command', 'NOTIFICATION_PREFERENCE', ['EDIT', 'STOP'], { title: 'Settings not changed', body: 'Your notification settings were not changed.', suggestion: 'Show my notification settings' }),
  HOME_RECORD_EXPORT_SHARE: command('HOME_RECORD_EXPORT_SHARE', 'HOME_RECORD_EXPORT_SHARE', 'home-record-export-share.command', 'CONTRIBUTOR', 'HOME_REPORT_EXPORT', ['STOP'], { title: 'Sharing not changed', body: 'No share link was created or stopped.', suggestion: 'Is my home record export ready?' }),
  HOME_RECORD_EXPORT: command('HOME_RECORD_EXPORT', 'HOME_RECORD_EXPORT', 'home-record-export.command', 'CONTRIBUTOR', 'HOME_REPORT_EXPORT', ['STOP'], { title: 'Export not created', body: 'No export was created.', suggestion: 'Is my home record export ready?' }),
  HOME_WORK_ITEM_COMMAND: command('HOME_WORK_ITEM_COMMAND', 'HOME_WORK_ITEM_COMMAND', 'home-work-item.command', 'CONTRIBUTOR', 'OPERATIONAL_WORK_ITEM', ['EDIT', 'STOP'], { title: 'Work item not changed', body: 'No work item was snoozed, rescheduled or accepted.', suggestion: 'Show my home operations work items' }),
  INSPECTION_FINDING_DECISION_COMMAND: command('INSPECTION_FINDING_DECISION_COMMAND', 'INSPECTION_FINDING_DECISION_COMMAND', 'inspection-finding-decision.command', 'CONTRIBUTOR', 'INSPECTION_FINDING', ['EDIT', 'STOP'], { title: 'Finding not changed', body: 'The inspection finding was not changed.', suggestion: 'Show my inspection reports' }),
  INSPECTION_REPORT_COMMAND: command('INSPECTION_REPORT_COMMAND', 'INSPECTION_REPORT_COMMAND', 'inspection-report.command', 'CONTRIBUTOR', 'INSPECTION_REPORT', ['EDIT', 'STOP'], { title: 'Report not confirmed', body: 'The inspection report was not confirmed.', suggestion: 'Show my inspection reports' }),
  SELLER_PREP_CASE_COMMAND: command('SELLER_PREP_CASE_COMMAND', 'SELLER_PREP_CASE_COMMAND', 'seller-prep-case.command', 'CONTRIBUTOR', 'PROPERTY_SALE_CASE', ['EDIT', 'STOP'], { title: 'Sale case not changed', body: 'The sale case was not started or changed.', suggestion: 'Show my seller prep checklist' }),
  CLAIM_ACTIVITY_COMMAND: command('CLAIM_ACTIVITY_COMMAND', 'CLAIM_ACTIVITY_COMMAND', 'claim-activity.command', 'CONTRIBUTOR', 'CLAIM', ['EDIT', 'STOP'], { title: 'Claim not changed', body: 'No checklist item or note was changed.', suggestion: 'Show my claims' }),
  DO_NOTHING_SCENARIO_COMMAND: command('DO_NOTHING_SCENARIO_COMMAND', 'DO_NOTHING_SCENARIO_COMMAND', 'do-nothing-scenario.command', 'CONTRIBUTOR', 'DO_NOTHING_SCENARIO', ['EDIT', 'STOP'], { title: 'Scenario not changed', body: 'No scenario was saved, changed or deleted.', suggestion: 'Show my do-nothing simulation' }),
  HOME_HABIT_PREFERENCES_COMMAND: command('HOME_HABIT_PREFERENCES_COMMAND', 'HOME_HABIT_PREFERENCES_COMMAND', 'home-habit-coach.preferences', 'CONTRIBUTOR', 'PROPERTY_HABIT_PREFERENCE', ['EDIT', 'STOP'], { title: 'Coach settings not changed', body: 'The Home Habit Coach settings were not changed.', suggestion: 'Show my home habits' }),
  FINANCING_PROFILE_COMMAND: command('FINANCING_PROFILE_COMMAND', 'FINANCING_PROFILE_COMMAND', 'financing-profile.command', 'OWNER', 'PROPERTY_FINANCING_PROFILE', ['EDIT', 'STOP'], { title: 'Financing profile not changed', body: 'No mortgage or purchase detail was changed.', suggestion: 'Show my financing' }),
  SELL_HOLD_RENT_COMMAND: command('SELL_HOLD_RENT_COMMAND', 'SELL_HOLD_RENT_COMMAND', 'sell-hold-rent.command', 'CONTRIBUTOR', 'SELL_HOLD_RENT_PLAN', ['EDIT', 'STOP'], { title: 'Comparison not changed', body: 'No scenario assumption or tracked decision plan was changed.', suggestion: 'Should I sell, hold, or rent my home?' }),
  HOME_BRIEFING_SHARE_COMMAND: command('HOME_BRIEFING_SHARE_COMMAND', 'HOME_BRIEFING_SHARE_COMMAND', 'home-briefing.share', 'OWNER', 'HOME_BRIEFING_SHARE', ['REVOKE'], { title: 'Link not changed', body: 'No briefing link was created or stopped.', suggestion: 'Show my home briefing' }),
  HOA_COMPLIANCE_COMMAND: command('HOA_COMPLIANCE_COMMAND', 'HOA_COMPLIANCE_COMMAND', 'hoa-compliance.command', 'CONTRIBUTOR', 'HOA_RECORD', ['EDIT', 'STOP'], { title: 'HOA record not changed', body: 'No HOA record was changed.', suggestion: 'Show my HOA compliance' }),
  HOME_BRIEFING_COMMAND: callerScopedCommand('HOME_BRIEFING_COMMAND', 'HOME_BRIEFING_COMMAND', 'home-briefing.command', 'HOME_BRIEFING', ['EDIT', 'STOP'], { title: 'Briefing not changed', body: 'Your briefing was not changed.', suggestion: 'Show my home briefing' }),
  NEIGHBORHOOD_INTERACTION_COMMAND: callerScopedCommand('NEIGHBORHOOD_INTERACTION_COMMAND', 'NEIGHBORHOOD_INTERACTION_COMMAND', 'neighborhood-interaction.command', 'PROPERTY_LOCAL_OBSERVATION_STATE', ['EDIT', 'STOP'], { title: 'Change not updated', body: 'Your view of this local change was not changed.', suggestion: 'Show what is changing around my home' }),
  PAST_HAZARD_OUTCOME_COMMAND: command('PAST_HAZARD_OUTCOME_COMMAND', 'PAST_HAZARD_OUTCOME_COMMAND', 'past-hazard.command', 'CONTRIBUTOR', 'PROPERTY_HAZARD_OUTCOME', ['EDIT', 'STOP'], { title: 'Observation not recorded', body: 'No observation was recorded.', suggestion: 'Show my past hazard exposure' }),
  RENOVATION_READINESS_COMMAND: command('RENOVATION_READINESS_COMMAND', 'RENOVATION_READINESS_COMMAND', 'renovation-readiness.command', 'CONTRIBUTOR', 'RENOVATION_READINESS_ITEM', ['EDIT', 'STOP'], { title: 'Readiness not changed', body: 'No readiness item was changed.', suggestion: 'Show my renovation permit readiness' }),
  SAVINGS_BENEFIT_COMMAND: command('SAVINGS_BENEFIT_COMMAND', 'SAVINGS_BENEFIT_COMMAND', 'savings-benefit.command', 'CONTRIBUTOR', 'SAVINGS_BENEFIT_ACTION', ['EDIT', 'STOP'], { title: 'Savings not changed', body: 'No savings record was changed.', suggestion: 'Show my savings opportunities' }),
  PROPERTY_TAX_APPEAL_COMMAND: command('PROPERTY_TAX_APPEAL_COMMAND', 'PROPERTY_TAX_APPEAL_COMMAND', 'property-tax.appeal-command', 'CONTRIBUTOR', 'PROPERTY_TAX_APPEAL_CASE', ['EDIT', 'STOP'], { title: 'Appeal not changed', body: 'No appeal step was recorded.', suggestion: 'Show my property tax appeal readiness' }),
  PROPERTY_TAX_COMPARABLE_COMMAND: command('PROPERTY_TAX_COMPARABLE_COMMAND', 'PROPERTY_TAX_COMPARABLE_COMMAND', 'property-tax.comparable-command', 'CONTRIBUTOR', 'PROPERTY_TAX_APPEAL_COMPARABLE', ['EDIT', 'STOP'], { title: 'Comparable not added', body: 'No comparable sale was recorded.', suggestion: 'Show my property tax appeal readiness' }),
  STATUS_BOARD_COMMAND: command('STATUS_BOARD_COMMAND', 'STATUS_BOARD_COMMAND', 'status-board.command', 'CONTRIBUTOR', 'HOME_ITEM_STATUS', ['EDIT', 'STOP'], { title: 'Board not changed', body: 'No correction was saved and the board was not refreshed.', suggestion: 'Show my status board' }),
  CAPITAL_TIMELINE_COMMAND: command('CAPITAL_TIMELINE_COMMAND', 'CAPITAL_TIMELINE_COMMAND', 'capital-timeline.command', 'CONTRIBUTOR', 'CAPITAL_TIMELINE_OVERRIDE', ['EDIT', 'STOP'], { title: 'Timeline not changed', body: 'No adjustment was saved or removed.', suggestion: 'How is my reserve fund doing?' }),
  INSPECTION_REPORT_REVIEW: command('INSPECTION_REPORT_REVIEW', 'INSPECTION_REPORT_REVIEW', 'inspection-report.review', 'CONTRIBUTOR', 'INSPECTION_REPORT_REVIEW', [], { title: 'Report not marked as reviewed', body: 'The inspection report was not marked as reviewed.', suggestion: 'Show my guided journeys' }),
  GUIDANCE_STEP_DECLARE: command('GUIDANCE_STEP_DECLARE', 'GUIDANCE_STEP_DECLARE', 'guidance-step.declare', 'CONTRIBUTOR', 'GUIDANCE_STEP_DECLARE', [], { title: "Declaration not recorded", body: "Your declaration was not recorded.", suggestion: 'Show my guided journeys' }),
  INSPECTION_FINDINGS_CHECK: command('INSPECTION_FINDINGS_CHECK', 'INSPECTION_FINDINGS_CHECK', 'inspection-findings.check', 'CONTRIBUTOR', 'INSPECTION_FINDINGS_CHECK', [], { title: "Step not completed", body: "The \"Act on findings\" step was not completed.", suggestion: 'Show my guided journeys' }),
  COVERAGE_RECORD_CHECK: command('COVERAGE_RECORD_CHECK', 'COVERAGE_RECORD_CHECK', 'coverage-record.check', 'CONTRIBUTOR', 'COVERAGE_RECORD_CHECK', [], { title: "Step not completed", body: "The coverage step was not completed.", suggestion: 'Show my guided journeys' }),
  COVERAGE_TERM_REVIEW: command('COVERAGE_TERM_REVIEW', 'COVERAGE_TERM_REVIEW', 'coverage-term.review', 'CONTRIBUTOR', 'COVERAGE_TERM_REVIEW', [], { title: "Coverage terms not marked as reviewed", body: "Your current coverage terms were not marked as reviewed.", suggestion: 'Show my guided journeys' }),
  INVENTORY_ITEM_RECORD_LINK: command('INVENTORY_ITEM_RECORD_LINK', 'INVENTORY_ITEM_RECORD_LINK', 'inventory.record-link', 'CONTRIBUTOR', 'PROPERTY_RECORD_LINK', [], { title: 'Record not attached', body: 'The Home Record was not attached to the item.', suggestion: 'Show my home inventory' }),
  MAINTENANCE_EVIDENCE_ATTACH: command('MAINTENANCE_EVIDENCE_ATTACH', 'MAINTENANCE_EVIDENCE_ATTACH', 'maintenance.evidence-attach', 'CONTRIBUTOR', 'MAINTENANCE_EVIDENCE_ATTACH', [], { title: "Evidence not attached", body: "The evidence was not attached to the maintenance task.", suggestion: 'Show my guided journeys' }),
  COVERAGE_ANALYSIS_RUN: command('COVERAGE_ANALYSIS_RUN', 'COVERAGE_ANALYSIS_RUN', 'coverage.analysis-run', 'CONTRIBUTOR', 'COVERAGE_ANALYSIS', [], { title: 'Coverage check not run', body: 'No coverage check was run and nothing was saved.', suggestion: 'Show my guided journeys' }),
  COVERAGE_COMMAND: command('COVERAGE_COMMAND', 'COVERAGE_COMMAND', 'coverage.command', 'CONTRIBUTOR', 'COVERAGE_COMPARISON', ['EDIT', 'STOP'], { title: 'Coverage not changed', body: 'No coverage review, comparison, decision or coverage-status correction was saved.', suggestion: 'Show my coverage comparison' }),
  HOME_UPGRADE_COMMAND: command('HOME_UPGRADE_COMMAND', 'HOME_UPGRADE_COMMAND', 'home-digital-twin.command', 'CONTRIBUTOR', 'HOME_UPGRADE_SCENARIO', ['EDIT', 'STOP'], { title: 'Option not changed', body: 'No upgrade option was changed.', suggestion: 'Show my upgrade planner options' }),
  PERMIT_TRACKER_COMMAND: command('PERMIT_TRACKER_COMMAND', 'PERMIT_TRACKER_COMMAND', 'permits.command', 'CONTRIBUTOR', 'PERMIT_RECORD', ['EDIT', 'STOP'], { title: 'Permit not changed', body: 'No permit was added, changed or removed.', suggestion: 'Show my permits' }),
  NEGOTIATION_SHIELD_BUYER_COMMAND: command('NEGOTIATION_SHIELD_BUYER_COMMAND', 'NEGOTIATION_SHIELD_BUYER_COMMAND', 'negotiation-shield.buyer', 'CONTRIBUTOR', 'NEGOTIATION_SHIELD_BUYER_FINDING', ['EDIT', 'STOP'], { title: 'Negotiation not changed', body: 'No negotiation was started and no outcome was recorded.', suggestion: 'What is still in negotiation with the seller?' }),
  PRICE_FINALIZATION_COMMAND: command('PRICE_FINALIZATION_COMMAND', 'PRICE_FINALIZATION_COMMAND', 'price-finalization.command', 'CONTRIBUTOR', 'PRICE_FINALIZATION', ['EDIT', 'STOP'], { title: 'Price record not changed', body: 'No price record was started, changed or finalized.', suggestion: 'Show my price finalizations' }),
  QUOTE_COMPARISON_COMMAND: command('QUOTE_COMPARISON_COMMAND', 'QUOTE_COMPARISON_COMMAND', 'quote-comparison.command', 'CONTRIBUTOR', 'QUOTE_COMPARISON_QUOTE', ['EDIT', 'STOP'], { title: 'Comparison not changed', body: 'No proposal was added, selected, changed or removed.', suggestion: 'Compare my service quotes' }),
  ENVIRONMENT_REPORT_COMMAND: command('ENVIRONMENT_REPORT_COMMAND', 'ENVIRONMENT_REPORT_COMMAND', 'environment-report.command', 'CONTRIBUTOR', 'WEATHER_PREPARATION', ['EDIT', 'REOPEN', 'STOP'], { title: 'Environment Report not changed', body: 'No weather preparation checklist or HVAC filter maintenance record was changed.', suggestion: 'Show my environment report' }),
  NEGOTIATION_SHIELD_CASE_ATTACH: command('NEGOTIATION_SHIELD_CASE_ATTACH', 'NEGOTIATION_SHIELD_CASE_ATTACH', 'negotiation-shield.attach', 'CONTRIBUTOR', 'NEGOTIATION_SHIELD_DOCUMENT', ['EDIT', 'STOP'], { title: 'Document not attached', body: 'No document was attached.', suggestion: 'Show my negotiation shield cases' }),
  NEGOTIATION_SHIELD_CASE_UPDATE: command('NEGOTIATION_SHIELD_CASE_UPDATE', 'NEGOTIATION_SHIELD_CASE_UPDATE', 'negotiation-shield.update', 'CONTRIBUTOR', 'NEGOTIATION_SHIELD_INPUT', ['EDIT', 'STOP'], { title: 'Details not changed', body: 'No saved details were changed.', suggestion: 'Show my negotiation shield cases' }),
  NEGOTIATION_SHIELD_CASE_ANALYZE: command('NEGOTIATION_SHIELD_CASE_ANALYZE', 'NEGOTIATION_SHIELD_CASE_ANALYZE', 'negotiation-shield.analyze', 'CONTRIBUTOR', 'NEGOTIATION_SHIELD_ANALYSIS', [], { title: 'Analysis not run', body: 'No analysis was run and nothing was saved.', suggestion: 'Show my negotiation shield cases' }),
  NEGOTIATION_SHIELD_CASE_START: command('NEGOTIATION_SHIELD_CASE_START', 'NEGOTIATION_SHIELD_CASE_START', 'negotiation-shield.start', 'CONTRIBUTOR', 'NEGOTIATION_SHIELD_CASE', ['EDIT', 'STOP'], { title: 'Review not started', body: 'No negotiation review was saved.', suggestion: 'Show my negotiation shield cases' }),
  HOME_HABITS_GENERATE: command('HOME_HABITS_GENERATE', 'HOME_HABITS_GENERATE', 'home-habits.generate', 'CONTRIBUTOR', 'HOME_HABIT', ['STOP'], { title: 'Habits not suggested', body: 'No habit was suggested.', suggestion: 'Show my home habits' }),
  HOME_DIGITAL_WILL_CREATE: command('HOME_DIGITAL_WILL_CREATE', 'HOME_DIGITAL_WILL_CREATE', 'home-digital-will.create', 'CONTRIBUTOR', 'HOME_DIGITAL_WILL', ['STOP'], { title: 'Plan not changed', body: 'The Home Continuity Plan was not changed.', suggestion: 'Show my home continuity plan' }),
  DO_NOTHING_SIMULATION_RUN: command('DO_NOTHING_SIMULATION_RUN', 'DO_NOTHING_SIMULATION_RUN', 'do-nothing-simulator.run', 'CONTRIBUTOR', 'DO_NOTHING_SIMULATION_RUN', ['EDIT', 'STOP'], { title: 'Simulation not run', body: 'No simulation was run.', suggestion: 'Show my do-nothing simulation' }),
  SERVICE_PRICE_CHECK_RUN: command('SERVICE_PRICE_CHECK_RUN', 'SERVICE_PRICE_CHECK_RUN', 'service-price-radar.check', 'CONTRIBUTOR', 'SERVICE_RADAR_CHECK', ['EDIT', 'STOP'], { title: 'Quote not checked', body: 'No quote was checked.', suggestion: 'Show my service price radar' }),
  MATERIAL_SPEC_UPDATE: command('MATERIAL_SPEC_UPDATE', 'MATERIAL_SPEC_UPDATE', 'material-spec.update', 'CONTRIBUTOR', 'MATERIAL_SPEC', ['EDIT', 'STOP'], { title: 'Material not changed', body: 'The material was not changed.', suggestion: 'Show my material specs' }),
  HOME_PLANT_ADD: command('HOME_PLANT_ADD', 'HOME_PLANT_ADD', 'home-plant.add', 'CONTRIBUTOR', 'HOME_PLANT', ['EDIT', 'STOP'], { title: 'Plant not added', body: 'No plant was added.', suggestion: 'Show my plant care outlook' }),
  ROOM_PLANT_RECOMMENDATIONS: command('ROOM_PLANT_RECOMMENDATIONS', 'ROOM_PLANT_RECOMMENDATIONS', 'plant-advisor.room-recommendations', 'CONTRIBUTOR', 'ROOM_PLANT_RECOMMENDATION_SET', ['EDIT', 'STOP'], { title: 'Plant recommendations not changed', body: 'No room profile, recommendation status, or home plant was changed.', suggestion: 'Find plants that fit a room' }),
  OWNERSHIP_COST_COMMAND: command('OWNERSHIP_COST_COMMAND', 'OWNERSHIP_COST_COMMAND', 'ownership-costs.command', 'CONTRIBUTOR', 'OWNERSHIP_COST_RECORD', ['EDIT', 'STOP'], { title: 'Ownership Costs not changed', body: 'No ownership-cost planning record was changed.', suggestion: 'Show my ownership costs' }),
  RESERVE_FUND_COMMAND: command('RESERVE_FUND_COMMAND', 'RESERVE_FUND_COMMAND', 'reserve-fund.command', 'CONTRIBUTOR', 'HOME_RESERVE_FUND', ['EDIT'], { title: 'Reserve Fund not changed', body: 'No reserve balance, ledger entry, allocation, or planning setting was changed.', suggestion: 'Show my reserve fund' }),
  PROPERTY_BRIEF_COMMAND: command('PROPERTY_BRIEF_COMMAND', 'PROPERTY_BRIEF_COMMAND', 'property-brief.command', 'CONTRIBUTOR', 'PROPERTY_BRIEF', ['EDIT', 'REVOKE'], { title: 'Property Brief not changed', body: 'No snapshot, share link, recipient access, or recipient-visible content was changed.', suggestion: 'Show my property briefs' }),
  PROJECT_TRACKER_CREATE: command('PROJECT_TRACKER_CREATE', 'PROJECT_TRACKER_CREATE', 'project-tracker.create', 'CONTRIBUTOR', 'PROJECT_RECORD', ['EDIT', 'STOP'], { title: 'Project not started', body: 'No project or milestone was created.', suggestion: 'Show my project tracker' }),
  PROJECT_TRACKER_COMMAND: command('PROJECT_TRACKER_COMMAND', 'PROJECT_TRACKER_COMMAND', 'project-tracker.command', 'CONTRIBUTOR', 'PROJECT_RECORD', ['EDIT', 'PAUSE', 'RESUME', 'STOP'], { title: 'Project not changed', body: 'The tracked project record remains unchanged.', suggestion: 'Show my project tracker' }),
  HOME_JOURNEY_SET: command('HOME_JOURNEY_SET', 'HOME_JOURNEY_SET', 'home-journey.set', 'CONTRIBUTOR', 'PROPERTY_ONBOARDING', ['EDIT', 'STOP'], { title: 'Home journey not saved', body: 'The home journey was not changed.', suggestion: 'How complete is my home record?' }),
  INVENTORY_ITEM_CREATE: command('INVENTORY_ITEM_CREATE', 'INVENTORY_ITEM_CREATE', 'inventory.create', 'CONTRIBUTOR', 'INVENTORY_ITEM', ['EDIT', 'STOP'], { title: 'Item not added', body: 'No inventory item was added.', suggestion: 'Show my inventory' }),
  PROPERTY_CONTEXT_AREA_CAPTURE: command('PROPERTY_CONTEXT_AREA_CAPTURE', 'PROPERTY_CONTEXT_AREA_CAPTURE', 'property-context.area-capture', 'CONTRIBUTOR', 'PROPERTY_CONTEXT', ['EDIT', 'STOP'], { title: 'Home detail not saved', body: 'No home detail was saved.', suggestion: 'How complete is my home record?' }),
  ROOM_RENAME: command('ROOM_RENAME', 'ROOM_RENAME', 'room.rename', 'CONTRIBUTOR', 'INVENTORY_ROOM', ['EDIT', 'STOP'], { title: 'Room not renamed', body: 'The room was not changed.', suggestion: 'Show my rooms' }),
  WARRANTY_UPDATE: command('WARRANTY_UPDATE', 'WARRANTY_UPDATE', 'warranty.update', 'CONTRIBUTOR', 'WARRANTY', ['EDIT', 'STOP'], { title: 'Warranty not changed', body: 'The warranty record was not changed.', suggestion: 'Show my warranties' }),
  HOME_EVENT_CORRECT: command('HOME_EVENT_CORRECT', 'HOME_EVENT_CORRECT', 'home-event.correct', 'CONTRIBUTOR', 'HOME_EVENT', ['EDIT', 'STOP'], { title: 'Timeline event not changed', body: 'The home timeline event was not changed.', suggestion: 'Show my home timeline' }),
  HOME_EVENT_UPDATE: command('HOME_EVENT_UPDATE', 'HOME_EVENT_UPDATE', 'home-event.update', 'CONTRIBUTOR', 'HOME_EVENT', ['EDIT', 'STOP'], { title: 'Timeline event not changed', body: 'The home timeline event was not changed.', suggestion: 'Show my home timeline' }),
  HOME_EVENT_VISIBILITY: command('HOME_EVENT_VISIBILITY', 'HOME_EVENT_VISIBILITY', 'home-event.visibility', 'CONTRIBUTOR', 'HOME_EVENT', ['EDIT', 'STOP'], { title: 'Visibility not changed', body: 'Who can see the timeline event was not changed.', suggestion: 'Show my home timeline' }),
  INVENTORY_ITEM_CORRECT: command('INVENTORY_ITEM_CORRECT', 'INVENTORY_ITEM_CORRECT', 'inventory.item-correct', 'CONTRIBUTOR', 'INVENTORY_ITEM', ['EDIT', 'STOP'], { title: 'Inventory record not changed', body: 'The inventory item was not changed.', suggestion: 'Show my home inventory' }),
  SELLER_PREP_ITEM_DECISION: command('SELLER_PREP_ITEM_DECISION', 'SELLER_PREP_ITEM_DECISION', 'seller-prep.item-decision', 'CONTRIBUTOR', 'SALE_READINESS_ITEM', ['REOPEN'], { title: 'Checklist item not changed', body: 'The seller-prep checklist item was not changed.', suggestion: 'Check my sale readiness' }),
  // Ask Cozy Stage 3, Phase 2 (implementation plan §8/§4.1; FRD §19/§20).
  // correctionModes: ['EDIT'] describes intent, not a wired mechanism --
  // §4.1 confirmed the correctionModes vocabulary itself is entirely
  // unconsumed metadata (nothing reads it to drive dispatch). The real
  // correction path is PropertyFactEvidence's existing supersededAt chain /
  // HomeEvent's existing supersedesEventId/isCurrent chain, not yet wired
  // for these two operations as of this slice (implementation plan §8's
  // status note) -- EDIT here just keeps this registry's own completeness
  // convention (every material command declares a correction affordance)
  // truthful about what's intended.
  CAPTURE_FACT_CONFIRM: command('CAPTURE_FACT_CONFIRM', 'CAPTURE_FACT_CONFIRM', 'capture.fact.confirm', 'CONTRIBUTOR', 'PROPERTY_FACT_EVIDENCE', ['EDIT'], { title: 'Fact not recorded', body: 'No property fact or evidence record was changed.', suggestion: 'Show my property record' }),
  CAPTURE_EVENT_CONFIRM: command('CAPTURE_EVENT_CONFIRM', 'CAPTURE_EVENT_CONFIRM', 'capture.event.confirm', 'CONTRIBUTOR', 'HOME_EVENT', ['EDIT'], { title: 'Event not recorded', body: 'No home timeline event was created.', suggestion: 'Show my home timeline' }),
  CAPTURE_WARRANTY_CONFIRM: command('CAPTURE_WARRANTY_CONFIRM', 'CAPTURE_WARRANTY_CONFIRM', 'capture.warranty.confirm', 'CONTRIBUTOR', 'WARRANTY', ['EDIT'], { title: 'Warranty not recorded', body: 'No warranty record was created.', suggestion: 'Show my property record' }),
  // Ask Cozy Stage 3, Phase 2 external review (implementation plan §8/§4.2;
  // FRD §23's UPLOAD_EVIDENCE resolution). correctionModes: ['EDIT'] is the
  // SAME "describes intent, not a wired mechanism" placeholder
  // CAPTURE_FACT_CONFIRM/CAPTURE_EVENT_CONFIRM already use above (§4.1: this
  // vocabulary is entirely unconsumed metadata, nothing reads it to drive
  // dispatch) -- kept here only so this registry's own completeness
  // invariant (every material command declares a correction affordance,
  // enforced by askGovernance.test.js) stays satisfied. Unlike FACT/EVENT,
  // there is genuinely no domain-level correction chain at all for a
  // HomeEventEvidence row (no supersession/supersedesEventId equivalent) --
  // the closest real "edit" is removing/re-attaching a document via the
  // traditional property record UI, outside Ask entirely.
  CAPTURE_EVIDENCE_CONFIRM: command('CAPTURE_EVIDENCE_CONFIRM', 'CAPTURE_EVIDENCE_CONFIRM', 'capture.evidence.confirm', 'CONTRIBUTOR', 'HOME_EVENT_EVIDENCE', ['EDIT'], { title: 'Evidence not attached', body: 'No document was attached as evidence to the home timeline event.', suggestion: 'Show my home timeline' }),
  // REOPEN: moving an event off "done" is left to the traditional page (its Save/Dismiss do it); Ask's direct
  // state write refuses a done event rather than silently undoing it.
  HOME_EVENT_RADAR_MARK_DONE: command('HOME_EVENT_RADAR_MARK_DONE', 'HOME_EVENT_RADAR_MARK_DONE', 'home-event-radar.mark-done', 'CONTRIBUTOR', 'PROPERTY_RADAR_STATE', ['REOPEN'], { title: 'Event not marked done', body: 'The event and this property\'s radar risk were not changed.', suggestion: 'Show my home event radar feed' }),
  // REOPEN: a skipped, completed or dismissed habit can be reopened on the Home Habit Coach page; Ask offers no reopen.
  HOME_HABIT_UPDATE: command('HOME_HABIT_UPDATE', 'HOME_HABIT_UPDATE', 'home-habits.update', 'CONTRIBUTOR', 'PROPERTY_HABIT', ['REOPEN'], { title: 'Habit not changed', body: 'The habit and your maintenance routine were not changed.', suggestion: 'Show my home habits' }),
  // REVERSE: an added task can be removed from Maintenance, or the checklist dismissed, on the Seasonal Checklist page (its remove and dismiss
  // services); Ask only sets the checklist up.
  SEASONAL_CHECKLIST_SETUP: command('SEASONAL_CHECKLIST_SETUP', 'SEASONAL_CHECKLIST_SETUP', 'seasonal.checklist-setup', 'OWNER', 'SEASONAL_CHECKLIST', ['REVERSE'], { title: 'Checklist not set up', body: 'No seasonal checklist or maintenance task was created.', suggestion: 'Show my seasonal checklist' }),
  // EDIT: the created or linked task is corrected in Maintenance. There is no unlink (the traditional page has none).
  HOME_EVENT_RADAR_TASK: command('HOME_EVENT_RADAR_TASK', 'HOME_EVENT_RADAR_TASK', 'home-event-radar.task', 'CONTRIBUTOR', 'PROPERTY_RADAR_TASK_LINK', ['EDIT'], { title: 'Nothing planned', body: 'No maintenance task was added or linked.', suggestion: 'Show my home event radar feed' }),
  HOME_EVENT_RADAR_PREFERENCES: command('HOME_EVENT_RADAR_PREFERENCES', 'HOME_EVENT_RADAR_PREFERENCES', 'home-event-radar.preferences', 'CONTRIBUTOR', 'PROPERTY_RADAR_NOTIFICATION_PREFERENCE', ['EDIT'], { title: 'Settings not saved', body: 'Your Home Event Radar notification settings were not changed.', suggestion: 'Show my home event radar feed' }),
  // REOPEN: a skipped step can be reopened on the Guidance Overview page (SKIPPED to PENDING); Ask does not offer that yet.
  GUIDANCE_STEP_SKIP: command('GUIDANCE_STEP_SKIP', 'GUIDANCE_STEP_SKIP', 'guidance-overview.step-skip', 'CONTRIBUTOR', 'GUIDANCE_JOURNEY_STEP', ['REOPEN'], { title: 'Step not skipped', body: 'The guided journey step was not changed.', suggestion: 'Show my guided journeys' }),
  GUIDANCE_STEP_ACKNOWLEDGE: command('GUIDANCE_STEP_ACKNOWLEDGE', 'GUIDANCE_STEP_ACKNOWLEDGE', 'guidance-overview.step-acknowledge', 'CONTRIBUTOR', 'GUIDANCE_JOURNEY_STEP', [], { title: 'Step not marked as reviewed', body: 'The guided journey step was not changed.', suggestion: 'Show my guided journeys' }),
  GUIDANCE_JOURNEY_DISMISS: command('GUIDANCE_JOURNEY_DISMISS', 'GUIDANCE_JOURNEY_DISMISS', 'guidance-overview.journey-dismiss', 'CONTRIBUTOR', 'GUIDANCE_JOURNEY', [], { title: 'Journey not dismissed', body: 'The guided journey was not changed.', suggestion: 'Show my guided journeys' }),
  // REOPEN: a step marked done or skipped can be reopened on the project page; Ask offers no reopen yet (a later step), so this declares the correction path only.
  DIY_STEP_UPDATE: command('DIY_STEP_UPDATE', 'DIY_STEP_UPDATE', 'diy.step-update', 'CONTRIBUTOR', 'DIY_PROJECT_STEP', ['REOPEN'], { title: 'Step not changed', body: 'The DIY project step was not changed.', suggestion: 'Show my DIY projects' }),
  // No correction mode: a finished, stopped or handed-off project cannot be reopened anywhere in the product (claimOpenProject refuses any closed status).
  DIY_PROJECT_COMPLETE: command('DIY_PROJECT_COMPLETE', 'DIY_PROJECT_COMPLETE', 'diy.project-complete', 'CONTRIBUTOR', 'DIY_PROJECT', [], { title: 'Project not finished', body: 'The project was not changed.', suggestion: 'Show my DIY projects' }),
  DIY_PROJECT_ABANDON: command('DIY_PROJECT_ABANDON', 'DIY_PROJECT_ABANDON', 'diy.project-abandon', 'CONTRIBUTOR', 'DIY_PROJECT', [], { title: 'Project not changed', body: 'The project was not stopped or handed off.', suggestion: 'Show my DIY projects' }),
  // STOP: a started project can be stopped or handed off from its guide or the project page; nothing undoes or deletes it.
  DIY_PROJECT_START: command('DIY_PROJECT_START', 'DIY_PROJECT_START', 'diy.project-start', 'CONTRIBUTOR', 'DIY_PROJECT', ['STOP'], { title: 'Project not started', body: 'No project was created.', suggestion: 'Show the DIY projects I can start' }),
  DIY_COMPLETION_RECOVER: command('DIY_COMPLETION_RECOVER', 'DIY_COMPLETION_RECOVER', 'diy.completion-recover', 'CONTRIBUTOR', 'DIY_PROJECT', [], { title: 'Nothing queued again', body: 'No records were queued again and the project was not changed.', suggestion: 'Show my DIY projects' }),
  HOME_EVENT_RADAR_FEEDBACK: command('HOME_EVENT_RADAR_FEEDBACK', 'HOME_EVENT_RADAR_FEEDBACK', 'home-event-radar.feedback', 'CONTRIBUTOR', 'PROPERTY_RADAR_FEEDBACK', ['EDIT'], { title: 'Feedback not sent', body: 'No feedback was recorded for this event.', suggestion: 'Show my home event radar feed' }),
});

const BY_OPERATION = new Map(Object.values(ASK_DOMAIN_COMMAND_REGISTRY).map((definition) => [definition.operationId, definition]));

export function getAskDomainCommandByOperation(operationId: string): AskDomainCommandDefinition | null {
  return BY_OPERATION.get(operationId) ?? null;
}

export function validateAskDomainCommandRegistry(): string[] {
  const issues: string[] = [];
  const operationIds = new Set<string>();
  for (const definition of Object.values(ASK_DOMAIN_COMMAND_REGISTRY)) {
    if (operationIds.has(definition.operationId)) issues.push(`${definition.id}: duplicate operation`);
    operationIds.add(definition.operationId);
    if (!definition.adapterKey || !definition.artifactType || !definition.cancellation.title || !definition.cancellation.body) issues.push(`${definition.id}: incomplete adapter contract`);
    if (definition.material && !definition.supportsCancelBeforeExecution) issues.push(`${definition.id}: material command cannot be cancelled`);
  }
  return issues;
}
