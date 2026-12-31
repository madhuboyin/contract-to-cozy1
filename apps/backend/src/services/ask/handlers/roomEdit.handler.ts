// "Edit room" (FRD v1.664): name, type and floor in one form that starts from what is recorded, then a review of only what changed. It rides on ROOM_RENAME
// and on the room options capture key, as the other room forms do; the write is inventoryService.updateRoom, the one the Rooms page calls.
import type { AskCaptureRequest } from '../../../productFramework/ask/ask.contract';
import type { AskOperationResult } from '../askOperationRegistry';
import { APIError } from '../../../middleware/error.middleware';
import { markCoverageAnalysisStale } from '../../coverageAnalysis.service';
import { markDoNothingRunsStale } from '../../doNothingSimulator.service';
import { markRiskPremiumOptimizerStale } from '../../riskPremiumOptimizer.service';
import { InventoryService } from '../../inventory.service';
import { findRoomNameClash } from '../../inventoryRoomRules';
import { diffEditorValues, editorToGroupSchema, readEditorAnswer, type RecordEditorField } from '../recordEditor/recordEditor.contract';
import { roomContextVersion } from '../suggestedActions/domainVersions';
import { ROOM_TYPE_VALUES } from '../support/capture';
import { ROOM_CHOICE, ROOM_DETAIL_CAPTURE_KEY } from '../support/roomDetailCommand';
import { ROOM_FLOOR_OPTIONS } from '../support/roomFloors';

const inventoryService = new InventoryService();
export interface EditableRoom { id: string; name: string; type: string | null; floorLevel: number | null; updatedAt: Date }

const typeLabel = (value: string): string => value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');
const FIELDS: readonly RecordEditorField[] = [
  { key: 'name', label: 'Name', kind: 'TEXT', section: 'room', required: true, maxLength: 80 },
  { key: 'type', label: 'Type', kind: 'SELECT', section: 'room', required: false, emptyLabel: 'Not recorded', options: ROOM_TYPE_VALUES.map((value) => ({ label: typeLabel(value), value })) },
  { key: 'floorLevel', label: 'Floor', kind: 'SELECT', section: 'room', required: false, emptyLabel: 'Not recorded', options: ROOM_FLOOR_OPTIONS },
];
const recorded = (room: EditableRoom): Record<string, string> => ({ name: room.name, type: room.type ?? '', floorLevel: room.floorLevel === null || room.floorLevel === undefined ? '' : String(room.floorLevel) });

function form(room: EditableRoom, entered?: Record<string, string>, errors?: Record<string, string>): AskCaptureRequest {
  const original = recorded(room);
  const sections = [{ id: 'room', title: 'Room' }];
  const version = roomContextVersion(room);
  return {
    requirementId: `room-edit-${room.id}`, captureKey: ROOM_DETAIL_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'KNOWN',
    title: `Edit ${room.name}`, question: 'Change any details that need updating.', helpText: 'You will review only what changed before anything is saved.',
    inputSchema: editorToGroupSchema({ sections, fields: FIELDS }), currentAnswer: entered ?? original,
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: `Used to prepare updates to ${room.name}; nothing changes until you confirm`, confirmationText: null,
    expectedContextVersion: version, presentation: 'FORM',
    editor: {
      recordLabel: room.name, sections, fields: FIELDS.map((field) => ({ ...field, options: field.options?.map((option) => ({ ...option })) })),
      original, saveLabel: 'Continue to review', ...(errors ? { errors } : {}),
    },
  } as AskCaptureRequest;
}

