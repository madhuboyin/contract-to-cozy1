// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { HouseholdRole } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '../../../lib/prisma';
import { type AskCaptureRequest, type AskPresentationBlock, type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { CLAIM_DESCRIPTION_MAX, CLAIM_PHOTOS_MAX, ClaimFileWorkflowInputSchema, isBareClaimRequest, roomNamedIn, type ClaimFileWorkflowInput } from '../support/claimFileInput';
import { listProjectDocumentOptions, resolveProjectDocuments } from '../../projectDocuments.service';
import { CLAIM_CHECKLIST_ACTION_ID, CLAIM_CHECKLIST_MESSAGE } from '../support/claimActivityCommand';
import { humanDate } from '../askFormatting';
import { ensurePropertyAccess, exactEntityMatch } from '../askHandlerSupport';
import { type AskViewState } from '../support/executionState';
import { containsFilterContinuation } from '../askFollowUpContext';
import { loadAskViewState } from './maintenance.handler';
import type { ClaimStatus, ClaimType } from '../../../types/claims.types';
import { isValidTransition as isValidClaimTransition } from '../../claims/claims.transitions';
import { collectionDescriptor } from '../support/collectionDescriptor';

// P04 fix (same defect independently found in Phase 8's Protection doc,
// same root cause and same fix shape as B06's Buyer conflict descriptions
// above -- confirmClaimTransition previously threw a static "This claim
// changed while confirmation was open..." with zero claim-specific
// content; the shared generic error-catch wrapper renders error.message
// directly with details/actions hardcoded empty, so the static string WAS
// the entire disclosure). CLOSED gets its own phrasing (a claim closing is
// the one status here analogous to Maintenance/Buyer's "already
// completed" terminal case); every other status falls back to naming the
// claim's current status plainly.
const CLAIM_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'a draft', IN_PROGRESS: 'in progress', SUBMITTED: 'submitted', UNDER_REVIEW: 'under review', APPROVED: 'approved', DENIED: 'denied', CLOSED: 'closed',
};

export function claimConflictDescription(claim: { title: string; status: string }): string {
  if (claim.status === 'CLOSED') {
    return `"${claim.title}" was closed in another session before this change could be applied.`;
  }
  const statusLabel = CLAIM_STATUS_LABELS[claim.status] ?? claim.status.toLowerCase().replace(/_/g, ' ');
  return `"${claim.title}" changed in another session before this could be confirmed -- it is now ${statusLabel}. Review its current state and try again.`;
}

export const CLAIM_TYPE_PATTERNS: readonly [RegExp, ClaimType][] = [
  [/water|leak|flood|plumb/i, 'WATER_DAMAGE'], [/fire|smoke/i, 'FIRE_SMOKE'],
  [/storm|wind|hail|roof/i, 'STORM_WIND_HAIL'], [/theft|stolen|vandal/i, 'THEFT_VANDALISM'],
  [/liability|injur/i, 'LIABILITY'], [/hvac|furnace|air condition|heat pump/i, 'HVAC'],
  [/electrical|wiring|breaker/i, 'ELECTRICAL'], [/appliance|refrigerator|washer|dryer/i, 'APPLIANCE'],
];

function claimTypeFromMessage(message: string): ClaimType | null {
  return CLAIM_TYPE_PATTERNS.find(([pattern]) => pattern.test(message))?.[1]
    ?? (/\bother\b/i.test(message) ? 'OTHER' : null);
}

// P03 fix (docs/architecture/ASK_COZY_PHASE8_PROTECTION_ACCEPTANCE_VERIFICATION.md):
// hoisted out of claimTitleFromMessage so the same label set also backs the
// CLAIM_FILE_INPUTS capture form's SINGLE_SELECT options below -- one source
// of truth for the 10 declared ClaimType values, not two independently
// maintained lists.
const CLAIM_TYPE_LABELS: Record<ClaimType, string> = {
  WATER_DAMAGE: 'Water damage claim', FIRE_SMOKE: 'Fire or smoke claim', STORM_WIND_HAIL: 'Storm, wind, or hail claim',
  THEFT_VANDALISM: 'Theft or vandalism claim', LIABILITY: 'Liability claim', HVAC: 'HVAC claim', PLUMBING: 'Plumbing claim',
  ELECTRICAL: 'Electrical claim', APPLIANCE: 'Appliance claim', OTHER: 'Home incident claim',
};

/** The form's choices: what caused the damage first, then what broke down by itself, so "Plumbing" and "Water damage" are not two names for one leak. */
const CLAIM_TYPE_OPTIONS: Array<{ value: ClaimType; label: string }> = [
  { value: 'WATER_DAMAGE', label: 'Water damage or a leak' }, { value: 'FIRE_SMOKE', label: 'Fire or smoke' }, { value: 'STORM_WIND_HAIL', label: 'Storm, wind or hail' },
  { value: 'THEFT_VANDALISM', label: 'Theft or vandalism' }, { value: 'LIABILITY', label: 'Someone was hurt, or their property damaged' },
  { value: 'HVAC', label: 'Heating or cooling stopped working' }, { value: 'PLUMBING', label: 'Plumbing stopped working, no damage' }, { value: 'ELECTRICAL', label: 'Electrical problem' },
  { value: 'APPLIANCE', label: 'Appliance stopped working' }, { value: 'OTHER', label: 'Something else' },
];

