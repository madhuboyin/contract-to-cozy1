// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { HouseholdRole } from '@prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../../../lib/prisma';
import { type AskCaptureRequest, type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { eventAddCaptureRequest, USER_ADD_ORIGIN, warrantyAddCaptureRequest, warrantyTargetCaptureRequest } from '../conversationalUnderstanding/conversationalCapture';
import { HomeEventsService } from '../../homeEvents.service';
import { visibleInventoryItemWhere } from '../../riskAssetApplicability';
import { HouseholdService } from '../../household.service';
import { correctionDateString, correctionDisplay, correctionMoneyFromDollars, correctionValueError, type CorrectionFieldSpec, type CorrectionOption } from '../askCorrectionFields';
import { humanDate } from '../askFormatting';
import { homeEventContextVersion, roomContextVersion, warrantyContextVersion } from '../suggestedActions/domainVersions';
import { staleSuggestedActionResult } from '../suggestedActions/staleSuggestedActionResult';
import { correctionFieldForOutcome } from '../suggestedActions/suggestedNextActionRegistry';
import { DEFAULT_CANDIDATE_SIGNALS, DEFAULT_CANDIDATE_TRAITS, type SuggestedNextActionCandidate } from '../suggestedActions/suggestedNextActionCandidate';
import { durableFreeTextClarification, ensurePropertyAccess, exactEntityMatch, HOME_EVENT_CORRECTION_FIELDS, HOME_EVENT_LINK_FIELDS, HOME_EVENT_VISIBILITY_LABELS, HomeEventCorrectionField, HomeEventCorrectionInputSchema, HomeEventVisibilityInputSchema, HouseholdInvitationInputSchema, invitationRoleCopy, isValidDateEditInput, propertySummary, readablePropertyValue, ROOM_TYPE_VALUES, RoomCreateInputSchema, RoomRenameInputSchema, WarrantyUpdateInputSchema } from '../askHandlerSupport';
import { isRoomDeleteMessage, roomDeleteResult } from './inventoryDeleteCommands.handler';
import { ROOM_CHOICE, ROOM_EDIT_MESSAGE, ROOM_MORE_MESSAGE } from '../support/roomDetailCommand';
import { ROOM_FLOOR_MAX, ROOM_FLOOR_MIN, ROOM_FLOOR_OPTIONS, roomFloorName } from '../support/roomFloors';
import { isRoomEditMessage, isRoomMoreMessage, roomDetailResult } from './roomDetailCommands.handler';
import { roomEditResult } from './roomEdit.handler';
import { isWarrantyDeleteMessage, isWarrantyKeepMessage, warrantyRemovalResult } from './warrantyRemoval.handler';
import { WARRANTY_DELETE_MESSAGE, WARRANTY_KEEP_MESSAGE } from '../support/warrantyRemoval';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { HOME_EVENT_EDIT_MESSAGE, homeEventEditItemActions } from '../support/homeEventCorrection';
import { editorToGroupSchema, type RecordEditorChange } from '../recordEditor/recordEditor.contract';
import { HomeEventUpdateInputSchema } from '../support/commandInputs';
import { loadEventAddOptions } from '../support/homeEventAddEditor';
import { HOME_EVENT_EDITOR_SELECT, homeEventEditorChanges, homeEventEditorDescriptor, homeEventEditorValues, homeEventUpdateDescription, validateHomeEventEditorAnswer, type HomeEventEditorRow } from '../support/homeEventEditor';
import { validateWarrantyEditorAnswer, warrantyEditorChanges, warrantyEditorDescriptor, warrantyEditorNotes, warrantyEditorValues, type WarrantyEditorRow } from '../support/warrantyEditor';
import { warrantyName } from '../support/warrantyName';

export const householdService = new HouseholdService();

export async function householdWorkflowVersion(propertyId: string): Promise<string> {
  const [members, invites] = await Promise.all([
    prisma.householdMember.findMany({
      where: { propertyId }, orderBy: { id: 'asc' },
      select: { id: true, role: true, isPrimaryOwner: true, updatedAt: true },
    }),
    prisma.householdInvite.findMany({
      where: { propertyId }, orderBy: { id: 'asc' },
      select: { id: true, role: true, status: true, createdAt: true, acceptedAt: true, revokedAt: true, expiresAt: true },
    }),
  ]);
  return createHash('sha256').update(JSON.stringify({
    propertyId,
    members,
    invites,
  })).digest('hex');
}

function extractHouseholdInvitationInput(message: string): Partial<z.input<typeof HouseholdInvitationInputSchema>> {
  const email = message.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  const role = /\b(viewer|read[ -]?only)\b/i.test(message)
    ? HouseholdRole.VIEWER
    : /\b(contributor|edit(?:or)?|help (?:manage|maintain)|complete tasks?)\b/i.test(message)
      ? HouseholdRole.CONTRIBUTOR
      : undefined;
  return { ...(email ? { email } : {}), ...(role ? { role } : {}) };
}

export async function householdInvitationResult(
  userId: string,
  propertyId: string,
  message: string,
  suppliedInput?: z.infer<typeof HouseholdInvitationInputSchema>,
): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role !== HouseholdRole.OWNER) {
    return {
      status: 'BLOCKED',
      reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{
        type: 'SUMMARY', id: 'household-invite-owner-required', title: 'A household owner needs to send this invitation',
        body: 'Inviting someone changes access to this home’s records. Contributors and viewers can review their current access, but only an owner can choose a role and send an invitation.',
        tone: 'CAUTION', actions: [],
      }],
      suggestions: [],
    };
  }

  const contextVersion = await householdWorkflowVersion(propertyId);
  const extracted = suppliedInput ?? extractHouseholdInvitationInput(message);
  const parsed = HouseholdInvitationInputSchema.safeParse(extracted);
  if (!parsed.success) {
    const currentAnswer = {
      ...(typeof extracted.email === 'string' ? { email: extracted.email } : {}),
      ...(extracted.role ? { role: extracted.role } : {}),
    };
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'HOUSEHOLD_INVITATION_INPUT_REQUIRED', contextVersion,
      parameters: { householdContextVersion: contextVersion },
      blocks: [{
        type: 'SUMMARY', id: 'household-invite-input', title: 'Choose who to invite and what they can do',
        body: 'Use Contributor for someone who helps maintain the home record. Use Viewer for read-only access. An invitation does not establish a legal ownership interest or imply a family relationship.',
        tone: 'DEFAULT', actions: [],
      }],
      captureRequests: [{
        requirementId: `household-invite-${contextVersion.slice(0, 20)}`,
        captureKey: 'HOUSEHOLD_INVITATION_INPUTS', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN',
        title: 'Household invitation details', question: 'Who should receive access, and which role should they have?',
        helpText: 'The email and role are used only for this invitation workflow. They are not saved as inferred household facts.',
        inputSchema: { type: 'GROUP', fields: [
          { key: 'email', label: 'Email address', required: true, inputSchema: { type: 'SHORT_TEXT', maxLength: 254 } },
          { key: 'role', label: 'Access role', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [
            { label: 'Contributor — can help manage the home', value: HouseholdRole.CONTRIBUTOR },
            { label: 'Viewer — read-only access', value: HouseholdRole.VIEWER },
          ] } },
        ] },
        currentAnswer, allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: 'Used for this household invitation',
        confirmationText: null, expectedContextVersion: contextVersion,
      }],
      suggestions: [],
    };
  }

  const property = await propertySummary(propertyId);
  const confirmationVersion = 1;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HOUSEHOLD_INVITATION_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      inviteEmail: parsed.data.email,
      inviteRole: parsed.data.role,
      householdContextVersion: contextVersion,
      confirmationVersion,
      confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{
      type: 'SUMMARY', id: 'household-invite-review', title: 'Review the household invitation',
      body: 'No invitation has been created yet. Confirm the recipient and role below. The recipient must accept before access becomes active.',
      tone: 'DEFAULT', actions: [],
    }],
    confirmation: {
      confirmationId: `household-invite-${propertyId}-${confirmationVersion}`,
      version: confirmationVersion,
      title: 'Send this household invitation?',
      description: 'This creates a seven-day invitation for the selected home. Access begins only after the recipient accepts it.',
      fields: [
        { label: 'Home', value: property?.label ?? 'Selected home' },
        { label: 'Recipient', value: parsed.data.email },
        { label: 'Role', value: invitationRoleCopy(parsed.data.role) },
        { label: 'Legal ownership', value: 'Not changed by this invitation' },
      ],
      editableFields: [], confirmLabel: 'Send invitation',
      consentText: 'I confirm this recipient and access role are correct and authorize ContractToCozy to create the invitation.',
      expiresAt: expiresAt.toISOString(),
    },
    suggestions: [],
  };
}

// Sentinel written into the SELECT dropdown to mean "no room" / "no item" (parallel to INVENTORY_ITEM_CREATE's
// INVENTORY_NO_ROOM_VALUE) -- an editable field's value is always a non-empty string, never JSON null.
const HOME_EVENT_LINK_NONE_VALUE = 'NONE';

// "amount"/"cost"/"price" are checked before "type" and "date" only to keep the parse order explicit; the
// fields do not overlap in practice.
function homeEventCorrectionField(message: string, outcomeKey?: string | null): HomeEventCorrectionField | null {
  const fromOutcome = correctionFieldForOutcome('HOME_EVENT_CORRECT', outcomeKey);
  if (fromOutcome && fromOutcome in HOME_EVENT_CORRECTION_FIELDS) return fromOutcome as HomeEventCorrectionField;
  if (/\binventory\s+item\b/i.test(message)) return 'inventoryItemId';
  if (/\broom\b/i.test(message)) return 'roomId';
  if (/\b(?:amount|cost|price)\b/i.test(message)) return 'amount';
  if (/\b(?:summary|description)\b/i.test(message)) return 'summary';
  if (/\bimportance\b/i.test(message)) return 'importance';
  if (/\btype\b/i.test(message)) return 'type';
  if (/\b(?:title|name)\b/i.test(message)) return 'title';
  if (/\bdate\b/i.test(message)) return 'occurredAt';
  return null;
}

