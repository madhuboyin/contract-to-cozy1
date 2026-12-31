// Answering one of the Environment Report's questions about the home (FRD 1.674): one field, a review, then the home record.
// The question, its choices and its limits are the home record's own (captureRegistry), so an answer given here is the same answer there.
import { createHash } from 'node:crypto';
import type { AskCaptureRequest } from '../../../productFramework/ask/ask.contract';
import type { AskOperationResult } from '../askOperationRegistry';
import { getPropertyContext } from '../../../modules/propertyContext/application/getPropertyContext';
import { capturePropertyFact } from '../../../modules/propertyContext/application/capturePropertyFact';
import { getCaptureDefinitionForFact } from '../../../modules/propertyContext/catalog/captureRegistry';
import { readBackupHeat, recordBackupHeat } from '../../environmentReport.service';
import { areaValueDisplay, NOT_BEFORE_THE_HOME } from './areaForm';
import { ENVIRONMENT_QUESTION_CAPTURE_KEY, ENVIRONMENT_QUESTION_FACTS, isAnswerableEnvironmentField, type AnswerableEnvironmentField } from './environmentReportCommand';

type Schema = { type: string; min?: number; max?: number; options?: Array<{ value: string; label: string }>; [key: string]: unknown };
type Asked = { factKey: string; title: string; question: string; schema: Schema; current: unknown };
const problem = (message: string, code: string) => Object.assign(new Error(message), { code });
const SCOPES = ['CORE', 'STRUCTURE', 'EXTERIOR', 'SYSTEMS', 'SAFETY'] as const;

async function read(userId: string, propertyId: string, field: AnswerableEnvironmentField): Promise<Asked> {
  const factKey = ENVIRONMENT_QUESTION_FACTS[field];
  if (field === 'hasSecondaryHeat') {
    return { factKey, title: 'Backup heat', question: 'Does this home have a backup heat source, such as a wood stove or a generator?', schema: { type: 'BOOLEAN', trueLabel: 'Yes', falseLabel: 'No' }, current: await readBackupHeat(propertyId) };
  }
  const definition = getCaptureDefinitionForFact(factKey)!;
  const { facts } = await getPropertyContext(propertyId, { userId }, { scopes: [...SCOPES] });
  const source = definition.inputSchema as Schema;
  const built = facts['core.yearBuilt']?.value;
  // "Not sure" is not an answer here: leaving the question alone says the same.
  const schema: Schema = { ...source,
    ...(source.options ? { options: source.options.filter((option) => option.value !== 'UNKNOWN') } : {}),
    ...(typeof built === 'number' && NOT_BEFORE_THE_HOME.has(factKey) ? { min: built } : {}) };
  return { factKey, title: definition.title, question: definition.question, schema, current: facts[factKey]?.value ?? null };
}

const versionOf = (asked: Asked) => createHash('sha256').update(`env-question:${asked.factKey}:${JSON.stringify(asked.current ?? null)}`).digest('hex');

/** The value sent, or what is wrong with it. */
export function readEnvironmentAnswer(schema: Schema, value: unknown): { value: string | number | boolean } | { error: string } {
  if (schema.type === 'BOOLEAN') return typeof value === 'boolean' ? { value } : { error: 'Choose yes or no.' };
  if (schema.type === 'SINGLE_SELECT') return typeof value === 'string' && schema.options?.some((option) => option.value === value) ? { value } : { error: 'Choose one of the answers.' };
  if (typeof value !== 'number' || !Number.isInteger(value)) return { error: 'Enter a year, such as 2016.' };
  if (schema.min !== undefined && value < schema.min) return { error: `Enter ${schema.min} or later.` };
  if (schema.max !== undefined && value > schema.max) return { error: `Enter ${schema.max} or earlier.` };
  return { value };
}

