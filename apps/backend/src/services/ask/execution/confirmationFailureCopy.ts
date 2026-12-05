import type { AskOperationResult } from '../askOperationRegistry';

/**
 * What a failed confirmation tells the homeowner. A message written for them is shown as is; a database, schema or
 * programming error never is. The "changed" headline is only used when something actually changed underneath.
 */
export function confirmationFailureCopy(error: unknown): { title: string; description: string; fromError: boolean } {
  const code = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
  const changed = typeof code === 'string' && /CONFLICT|VERSION|STALE/.test(code) && code !== 'WORK_RESPONSIBILITY_CONFLICT';
  const title = changed ? 'This changed before it could be confirmed' : 'This was not saved';
  const internal = !(error instanceof Error)
    || !error.message
    || /^(Prisma|Zod|TypeError$|RangeError$|ReferenceError$|SyntaxError$)/.test(error.constructor.name)
    || error.message.includes('\n')
    || error.message.length > 400;
  return internal
    ? { title, description: 'Something went wrong while saving. No action was performed. Try again.', fromError: false }
    : { title, description: error.message, fromError: true };
}

/** The write committed but its receipt did not pass validation: keep what is true and drop the rest of the receipt. */
export function savedWithoutDetailsReceipt(result: AskOperationResult): AskOperationResult {
  return {
    ...result,
    reasonCode: 'ASK_SAVED_RECEIPT_UNAVAILABLE',
    blocks: [{ type: 'WORKFLOW_PROGRESS', id: 'saved-receipt-unavailable', title: 'Saved', status: 'COMPLETED', description: 'Your change was saved, but its details could not be shown here. Open the record to check it.', details: [], actions: [] }],
    captureRequests: [], confirmation: null, clarification: null, suggestions: [],
  };
}