// Async (unlike every other correction's value check) because the two link fields must be re-verified against live,
// property-scoped data -- a static option list cannot tell a stale or cross-property id from a real one.
export async function homeEventCorrectionValueError(propertyId: string, field: HomeEventCorrectionField, value: unknown): Promise<string | null> {
  if (field === 'roomId' || field === 'inventoryItemId') {
    if (value === HOME_EVENT_LINK_NONE_VALUE) return null;
    if (typeof value !== 'string' || !value.trim()) return field === 'roomId' ? 'Choose a room, or "No room".' : 'Choose an item, or "No item".';
    const found = field === 'roomId'
      ? await prisma.inventoryRoom.findFirst({ where: { id: value, propertyId }, select: { id: true } })
      : await prisma.inventoryItem.findFirst({ where: { id: value, propertyId, ...visibleInventoryItemWhere() }, select: { id: true } });
    return found ? null : (field === 'roomId' ? 'That room is not in this home. Choose a recorded room, or "No room".' : 'That item is not in this home. Choose a recorded item, or "No item".');
  }
  return correctionValueError(HOME_EVENT_CORRECTION_FIELDS[field], value);
}

// The value currently recorded for a field, in the canonical string form the card edits.
export function homeEventFieldCurrent(event: object, field: HomeEventCorrectionField): string | null {
  const raw = (event as Record<string, unknown>)[field === 'occurredAt' ? 'occurredAt' : field];
  const kind = HOME_EVENT_CORRECTION_FIELDS[field].kind;
  if (kind === 'DATE') return correctionDateString(raw);
  if (kind === 'MONEY') return correctionMoneyFromDollars(raw);
  return typeof raw === 'string' && raw.trim() ? raw : null;
}

export function homeEventFieldPatch(field: HomeEventCorrectionField, normalized: string): Record<string, unknown> {
  if (field === 'occurredAt') return { occurredAt: `${normalized}T00:00:00.000Z`, datePrecision: 'EXACT_DATE' };
  if (field === 'amount') return { amount: Number(normalized) };
  if (HOME_EVENT_LINK_FIELDS.has(field)) return { [field]: normalized === HOME_EVENT_LINK_NONE_VALUE ? null : normalized };
  return { [field]: normalized };
}

// The property's own rooms (or visible, non-deleted inventory items), as SELECT options for a link field, with a
// leading "No room"/"No item" entry -- capped like every other inline room/item picker in this file.
export async function homeEventLinkOptions(propertyId: string, field: 'roomId' | 'inventoryItemId'): Promise<CorrectionOption[]> {
  if (field === 'roomId') {
    const rooms = await prisma.inventoryRoom.findMany({ where: { propertyId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true } });
    return [{ label: 'No room', value: HOME_EVENT_LINK_NONE_VALUE }, ...rooms.map((room) => ({ label: room.name, value: room.id }))];
  }
  const items = await prisma.inventoryItem.findMany({ where: { propertyId, ...visibleInventoryItemWhere() }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  return [{ label: 'No item', value: HOME_EVENT_LINK_NONE_VALUE }, ...items.map((item) => ({ label: item.name, value: item.id }))];
}

// Why this event cannot take this correction, or null.
export function homeEventCorrectionBlocker(event: { datePrecision: string; type?: string }, field: HomeEventCorrectionField): string | null {
  if (field === 'occurredAt' && event.datePrecision === 'RANGE') return 'This event is recorded as a date range and cannot be corrected here.';
  if (field === 'type' && event.type === 'VERIFIED_RESOLUTION') return 'This event was created automatically when a guided plan was completed, so its type cannot be changed here.';
  return null;
}

export { homeEventContextVersion };

export function homeEventCorrectionConfirmation(event: { id: string; title: string }, field: HomeEventCorrectionField, current: string | null, proposed: string | null, version: number, expiresAt: Date, dynamicOptions?: readonly CorrectionOption[]) {
  // A link field's options come from the property's live rooms/items, not a static list; substituting them into
  // `meta` lets the "Current value" display and the editable field's own options share the exact same lookup.
  const meta = dynamicOptions ? { ...HOME_EVENT_CORRECTION_FIELDS[field], options: dynamicOptions } : HOME_EVENT_CORRECTION_FIELDS[field];
  return {
    confirmationId: `home-event-correct-${event.id}-${version}`, version, title: `Correct the ${meta.label} of "${event.title}"?`,
    description: 'This records a new revision on the home timeline; the original is preserved as history. An evidence-verified event returns to pending confirmation until it is verified again.',
    fields: [{ label: 'Event', value: event.title }, { label: 'Field', value: meta.label }, { label: 'Current value', value: correctionDisplay(meta, current) },
      ...(field === 'occurredAt' ? [{ label: 'Date precision', value: 'Recorded as an exact date' }] : [])],
    editableFields: [{
      key: 'value', label: `Corrected ${meta.label}`, type: meta.kind, value: proposed ?? '',
      ...(meta.kind === 'SELECT' ? { options: [...(meta.options ?? [])] } : {}),
    }],
    confirmLabel: `Save ${meta.label}`, consentText: 'I authorize this correction to the shared home timeline.', expiresAt: expiresAt.toISOString(),
  };
}

async function homeEventCorrectResult(userId: string, propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  await ensurePropertyAccess(userId, propertyId);
  const where = { propertyId, isCurrent: true, deletedAt: null, OR: [{ visibility: { not: 'PRIVATE' as const } }, { createdById: userId }] };
  const [events, sourceTotal] = await Promise.all([prisma.homeEvent.findMany({
    where,
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 200,
    select: { id: true, title: true, revision: true, occurredAt: true, datePrecision: true, summary: true, amount: true, type: true, importance: true, roomId: true, inventoryItemId: true },
  }), prisma.homeEvent.count({ where })]);
  // A selected suggestion names its event and outcome. That target is authoritative: if the event was corrected (a new revision
  // has a new id), removed or hidden since it was offered, or changed, the suggestion is stale. Matching by title instead could
  // land on a different event with a similar name.
  const typedOutcome = launchContext?.entityType === 'HOME_EVENT' && launchContext.entityId && correctionFieldForOutcome('HOME_EVENT_CORRECT', launchContext.outcomeKey)
    ? launchContext.outcomeKey : null;
  if (typedOutcome) {
    const target = events.find((event) => event.id === launchContext!.entityId);
    if (!target || (launchContext!.contextVersion && launchContext!.contextVersion !== homeEventContextVersion(target))) return staleSuggestedActionResult();
  }
  const selected = exactEntityMatch(events, message, launchContext);
  if (!selected) {
    const sections = [{ id: 'events', title: 'Timeline events', count: sourceTotal, items: events.slice(0, 20).map((event) => ({
      id: event.id, title: event.title, description: null, meta: [humanDate(event.occurredAt) ?? 'Date unavailable'], status: null, href: null,
    })) }];
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'HOME_EVENT_TARGET_REQUIRED',
      ...durableFreeTextClarification('HOME_EVENT_CORRECT', 'Which timeline event should Ask correct? Use its exact title.'),
      blocks: [{
        type: 'GROUPED_LIST', filters: [], id: 'home-event-selection', title: 'Choose the event to correct',
        description: 'Use the exact event title in your next message; nothing has changed.',
        sections,
        collection: collectionDescriptor({ sourceTotal, fetchedCount: events.length, sections, nextPageAvailable: false }),
        actions: [],
      }],
      suggestions: [],
    };
  }
  const field = homeEventCorrectionField(message, typedOutcome);
  if (!field) {
    return {
      status: 'NEEDS_CLARIFICATION', reasonCode: 'HOME_EVENT_CORRECTION_FIELD_REQUIRED',
      ...durableFreeTextClarification('HOME_EVENT_CORRECT', `Which detail of "${selected.title}" should change? Ask can correct its title, date, summary, amount, type, importance, room, or inventory item.`),
      blocks: [{ type: 'SUMMARY', id: 'home-event-correct-field', title: 'Which detail should change?', body: 'Say title, date, summary, amount, type, importance, room, or inventory item. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const blocker = homeEventCorrectionBlocker(selected, field);
  if (blocker) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: field === 'type' ? 'HOME_EVENT_TYPE_LOCKED' : 'HOME_EVENT_DATE_RANGE_UNSUPPORTED',
      blocks: [{ type: 'SUMMARY', id: 'home-event-correction-unsupported', title: 'This detail cannot be corrected here', body: `${blocker} Nothing has changed.`, tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const current = homeEventFieldCurrent(selected, field);
  const isLinkField = HOME_EVENT_LINK_FIELDS.has(field);
  const dynamicOptions = isLinkField ? await homeEventLinkOptions(propertyId, field as 'roomId' | 'inventoryItemId') : undefined;
  const stated = field === 'occurredAt' ? message.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1] ?? null : null;
  // A link field always pre-selects its current value (or "No room"/"No item") rather than extracting one from free
  // text -- a raw id typed into a message would mean nothing, and the dropdown is the only supported way to choose one.
  const proposed = isLinkField ? (current ?? HOME_EVENT_LINK_NONE_VALUE) : (stated && isValidDateEditInput(stated) ? stated : current);
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const contextVersion = homeEventContextVersion(selected);
  const input = HomeEventCorrectionInputSchema.parse({ eventId: selected.id, field, value: proposed });
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HOME_EVENT_CORRECTION_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      homeEventCorrection: input, homeEventCorrectionContextVersion: contextVersion, sourceExecutionId: launchContext?.sourceExecutionId ?? null,
      confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'home-event-correct-review', title: `Review this ${HOME_EVENT_CORRECTION_FIELDS[field].label} correction`, body: 'Nothing has changed yet. Edit the corrected value, then confirm.', tone: 'DEFAULT', actions: [] }],
    confirmation: homeEventCorrectionConfirmation(selected, field, current, proposed, 1, expiresAt, dynamicOptions),
    suggestions: [],
  };
}

registerCapabilityHandler('home-event.correct', async (envelope) => homeEventCorrectResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));

// HOME_EVENT_UPDATE (FRD v1.386): ONE multi-field edit of a timeline event through the shared RecordEditor. The first result is the
// editor (all nine fields prefilled from the current revision); submitting validates the whole answer, then the homeowner reviews
// ONLY the changed fields and confirms once. Persistence keeps the audit model: visibility-only is an in-place update, anything else
// is ONE replacement revision (see confirmHomeEventUpdate).
export { HOME_EVENT_EDIT_MESSAGE };
export const HOME_EVENT_UPDATE_CAPTURE_KEY = 'HOME_EVENT_UPDATE_INPUTS';

export { homeEventEditItemActions };

export function homeEventUpdateCaptureRequest(
  descriptor: Awaited<ReturnType<typeof homeEventEditorDescriptor>>, eventId: string, entered?: Record<string, string>, errors?: Record<string, string>,
): AskCaptureRequest {
  return {
    requirementId: `home-event-update-${eventId}`, captureKey: HOME_EVENT_UPDATE_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'KNOWN',
    title: 'Edit event', question: `What should change on "${descriptor.recordLabel}"?`,
    helpText: 'Change anything below. You will review only what changed before it is saved.',
    inputSchema: editorToGroupSchema(descriptor), currentAnswer: entered ?? descriptor.original,
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: 'Used to prepare this change; nothing is saved until you confirm', confirmationText: null,
    expectedContextVersion: descriptor.version, presentation: 'FORM',
    editor: {
      recordLabel: descriptor.recordLabel, sections: descriptor.sections.map((section) => ({ ...section })),
      fields: descriptor.fields.map((field) => ({ ...field, options: field.options?.map((option) => ({ ...option })) })),
      original: { ...descriptor.original }, ...(errors && Object.keys(errors).length ? { errors } : {}),
    },
  };
}

export async function homeEventUpdateResult(
  userId: string, propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext'],
  submitted?: { eventId: string; answer: unknown },
): Promise<AskOperationResult> {
  await ensurePropertyAccess(userId, propertyId);
  const where = { propertyId, isCurrent: true, deletedAt: null, OR: [{ visibility: { not: 'PRIVATE' as const } }, { createdById: userId }] };
  const [events, sourceTotal] = await Promise.all([prisma.homeEvent.findMany({
    where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 200, select: HOME_EVENT_EDITOR_SELECT,
  }), prisma.homeEvent.count({ where })]);
  const selected = submitted
    ? events.find((event) => event.id === submitted.eventId) ?? null
    : exactEntityMatch(events, message, launchContext);
  if (!selected) {
    const sections = [{ id: 'events', title: 'Timeline events', count: sourceTotal, items: events.slice(0, 20).map((event) => ({
      id: event.id, title: event.title, description: null, meta: [humanDate(event.occurredAt) ?? 'Date unavailable'], status: null, href: null,
    })) }];
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'HOME_EVENT_TARGET_REQUIRED',
      ...durableFreeTextClarification('HOME_EVENT_UPDATE', 'Which timeline event should Ask edit? Use its exact title.'),
      blocks: [{
        type: 'GROUPED_LIST', filters: [], id: 'home-event-selection', title: 'Choose the event to edit',
        description: 'Use the exact event title in your next message; nothing has changed.',
        sections,
        collection: collectionDescriptor({ sourceTotal, fetchedCount: events.length, sections, nextPageAvailable: false }),
        actions: [],
      }],
      suggestions: [],
    };
  }
  const row = selected as HomeEventEditorRow;
  const contextVersion = homeEventContextVersion(row);
  const sourceExecutionId = launchContext?.sourceExecutionId ?? null;
  const descriptor = await homeEventEditorDescriptor(propertyId, row, userId, contextVersion);
  const editorBlock = { type: 'SUMMARY' as const, id: 'home-event-update-input', title: `Edit "${row.title}"`, body: 'Nothing has been saved yet. Change what you need, then review only what changed.', tone: 'DEFAULT' as const, actions: [] };
  if (!submitted) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'HOME_EVENT_UPDATE_INPUT_REQUIRED', contextVersion,
      parameters: { eventId: row.id, sourceExecutionId },
      blocks: [editorBlock], captureRequests: [homeEventUpdateCaptureRequest(descriptor, row.id)], suggestions: [],
    };
  }
  const { values, errors } = validateHomeEventEditorAnswer(descriptor.fields, descriptor.original, submitted.answer, { userId, createdById: row.createdById });
  if (Object.keys(errors).length) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'HOME_EVENT_UPDATE_INVALID', contextVersion,
      parameters: { eventId: row.id, sourceExecutionId },
      blocks: [{ ...editorBlock, id: 'home-event-update-invalid', title: 'Check the highlighted fields', body: 'Nothing has been saved. Fix the highlighted fields, then review again.', tone: 'CAUTION' as const }],
      captureRequests: [homeEventUpdateCaptureRequest(descriptor, row.id, values, errors)], suggestions: [],
    };
  }
  const changes = homeEventEditorChanges(descriptor.fields, descriptor.original, values);
  if (changes.length === 0) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'HOME_EVENT_UPDATE_NO_CHANGES', contextVersion,
      parameters: { eventId: row.id, sourceExecutionId },
      blocks: [{ ...editorBlock, id: 'home-event-update-no-changes', title: 'Nothing has changed', body: 'These details match the recorded event. Change a field to review an update.' }],
      captureRequests: [homeEventUpdateCaptureRequest(descriptor, row.id, values)], suggestions: [],
    };
  }
  const input = HomeEventUpdateInputSchema.parse({ eventId: row.id, changes: Object.fromEntries(changes.map((change) => [change.key, values[change.key]])) });
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HOME_EVENT_UPDATE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      eventId: row.id, homeEventUpdate: input, homeEventUpdateContextVersion: contextVersion, sourceExecutionId,
      confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'home-event-update-review', title: `Review ${changes.length === 1 ? 'this change' : `these ${changes.length} changes`}`, body: 'No timeline record has changed yet. Only what you changed is listed.', tone: 'DEFAULT', actions: [] }],
    confirmation: homeEventUpdateConfirmation(row, changes, Object.keys(input.changes), 1, expiresAt),
    // Kept so the entry can be adjusted and resubmitted before confirming.
    captureRequests: [homeEventUpdateCaptureRequest(descriptor, row.id, values)],
    suggestions: [],
  };
}