function capture(asked: Asked, current?: unknown): AskCaptureRequest {
  return {
    requirementId: 'environment-question', captureKey: ENVIRONMENT_QUESTION_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN',
    title: asked.title, question: asked.question, helpText: 'Nothing is saved until you confirm.',
    inputSchema: { type: 'GROUP', fields: [{ key: 'answer', label: asked.title, required: true, inputSchema: asked.schema }] } as unknown as AskCaptureRequest['inputSchema'],
    currentAnswer: (current ?? asked.current ?? null) === null ? {} : { answer: current ?? asked.current },
    allowNotSure: false, sensitivity: 'STANDARD', destinationLabel: 'Saved to your home record after you confirm', confirmationText: null, expectedContextVersion: versionOf(asked),
  };
}

export async function environmentQuestionPrompt(userId: string, propertyId: string, field: AnswerableEnvironmentField, sourceExecutionId: string | null): Promise<AskOperationResult> {
  const asked = await read(userId, propertyId, field);
  return {
    status: 'NEEDS_CONTEXT', reasonCode: 'ENVIRONMENT_QUESTION_INPUT_REQUIRED', contextVersion: versionOf(asked),
    parameters: { environmentReportLaunch: { kind: 'ANSWER_QUESTION', entityId: field, sourceExecutionId } },
    blocks: [{ type: 'SUMMARY', id: 'environment-question-input', title: asked.question, body: 'Your answer goes into your home record, and your environment report takes it into account.', tone: 'DEFAULT', actions: [] }],
    captureRequests: [capture(asked)], suggestions: [],
  };
}

export async function environmentQuestionReview(userId: string, propertyId: string, field: AnswerableEnvironmentField, answer: unknown): Promise<AskOperationResult> {
  const asked = await read(userId, propertyId, field);
  const checked = readEnvironmentAnswer(asked.schema, answer);
  if ('error' in checked) throw problem(checked.error, 'ASK_CAPTURE_VALIDATION_ERROR');
  const display = areaValueDisplay(asked.schema, checked.value);
  const recorded = asked.current === null || asked.current === undefined ? null : areaValueDisplay(asked.schema, asked.current);
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'ENVIRONMENT_QUESTION_CONFIRMATION_REQUIRED', contextVersion: versionOf(asked),
    parameters: { environmentReportCommand: { kind: 'ANSWER_QUESTION', entityId: field }, environmentReportContextVersion: versionOf(asked), environmentQuestionAnswer: checked.value },
    blocks: [{ type: 'SUMMARY', id: 'environment-question-review', title: `Review: ${asked.title}`, body: 'Nothing is saved until you confirm.', tone: 'DEFAULT', actions: [] }],
    confirmation: {
      confirmationId: `env-question-${versionOf({ ...asked, current: [field, checked.value] }).slice(0, 12)}-1`, version: 1, title: 'Save this to your home record?', description: asked.question,
      fields: [{ label: asked.title, value: recorded && recorded !== display ? `${recorded} → ${display}` : display }],
      editableFields: [], confirmLabel: 'Save', consentText: 'I authorize saving this detail to the shared home record.', expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    },
    captureRequests: [capture(asked, checked.value)], suggestions: [],
  };
}

export async function saveEnvironmentQuestionAnswer(userId: string, propertyId: string, executionId: string, field: string, parameters: Record<string, unknown>): Promise<{ label: string; display: string }> {
  if (!isAnswerableEnvironmentField(field)) throw problem('The change to make is invalid.', 'ASK_CONFIRMATION_NOT_ACTIVE');
  const asked = await read(userId, propertyId, field);
  if (parameters.environmentReportContextVersion !== versionOf(asked)) throw problem('This detail changed while the confirmation was open. Review it again and try again.', 'ASK_CONTEXT_VERSION_CONFLICT');
  const checked = readEnvironmentAnswer(asked.schema, parameters.environmentQuestionAnswer);
  if ('error' in checked) throw problem(checked.error, 'ASK_CONFIRMATION_NOT_ACTIVE');
  if (field === 'hasSecondaryHeat') await recordBackupHeat(propertyId, checked.value === true);
  else await capturePropertyFact(propertyId, userId, asked.factKey, { value: checked.value, sourceType: 'USER_REPORTED', captureExecutionId: executionId });
  return { label: asked.title, display: areaValueDisplay(asked.schema, checked.value) };
}
