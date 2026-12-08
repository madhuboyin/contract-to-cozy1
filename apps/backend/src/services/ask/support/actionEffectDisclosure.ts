import type { AskOperationResult } from '../askOperationRegistry';

// BICC-ANS-009: action effects travel in the universally rendered label so
// specialized block renderers cannot accidentally omit the disclosure.
const suffixFor = (interactionType: string, id: string): string => {
  if (interactionType === 'CONVERSATION_CONTINUE') return 'reads current records';
  if (interactionType === 'START_WORKFLOW') return 'starts review; no record change yet';
  if (interactionType === 'OPEN_FILE_INTAKE') return 'adds a conversation file; no home-record change';
  if (interactionType === 'SELECT_TARGET') return 'selects a target; no record change';
  if (interactionType === 'NAVIGATE') return 'opens a view; no record change';
  if (interactionType === 'MUTATE_RECORD') {
    if (/^(?:add|create|record|invite|upload)(?:[-_]|$)/i.test(id)) return 'creates a home record after confirmation';
    if (/^(?:delete|remove|archive|forget)(?:[-_]|$)/i.test(id)) return 'removes a home record after confirmation';
    return 'updates a home record after confirmation';
  }
  return 'effect disclosed during review';
};

const EFFECT_MARKER = ' · ';

function disclose(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(disclose);
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  const interactionType = typeof record.interactionType === 'string' ? record.interactionType : null;
  const label = typeof record.label === 'string' ? record.label : null;
  const id = typeof record.id === 'string' ? record.id : '';
  const own: Record<string, unknown> = interactionType && label && !label.includes(EFFECT_MARKER)
    ? { ...record, label: `${label}${EFFECT_MARKER}${suffixFor(interactionType, id)}` }
    : { ...record };
  // The suggestion chips under the composer are short prompts, not buttons that act: every write they lead to ends in its own
  // confirmation card, so the effect suffix stays on the in-answer actions and off the chips.
  for (const [key, nested] of Object.entries(own)) if (key !== 'label' && key !== 'suggestedNextActions') own[key] = disclose(nested);
  return own;
}

export function discloseActionEffects(result: AskOperationResult): AskOperationResult {
  return disclose(result) as AskOperationResult;
}