export function homeEventUpdateConfirmation(event: { id: string; title: string; verificationStatus?: string | null }, changes: readonly RecordEditorChange[], changedKeys: readonly string[], version: number, expiresAt: Date) {
  return {
    confirmationId: `home-event-update-${event.id}-${version}`, version, title: `Save ${changes.length === 1 ? '1 change' : `${changes.length} changes`} to "${event.title}"?`,
    description: homeEventUpdateDescription(changedKeys, event.verificationStatus),
    fields: [{ label: 'Event', value: event.title }, ...changes.map((change) => ({ label: change.label, value: `${change.before} \u2192 ${change.after}` }))],
    editableFields: [], confirmLabel: 'Save changes', consentText: 'I authorize these changes to the shared home timeline.', expiresAt: expiresAt.toISOString(),
  };
}

registerCapabilityHandler('home-event.update', async (envelope) => homeEventUpdateResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));

const HOME_EVENT_VISIBILITY_OPTIONS: readonly CorrectionOption[] = [
  { label: 'Private (only you)', value: 'PRIVATE' },
  { label: 'Household (everyone with access to this home)', value: 'HOUSEHOLD' },
  { label: 'Resale pack (also shared in resale summaries for buyers and listing agents)', value: 'RESALE_PACK' },
];

// Homeowner-facing reason this contributor cannot set this value on this event, or null. `current` is the event's
// visibility as recorded now (re-read at confirm, not trusted from the proposal).
export function homeEventVisibilityBlocker(userId: string, createdById: string | null, current: string, proposed: string | null): string | null {
  const changesPrivacy = proposed !== null && (current === 'PRIVATE' || proposed === 'PRIVATE') && current !== proposed;
  if (changesPrivacy && createdById !== userId) return 'Only the person who added this event can change it to or from private.';
  return null;
}

export function homeEventVisibilityConfirmation(event: { id: string; title: string }, current: string, proposed: string | null, version: number, expiresAt: Date) {
  return {
    confirmationId: `home-event-visibility-${event.id}-${version}`, version, title: `Change who can see "${event.title}"?`,
    description: 'This changes the timeline event in place; it does not create a new revision.',
    fields: [{ label: 'Event', value: event.title }, { label: 'Current visibility', value: HOME_EVENT_VISIBILITY_LABELS[current] ?? current }],
    editableFields: [{ key: 'value', label: 'New visibility', type: 'SELECT' as const, value: proposed ?? '', options: [...HOME_EVENT_VISIBILITY_OPTIONS] }],
    confirmLabel: 'Save visibility',
    consentText: proposed === 'RESALE_PACK'
      ? 'I authorize sharing this event with buyers and listing agents in resale summaries.'
      : 'I authorize this visibility change to the shared home timeline.',
    expiresAt: expiresAt.toISOString(),
  };
}

async function homeEventVisibilityResult(userId: string, propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  await ensurePropertyAccess(userId, propertyId);
  const where = { propertyId, isCurrent: true, deletedAt: null, OR: [{ visibility: { not: 'PRIVATE' as const } }, { createdById: userId }] };
  const [events, sourceTotal] = await Promise.all([prisma.homeEvent.findMany({
    where,
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 200,
    select: { id: true, title: true, revision: true, visibility: true, createdById: true, occurredAt: true },
  }), prisma.homeEvent.count({ where })]);
  const selected = exactEntityMatch(events, message, launchContext);
  if (!selected) {
    const sections = [{ id: 'events', title: 'Timeline events', count: sourceTotal, items: events.slice(0, 20).map((event) => ({
      id: event.id, title: event.title, description: null, meta: [humanDate(event.occurredAt) ?? 'Date unavailable'], status: null, href: null,
    })) }];
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'HOME_EVENT_TARGET_REQUIRED',
      ...durableFreeTextClarification('HOME_EVENT_VISIBILITY', 'Which timeline event should Ask change the visibility of? Use its exact title.'),
      blocks: [{
        type: 'GROUPED_LIST', filters: [], id: 'home-event-selection', title: 'Choose the event to change',
        description: 'Use the exact event title in your next message; nothing has changed.',
        sections,
        collection: collectionDescriptor({ sourceTotal, fetchedCount: events.length, sections, nextPageAvailable: false }),
        actions: [],
      }],
      suggestions: [],
    };
  }
  const proposed = selected.visibility;
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const contextVersion = homeEventContextVersion(selected);
  const input = HomeEventVisibilityInputSchema.parse({ eventId: selected.id, value: proposed });
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'HOME_EVENT_VISIBILITY_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      homeEventVisibility: input, homeEventVisibilityContextVersion: contextVersion, sourceExecutionId: launchContext?.sourceExecutionId ?? null,
      confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'home-event-visibility-review', title: `Review who can see ${selected.title}`, body: 'Nothing has changed yet. Choose the visibility, then confirm.', tone: 'DEFAULT', actions: [] }],
    confirmation: homeEventVisibilityConfirmation(selected, selected.visibility, proposed, 1, expiresAt),
    suggestions: [],
  };
}

registerCapabilityHandler('home-event.visibility', async (envelope) => homeEventVisibilityResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));