/** The form, or the review of what `answer` changes. The caller has checked access and read the room. */
export async function roomEditResult(propertyId: string, room: EditableRoom, sourceExecutionId: string | null, answer?: Record<string, unknown>): Promise<AskOperationResult> {
  const version = roomContextVersion(room);
  const again = (reasonCode: string, id: string, title: string, body: string, entered?: Record<string, string>, errors?: Record<string, string>): AskOperationResult => ({
    status: 'NEEDS_CONTEXT', reasonCode, contextVersion: version, parameters: { roomDetailLaunch: { roomId: room.id, choice: ROOM_CHOICE.EDIT_ROOM, sourceExecutionId } },
    blocks: [{ type: 'SUMMARY', id, title, body, tone: errors ? 'CAUTION' : 'DEFAULT', actions: [] }], captureRequests: [form(room, entered, errors)], suggestions: [],
  });
  if (!answer) return again('ROOM_EDIT_INPUT_REQUIRED', 'room-edit-input', `Edit ${room.name}`, 'Nothing has been saved. Change everything you need, then review only what changed.');
  const original = recorded(room);
  const { values, errors } = readEditorAnswer(FIELDS, answer, original);
  if (!errors.name && values.name !== original.name) {
    const clash = await findRoomNameClash(propertyId, values.name, room.id);
    if (clash) errors.name = `Another room in this home is already named "${clash.name}".`;
  }
  // What is recorded can be changed but not blanked: the writer has no "not recorded" for these.
  for (const key of ['type', 'floorLevel']) if (!errors[key] && !values[key] && original[key]) errors[key] = `Choose the ${key === 'type' ? 'type' : 'floor'}.`;
  if (Object.keys(errors).length) return again('ROOM_EDIT_INVALID', 'room-edit-invalid', 'Check the highlighted fields', 'Nothing has been saved. Fix the highlighted fields, then continue.', values, errors);
  const changes = diffEditorValues(FIELDS, original, values);
  if (!changes.length) return again('ROOM_EDIT_NO_CHANGES', 'room-edit-no-changes', 'Nothing has changed', 'These details match the recorded room. Change a field to review an update.', values);
  const count = changes.length === 1 ? '1 change' : `${changes.length} changes`;
  const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'ROOM_EDIT_CONFIRMATION_REQUIRED', contextVersion: version,
    parameters: {
      roomDetail: { kind: 'EDIT_ROOM', roomId: room.id, set: Object.fromEntries(changes.map((change) => [change.key, values[change.key]])) }, roomDetailContextVersion: version, roomDetailLaunch: { roomId: room.id, choice: ROOM_CHOICE.EDIT_ROOM, sourceExecutionId },
      sourceExecutionId, confirmationVersion: 1, confirmationExpiresAt: expiresAt,
    },
    blocks: [{ type: 'SUMMARY', id: 'room-edit-review', title: `Review ${changes.length === 1 ? 'this change' : `these ${count}`}`, body: 'Nothing has changed yet. Only what you changed is listed.', tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `room-edit-${room.id}-1`, version: 1, title: `Save ${count} to ${room.name}?`, description: 'This updates the room in your home record.',
      fields: [{ label: 'Room', value: room.name }, ...changes.map((change) => ({ label: change.label, value: `${change.before} → ${change.after}` }))],
      editableFields: [], confirmLabel: 'Save changes', consentText: 'I authorize this change to the shared home record.', expiresAt,
    },
    captureRequests: [form(room, values)], suggestions: [],
  };
}

const invalid = (message: string, code: string) => Object.assign(new Error(message), { code });

/** Saves a confirmed edit. Returns the room's name afterwards and what to show. */
export async function saveRoomEdit(propertyId: string, room: EditableRoom, set: Record<string, string>, reviewedVersion: unknown): Promise<{ name: string; renamed: boolean; details: Array<{ label: string; value: string }> }> {
  const original = recorded(room);
  const proposed = { ...original, ...set };
  const { values, errors } = readEditorAnswer(FIELDS, proposed);
  if (Object.keys(errors).length || !Object.keys(set).length) throw invalid(Object.values(errors)[0] ?? 'The room change is invalid.', 'ASK_INVALID_CONFIRMATION_EDIT');
  const changes = diffEditorValues(FIELDS, original, values);
  // A retry of this same confirmation finds its own change already saved.
  if (changes.length) {
    if (reviewedVersion !== roomContextVersion(room)) throw invalid('This room changed while confirmation was open. Review it and try again.', 'ASK_CONTEXT_VERSION_CONFLICT');
    const patch = {
      ...('name' in set ? { name: values.name } : {}), ...('type' in set ? { type: values.type } : {}), ...('floorLevel' in set ? { floorLevel: Number(values.floorLevel) } : {}),
    };
    try {
      await inventoryService.updateRoom(propertyId, room.id, patch);
    } catch (error) {
      if (error instanceof APIError && error.code === 'ROOM_ALREADY_EXISTS') throw invalid('Another room in this home already has that name.', 'ASK_INVALID_CONFIRMATION_EDIT');
      throw error;
    }
    // The Rooms page's controller marks these, not the service.
    await markCoverageAnalysisStale(propertyId);
    await markRiskPremiumOptimizerStale(propertyId);
    await markDoNothingRunsStale(propertyId);
  }
  const shown = (key: string) => FIELDS.find((field) => field.key === key)?.options?.find((option) => option.value === values[key])?.label ?? values[key];
  return { name: values.name, renamed: 'name' in set, details: [{ label: 'Room', value: values.name }, ...Object.keys(set).filter((key) => key !== 'name').map((key) => ({ label: key === 'type' ? 'Type' : 'Floor', value: shown(key) }))] };
}
