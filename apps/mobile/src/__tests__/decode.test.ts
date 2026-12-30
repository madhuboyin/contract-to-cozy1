import { actionSupport, decodeExecution, itemActionSupport } from '../ask/decode';

const base = { executionId: 'e1', sessionId: 's1', question: 'q', status: 'ANSWERED', suggestions: ['a', 'b'] };
const ctx = { executionId: 'e1', hasUnsupportedPending: false };

test('renders known blocks and reports unknown or malformed ones from a newer server', () => {
  const answer = decodeExecution({
    ...base,
    blocks: [
      { type: 'SUMMARY', id: 'b1', title: 'T', body: 'B', tone: 'DEFAULT', actions: [] },
      { type: 'TIMELINE_V9', id: 'b2' },
      { type: 'EVIDENCE', id: 'b3' },
      { type: 'BOUNDARY', id: 'b4', title: 'T', body: 'B', severity: 'INFO', suggestions: [] },
      { type: 'METRIC_ROW', id: 'b5', title: 'Costs', metrics: [{ label: 'Tax', value: '$1' }] },
      { type: 'LIMITATION', id: 'b6', title: 'L', body: 'B', severity: 'INFO' },
    ],
    clarification: { id: 'c' },
    captureRequests: [{ id: 'x' }],
  })!;
  expect(answer.blocks.map(b => b.type)).toEqual(['SUMMARY', 'BOUNDARY', 'METRIC_ROW', 'LIMITATION']);
  // A malformed clarification is reported; capture forms wait for Wave 2B.
  expect(answer.unsupported).toEqual({ blockTypes: ['TIMELINE_V9', 'EVIDENCE'], pendingKinds: ['CLARIFICATION', 'CONTEXT_CAPTURE'] });
});

test('well-formed clarifications and confirmations are handled, not reported', () => {
  const answer = decodeExecution({
    ...base, status: 'NEEDS_CONFIRMATION',
    clarification: { version: 1, question: 'Which?', options: [{ operationId: 'OP', label: 'A' }], allowFreeText: true, expiresAt: '2030-01-01T00:00:00.000Z' },
    confirmation: { confirmationId: 'c', version: 2, title: 'T', description: 'D', fields: [{ label: 'L', value: 'V' }], confirmLabel: 'Save', consentText: 'OK', expiresAt: '2030-01-01T00:00:00.000Z' },
    // A capture form is not shown while a confirmation is open.
    captureRequests: [{ id: 'x' }],
  })!;
  expect(answer.unsupported.pendingKinds).toEqual([]);
  expect(answer.clarification?.question).toBe('Which?');
  expect(answer.confirmation?.editableFields).toEqual([]);
});

test('a non-execution payload decodes to null', () => {
  expect(decodeExecution({ operationId: 'o', state: 'PENDING' })).toBeNull();
  expect(decodeExecution(null)).toBeNull();
});

test('links are never followed; workflows are asked with their declared operation; intake waits', () => {
  const action = { id: 'a', label: 'L', style: 'PRIMARY' as const };
  expect(actionSupport({ ...action, href: '/dashboard/x', message: 'm' }, ctx)).toEqual({ kind: 'unsupported', reason: 'LINK' });
  expect(actionSupport({ ...action, interactionType: 'OPEN_FILE_INTAKE', intakeKind: 'WARRANTY' }, ctx)).toEqual({ kind: 'intake', intakeKind: 'WARRANTY' });
  expect(actionSupport({ ...action, interactionType: 'START_WORKFLOW', message: ' Snooze ', operationId: 'SNOOZE', entityType: 'TASK', entityId: 't1' }, ctx)).toEqual({
    kind: 'ask',
    request: { message: 'Snooze', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId: 'SNOOZE', entityType: 'TASK', entityId: 't1', actionId: undefined, guidanceStepId: undefined } },
  });
  // A workflow with no operation, or anything while an unsupported step is open, stays disabled.
  expect(actionSupport({ ...action, interactionType: 'START_WORKFLOW', message: 'm' }, ctx)).toEqual({ kind: 'unsupported', reason: 'WORKFLOW' });
  expect(actionSupport({ ...action, interactionType: 'START_WORKFLOW', operationId: 'OP', message: 'm' }, { ...ctx, hasUnsupportedPending: true }))
    .toEqual({ kind: 'unsupported', reason: 'PENDING' });
});

test('row actions act on their row; filters re-ask in context; navigation and dismissal are not offered', () => {
  const item = { id: 'row-1', title: 'Furnace', meta: [], entityType: 'INVENTORY_ITEM' } as never;
  const continueAction = { id: 'x', label: 'Pick', message: 'Use the furnace', style: 'SECONDARY' as const, interactionType: 'CONVERSATION_CONTINUE' as const, operationId: 'INVENTORY_DETAIL' };
  expect(itemActionSupport(continueAction, item, ctx)).toEqual({ kind: 'ask', request: { message: 'Use the furnace', launchContext: {
    surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId: 'INVENTORY_DETAIL', entityType: 'INVENTORY_ITEM', entityId: 'row-1', actionId: undefined,
  } } });
  expect(itemActionSupport({ ...continueAction, interactionType: 'FILTER_RESULT' }, item, ctx))
    .toEqual({ kind: 'ask', request: { message: 'Use the furnace', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1' } } });
  expect(itemActionSupport({ ...continueAction, interactionType: 'NAVIGATE' }, item, ctx).kind).toBe('unsupported');
  expect(itemActionSupport({ ...continueAction, interactionType: 'DISMISS' }, item, ctx).kind).toBe('unsupported');
});

test('follow-ups: typed actions win and carry their selection proof; governed-and-empty shows none', () => {
  const typed = decodeExecution({ ...base, suggestedNextActions: [
    { id: 'sna_1', label: 'Plan it', message: 'Plan the roof', expiresAt: '2030-01-01T00:00:00.000Z' },
    { id: 'sna_old', label: 'Old', message: 'old', expiresAt: '2000-01-01T00:00:00.000Z' },
  ] })!;
  expect(typed.followUps).toEqual([{ key: 'action:sna_1', label: 'Plan it', request: {
    message: 'Plan the roof', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1' },
    suggestedActionSelection: { suggestedActionId: 'sna_1', suggestedActionFromExecutionId: 'e1', message: 'Plan the roof' },
  } }]);
  expect(decodeExecution({ ...base, suggestedNextActions: [], suggestedNextActionsGoverned: true })!.followUps).toEqual([]);
  expect(decodeExecution(base)!.followUps.map(f => f.label)).toEqual(['a', 'b']);
});

test('Ask next leaves out what a button in the answer already says, and what it says itself', () => {
  const action = (id: string, label: string, message: string) => ({ id, label, message });
  const answer = decodeExecution({
    executionId: 'e1', sessionId: 's1', status: 'ANSWERED', question: 'q',
    blocks: [{ type: 'SUMMARY', id: 'b', title: 'T', body: 'B', tone: 'DEFAULT', actions: [{ id: 'x', label: 'Show my warranties', message: 'Show my warranties' }] }],
    suggestedNextActions: [action('1', 'Your warranties', 'Show my warranties.'), action('2', 'Plan it', 'Plan it for me'), action('3', 'Plan it', 'Plan'), action('4', 'Costs', 'What did I spend?')],
  })!;
  expect(answer.followUps.map(f => f.label)).toEqual(['Plan it', 'Costs']);
});