// WARRANTY_UPDATE (FRD v1.385): ONE multi-field edit of a warranty through the shared RecordEditor contract, replacing the
// seven single-field "Correct ..." actions. The first result is the editor (all fields prefilled from the fresh canonical
// row); submitting it validates the whole answer, then the homeowner reviews ONLY the changed fields (before -> after)
// and confirms once. Confirm re-checks ownership and freshness and writes one compare-and-swap update.
// OWNER-ONLY: a Warranty belongs to one member's homeownerProfile and the canonical updateWarranty is scoped to it (the
// traditional Warranties page has the same rule), so the action is declared only for warranties the requester added.
export const WARRANTY_EDIT_MESSAGE = 'Edit this warranty.';
export const WARRANTY_UPDATE_CAPTURE_KEY = 'WARRANTY_UPDATE_INPUTS';

export { warrantyContextVersion };

// `owned` is decided by the caller from the requester's own homeownerProfile -- never from role alone.
export function warrantyEditItemActions(canManage: boolean, owned: boolean, conflicted = false) {
  if (!canManage || !owned) return undefined;
  const action = (id: string, label: string, message: string) => ({ id, label, message, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'WARRANTY_UPDATE' });
  return [
    action('edit-warranty', 'Edit warranty', WARRANTY_EDIT_MESSAGE),
    ...(conflicted ? [action('keep-warranty', 'Keep this one', WARRANTY_KEEP_MESSAGE)] : []),
    action('delete-warranty', 'Delete warranty', WARRANTY_DELETE_MESSAGE),
  ];
}

export function warrantyUpdateCaptureRequest(row: WarrantyEditorRow, entered?: Record<string, string>, errors?: Record<string, string>): AskCaptureRequest {
  const descriptor = warrantyEditorDescriptor(row);
  return {
    requirementId: `warranty-update-${row.id}`, captureKey: WARRANTY_UPDATE_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'KNOWN',
    title: 'Edit warranty', question: `What should change on the ${warrantyName(row.providerName)}?`,
    helpText: 'Change anything below. You will review only what changed before it is saved.',
    inputSchema: editorToGroupSchema(descriptor), currentAnswer: entered ?? descriptor.original,
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: 'Used to prepare this change; nothing is saved until you confirm', confirmationText: null,
    expectedContextVersion: descriptor.version, presentation: 'FORM',
    editor: {
      recordLabel: descriptor.recordLabel, sections: descriptor.sections.map((section) => ({ ...section })),
      fields: descriptor.fields.map((field) => ({ ...field, options: field.options?.map((option) => ({ ...option })) })),
      original: { ...descriptor.original }, ...(errors && Object.keys(errors).length ? { errors } : {}),
    },
  };
}