function claimTitleFromMessage(message: string, type: ClaimType): string {
  const explicit = message.match(/\b(?:titled?|called)\s+["']?([^"'.]{3,120})/i)?.[1]?.trim();
  return explicit || CLAIM_TYPE_LABELS[type];
}

export { ClaimFileWorkflowInputSchema, isBareClaimRequest };

function nextClaimStatus(message: string): ClaimStatus | null {
  if (/\bunder review\b/i.test(message)) return 'UNDER_REVIEW';
  if (/\bapprove(?:d)?\b/i.test(message)) return 'APPROVED';
  if (/\bden(?:y|ied)\b/i.test(message)) return 'DENIED';
  if (/\bclose(?:d)?\b/i.test(message)) return 'CLOSED';
  if (/\bsubmit(?:ted)?\b/i.test(message)) return 'SUBMITTED';
  if (/\b(?:start|in progress)\b/i.test(message)) return 'IN_PROGRESS';
  return null;
}

/**
 * Starting a draft claim: a form first, filled in with whatever the person already said (incident type, title, words, a room they named), then a review. The date, the room and photos are
 * asked for there and are optional. Nothing is saved until the review is confirmed, except an uploaded photo, which becomes a Home Record at once (the field says so).
 */
export async function claimFileResult(propertyId: string, message: string, suppliedInput?: ClaimFileWorkflowInput): Promise<AskOperationResult> {
  const rooms = await prisma.inventoryRoom.findMany({ where: { propertyId }, orderBy: { name: 'asc' }, take: 200, select: { id: true, name: true } });
  const digest = createHash('sha256').update(message).digest('hex').slice(0, 20);
  if (!suppliedInput) {
    const type = claimTypeFromMessage(message);
    const records = await listProjectDocumentOptions(propertyId, 25);
    const title = message.match(/\b(?:titled?|called)\s+["']?([^"'.]{3,120})/i)?.[1]?.trim();
    const roomId = roomNamedIn(message, rooms);
    // The words of the button are not what happened, so the form asks for that instead of showing them back.
    const currentAnswer: Record<string, unknown> = {
      ...(type ? { type } : {}), ...(title ? { title } : {}), ...(roomId ? { roomId } : {}),
      ...(isBareClaimRequest(message) ? {} : { description: message.slice(0, CLAIM_DESCRIPTION_MAX) }),
    };
    return {
      status: 'NEEDS_CONTEXT', reasonCode: type ? 'CLAIM_DETAILS_REQUIRED' : 'CLAIM_TYPE_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: type ? 'claim-details-required' : 'claim-type-required', title: 'What happened?', body: 'This starts a draft claim for your own records. Nothing is sent to an insurer or warranty company.', tone: 'CAUTION', actions: [] }],
      captureRequests: [{
        requirementId: `claim-file-${digest}`,
        captureKey: 'CLAIM_FILE_INPUTS', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN',
        title: 'Claim details', question: 'What happened, and what type of incident is this?',
        helpText: 'This is a draft for your own records. Nothing is sent to your insurer. You review it before it is saved.',
        inputSchema: { type: 'GROUP', fields: [
          { key: 'type', label: 'Incident type', required: true, inputSchema: { type: 'SINGLE_SELECT', options: CLAIM_TYPE_OPTIONS } },
          { key: 'description', label: 'What happened', helpText: 'Where you noticed it, and what was affected.', required: true, inputSchema: { type: 'LONG_TEXT', maxLength: CLAIM_DESCRIPTION_MAX } },
          { key: 'incidentOn', label: 'When it happened', helpText: 'Optional. The day you noticed it is fine.', required: false, inputSchema: { type: 'APPROXIMATE_DATE', allowedPrecisions: ['EXACT_DATE'], allowFuture: false } },
          ...(rooms.length ? [{ key: 'roomId', label: 'Room', helpText: 'Optional.', required: false, inputSchema: { type: 'SINGLE_SELECT', options: rooms.map((room) => ({ label: room.name, value: room.id })) } }] : []),
          { key: 'recordIds', label: 'Photos of the damage', helpText: 'Optional.', required: false, inputSchema: {
            type: 'DOCUMENT_MULTI_SELECT', options: records.map((record) => ({ value: record.id, label: record.title })), maxItems: CLAIM_PHOTOS_MAX,
            allowUpload: true, uploadLabel: 'Add a photo', uploadTarget: 'HOME_RECORDS',
            uploadRecord: { description: 'Photo or document for a claim', notice: 'A photo you add is saved to Home Records right away, where everyone in your household can see it.', recordType: 'CLAIM', sensitivity: 'CLAIM' },
          } },
          { key: 'title', label: 'Title', helpText: 'Optional. A name is chosen from the incident type otherwise.', required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 160 } },
        ] } as unknown as AskCaptureRequest['inputSchema'],
        currentAnswer, allowNotSure: false, sensitivity: 'STANDARD',
        destinationLabel: 'Used to prepare the draft claim; the claim is not saved until you confirm', confirmationText: null,
        expectedContextVersion: `claim-file-${digest}`,
      }],
      suggestions: [],
    };
  }
  const { type, description } = suppliedInput;
  const title = suppliedInput.title || claimTitleFromMessage(description, type);
  const incidentOn = suppliedInput.incidentOn ?? null;
  const room = suppliedInput.roomId ? rooms.find((candidate) => candidate.id === suppliedInput.roomId) : null;
  if (suppliedInput.roomId && !room) throw Object.assign(new Error('That room is no longer in this home. Choose another room or leave it empty.'), { code: 'ASK_CAPTURE_VALIDATION_ERROR' });
  const recordIds = [...new Set(suppliedInput.recordIds ?? [])];
  const { documents, unavailable } = await resolveProjectDocuments(propertyId, recordIds);
  if (unavailable.length) throw Object.assign(new Error('One of the chosen photos or records is no longer available. Remove it and try again.'), { code: 'ASK_CAPTURE_VALIDATION_ERROR' });
  const contextVersion = createHash('sha256').update(JSON.stringify({ propertyId, title, type, description, incidentOn, roomId: room?.id ?? null, recordIds })).digest('hex');
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const words = `${message} ${description}`;
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'CLAIM_FILE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      claimTitle: title, claimType: type, claimDescription: description, claimIncidentOn: incidentOn, claimRoomId: room?.id ?? null, claimRecordIds: recordIds,
      claimSourceType: /warranty/i.test(words) ? 'HOME_WARRANTY' : /insurance/i.test(words) ? 'INSURANCE' : 'UNKNOWN', confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'claim-file-review', title: 'Review the draft claim', body: 'Confirming creates a draft claim with its checklist, a timeline entry and a work item to track it. It does not send the claim to an insurer or warranty provider.', tone: 'CAUTION', actions: [] }],
    confirmation: {
      confirmationId: `claim-file-${contextVersion.slice(0, 16)}`, version: 1, title: 'Create this draft claim?', description: 'The claim stays in ContractToCozy until you separately submit it through the appropriate provider channel.',
      fields: [
        { label: 'Title', value: title }, { label: 'Incident type', value: type.toLowerCase().replace(/_/g, ' ') }, { label: 'What happened', value: description },
        ...(incidentOn ? [{ label: 'When it happened', value: humanDate(new Date(`${incidentOn}T00:00:00.000Z`)) ?? incidentOn }] : []),
        ...(room ? [{ label: 'Room', value: room.name }] : []),
        ...(documents.length ? [{ label: 'Photos and documents', value: documents.map((document) => document.title).join(', ') }] : []),
        { label: 'Initial status', value: 'Draft' },
      ],
      editableFields: [], confirmLabel: 'Create draft claim', consentText: 'I confirm this incident record is accurate and authorize creating the draft claim and linked home work.', expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

async function claimTransitionResult(propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  const [claims, claimTotal] = await Promise.all([
    prisma.claim.findMany({ where: { propertyId }, orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, title: true, status: true, updatedAt: true } }),
    prisma.claim.count({ where: { propertyId } }),
  ]);
  const selected = exactEntityMatch(claims, message, launchContext);
  const nextStatus = nextClaimStatus(message);
  if (!selected || !nextStatus) return {
    status: 'NEEDS_ENTITY', reasonCode: 'CLAIM_TRANSITION_TARGET_REQUIRED',
    blocks: [{ type: 'GROUPED_LIST', filters: [], id: 'claim-transition-targets', title: 'Which claim, and what should happen next?', description: 'Use the buttons on a claim, or tell me, for example “submit the water damage claim”. I check that the step is allowed for the claim before anything is saved.', sections: [{ id: 'claims', title: 'Recorded claims', count: claimTotal, items: claims.map((claim) => ({ id: claim.id, title: claim.title, description: `Current status: ${String(claim.status).toLowerCase().replace(/_/g, ' ')}`, meta: [], status: String(claim.status), href: null })) }], collection: collectionDescriptor({ sourceTotal: claimTotal, fetchedCount: claims.length, sections: [{ items: claims }], nextPageAvailable: false }), actions: [] }], suggestions: [],
  };
  if (!isValidClaimTransition(selected.status as ClaimStatus, nextStatus)) return {
    status: 'BLOCKED', reasonCode: 'CLAIM_TRANSITION_NOT_ALLOWED',
    blocks: [{ type: 'BOUNDARY', id: 'claim-transition-boundary', title: 'That claim status change is not allowed', severity: 'INFO', body: `A claim cannot go from ${String(selected.status).toLowerCase().replace(/_/g, ' ')} to ${nextStatus.toLowerCase().replace(/_/g, ' ')}. No record was changed.`, suggestions: ['Review the claim and choose its next step.'] }],
    suggestions: [],
  };
  const contextVersion = createHash('sha256').update(`${selected.id}:${selected.status}:${selected.updatedAt.toISOString()}`).digest('hex');
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'CLAIM_TRANSITION_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { claimId: selected.id, claimTitle: selected.title, claimFromStatus: selected.status, claimToStatus: nextStatus, claimContextVersion: contextVersion, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [{ type: 'SUMMARY', id: 'claim-transition-review', title: 'Review the claim status change', body: 'Confirming updates the claim and the work item that tracks it.', tone: ['APPROVED', 'DENIED', 'CLOSED'].includes(nextStatus) ? 'CAUTION' : 'DEFAULT', actions: [] }],
    confirmation: { confirmationId: `claim-transition-${selected.id}-1`, version: 1, title: `Change ${selected.title} to ${nextStatus.toLowerCase().replace(/_/g, ' ')}?`, description: 'This changes the claim for everyone in your household, and updates any work linked to it.', fields: [{ label: 'Current status', value: String(selected.status).toLowerCase().replace(/_/g, ' ') }, { label: 'New status', value: nextStatus.toLowerCase().replace(/_/g, ' ') }], editableFields: [], confirmLabel: 'Change claim status', consentText: 'I confirm this status reflects the provider or claim process and authorize updating the shared record.', expiresAt: expiresAt.toISOString() }, suggestions: [],
  };
}

// FRD v1.64 (emergency capability card, product option A): the Emergency Help card launches this read inline, and the
// page's AI troubleshooter (a stateless Gemini chat, POST /api/emergency/chat) stays a labelled handoff rather than a
// model call inside Ask. Incidents follow the Incidents page's default list (suppressed ones hidden) and link to their
// own incident page; they used to link to Claims. The immediate-danger EMERGENCY_BOUNDARY answer deliberately carries
// no app link at all.
// Starting a draft claim is the in-Ask next step wherever an answer used to link to the Claims page (Ask never links to a desktop page,
// owner decision 2026-10-10). CLAIM_FILE collects the incident type and details inline and only creates a draft after confirmation.
export const CLAIM_FILE_START_ACTION = {
  id: 'claim-file-start', label: 'Record a claim', interactionType: 'START_WORKFLOW' as const,
  message: 'Start a claim', operationId: 'CLAIM_FILE', style: 'SECONDARY' as const,
};

const INCIDENT_CONTINUATION_BOUNDARY: AskPresentationBlock = {
  type: 'BOUNDARY', id: 'incident-continuation-boundary', title: 'Continue only after immediate danger has passed',
  severity: 'CAUTION',
  body: 'If anyone may still be in danger, call 911 or local emergency services now. For a utility hazard such as a gas leak, leave the area and contact the utility emergency line. This workflow manages records after the emergency; it is not emergency response or live troubleshooting.',
  suggestions: [],
};

// Claims capability-card slice (FRD v1.42). Every legal status change a claim can take, as declared item actions on
// each claim row. The inline claim detail (ClaimResultList) shows only the ones legal from the claim's LIVE status,
// re-fetched on open, and each routes to the existing confirmed CLAIM_TRANSITION with the claim as launchContext.
// nextClaimStatus parses each message back to exactly its own status.
export const CLAIM_TRANSITION_ACTIONS = [
  { id: 'claim-start', label: 'Mark in progress', message: 'Mark this claim as in progress.', status: 'IN_PROGRESS' },
  { id: 'claim-submit', label: 'Mark submitted', message: 'Submit this claim.', status: 'SUBMITTED' },
  { id: 'claim-under-review', label: 'Mark under review', message: 'Move this claim to under review.', status: 'UNDER_REVIEW' },
  { id: 'claim-approve', label: 'Mark approved', message: 'Mark this claim approved.', status: 'APPROVED' },
  { id: 'claim-deny', label: 'Mark denied', message: 'Mark this claim denied.', status: 'DENIED' },
  { id: 'claim-close', label: 'Close claim', message: 'Close this claim.', status: 'CLOSED' },
] as const;

export function claimItemActions(role: HouseholdRole) {
  // FRD v1.337: the checklist is a read any member may open; its steps and the claim's status changes are contributor commands.
  const checklist = { id: CLAIM_CHECKLIST_ACTION_ID, label: 'Checklist', message: CLAIM_CHECKLIST_MESSAGE, style: 'SECONDARY' as const, interactionType: 'CONVERSATION_CONTINUE' as const, operationId: 'CLAIM_CHECKLIST_VIEW' as const };
  // CLAIM_TRANSITION is a CONTRIBUTOR domain command; viewers get read-only detail.
  if (role === HouseholdRole.VIEWER) return [checklist];
  return [...CLAIM_TRANSITION_ACTIONS.map(({ id, label, message }) => ({ id, label, message, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'CLAIM_TRANSITION' as const })), checklist];
}

const claimCount = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * Claims C-1 (FRD v1.127): the calm answer for the incident and claim status read, as one sentence, an optional supporting line and answer
 * chips, from counts only (no model). It states what is recorded and never what a claim will do: nothing about approval, coverage or
 * eligibility is said here.
 */
export function claimsCalmCopy(counts: {
  focus: 'BOTH' | 'CLAIMS' | 'INCIDENTS'; activeIncidents: number; resolvedIncidents: number; openClaims: number; closedClaims: number; truncated: boolean;
  /** Claim records that have not been filed. Never counted as open; said once, in the supporting line. */
  draftClaims?: number;
}): { headline: string; supportLine?: string; chips: Array<{ label: string; tone: 'DEFAULT' | 'CAUTION' | 'CRITICAL' }> } {
  const { focus, activeIncidents, resolvedIncidents, openClaims, closedClaims, truncated } = counts;
  const draftClaims = focus === 'INCIDENTS' ? 0 : counts.draftClaims ?? 0;
  const parts = [
    focus !== 'CLAIMS' && activeIncidents > 0 ? claimCount(activeIncidents, 'active incident', 'active incidents') : null,
    focus !== 'INCIDENTS' && openClaims > 0 ? claimCount(openClaims, 'open claim', 'open claims') : null,
  ].filter((part): part is string => Boolean(part));
  const none = focus === 'CLAIMS' ? 'No open claims.' : focus === 'INCIDENTS' ? 'No active incidents.' : 'No active incidents or open claims.';
  const headline = parts.length ? `${parts.join(' and ')}.` : none;
  const onFile = [
    focus !== 'CLAIMS' && resolvedIncidents > 0 ? claimCount(resolvedIncidents, 'resolved incident', 'resolved incidents') : null,
    focus !== 'INCIDENTS' && closedClaims > 0 ? claimCount(closedClaims, 'closed claim', 'closed claims') : null,
  ].filter((part): part is string => Boolean(part));
  const notes = [
    draftClaims > 0 ? `${claimCount(draftClaims, 'draft claim record', 'draft claim records')} ${draftClaims === 1 ? 'is' : 'are'} not counted as open.` : null,
    onFile.length ? `${onFile.join(' and ')} also on file.` : null,
    truncated ? 'Showing the most recent records.' : null,
  ].filter((note): note is string => Boolean(note));
  const chips: Array<{ label: string; tone: 'DEFAULT' | 'CAUTION' | 'CRITICAL' }> = [
    ...(focus !== 'CLAIMS' && activeIncidents > 0 ? [{ label: claimCount(activeIncidents, 'active incident', 'active incidents'), tone: 'CAUTION' as const }] : []),
    ...(focus !== 'INCIDENTS' && openClaims > 0 ? [{ label: claimCount(openClaims, 'open claim', 'open claims'), tone: 'CAUTION' as const }] : []),
    ...(focus !== 'CLAIMS' && resolvedIncidents > 0 ? [{ label: `${resolvedIncidents} resolved`, tone: 'DEFAULT' as const }] : []),
    ...(focus !== 'INCIDENTS' && closedClaims > 0 ? [{ label: `${closedClaims} closed`, tone: 'DEFAULT' as const }] : []),
    ...(draftClaims > 0 ? [{ label: `${draftClaims} draft`, tone: 'DEFAULT' as const }] : []),
  ];
  return notes.length ? { headline, supportLine: notes.join(' '), chips } : { headline, chips };
}

const CLAIM_STATUS_BOUNDARY: AskPresentationBlock = {
  type: 'BOUNDARY', id: 'claim-status-boundary', title: 'Recorded information only',
  body: 'This shows the incident and claim records in your Home Record. It does not decide whether a claim will be approved or covered. Filing a claim or changing its status happens only when you ask and confirm.',
  severity: 'INFO', suggestions: [],
};

const INCIDENT_ONLY_BOUNDARY: AskPresentationBlock = {
  type: 'BOUNDARY', id: 'claim-status-boundary', title: 'Recorded information only',
  body: 'This shows the incident records in your Home Record. It does not decide whether anything will be covered.',
  severity: 'INFO', suggestions: [],
};

// Claims C-2 (FRD v1.128): the status read's filters are a governed refinement, the same continuity model as Maintenance, Buyer Deadlines,
// Inventory and Warranties. Two independent dimensions: a scope (incidents and claims, claims only, incidents only) and a state (all, open,
// closed). A declared chip is a fresh authoritative query: every bucket is read with its own filter and its own exact count, never the
// filtered subset of an earlier or truncated result. Reading changes nothing; filing and status changes keep their own flows.
export type ClaimsScope = 'BOTH' | 'CLAIMS' | 'INCIDENTS';
export type ClaimsState = 'ALL' | 'OPEN' | 'CLOSED';
const CLAIMS_SCOPES: ReadonlySet<string> = new Set(['BOTH', 'CLAIMS', 'INCIDENTS']);
const CLAIMS_STATES: ReadonlySet<string> = new Set(['ALL', 'OPEN', 'CLOSED']);
export const OPEN_INCIDENT_STATUSES: string[] = ['DETECTED', 'EVALUATED', 'ACTIVE', 'ACTIONED'];
// Owner review 2026-11-21: a draft is a claim RECORD that has not been filed, so it is never an "open claim". Open (active) means filed and not closed: in progress, submitted, under review,
// approved or denied but not yet closed. Draft and closed are their own states.
export const OPEN_CLAIM_STATUSES: string[] = ['IN_PROGRESS', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'DENIED'];
export const DRAFT_CLAIM_STATUSES: string[] = ['DRAFT'];
export const CLOSED_CLAIM_STATUSES: string[] = ['CLOSED'];
/** A claim record that is still being worked on, filed or not: open plus draft. For record browsing, where the row's own status label says which. */
export const UNFINISHED_CLAIM_STATUSES: string[] = [...DRAFT_CLAIM_STATUSES, ...OPEN_CLAIM_STATUSES];
// Each declared chip begins with a phrase askFollowUpContext's FILTER_CONTINUATION_PATTERN accepts (asserted in tests).
const CLAIMS_CLEAR_MESSAGE = 'Now show all records with no filters';
// A typed follow-up arrives joined to the prior question ("Show my claims. Only show open records"), so each phrase may follow a sentence break.
const atStart = (phrase: string) => new RegExp(`(?:^|[.!?]\\s+)\\s*${phrase}\\b`, 'i');
const CLAIMS_CLEAR_PATTERN = atStart('now show all records with no filters');

/**
 * The state this question asks about, from its own words (a fresh question; nothing is remembered). "Which claims are still open" reads open records only, so the records
 * fetched, the headline and the active status chip all agree (UI review 2026-11-21, P0 #3). Asking for open and closed, or neither, reads both.
 */
export function claimsStateFromWords(message: string): ClaimsState {
  const open = /\b(?:open|still open|active|pending|unresolved|outstanding|in progress|ongoing|not (?:yet )?(?:closed|resolved|settled))\b/i.test(message);
  const closed = /\b(?:closed|resolved|settled|finished|completed|past|historical|old)\b/i.test(message) && !/\bnot (?:yet )?(?:closed|resolved|settled)\b/i.test(message);
  return open && !closed ? 'OPEN' : closed && !open ? 'CLOSED' : 'ALL';
}

/** The scope this question asks about, from its own words (a fresh question; nothing is remembered). */
export function claimsScopeFromWords(message: string): ClaimsScope {
  const claims = /\bclaims?\b/i.test(message);
  const incidents = /\bincidents?\b/i.test(message);
  return claims && !incidents ? 'CLAIMS' : incidents && !claims ? 'INCIDENTS' : 'BOTH';
}

export function resolveClaimsRefinement(message: string, prior: AskViewState | null | undefined): { scope: ClaimsScope; state: ClaimsState } | null {
  if (!prior || !CLAIMS_STATES.has(prior.statusFilter) || !prior.domainScopePhrase || !CLAIMS_SCOPES.has(prior.domainScopePhrase)) return null;
  // Only a declared chip or a typed filter phrase refines a result; an ordinary question is answered on its own.
  if (!containsFilterContinuation(message)) return null;
  if (CLAIMS_CLEAR_PATTERN.test(message)) return { scope: 'BOTH', state: 'ALL' };
  const scope: ClaimsScope | null = atStart('only show claims').test(message) ? 'CLAIMS' : atStart('only show incidents').test(message) ? 'INCIDENTS' : atStart('now show all incidents and claims').test(message) ? 'BOTH' : null;
  const state: ClaimsState | null = atStart('only show open records').test(message) ? 'OPEN' : atStart('only show closed records').test(message) ? 'CLOSED' : atStart('now show open and closed records').test(message) ? 'ALL' : null;
  if (!scope && !state) return null;
  return { scope: scope ?? prior.domainScopePhrase as ClaimsScope, state: state ?? prior.statusFilter as ClaimsState };
}

export function buildClaimsViewState(prior: AskViewState | null | undefined, scope: ClaimsScope, state: ClaimsState): AskViewState {
  return {
    resultId: prior?.resultId ?? randomUUID(),
    // Claims reuse the generic fields: the scope rides in domainScopePhrase, the state in statusFilter.
    domainScopePhrase: scope, dateScopePhrase: null, statusFilter: state, selectedTaskId: null, revision: (prior?.revision ?? 0) + 1,
  };
}

/** The declared chips: what to look at (scope), which state, and a way back once anything is applied. */
export function claimsFilterChips(scope: ClaimsScope, state: ClaimsState) {
  return [
    { id: 'scope-both', label: 'Incidents and claims', message: 'Now show all incidents and claims', active: scope === 'BOTH' },
    { id: 'scope-claims', label: 'Claims', message: 'Only show claims', active: scope === 'CLAIMS' },
    { id: 'scope-incidents', label: 'Incidents', message: 'Only show incidents', active: scope === 'INCIDENTS' },
    { id: 'state-all', label: 'Open and closed', message: 'Now show open and closed records', active: state === 'ALL' },
    { id: 'state-open', label: 'Open', message: 'Only show open records', active: state === 'OPEN' },
    { id: 'state-closed', label: 'Closed', message: 'Only show closed records', active: state === 'CLOSED' },
    ...(scope !== 'BOTH' || state !== 'ALL' ? [{ id: 'clear-all', label: 'Clear filters', message: CLAIMS_CLEAR_MESSAGE, active: false }] : []),
  ];
}

/** The prior view only when the source execution really was a claim status read (another domain's view state must never be continued). */
async function loadClaimsViewState(sourceExecutionId: string | null | undefined, userId: string): Promise<AskViewState | null> {
  if (!sourceExecutionId) return null;
  const source = await prisma.askExecution.findFirst({ where: { id: sourceExecutionId, userId }, select: { operationId: true } });
  // The emergency follow-up (INCIDENT_CONTINUATION) renders the same list and the same chips, so its view state is this domain's too.
  return source?.operationId === 'INCIDENT_CLAIM_STATUS' || source?.operationId === 'INCIDENT_CONTINUATION' ? loadAskViewState(sourceExecutionId, userId) : null;
}

const CLAIMS_BUCKET_LIMITS = { activeIncidents: 12, resolvedIncidents: 8, openClaims: 12, closedClaims: 8, draftClaims: 8 } as const;

async function incidentClaimStatusResult(
  userId: string,
  propertyId: string,
  message: string,
  priorViewState?: AskViewState | null,
  options: { emergencyFollowUp?: boolean; access?: Awaited<ReturnType<typeof ensurePropertyAccess>> } = {},
): Promise<AskOperationResult> {
  const access = options.access ?? await ensurePropertyAccess(userId, propertyId);
  const emergencyFollowUp = options.emergencyFollowUp === true;
  const claimActions = claimItemActions(access.role);
  const refinement = resolveClaimsRefinement(message, priorViewState);
  // Owner audience policy 2026-11-13: claim status and dates are CONTRIBUTOR-floor, but incident guidance must stay available to a viewer. A viewer gets an INCIDENT-ONLY result: the claim table is never
  // queried or counted, no wording or chip mentions claims, and a claims-only question gets a neutral restriction notice that says nothing about whether any claim exists.
  const claimsAllowed = access.role !== HouseholdRole.VIEWER;
  const askedScope: ClaimsScope = refinement ? refinement.scope : claimsScopeFromWords(message);
  if (!claimsAllowed && askedScope === 'CLAIMS') {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'DATA_POINT_RESTRICTED', parameters: { sources: [] },
      blocks: [{ type: 'SUMMARY', id: 'claim-details-restricted', title: 'That detail is shown to contributors and owners', body: 'Ask a household member who can edit this home for those records. I can still show the incidents recorded for this home.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const scope: ClaimsScope = claimsAllowed ? askedScope : 'INCIDENTS';
  const state: ClaimsState = refinement ? refinement.state : emergencyFollowUp ? 'ALL' : claimsStateFromWords(message);
  const claimFocus = scope === 'CLAIMS';
  const incidentFocus = scope === 'INCIDENTS';
  const wantIncidents = scope !== 'CLAIMS';
  const wantClaims = scope !== 'INCIDENTS';
  const wantOpen = state !== 'CLOSED';
  const wantClosed = state !== 'OPEN';
  // One query and one exact count per bucket the question asks about; a bucket it does not ask about is never read.
  const incidentWhere = (open: boolean) => ({ propertyId, isSuppressed: false, status: open ? { in: OPEN_INCIDENT_STATUSES as never } : { notIn: OPEN_INCIDENT_STATUSES as never } });
  const claimWhere = (kind: 'OPEN' | 'DRAFT' | 'CLOSED') => ({ propertyId, status: { in: (kind === 'OPEN' ? OPEN_CLAIM_STATUSES : kind === 'DRAFT' ? DRAFT_CLAIM_STATUSES : CLOSED_CLAIM_STATUSES) as never } });
  const incidentSelect = { id: true, title: true, summary: true, status: true, severity: true, openedAt: true, resolvedAt: true, typeKey: true } as const;
  // Owner audience policy 2026-11-13: the provider name is not a contributor-readable claim field (not catalogued); it is not even selected for non-owners.
  const isOwnerRole = access.role === HouseholdRole.OWNER;
  const claimSelect = { id: true, title: true, status: true, type: true, sourceType: true, incidentAt: true, openedAt: true, closedAt: true, ...(isOwnerRole ? { providerName: true } : {}) } as { id: true; title: true; status: true; type: true; sourceType: true; providerName?: true; incidentAt: true; openedAt: true; closedAt: true };
  const readIncidents = (open: boolean, take: number) => Promise.all([
    prisma.incident.findMany({ where: incidentWhere(open), orderBy: [{ openedAt: 'desc' }], take, select: incidentSelect }),
    prisma.incident.count({ where: incidentWhere(open) }),
  ]);
  const readClaims = (kind: 'OPEN' | 'DRAFT' | 'CLOSED', take: number) => Promise.all([
    prisma.claim.findMany({ where: claimWhere(kind), orderBy: [{ updatedAt: 'desc' }], take, select: claimSelect }),
    prisma.claim.count({ where: claimWhere(kind) }),
  ]);
  const none = <T,>(): Promise<[T[], number]> => Promise.resolve([[], 0]);
  // Drafts are listed only when the question asks for everything; any claims question still says how many there are, so a homeowner is never told "no open claims" about a drafted one in silence.
  const wantDraft = wantClaims && state === 'ALL';
  const [[activeIncidents, activeIncidentTotal], [resolvedIncidents, resolvedIncidentTotal], [activeClaims, openClaimTotal], [closedClaims, closedClaimTotal], [draftClaims, draftClaimTotal]] = await Promise.all([
    wantIncidents && wantOpen ? readIncidents(true, CLAIMS_BUCKET_LIMITS.activeIncidents) : none<never>(),
    wantIncidents && wantClosed ? readIncidents(false, CLAIMS_BUCKET_LIMITS.resolvedIncidents) : none<never>(),
    wantClaims && wantOpen ? readClaims('OPEN', CLAIMS_BUCKET_LIMITS.openClaims) : none<never>(),
    wantClaims && wantClosed ? readClaims('CLOSED', CLAIMS_BUCKET_LIMITS.closedClaims) : none<never>(),
    wantDraft ? readClaims('DRAFT', CLAIMS_BUCKET_LIMITS.draftClaims) : none<never>(),
  ]);

  // How many unfiled drafts exist, for the one line that says they are not counted as open. Read as a count when a question about open claims does not list them.
  const draftNoteCount = wantDraft ? draftClaimTotal : (wantClaims && state === 'OPEN' ? await prisma.claim.count({ where: claimWhere('DRAFT') }) : 0);
  const canStartClaim = access.role !== HouseholdRole.VIEWER;
  const humanizeEnum = (value: string) => value.toLowerCase().replace(/_/g, ' ');
  // A status badge is sentence case ("Draft"), and a secondary line says something the title does not ("Water damage claim" needs no "water damage" under it).
  const sentenceCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
  const addsToTitle = (title: string, text: string) => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length > 0 && !words.every((word) => title.toLowerCase().includes(word));
  };

  type Section = Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>['sections'][number];
  const sections: Section[] = [];
  const incidentRow = (incident: (typeof activeIncidents)[number], dateLabel: string, date: Date | null) => ({
    id: incident.id, title: incident.title,
    description: incident.summary ?? (addsToTitle(incident.title, humanizeEnum(incident.typeKey)) ? humanizeEnum(incident.typeKey) : null),
    meta: [sentenceCase(humanizeEnum(incident.status)), ...(dateLabel === 'Opened' && incident.severity ? [humanizeEnum(incident.severity)] : []), humanDate(date) ? `${dateLabel} ${humanDate(date)}` : null].filter((value): value is string => Boolean(value)),
    status: incident.status, href: null, entityType: 'INCIDENT',
    actions: canStartClaim ? [{ ...CLAIM_FILE_START_ACTION, label: 'Record a claim for this incident', interactionType: 'CONVERSATION_CONTINUE' as const }] : [],
  });
  const claimRow = (claim: (typeof activeClaims)[number], dateLabel: string, date: Date | null) => ({
    id: claim.id, title: claim.title,
    description: [(claim as { providerName?: string | null }).providerName, addsToTitle(claim.title, humanizeEnum(claim.type)) ? humanizeEnum(claim.type) : null].filter(Boolean).join(' · ') || null,
    meta: [sentenceCase(humanizeEnum(claim.status)), humanDate(date) ? `${dateLabel} ${humanDate(date)}` : null].filter((value): value is string => Boolean(value)),
    status: claim.status, href: null, entityType: 'CLAIM', actions: claimActions,
  });
  if (wantIncidents && wantOpen) sections.push({ id: 'active-incidents', title: 'Active incidents', count: activeIncidentTotal, items: activeIncidents.map((incident) => incidentRow(incident, 'Opened', incident.openedAt)) });
  if (wantIncidents && wantClosed && resolvedIncidentTotal > 0) sections.push({ id: 'resolved-incidents', title: 'Resolved incidents', count: resolvedIncidentTotal, items: resolvedIncidents.map((incident) => incidentRow(incident, 'Resolved', incident.resolvedAt)) });
  if (wantClaims && wantOpen) sections.push({ id: 'active-claims', title: 'Open claims', count: openClaimTotal, items: activeClaims.map((claim) => claimRow(claim, 'Opened', claim.openedAt)) });
  if (wantDraft && draftClaimTotal > 0) sections.push({ id: 'draft-claims', title: 'Draft claims', count: draftClaimTotal, items: draftClaims.map((claim) => claimRow(claim, 'Started', claim.openedAt)) });
  if (wantClaims && wantClosed && closedClaimTotal > 0) sections.push({ id: 'closed-claims', title: 'Closed claims', count: closedClaimTotal, items: closedClaims.map((claim) => claimRow(claim, 'Closed', claim.closedAt)) });

  const totalActive = activeIncidentTotal + openClaimTotal;
  const totalRecords = activeIncidentTotal + resolvedIncidentTotal + openClaimTotal + closedClaimTotal + (wantDraft ? draftClaimTotal : 0);
  const viewState = buildClaimsViewState(priorViewState, scope, state);
  // A viewer's chips are the state chips only: no scope chip and no clear-all (which restores the claims scope) is offered.
  const chips = claimsAllowed ? claimsFilterChips(scope, state) : claimsFilterChips(scope, state).filter((chip) => chip.id.startsWith('state-'));
  // Ordinary status stays calm. Emergency follow-up promotes the governed draft-claim workflow beside the record heading.
  const listActions: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>['actions'] = emergencyFollowUp && canStartClaim
    ? [{ ...CLAIM_FILE_START_ACTION, style: 'PRIMARY' as const }]
    : [];

  if (totalRecords === 0 && refinement) {
    // A filter that matches nothing still continues the result and keeps every chip, so it can be widened or cleared.
    return {
      status: 'ANSWERED', reasonCode: 'INCIDENT_CLAIM_FILTER_NO_MATCH', parameters: { viewState },
      blocks: [{
        type: 'SUMMARY', id: 'incident-claim-summary', title: 'No recorded items match these filters', headline: 'Nothing matches these filters.',
        supportLine: 'Widen or clear a filter to see the records on file.', body: claimsAllowed ? 'No incidents or claims match the selected filters.' : 'No incidents match the selected filters.', tone: 'DEFAULT', actions: [],
      }, { type: 'GROUPED_LIST', filters: chips, id: 'incident-claim-list', title: claimsAllowed ? 'Incidents and claims' : 'Incidents', sections: [],
        collection: collectionDescriptor({ sourceTotal: 0, fetchedCount: 0, sections: [], nextPageAvailable: false }), actions: listActions }, claimsAllowed ? CLAIM_STATUS_BOUNDARY : INCIDENT_ONLY_BOUNDARY],
      suggestions: [],
    };
  }

  if (totalRecords === 0) {
    const hasDrafts = draftNoteCount > 0;
    return {
      status: 'ANSWERED', reasonCode: 'INCIDENT_CLAIM_NONE_RECORDED',
      blocks: [...(emergencyFollowUp ? [INCIDENT_CONTINUATION_BOUNDARY] : []), {
        type: 'EMPTY_STATE', id: 'incident-claim-empty',
        title: emergencyFollowUp && canStartClaim && !hasDrafts ? 'Record what happened' : hasDrafts ? 'No open claims for this home' : claimFocus ? 'No claims are recorded for this home' : incidentFocus ? 'No incidents are recorded for this home' : 'No incidents or claims are recorded for this home',
        body: hasDrafts
          ? `${draftNoteCount} draft claim record${draftNoteCount === 1 ? ' is' : 's are'} on file and not counted as open.`
          : emergencyFollowUp && canStartClaim
            ? 'Nothing is recorded for this home yet. If there was damage or a loss, keep the date, what happened and the costs in one place. This starts a draft claim for your own records; nothing is sent to your insurer.'
            : 'This reflects what has been logged in the home record; it is not confirmation that nothing has ever happened at this property.',
        actions: canStartClaim ? [{ ...CLAIM_FILE_START_ACTION, ...(emergencyFollowUp ? { label: 'Record damage or a loss' } : {}), style: 'PRIMARY' as const }] : [],
      }, claimsAllowed ? CLAIM_STATUS_BOUNDARY : INCIDENT_ONLY_BOUNDARY],
      suggestions: [],
    };
  }

  const truncated = activeIncidentTotal > activeIncidents.length || resolvedIncidentTotal > resolvedIncidents.length || openClaimTotal > activeClaims.length || closedClaimTotal > closedClaims.length || draftClaimTotal > draftClaims.length;
  const totals = { incidents: activeIncidentTotal + resolvedIncidentTotal, claims: openClaimTotal + closedClaimTotal + (wantDraft ? draftClaimTotal : 0) };
  return {
    status: 'ANSWERED', reasonCode: totalActive > 0 ? 'INCIDENT_CLAIM_ACTIVE' : 'INCIDENT_CLAIM_HISTORICAL',
    parameters: { viewState },
    blocks: [
      ...(emergencyFollowUp ? [INCIDENT_CONTINUATION_BOUNDARY] : []),
      {
        type: 'SUMMARY', id: 'incident-claim-summary',
        title: emergencyFollowUp ? (claimsAllowed ? 'Continue from a recorded incident or claim' : 'Continue from a recorded incident') : totalActive > 0 ? `${totalActive} active ${totalActive === 1 ? 'item needs' : 'items need'} attention` : (claimsAllowed ? 'No active incidents or claims right now' : 'No active incidents right now'),
        body: claimsAllowed ? `${totals.incidents} recorded incident${totals.incidents === 1 ? '' : 's'} and ${totals.claims} recorded claim${totals.claims === 1 ? '' : 's'} match this request.` : `${totals.incidents} recorded incident${totals.incidents === 1 ? '' : 's'} match this request.`,
        tone: totalActive > 0 ? 'CAUTION' : 'DEFAULT',
        ...claimsCalmCopy({ focus: scope, activeIncidents: activeIncidentTotal, resolvedIncidents: resolvedIncidentTotal, openClaims: openClaimTotal, closedClaims: closedClaimTotal, draftClaims: draftNoteCount, truncated }),
        actions: emergencyFollowUp && canStartClaim ? [{ ...CLAIM_FILE_START_ACTION, style: 'PRIMARY' as const }] : [],
      },
      // Status changes remain row actions behind confirmation. Emergency follow-up alone promotes Start a claim in the list header.
      // There are no links to the Claims or Incidents pages.
      { type: 'GROUPED_LIST', filters: chips, id: 'incident-claim-list', title: emergencyFollowUp ? (claimsAllowed ? 'Recorded incident and claim follow-up' : 'Recorded incident follow-up') : claimFocus ? 'Claims' : incidentFocus ? 'Incidents' : 'Incidents and claims',
        description: emergencyFollowUp ? 'Select a record to review its details and available next steps. Filing with an insurer remains a separate provider action; live emergency troubleshooting is not available in Ask.' : undefined,
        sections,
        collection: collectionDescriptor({ sourceTotal: totalRecords, fetchedCount: activeIncidents.length + resolvedIncidents.length + activeClaims.length + closedClaims.length + (wantDraft ? draftClaims.length : 0), sections, nextPageAvailable: false }), actions: listActions },
      {
        type: 'EVIDENCE', id: 'incident-claim-evidence', title: 'Record freshness',
        items: [
          ...activeIncidents.concat(resolvedIncidents).slice(0, 10).map((incident) => ({ label: incident.title, source: 'Incident record', observedAt: incident.openedAt.toISOString() })),
          ...activeClaims.concat(closedClaims).slice(0, 10).map((claim) => ({ label: claim.title, source: claim.sourceType ? `Claim record · ${humanizeEnum(claim.sourceType)}` : 'Claim record', observedAt: (claim.openedAt ?? claim.incidentAt)?.toISOString() ?? new Date(0).toISOString() })),
        ],
      },
      claimsAllowed ? CLAIM_STATUS_BOUNDARY : INCIDENT_ONLY_BOUNDARY,
    ],
    suggestions: [],
  };
}

registerCapabilityHandler('incident-claim.status', async (envelope) => incidentClaimStatusResult(
  envelope.userId, envelope.propertyId!, envelope.message,
  await loadClaimsViewState(envelope.launchContext?.sourceExecutionId, envelope.userId),
));

registerCapabilityHandler('incident-claim.file', async (envelope) => claimFileResult(envelope.propertyId!, envelope.message));

registerCapabilityHandler('incident-claim.transition', async (envelope) => claimTransitionResult(envelope.propertyId!, envelope.message, envelope.launchContext));

registerCapabilityHandler('incident-claim.continuation', async (envelope, deps) => {
  // The orchestrator passes the access it already resolved for this user and property; resolve it only when a caller did not.
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, envelope.propertyId!);
  // Its own filter chips refine this list (the emergency framing stays); anything else opens the unfiltered follow-up.
  const prior = await loadClaimsViewState(envelope.launchContext?.sourceExecutionId, envelope.userId);
  const refining = Boolean(resolveClaimsRefinement(envelope.message, prior));
  return incidentClaimStatusResult(envelope.userId, envelope.propertyId!, refining ? envelope.message : 'Show my incidents and claims', refining ? prior : null, { emergencyFollowUp: true, access });
});
