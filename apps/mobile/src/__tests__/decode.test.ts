import { actionSupport, decodeExecution } from '../ask/decode';

const base = { executionId: 'e1', sessionId: 's1', question: 'q', status: 'ANSWERED', suggestions: ['a', 'b'] };

test('renders known blocks and reports unknown or malformed ones from a newer server', () => {
  const answer = decodeExecution({
    ...base,
    blocks: [
      { type: 'SUMMARY', id: 'b1', title: 'T', body: 'B', tone: 'DEFAULT', actions: [] },
      { type: 'TIMELINE_V9', id: 'b2' },
      { type: 'EVIDENCE', id: 'b3' },
      { type: 'BOUNDARY', id: 'b4', title: 'T', body: 'B', severity: 'INFO', suggestions: [] },
    ],
    clarification: { id: 'c' },
    captureRequests: [{ id: 'x' }],
  })!;
  expect(answer.blocks.map(b => b.type)).toEqual(['SUMMARY', 'BOUNDARY']);
  expect(answer.unsupported).toEqual({ blockTypes: ['TIMELINE_V9', 'EVIDENCE'], pendingKinds: ['CLARIFICATION', 'CAPTURE'] });
});

test('a non-execution payload decodes to null', () => {
  expect(decodeExecution({ operationId: 'o', state: 'PENDING' })).toBeNull();
  expect(decodeExecution(null)).toBeNull();
});

test('links are never followed; follow-up questions are sent; workflows wait for Phase 2', () => {
  const action = { id: 'a', label: 'L', style: 'PRIMARY' as const };
  expect(actionSupport({ ...action, href: '/dashboard/x', message: 'm' }, false)).toEqual({ kind: 'unsupported', reason: 'LINK' });
  expect(actionSupport({ ...action, message: ' What next? ' }, false)).toEqual({ kind: 'prompt', message: 'What next?' });
  expect(actionSupport({ ...action, interactionType: 'START_WORKFLOW', message: 'm' }, false).kind).toBe('unsupported');
  expect(actionSupport({ ...action, operationId: 'OP', message: 'm' }, true)).toEqual({ kind: 'unsupported', reason: 'PENDING' });
});