// Phase 3 add slice: start a user-initiated warranty add. Returns the empty form; submitting it resumes through
// the existing CAPTURE_WARRANTY_EDIT path (validation, ISO date normalisation, confirmation card) and confirming
// writes through the existing confirmCaptureWarranty / captureWarranty writer.
export async function warrantyAddResult(userId: string, propertyId: string, sourceExecutionId: string | null, itemId: string | null = null, seed?: { providerName?: string; startDate?: string; expiryDate?: string }, homePlan = false): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'warranty-add-permission', title: 'A contributor or owner can record a warranty', body: 'Your role can view warranties but not add them. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  // Item-targeted launch: the item is re-read here (never trusted from the client) and its id is kept only in the server-stored parameters.
  const item = itemId ? await prisma.inventoryItem.findFirst({ where: { id: itemId, propertyId }, select: { id: true, name: true, category: true, brand: true, room: { select: { name: true } } } }) : null;
  if (itemId && !item) {
    return {
      status: 'BLOCKED', reasonCode: 'WARRANTY_ITEM_NOT_FOUND',
      blocks: [{ type: 'SUMMARY', id: 'warranty-add-item-missing', title: 'This item is no longer available', body: 'It may have been removed. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  if (!item && !homePlan) {
    const items = await prisma.inventoryItem.findMany({ where: { propertyId, ...visibleInventoryItemWhere() }, select: { id: true, name: true, room: { select: { name: true } } }, orderBy: { name: 'asc' }, take: 300 });
    // With nothing recorded a home plan is all there is to choose.
    if (items.length) {
      const targetVersion = createHash('sha256').update(`warranty-add-target:${propertyId}`).digest('hex');
      return {
        status: 'NEEDS_CONTEXT', reasonCode: 'WARRANTY_ADD_TARGET_REQUIRED', contextVersion: targetVersion,
        parameters: { captureOrigin: USER_ADD_ORIGIN, sourceExecutionId, warrantyTargetPending: true, warrantySeed: seed ?? {} },
        blocks: [{ type: 'SUMMARY', id: 'warranty-add-target', title: 'Add a warranty', body: 'Say what it covers first. Nothing is saved until you review it.', tone: 'DEFAULT', actions: [] }],
        captureRequests: [warrantyTargetCaptureRequest(targetVersion, items)],
        suggestions: [],
      };
    }
  }
  const contextVersion = createHash('sha256').update(`warranty-add:${propertyId}:${item?.id ?? 'PROPERTY'}`).digest('hex');
  return {
    status: 'NEEDS_CONTEXT', reasonCode: 'WARRANTY_ADD_INPUT_REQUIRED', contextVersion,
    parameters: { captureOrigin: USER_ADD_ORIGIN, sourceExecutionId, ...(item ? { inventoryItemId: item.id, inventoryItemName: item.name } : {}) },
    blocks: [{ type: 'SUMMARY', id: 'warranty-add-input', title: item ? `Record warranty for ${item.name}` : 'Add your home warranty plan', body: 'Nothing has been saved yet. Enter the details, then review them before the warranty is added.', tone: 'DEFAULT', actions: [] }],
    captureRequests: [warrantyAddCaptureRequest(contextVersion, item ? { itemId: item.id, itemName: item.name, itemCategory: item.category, brand: item.brand, room: item.room } : undefined, seed)],
    suggestions: [],
  };
}

// Start a user-initiated timeline event add: returns the empty form. Submitting it (CAPTURE_EVENT_ADD) builds the
// review card with the parameters extraction produces, and confirming writes through the existing
// confirmCaptureEvent / createHomeEvent path keyed on this execution.
export async function eventAddResult(userId: string, propertyId: string, sourceExecutionId: string | null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'event-add-permission', title: 'A contributor or owner can add a timeline event', body: 'Your role can view the timeline but not add to it. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const contextVersion = createHash('sha256').update(`event-add:${propertyId}`).digest('hex');
  return {
    status: 'NEEDS_CONTEXT', reasonCode: 'EVENT_ADD_INPUT_REQUIRED', contextVersion,
    parameters: { captureOrigin: USER_ADD_ORIGIN, sourceExecutionId },
    blocks: [{ type: 'SUMMARY', id: 'event-add-input', title: 'Add a timeline event', body: 'Nothing has been saved yet. Enter the details, then review them before the event is added.', tone: 'DEFAULT', actions: [] }],
    captureRequests: [eventAddCaptureRequest(contextVersion, {}, await loadEventAddOptions(propertyId))],
    suggestions: [],
  };
}

// Evidence can be attached to a home timeline event (the original), and (FRD v1.99) to an inventory item or a warranty. All
// three reuse CAPTURE_EVIDENCE_CONFIRM: the target type travels in the execution's own stored parameters.
export type EvidenceAttachTargetType = 'HOME_EVENT' | 'INVENTORY_ITEM' | 'WARRANTY' | 'WORK_ITEM';
export const EVIDENCE_ATTACH_TARGET_TYPES: readonly EvidenceAttachTargetType[] = ['HOME_EVENT', 'INVENTORY_ITEM', 'WARRANTY', 'WORK_ITEM'];
const EVIDENCE_TARGET_COPY: Record<EvidenceAttachTargetType, { noun: string; where: string; missingTitle: string; missingBody: string }> = {
  HOME_EVENT: { noun: 'timeline entry', where: 'home timeline entry', missingTitle: 'This timeline event is no longer available', missingBody: 'It may have been corrected, removed, or you no longer have access to it. Show your home timeline to find it.' },
  INVENTORY_ITEM: { noun: 'inventory item', where: 'inventory item', missingTitle: 'This inventory item is no longer available', missingBody: 'It may have been removed, or you no longer have access to it. Show your home inventory to find it.' },
  WORK_ITEM: { noun: 'work item', where: 'home action', missingTitle: 'This work is no longer available', missingBody: 'It may have been replaced or removed, or you no longer have access to it. Ask what needs your attention to find it.' },
  WARRANTY: { noun: 'warranty', where: 'warranty', missingTitle: 'This warranty is no longer available', missingBody: 'It may have been removed, or only the person who added it can attach documents to it. Open Warranties to check.' },
};

function evidenceAttachConfirmation(document: { id: string; name: string }, target: { id: string; title: string; type: EvidenceAttachTargetType }, version: number, expiresAt: Date) {
  const copy = EVIDENCE_TARGET_COPY[target.type];
  return {
    confirmationId: `evidence-attach-${target.id}-${version}`, version, title: 'Attach this document as evidence?',
    description: `You are attaching a document you just uploaded to this ${copy.where}. No change is saved until you confirm.`,
    fields: [{ label: 'Document', value: document.name }, { label: 'Attach to', value: target.title }],
    editableFields: [], confirmLabel: 'Attach document',
    consentText: target.type === 'HOME_EVENT' ? 'I confirm this document is evidence for this home record entry.' : target.type === 'WORK_ITEM' ? 'I confirm this document is evidence for this work. It stays pending until its governing record verifies it.' : `I confirm this document belongs with this ${copy.noun}.`,
    expiresAt: expiresAt.toISOString(),
  };
}

// The exact target is re-read at propose time (never trusted from launchContext), with the same scoping each type's own
// correction uses: a PRIVATE event only for its creator, an inventory item of this property, and a warranty only for the
// household member who added it.
async function evidenceTarget(userId: string, propertyId: string, type: EvidenceAttachTargetType, id: string): Promise<{ id: string; title: string; type: EvidenceAttachTargetType } | null> {
  if (type === 'HOME_EVENT') {
    const event = await prisma.homeEvent.findFirst({
      where: { id, propertyId, isCurrent: true, deletedAt: null, OR: [{ visibility: { not: 'PRIVATE' } }, { createdById: userId }] },
      select: { id: true, title: true },
    });
    return event ? { id: event.id, title: event.title, type } : null;
  }
  if (type === 'INVENTORY_ITEM') {
    const item = await prisma.inventoryItem.findFirst({ where: { id, propertyId }, select: { id: true, name: true } });
    return item ? { id: item.id, title: item.name, type } : null;
  }
  if (type === 'WORK_ITEM') {
    const work = await prisma.operationalWorkItem.findFirst({ where: { id, propertyId, supersededByWorkItemId: null }, select: { id: true, title: true } });
    return work ? { id: work.id, title: work.title, type } : null;
  }
  const warranty = await prisma.warranty.findFirst({ where: { id, propertyId, homeownerProfile: { userId } }, select: { id: true, providerName: true } });
  return warranty ? { id: warranty.id, title: warranty.providerName, type } : null;
}

export async function evidenceAttachResult(userId: string, propertyId: string, targetId: string, documentId: string, sourceExecutionId: string | null, targetType: EvidenceAttachTargetType = 'HOME_EVENT'): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const copy = EVIDENCE_TARGET_COPY[targetType];
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'evidence-attach-permission', title: 'A contributor or owner can attach evidence', body: `Your role can view this ${copy.noun} but not attach documents to it.`, tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const target = await evidenceTarget(userId, propertyId, targetType, targetId);
  if (!target) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: `${targetType}_NOT_FOUND`,
      blocks: [{ type: 'SUMMARY', id: 'evidence-attach-event-missing', title: copy.missingTitle, body: copy.missingBody, tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  // The document was just uploaded (property-scoped) by POST .../evidence-upload; re-verified here rather than
  // trusted from launchContext, same "never trust the client's id" pattern as every dynamic room/item dropdown.
  const document = await prisma.document.findFirst({ where: { id: documentId, propertyId }, select: { id: true, name: true, inventoryItemId: true, warrantyId: true } });
  if (!document) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'DOCUMENT_NOT_FOUND',
      blocks: [{ type: 'SUMMARY', id: 'evidence-attach-document-missing', title: 'The uploaded document could not be found', body: `Upload the file again from this ${copy.noun}.`, tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  // A document already filed under a different item or warranty is not moved silently.
  const linkedElsewhere = (targetType === 'INVENTORY_ITEM' && document.inventoryItemId && document.inventoryItemId !== target.id)
    || (targetType === 'WARRANTY' && document.warrantyId && document.warrantyId !== target.id);
  if (linkedElsewhere) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'DOCUMENT_ALREADY_LINKED',
      blocks: [{ type: 'SUMMARY', id: 'evidence-attach-document-linked', title: 'This document is already filed elsewhere', body: 'It is attached to another record. Upload a new copy to attach it here.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'EVIDENCE_ATTACH_CONFIRMATION_REQUIRED',
    parameters: {
      documentId: document.id, eventId: targetType === 'HOME_EVENT' ? target.id : undefined, evidenceTargetType: targetType, evidenceTargetId: target.id,
      captureOrigin: USER_ADD_ORIGIN, sourceExecutionId, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'evidence-attach-review', title: `Attach this document to "${target.title}"?`, body: 'Nothing has been saved yet. Review, then confirm.', tone: 'DEFAULT', actions: [] }],
    confirmation: evidenceAttachConfirmation(document, target, 1, expiresAt),
    suggestions: [],
  };
}

const WARRANTY_EDIT_SELECT = {
  id: true, providerName: true, startDate: true, expiryDate: true, updatedAt: true, category: true, policyNumber: true, cost: true, coverageDetails: true,
  homeownerProfile: { select: { userId: true } },
} as const;

/**
 * `submitted` is the editor's answer on a capture submit (with `warrantyId` from the execution's stored parameters); without it this
 * returns the editor itself.
 */
export async function warrantyUpdateResult(
  userId: string, propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext'],
  submitted?: { warrantyId: string; answer: unknown },
): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  // A viewer can see warranties but not change them: no editor form they could not save.
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'warranty-update-permission', title: 'A contributor or owner can change a warranty', body: 'Your role can view warranties but not change them. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  // BICC-1D.n: which warranty is read from the part of the request that says WHICH warranty when the request also states a new value, so a new provider name that matches another warranty cannot select it.
  const request = warrantyUpdateRequestFromMessage(message);
  const seededValues = request.values;
  const [warranties, sourceTotal] = await Promise.all([prisma.warranty.findMany({
    where: { propertyId }, orderBy: { expiryDate: 'asc' }, take: 200, select: WARRANTY_EDIT_SELECT,
  }), prisma.warranty.count({ where: { propertyId, homeownerProfile: { userId } } })]);
  const warrantyRows = warranties.map((warranty) => ({ ...warranty, title: warranty.providerName }));
  const selected = submitted
    ? warranties.find((warranty) => warranty.id === submitted.warrantyId) ?? null
    : (Object.keys(seededValues).length ? exactEntityMatch(warrantyRows, request.subject, launchContext) : null)
      ?? exactEntityMatch(warrantyRows, message, launchContext);
  if (!selected) {
    const mine = warranties.filter((warranty) => warranty.homeownerProfile.userId === userId);
    const unmatchedProvider = submitted ? null : warrantyProviderFocus(request.subject || message, warranties.map((warranty) => warranty.providerName)).unmatched;
    const sections = [{ id: 'warranties', title: 'Your warranties', count: sourceTotal, items: mine.slice(0, 20).map((warranty) => ({
      id: warranty.id, title: warranty.providerName, entityType: 'WARRANTY' as const, description: null,
      meta: [`Expires ${humanDate(warranty.expiryDate) ?? 'date unavailable'}`], status: null, href: null,
      actions: [{ id: 'edit-warranty', label: 'Edit this warranty', message: WARRANTY_EDIT_MESSAGE, style: 'PRIMARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'WARRANTY_UPDATE' as const }],
    })) }];
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'WARRANTY_TARGET_REQUIRED',
      ...durableFreeTextClarification('WARRANTY_UPDATE', 'Which warranty should Ask edit? Select one above or enter its provider name.'),
      blocks: [{
        // Browser run 2026-12-28 (WA-11): "Change the Carrier warranty…" with no Carrier warranty showed the generic picker; the missing provider is named first.
        type: 'GROUPED_LIST', filters: [], id: 'warranty-selection', title: unmatchedProvider ? `No warranty from ${unmatchedProvider} is recorded` : 'Choose the warranty to edit',
        description: `${unmatchedProvider ? `None of this home’s warranties is from ${unmatchedProvider}. ` : ''}Only warranties you added can be edited here. Select one below or enter its provider name; nothing has changed.`,
        sections,
        collection: collectionDescriptor({ sourceTotal, fetchedCount: mine.length, sections, nextPageAvailable: false }),
        actions: [],
      }],
      suggestions: [],
    };
  }
  if (selected.homeownerProfile.userId !== userId) {
    return {
      status: 'NOT_APPLICABLE', reasonCode: 'WARRANTY_NOT_OWNED_BY_REQUESTER',
      blocks: [{ type: 'SUMMARY', id: 'warranty-not-owned', title: 'Only the member who added this warranty can change it', body: 'This warranty belongs to another household member\'s profile, so it cannot be edited here. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const contextVersion = warrantyContextVersion(selected);
  const sourceExecutionId = launchContext?.sourceExecutionId ?? null;
  const editorBlock = { type: 'SUMMARY' as const, id: 'warranty-update-input', title: `Edit the ${warrantyName(selected.providerName)}`, body: 'Nothing has been saved yet. Change what you need, then review only what changed.', tone: 'DEFAULT' as const, actions: [] };
  if (!submitted) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'WARRANTY_UPDATE_INPUT_REQUIRED', contextVersion,
      parameters: { warrantyId: selected.id, sourceExecutionId },
      blocks: [editorBlock], captureRequests: [warrantyUpdateCaptureRequest(selected, Object.keys(seededValues).length ? { ...warrantyEditorValues(selected), ...seededValues } : undefined)], suggestions: [],
    };
  }
  const { values, errors } = validateWarrantyEditorAnswer(submitted.answer);
  if (Object.keys(errors).length) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'WARRANTY_UPDATE_INVALID', contextVersion,
      parameters: { warrantyId: selected.id, sourceExecutionId },
      blocks: [{ ...editorBlock, id: 'warranty-update-invalid', title: 'Check the highlighted fields', body: 'Nothing has been saved. Fix the highlighted fields, then review again.', tone: 'CAUTION' as const }],
      captureRequests: [warrantyUpdateCaptureRequest(selected, values, errors)], suggestions: [],
    };
  }
  const original = warrantyEditorValues(selected);
  const changes = warrantyEditorChanges(original, values);
  if (changes.length === 0) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'WARRANTY_UPDATE_NO_CHANGES', contextVersion,
      parameters: { warrantyId: selected.id, sourceExecutionId },
      blocks: [{ ...editorBlock, id: 'warranty-update-no-changes', title: 'Nothing has changed', body: 'These details match the recorded warranty. Change a field to review an update.' }],
      captureRequests: [warrantyUpdateCaptureRequest(selected, values)], suggestions: [],
    };
  }
  const input = WarrantyUpdateInputSchema.parse({ warrantyId: selected.id, changes: Object.fromEntries(changes.map((change) => [change.key, values[change.key]])) });
  const notes = warrantyEditorNotes(values, new Date());
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'WARRANTY_UPDATE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      warrantyId: selected.id, warrantyUpdate: input, warrantyUpdateContextVersion: contextVersion, sourceExecutionId,
      confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'warranty-update-review', title: `Review ${changes.length === 1 ? 'this change' : `these ${changes.length} changes`}`, body: 'No warranty record has changed yet. Only what you changed is listed.', tone: 'DEFAULT', actions: [] }],
    confirmation: warrantyUpdateConfirmation(selected, changes, notes, 1, expiresAt),
    // Kept so the entry can be adjusted and resubmitted before confirming.
    captureRequests: [warrantyUpdateCaptureRequest(selected, values)],
    suggestions: [],
  };
}

export function warrantyUpdateConfirmation(warranty: { id: string; providerName: string }, changes: readonly RecordEditorChange[], notes: readonly string[], version: number, expiresAt: Date) {
  return {
    confirmationId: `warranty-update-${warranty.id}-${version}`, version, title: `Save ${changes.length === 1 ? '1 change' : `${changes.length} changes`} to the ${warrantyName(warranty.providerName)}?`,
    description: `This updates your warranty record and refreshes dependent coverage analysis.${notes.length ? ` ${notes.join(' ')}` : ''}`,
    fields: [{ label: 'Warranty', value: warranty.providerName }, ...changes.map((change) => ({ label: change.label, value: `${change.before} \u2192 ${change.after}` }))],
    editableFields: [], confirmLabel: 'Save changes', consentText: 'I authorize these changes to the warranty record.', expiresAt: expiresAt.toISOString(),
  };
}

registerCapabilityHandler('warranty.update', async (envelope) => (isWarrantyDeleteMessage(envelope.message) || isWarrantyKeepMessage(envelope.message))
  ? warrantyRemovalResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext)
  : warrantyUpdateResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));


export const roomTypeLabel = (value: string): string => value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');

type RoomCorrectionMeta = CorrectionFieldSpec & { action: string; message: string };

