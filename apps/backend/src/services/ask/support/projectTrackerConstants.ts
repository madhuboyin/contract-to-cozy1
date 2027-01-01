export const PROJECT_TRACKER_CREATE_MESSAGE = 'Start a tracked home project.';
export const PROJECT_TRACKER_CREATE_ACTION_ID = 'project-tracker-create';
/** The same form, opened with "You or your household" already chosen. */
export const PROJECT_TRACKER_CREATE_DIY_MESSAGE = 'Start a tracked home project I will do myself.';
export const PROJECT_TRACKER_CREATE_DIY_ACTION = {
  id: 'project-tracker-create-diy', label: 'Start my own project', interactionType: 'START_WORKFLOW' as const, message: PROJECT_TRACKER_CREATE_DIY_MESSAGE,
  operationId: 'PROJECT_TRACKER_CREATE', style: 'SECONDARY' as const,
};
export const PROJECT_TRACKER_CREATE_CAPTURE_KEY = 'PROJECT_TRACKER_CREATE_INPUTS';
export const PROJECT_TRACKER_COMMAND_MESSAGE = 'Manage this tracked project.';
export const PROJECT_TRACKER_ACTION_IDS = {
  START: 'project-tracker-start', PAUSE: 'project-tracker-pause', RESUME: 'project-tracker-resume', CANCEL: 'project-tracker-cancel',
  ADD_MILESTONE: 'project-tracker-add-milestone', COMPLETE_MILESTONE: 'project-tracker-complete-milestone',
  MARK_PAYMENT_PAID: 'project-tracker-mark-payment-paid', LOG_PROGRESS: 'project-tracker-log-progress',
  LOG_ISSUE: 'project-tracker-log-issue', RESOLVE_ISSUE: 'project-tracker-resolve-issue',
  ADD_PAYMENT: 'project-tracker-add-payment', ADD_CHANGE_ORDER: 'project-tracker-add-change-order',
  REVIEW_CHANGE_ORDER: 'project-tracker-review-change-order', APPROVE_CHANGE_ORDER: 'project-tracker-approve-change-order',
  REJECT_CHANGE_ORDER: 'project-tracker-reject-change-order', VOID_CHANGE_ORDER: 'project-tracker-void-change-order',
  COMPLETE_PROJECT: 'project-tracker-complete-project', SHARE_CLOSEOUT: 'project-tracker-share-closeout',
  EDIT_PROJECT: 'project-tracker-edit-project', EDIT_MILESTONE: 'project-tracker-edit-milestone', DELETE_MILESTONE: 'project-tracker-delete-milestone',
  EDIT_PAYMENT: 'project-tracker-edit-payment', DELETE_PAYMENT: 'project-tracker-delete-payment', EDIT_CHANGE_ORDER: 'project-tracker-edit-change-order',
  DELETE_LOG: 'project-tracker-delete-log', EDIT_ISSUE: 'project-tracker-edit-issue', RETRY_ALIGNMENT: 'project-tracker-retry-alignment',
  REPLACE_MILESTONE_TEMPLATE: 'project-tracker-replace-milestone-template',
  ADD_ISSUE_NOTE: 'project-tracker-add-issue-note', ESCALATE_ISSUE: 'project-tracker-escalate-issue', GENERATE_DISPUTE_PACKAGE: 'project-tracker-generate-dispute-package',
  ADD_MATERIAL: 'project-tracker-add-material', EDIT_MATERIAL: 'project-tracker-edit-material', ADVANCE_MATERIAL: 'project-tracker-advance-material', SUBSTITUTE_MATERIAL: 'project-tracker-substitute-material',
} as const;
export const PROJECT_TRACKER_COMMAND_CAPTURE_KEY = 'PROJECT_TRACKER_COMMAND_INPUTS';