export const ROOM_CORRECTION_FIELDS: Record<'name' | 'type' | 'floorLevel', RoomCorrectionMeta> = {
  name: { label: 'name', action: 'Rename room', message: 'Rename this room.', kind: 'TEXT', min: 1, max: 80 },
  type: { label: 'type', action: 'Change room type', message: 'Change the type of this room.', kind: 'SELECT', options: ROOM_TYPE_VALUES.map((value) => ({ label: roomTypeLabel(value), value })) },
  // Whole number of storeys from the ground floor (0); a basement is negative. Validated in roomCorrectionValueError.
  floorLevel: { label: 'floor level', action: 'Change floor level', message: 'Change the floor level of this room.', kind: 'TEXT', min: 1, max: 3 },
};

type RoomCorrectionField = keyof typeof ROOM_CORRECTION_FIELDS;

// Which field a message asks to change. The declared row actions send an exact canned message, and "rename" always means the
// name (so a room called "Floor 2 office" is not mistaken for a floor-level request); only free text falls back to keywords.
function roomCorrectionField(message: string): RoomCorrectionField {
  const exact = (Object.keys(ROOM_CORRECTION_FIELDS) as RoomCorrectionField[]).find((field) => ROOM_CORRECTION_FIELDS[field].message === message);
  if (exact) return exact;
  if (/\brename\b/i.test(message) || /\b(?:change|update|fix|correct|edit)\s+the\s+name\b/i.test(message)) return 'name';
  if (/\bfloor\b|\bstor(?:e)?y\b/i.test(message)) return 'floorLevel';
  if (/\b(?:type|kind)\b/i.test(message)) return 'type';
  return 'name';
}

export function roomFieldCurrent(room: { name: string; type: string | null; floorLevel: number | null }, field: RoomCorrectionField): string | null {
  if (field === 'name') return room.name;
  if (field === 'type') return room.type;
  return room.floorLevel === null || room.floorLevel === undefined ? null : String(room.floorLevel);
}

export function roomFieldDisplay(field: RoomCorrectionField, value: string | null): string {
  if (value === null || value === '') return 'Not recorded';
  if (field === 'type') return roomTypeLabel(value);
  if (field === 'floorLevel') return /^-?\d+$/.test(value) ? roomFloorName(Number(value)) : value;
  return value;
}

export { roomContextVersion };

// Returns a homeowner-facing reason the proposed name is unusable, else null.
async function roomRenameNameError(propertyId: string, roomId: string, value: unknown): Promise<string | null> {
  if (typeof value !== 'string' || !value.trim()) return 'Enter the new room name.';
  const name = value.trim();
  if (name.length > 80) return 'A room name can be at most 80 characters.';
  const clash = await findRoomNameClash(propertyId, name, roomId);
  return clash ? `Another room in this home is already named "${clash.name}".` : null;
}

// A homeowner-facing reason the proposed value is unusable for this field, else null.
export async function roomCorrectionValueError(propertyId: string, roomId: string, field: RoomCorrectionField, value: unknown): Promise<string | null> {
  if (field === 'name') return roomRenameNameError(propertyId, roomId, value);
  if (field === 'type') return correctionValueError(ROOM_CORRECTION_FIELDS.type, value);
  if (typeof value !== 'string' || !/^-?\d{1,2}$/.test(value.trim())) return `Enter a whole number from ${ROOM_FLOOR_MIN} to ${ROOM_FLOOR_MAX}: 0 is the ground floor, -1 a basement.`;
  const level = Number(value.trim());
  return level >= ROOM_FLOOR_MIN && level <= ROOM_FLOOR_MAX ? null : `The floor level must be from ${ROOM_FLOOR_MIN} to ${ROOM_FLOOR_MAX}.`;
}

// Canonical stored form of a value: trimmed text; a floor level is a plain integer string ("01" and "-0" are "1" and "0").
export function roomCorrectionNormalized(field: RoomCorrectionField, value: string): string {
  const text = value.trim();
  return field === 'floorLevel' ? String(Number(text)) : text;
}

export function roomRenameItemActions(canManage: boolean) {
  if (!canManage) return undefined;
  return [{ id: 'edit-room', label: 'Edit room', message: ROOM_EDIT_MESSAGE, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'ROOM_RENAME' },
    { id: 'room-more', label: 'More room options', message: ROOM_MORE_MESSAGE, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'ROOM_RENAME' }];
}

export function roomRenameConfirmation(room: { id: string; name: string }, field: RoomCorrectionField, current: string | null, proposed: string | null, version: number, expiresAt: Date) {
  const meta = ROOM_CORRECTION_FIELDS[field];
  return {
    confirmationId: `room-${field === 'name' ? 'rename' : `correct-${field}`}-${room.id}-${version}`, version,
    title: field === 'name' ? `Rename "${room.name}"?` : `Change the ${meta.label} of "${room.name}"?`,
    description: field === 'name' ? "Update this room's name in your home record." : `Update this room's ${meta.label} in your home record.`,
    fields: field === 'name'
      ? [{ label: 'Current name', value: room.name }]
      : [{ label: 'Room', value: room.name }, { label: 'Field', value: meta.label }, { label: 'Current value', value: roomFieldDisplay(field, current) }],
    editableFields: [{
      key: 'value', label: field === 'name' ? 'New room name' : `New ${meta.label}`, type: meta.kind, value: proposed ?? '',
      ...(meta.kind === 'SELECT' ? { options: [...(meta.options ?? [])] } : {}),
    }],
    confirmLabel: field === 'name' ? 'Save room name' : `Save ${meta.label}`,
    consentText: field === 'name' ? 'Yes, rename this room.' : `Yes, update this room's ${meta.label}.`,
    expiresAt: expiresAt.toISOString(),
  };
}

const GENERIC_ROOM_WORDS = new Set(['room', 'area', 'space', 'other']);
/** Rooms whose kind the message names: the room type ("bedroom") or the last word of its name ("Guest bedroom"). */
export function roomsOfNamedKind<T extends { name: string; type: unknown }>(message: string, rooms: readonly T[]): T[] {
  const text = ` ${message.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  // "room", "area" and "space" name no kind: "Rename this room" is not about every room called "… Room".
  const said = (word: string) => Boolean(word) && !GENERIC_ROOM_WORDS.has(word) && (text.includes(` ${word} `) || text.includes(` ${word}s `));
  return rooms.filter((room) => {
    const typeWord = String(room.type ?? '').toLowerCase().replace(/_/g, ' ').trim();
    const lastNameWord = room.name.toLowerCase().trim().split(/\s+/).pop() ?? '';
    return said(typeWord) || said(lastNameWord);
  });
}

const ROOM_SUBJECT_FILLER = new Set(['rename', 'change', 'update', 'fix', 'correct', 'edit', 'call', 'name', 'of', 'the', 'my', 'our', 'a', 'an', 'this', 'that', 'please', 'can', 'could', 'would', 'you', 'room']);
const roomWords = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
/** The words of a rename subject that say which room ("guest bedroom"), without the verb and articles. Empty for "Rename a room". */
export function roomRenameSubjectWords(subject: string): string[] {
  return roomWords(subject).filter((word) => !ROOM_SUBJECT_FILLER.has(word));
}

/**
 * Rooms a rename subject refers to by kind. "The bedroom" is every bedroom; a qualified reference ("the guest bedroom", "the spare bedroom") is only
 * the bedrooms whose name carries every qualifier. Production re-run 2026-12-17 (RI-14/RI-30): with no Guest or Spare room recorded, the qualifier was
 * ignored and Master Bedroom + Nursery were offered as "More than one room matches".
 */
export function roomRenameKindMatches<T extends { name: string; type: unknown }>(subject: string, rooms: readonly T[]): T[] {
  const matches = roomsOfNamedKind(subject, rooms);
  if (!matches.length) return matches;
  const kindWords = new Set(matches.flatMap((room) => [...roomWords(String(room.type ?? '').replace(/_/g, ' ')), roomWords(room.name).pop() ?? '']));
  const qualifiers = roomRenameSubjectWords(subject).filter((word) => !kindWords.has(word) && !kindWords.has(word.replace(/s$/, '')));
  if (!qualifiers.length) return matches;
  return matches.filter((room) => qualifiers.every((word) => roomWords(room.name).includes(word)));
}

async function roomRenameResult(userId: string, propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (isRoomDeleteMessage(message)) return roomDeleteResult(userId, propertyId, launchContext, message);
  if (isRoomMoreMessage(message)) return roomDetailResult(userId, propertyId, launchContext);
  // A viewer can see rooms but not change them: no review card they could not confirm.
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'room-rename-permission', title: 'A contributor or owner can change a room', body: 'Your role can view rooms but not change them. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  if (isRoomEditMessage(message) && launchContext?.entityId) return roomDetailResult(userId, propertyId, launchContext, undefined, { choice: ROOM_CHOICE.EDIT_ROOM });
  const [rooms, sourceTotal] = await Promise.all([prisma.inventoryRoom.findMany({
    where: { propertyId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], take: 200,
    select: { id: true, name: true, type: true, floorLevel: true, updatedAt: true },
  }), prisma.inventoryRoom.count({ where: { propertyId } })]);
  const field = roomCorrectionField(message);
  // BICC-1D.n: which room is read from the part of the request that says WHICH room, so a new name that contains another room's name ("Rename the Bedroom to Primary Bedroom") is not ambiguous.
  const request = roomRenameRequestFromMessage(message);
  const roomRows = rooms.map((room) => ({ ...room, title: room.name }));
  // Browser re-run 2026-12-15 (RI-14): "Rename the guest bedroom to Nursery" after the guest bedroom had become the Nursery bound the whole message to the
  // Nursery and proposed renaming it to itself. The room the new name already belongs to is never the room being renamed.
  const fallbackRows = request.newName ? roomRows.filter((room) => room.name.trim().toLowerCase() !== request.newName!.trim().toLowerCase()) : roomRows;
  const matched = (request.newName ? exactEntityMatch(roomRows, request.subject, launchContext) : null) ?? exactEntityMatch(fallbackRows, message, launchContext);
  // Browser run 2026-12-14 (RI-15): "Rename the bedroom" with two bedrooms listed all five rooms and asked for the exact name to be retyped. Rooms of
  // the kind the message names ("bedroom") are offered when two or more match, each with its own action, so the homeowner picks one. A partial
  // name match is not a choice then: "the bedroom" is not "Guest bedroom" when "Primary suite" is a bedroom too.
  // "Guest bedroom" is a qualified room reference, not every BEDROOM row.
  // If no recorded room carries that qualifier, say it did not match instead
  // of presenting unrelated bedrooms as though they matched.
  const kindMatches = roomRenameKindMatches(request.newName ? request.subject : message, rooms);
  const namedInFull = (room: { name: string }) => ` ${message.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `.includes(` ${room.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `);
  const selected = matched && !launchContext?.entityId && kindMatches.length >= 2 && kindMatches.some((room) => room.id === matched.id) && !namedInFull(matched) ? null : matched;
  if (!selected) {
    const subjectNamesKind = kindMatches.length > 0;
    const sameName = (room: { name: string }, name: string | null) => Boolean(name) && room.name.trim().replace(/\s+/g, ' ').toLowerCase() === name!.trim().replace(/\s+/g, ' ').toLowerCase();
    // RI-14: a room that already has the requested new name is never offered for renaming to that name ("rename Nursery to Nursery").
    const offered = (subjectNamesKind ? kindMatches : rooms).filter((room) => !sameName(room, request.newName));
    // RI-14/RI-30: the request names a room ("the spare bedroom") that is not recorded. Say so and offer to add it instead of implying a match.
    const missingWords = !subjectNamesKind && request.newName ? roomRenameSubjectWords(request.subject) : [];
    const missingName = missingWords.length ? `${missingWords.join(' ').charAt(0).toUpperCase()}${missingWords.join(' ').slice(1)}` : null;
    const newNameTaken = request.newName ? rooms.find((room) => sameName(room, request.newName)) ?? null : null;
    const addName = missingName ? (request.newName && !newNameTaken ? request.newName : missingName) : null;
    const addAction = addName && field === 'name' ? [{
      id: 'add-missing-room', label: `Add ${addName}`.slice(0, 80), interactionType: 'START_WORKFLOW' as const,
      message: `Add a room called ${addName}`, operationId: 'ROOM_CREATE' as const, style: 'SECONDARY' as const,
    }] : [];
    const sections = [{ id: 'rooms', title: kindMatches.length >= 2 ? 'Matching rooms' : missingName ? 'Your rooms' : 'Rooms', count: offered.length === rooms.length ? sourceTotal : offered.length, items: offered.slice(0, 20).map((room) => {
      const readableType = readablePropertyValue(room.type);
      const meta = readableType.trim().toLowerCase() === room.name.trim().toLowerCase() ? [] : [readableType];
      const action = {
        id: field === 'name' ? 'rename-room' : `correct-room-${field}`,
        label: field === 'name' ? 'Rename' : ROOM_CORRECTION_FIELDS[field].action,
        message: field === 'name' ? `Rename ${room.name}` : `Change the ${ROOM_CORRECTION_FIELDS[field].label} of ${room.name}`,
        style: 'SECONDARY' as const,
        interactionType: 'MUTATE_RECORD' as const,
        operationId: 'ROOM_RENAME',
      };
      return {
        id: room.id, title: room.name, description: null, entityType: 'INVENTORY_ROOM', meta, status: null, href: null, actions: [action],
      };
    }) }];
    return {
      status: 'NEEDS_ENTITY', reasonCode: 'ROOM_TARGET_REQUIRED',
      ...durableFreeTextClarification('ROOM_RENAME', `Which room should Ask ${field === 'name' ? 'rename' : `change the ${ROOM_CORRECTION_FIELDS[field].label} of`}? Choose one above, or say its name.`),
      blocks: [{
        type: 'GROUPED_LIST', filters: [], id: 'room-selection', title: field === 'name' ? 'Choose the room to rename' : `Choose the room whose ${ROOM_CORRECTION_FIELDS[field].label} to change`,
        description: missingName
          ? `No room called “${missingName}” is recorded for this home${newNameTaken ? `, and ${newNameTaken.name} is already one of your rooms` : ''}. Choose the room you meant${addName ? `, or add ${addName}` : ''}; nothing has changed.`
          : kindMatches.length >= 2
            ? `More than one room matches. Choose one, or say its name; nothing has changed.`
            : 'Choose a room, or say its name; nothing has changed.',
        sections,
        collection: collectionDescriptor({ sourceTotal: offered.length === rooms.length ? sourceTotal : offered.length, fetchedCount: offered.length, sections, nextPageAvailable: false }),
        actions: addAction,
      }],
      suggestions: [],
    };
  }
  // One form for everything about the room. Only a rename that says the new name goes straight to its review.
  if (field !== 'name' || !request.newName) return roomEditResult(propertyId, { ...selected, type: selected.type === null ? null : String(selected.type) }, launchContext?.sourceExecutionId ?? null);
  const stated = request.newName;
  // A new name that is the current one leaves the input empty instead of proposing a rename to itself.
  const proposed = stated.toLowerCase() !== selected.name.toLowerCase() ? stated : '';
  const normalizedProposed = stated.trim().replace(/\s+/g, ' ').toLowerCase();
  const conflict = rooms.find((room) => room.id !== selected.id && room.name.trim().replace(/\s+/g, ' ').toLowerCase() === normalizedProposed);
  if (conflict) {
    return {
      status: 'NEEDS_CLARIFICATION', reasonCode: 'ROOM_RENAME_DUPLICATE_NAME', contextVersion: roomContextVersion(selected),
      ...durableFreeTextClarification('ROOM_RENAME', `A room named "${conflict.name}" already exists. What different name would you like for ${selected.name}?`),
      blocks: [{
        type: 'SUMMARY', id: 'room-rename-duplicate',
        title: `A room named "${conflict.name}" already exists`,
        body: `Choose a different name for ${selected.name}. That room name is already in use, so nothing has changed.`,
        tone: 'CAUTION', actions: [],
      }],
      suggestions: [],
    };
  }
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const contextVersion = roomContextVersion(selected);
  const input = RoomRenameInputSchema.parse({ roomId: selected.id, field, value: proposed });
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'ROOM_RENAME_CONFIRMATION_REQUIRED', contextVersion,
    parameters: {
      roomRename: input, roomRenameContextVersion: contextVersion, sourceExecutionId: launchContext?.sourceExecutionId ?? null,
      confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString(),
    },
    blocks: [{ type: 'SUMMARY', id: 'room-rename-review', title: `Review renaming ${selected.name}`, body: 'Nothing has changed yet. Check the new name, then confirm.', tone: 'DEFAULT', actions: [] }],
    confirmation: roomRenameConfirmation(selected, field, selected.name, proposed, 1, expiresAt),
    suggestions: [],
  };
}

registerCapabilityHandler('room.rename', async (envelope) => roomRenameResult(envelope.userId, envelope.propertyId!, envelope.message, envelope.launchContext));

registerCapabilityHandler('household.invitation', async (envelope) => householdInvitationResult(envelope.userId, envelope.propertyId!, envelope.message));

// A timeline event is added inline only from the declared "Add a timeline event" action (same guard as the warranty
// add: never for an ASK_REFRESH re-run of a pending extraction-created confirmation, never for a bare message).
export const EVENT_ADD_MESSAGE = 'Add an event to my home timeline.';

// A warranty is added inline only from the declared "Record warranty" action on the warranties list. Every other
// call for this operation (an ASK_REFRESH re-run of a pending, extraction-created confirmation, or a message that
// merely names it) keeps the original not-directly-routable boundary, so a pending candidate is never replaced
// by an empty form.
export const WARRANTY_ADD_MESSAGE = 'Record a warranty in my home record.';
/** Names the whole home, so it opens that form with no question first. */
export const WARRANTY_HOME_PLAN_MESSAGE = 'Record a home warranty plan.';

// ── Add a room (user-initiated) ──────────────────────────────────────────────────────────────────────────
// A room is added inline only from the declared "Add a room" action. The form asks for a type, a REQUIRED name (the
// service would otherwise derive a default name from the type, which could silently collide) and an optional floor
// level. Submitting builds the review card; confirming creates the room through inventoryService.createRoom and
// repeats the three stale-analysis markers the traditional POST controller calls.
export const ROOM_ADD_MESSAGE = 'Add a room to my home record.';

export const ROOM_CREATE_CAPTURE_KEY = 'ROOM_CREATE_INPUTS';

import { roomCreateSeedFromMessage, type RoomCreateSeed } from '../support/roomCreateSeed';
import { basementProfileConflict, findRoomNameClash, isBasementRoom } from '../../inventoryRoomRules';
import { roomRenameRequestFromMessage } from '../support/roomRenameSeed';
import { warrantyUpdateRequestFromMessage } from '../support/warrantyUpdateSeed';
import { warrantyProviderFocus } from './warranties.handler';

type RoomCreateInput = z.infer<typeof RoomCreateInputSchema>;

export const roomCreateContextVersion = (propertyId: string): string => createHash('sha256').update(`room-create:${propertyId}`).digest('hex');

function roomCreateCaptureRequest(contextVersion: string, entered?: Partial<RoomCreateInput>): AskCaptureRequest {
  return {
    requirementId: 'room-create-inputs', captureKey: ROOM_CREATE_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN',
    title: 'Add a room', question: 'Which room would you like to add?',
    helpText: 'Only the type is needed. You’ll review everything before it’s added.',
    inputSchema: { type: 'GROUP', fields: [
      { key: 'type', label: 'Room type', required: true, inputSchema: { type: 'SINGLE_SELECT', options: ROOM_TYPE_VALUES.map((value) => ({ label: roomTypeLabel(value), value })) } },
      { key: 'name', label: 'Room name', helpText: 'Leave it blank to use the room type.', required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } },
      { key: 'floorLevel', label: 'Floor', required: false, inputSchema: { type: 'SINGLE_SELECT', options: ROOM_FLOOR_OPTIONS.map((option) => ({ ...option })) } },
    ] },
    currentAnswer: { type: entered?.type ?? null, name: entered?.name ?? null, floorLevel: entered?.floorLevel === null || entered?.floorLevel === undefined ? null : String(entered.floorLevel) },
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: null, confirmationText: null,
    expectedContextVersion: contextVersion,
  };
}

export async function roomCreateResult(userId: string, propertyId: string, suppliedInput: RoomCreateInput | undefined, sourceExecutionId: string | null, initialSeed?: RoomCreateSeed): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) {
    return {
      status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED',
      blocks: [{ type: 'SUMMARY', id: 'room-add-permission', title: 'A contributor or owner can add a room', body: 'Your role can view rooms but not add them. Nothing has changed.', tone: 'CAUTION', actions: [] }],
      suggestions: [],
    };
  }
  const contextVersion = roomCreateContextVersion(propertyId);
  if (!suppliedInput) {
    // A typed request that names a room the home already has ("Add a room called Home office" beside "Home Office") says so up front.
    const seededClash = initialSeed?.name ? await findRoomNameClash(propertyId, initialSeed.name) : null;
    // A typed basement request should disclose a contradictory home profile before the person spends time completing the form, not only
    // after submission. The room can still be reviewed and added because the profile itself may be the fact that needs correction.
    const seededBasementConflict = initialSeed ? await basementProfileConflict(propertyId, initialSeed) : null;
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'ROOM_CREATE_INPUT_REQUIRED', contextVersion,
      parameters: { sourceExecutionId },
      blocks: [seededClash
        ? { type: 'SUMMARY', id: 'room-create-name-used', title: `This home already has a room named "${seededClash.name}"`, body: 'Choose a different name, or use the room you already have. Nothing has been added.', tone: 'CAUTION', actions: [] }
        : { type: 'SUMMARY', id: 'room-create-input', title: 'Add a room', body: 'Nothing has been added yet. Enter the details, then review them before the room is added.', tone: 'DEFAULT', actions: [] },
      ...(seededBasementConflict && !seededClash ? [{ type: 'SUMMARY' as const, id: 'room-create-basement-profile', title: 'Your home profile says there is no basement', body: `${seededBasementConflict} You can still complete the room details if the profile is wrong. Nothing has been added.`, tone: 'CAUTION' as const, actions: [] }] : [])],
      captureRequests: [roomCreateCaptureRequest(contextVersion, initialSeed as Partial<RoomCreateInput> | undefined)], suggestions: [],
    };
  }
  const clash = await findRoomNameClash(propertyId, suppliedInput.name);
  if (clash) {
    return {
      status: 'NEEDS_CONTEXT', reasonCode: 'ROOM_NAME_ALREADY_USED', contextVersion,
      parameters: { sourceExecutionId },
      blocks: [{ type: 'SUMMARY', id: 'room-create-name-used', title: `A room named "${clash.name}" already exists`, body: 'Choose a different name — nothing has been added yet.', tone: 'CAUTION', actions: [] }],
      captureRequests: [roomCreateCaptureRequest(contextVersion, suppliedInput)], suggestions: [],
    };
  }
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  // A basement room on a home whose profile says it has none is still allowed (the profile may be wrong), but the review says so.
  const basementConflict = await basementProfileConflict(propertyId, suppliedInput);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'ROOM_CREATE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { roomCreate: suppliedInput, roomCreateContextVersion: contextVersion, sourceExecutionId, confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() },
    blocks: [
      { type: 'SUMMARY', id: 'room-create-review', title: 'Review this room', body: 'You entered these details. Nothing is added until you confirm.', tone: 'DEFAULT', actions: [] },
      ...(basementConflict ? [{ type: 'SUMMARY' as const, id: 'room-create-basement-profile', title: 'Your home profile says there is no basement', body: `${basementConflict} If the room is right, you can still add it; then correct the home profile so checklists and risk estimates use the right facts.`, tone: 'CAUTION' as const, actions: [] }] : []),
    ],
    confirmation: {
      confirmationId: `room-create-${createHash('sha256').update(`${propertyId}:${suppliedInput.name}`).digest('hex').slice(0, 12)}-1`, version: 1,
      title: `Add the room "${suppliedInput.name}"?`,
      description: basementConflict ? `${basementConflict} This adds the room to your home without changing your home profile.` : 'This adds the room to your home.',
      fields: [
        { label: 'Room name', value: suppliedInput.name }, { label: 'Type', value: roomTypeLabel(suppliedInput.type) },
        ...(suppliedInput.floorLevel !== null ? [{ label: 'Floor', value: roomFieldDisplay('floorLevel', String(suppliedInput.floorLevel)) }] : []),
      ],
      editableFields: [], confirmLabel: 'Add room', consentText: 'I authorize adding this room to the shared home record.', expiresAt: expiresAt.toISOString(),
    },
    // Kept so the entry can be changed and resubmitted before confirming.
    captureRequests: [roomCreateCaptureRequest(contextVersion, suppliedInput)],
    suggestions: [],
  };
}

/**
 * Production re-run 2026-12-17 (RI-37): "Add a basement room." with Basement already recorded opened a form with no name and warned only after Continue.
 * A type-only request whose type is already a room of this home (by its type's own name, or any basement room for a basement) is seeded with that
 * room's name, so the up-front duplicate notice shows, as it does for "Add a room called Home office". Nothing is invented for a type the home lacks.
 */
export async function seedWithExistingTypedRoom(propertyId: string, seed: RoomCreateSeed): Promise<RoomCreateSeed> {
  if (seed.name || !seed.type) return seed;
  const byTypeName = await findRoomNameClash(propertyId, roomTypeLabel(seed.type));
  if (byTypeName) return { ...seed, name: byTypeName.name };
  if (seed.type !== 'BASEMENT') return seed;
  const rooms = await prisma.inventoryRoom.findMany({ where: { propertyId }, select: { id: true, name: true, type: true } });
  const basement = rooms.find((room) => isBasementRoom({ type: room.type == null ? null : String(room.type), name: room.name }));
  return basement ? { ...seed, name: basement.name } : seed;
}

registerCapabilityHandler('room.create', async (envelope) => {
  const declaredAddAction = envelope.launchContext?.operationId === 'ROOM_CREATE'
    && envelope.launchContext.surface !== 'ASK_REFRESH'
    && envelope.message === ROOM_ADD_MESSAGE;
  if (declaredAddAction) return roomCreateResult(envelope.userId, envelope.propertyId!, undefined, envelope.launchContext?.sourceExecutionId ?? null);
  // BICC-1D.n: a typed "add a room" request in the narrow grammar opens the same form with what it said filled in. Never for an ASK_REFRESH re-run of a pending add.
  if (envelope.launchContext?.surface !== 'ASK_REFRESH') {
    const seed = roomCreateSeedFromMessage(envelope.message);
    if (seed) return roomCreateResult(envelope.userId, envelope.propertyId!, undefined, null, await seedWithExistingTypedRoom(envelope.propertyId!, seed));
    if (/^\s*(?:please\s+)?(?:add|create|record|new)\s+(?:a\s+|an\s+|new\s+)?room\b/i.test(envelope.message ?? '')) {
      return roomCreateResult(envelope.userId, envelope.propertyId!, undefined, null);
    }
  }
  // A refresh of an in-progress add, or a message outside the typed grammar: never start (or reset) a form here.
  return {
    status: 'NOT_APPLICABLE', reasonCode: 'ASK_ROOM_CREATE_NOT_DIRECTLY_ROUTABLE',
    blocks: [{ type: 'SUMMARY', id: 'room-create-not-routable', title: 'Use the Add a room button', body: 'Rooms are added from the Rooms list in your home summary. Nothing has changed.', tone: 'DEFAULT', actions: [] }],
    suggestions: [],
  };
});

// Ask Cozy Stage 3, Phase 2 (implementation plan §8; FRD §19/§20/§22). The
// two new capture-confirm write handlers -- the actual functional core this
// phase's acceptance criterion is about (a synthetic candidate can be
// confirmed, retried under a lease-reclaim race, rejected, and persisted
// exactly once). Both delegate the real write to an existing, idempotent
// writer (capturePropertyFact / HomeEventsService.createHomeEvent) keyed on
// this execution's own id -- captureExecutionId / idempotencyKey
// respectively -- rather than reimplementing idempotency here.
export const homeEventsServiceForCapture = new HomeEventsService();

// ---- Suggested Next Actions for a recorded or corrected timeline event --------------------------------------------------------

// Replace-or-repair analysis, the HVAC engine, Home Action recurring-failure evidence and the Do-Nothing simulator all count only
// canonical REPAIR events (repairHistory.ts), and the analyses read an item's repairs by inventoryItemId, so an unlinked repair is
// invisible to them. Inspections and maintenance are not failure evidence and do not feed those analyses, so linking them is not
// offered here (the event detail still allows it). The cost is prompted for REPAIR only for the same reason.
const HOME_EVENT_LINK_PROMPT_TYPES: ReadonlySet<string> = new Set(['REPAIR']);
const HOME_EVENT_COST_PROMPT_TYPES: ReadonlySet<string> = new Set(['REPAIR']);

/**
 * Typed next-action candidates for the replacement/new event a receipt just produced, re-evaluated from its full record after every
 * correction (a corrected type, amount or item changes what is still missing). A failed lookup costs only the suggestions.
 */
export async function homeEventFollowUpCandidates(
  event: { id: string; title: string; type?: string | null; revision?: number | null; amount?: unknown; inventoryItemId?: string | null },
  context: { propertyId: string; sourceOperationId: string | null },
): Promise<SuggestedNextActionCandidate[]> {
  try {
    const type = event.type ?? '';
    const wantsLink = HOME_EVENT_LINK_PROMPT_TYPES.has(type) && !event.inventoryItemId;
    const wantsCost = HOME_EVENT_COST_PROMPT_TYPES.has(type) && (event.amount === null || event.amount === undefined);
    if (!wantsLink && !wantsCost) return [];
    const canLink = wantsLink && (await prisma.inventoryItem.count({ where: { propertyId: context.propertyId, ...visibleInventoryItemWhere() } })) > 0;
    const title = event.title.length > 40 ? `${event.title.slice(0, 39)}…` : event.title;
    const entityContext = {
      propertyId: context.propertyId, entityType: 'HOME_EVENT', entityId: event.id,
      contextVersion: typeof event.revision === 'number' ? homeEventContextVersion({ id: event.id, revision: event.revision }) : null,
    };
    const candidate = (outcomeKey: string, label: string, field: string, reason: string): SuggestedNextActionCandidate => ({
      source: 'MISSING_DETAIL' as const,
      sourceOperationId: context.sourceOperationId,
      label,
      message: `Correct the ${field} of the timeline event "${event.title}".`,
      operationId: 'HOME_EVENT_CORRECT',
      interactionType: 'MUTATE_RECORD' as const,
      outcomeKey,
      entityContext,
      tier: 'RECORD_ACTION' as const,
      requiredFacts: [],
      reasonCodes: [reason],
      signals: { ...DEFAULT_CANDIDATE_SIGNALS, exactEntityMatch: true, currentResultOwnership: true },
      traits: { ...DEFAULT_CANDIDATE_TRAITS },
    });
    return [
      ...(canLink ? [candidate('LINK_INVENTORY_ITEM', `Link ${title} to an inventory item`, 'inventory item', 'EVENT_NOT_LINKED_TO_ITEM')] : []),
      ...(wantsCost ? [candidate('ADD_AMOUNT', `Add the cost of ${title}`, 'amount', 'REPAIR_COST_MISSING')] : []),
    ];
  } catch {
    return [];
  }
}
