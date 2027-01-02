/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { useAskRequest } from '../workspace/useAskRequest';
import { draftStorageKey } from '../workspace/support';
import { createResultRequestTracker, EMPTY_RESULT_VIEW, resultViewKey, writeResultView } from '@/features/ask/resultViewState';
import { api } from '@/lib/api/client';
import { track } from '@/lib/analytics/events';

jest.mock('@/lib/api/client', () => ({ api: { createAskExecution: jest.fn() } }));
jest.mock('@/lib/analytics/events', () => ({ track: jest.fn() }));
const create = api.createAskExecution as jest.Mock;
const tracked = track as jest.Mock;

const exec = (id: string, extra: Record<string, unknown> = {}) => ({ executionId: id, sessionId: 's1', status: 'ANSWERED', question: 'q', property: { id: 'p1' }, operation: { id: 'OP' }, updatedAt: '2026-09-25T00:00:00Z', ...extra }) as any;
const ok = (data: unknown) => Promise.resolve({ success: true, data });

function setup(overrides: Record<string, unknown> = {}) {
  const fns = { setInput: jest.fn(), setError: jest.fn(), setNotice: jest.fn(), setLoading: jest.fn(), setServiceUnavailable: jest.fn(), setExecutions: jest.fn(), setJustUpdatedExecutionId: jest.fn(), setRecentSessionsEpoch: jest.fn() };
  const refs = {
    requests: { current: createResultRequestTracker() }, inFlight: { current: null as any }, stoppedRequests: { current: new Set<number>() },
    deniedProperties: { current: new Set<string>() }, activeSessionRef: { current: 's1' }, textareaRef: { current: null },
  };
  const props = { sessionId: 's1', loading: false, executions: [] as any[], selectedPropertyId: 'p1', mode: 'panel' as const, launchSurface: '', launchCapabilityId: '', safeBackTo: '', ...refs, ...fns, ...overrides };
  const hook = renderHook(() => useAskRequest(props as any));
  return { hook, fns, refs, props };
}
const merged = (fns: any, current: any[] = []) => fns.setExecutions.mock.calls[0][0](current);

beforeEach(() => { create.mockReset(); tracked.mockReset(); window.localStorage.clear(); window.sessionStorage.clear(); });

describe('ask', () => {
  it('sends the trimmed question, clears the box and its draft, and appends the answer with its child executions', async () => {
    create.mockImplementation(() => ok(exec('e1', { childExecutions: [exec('c1')] })));
    window.localStorage.setItem(draftStorageKey('p1', 's1'), 'draft');
    const { hook, fns } = setup();
    await act(async () => { await hook.result.current.ask('  Is my roof ok?  '); });
    const body = create.mock.calls[0][0];
    expect(body).toMatchObject({ sessionId: 's1', message: 'Is my roof ok?', propertyId: 'p1' });
    expect(typeof body.clientRequestId).toBe('string');
    expect(body.launchContext.surface).toBe('GLOBAL_LAUNCHER');
    expect(fns.setInput).toHaveBeenCalledWith('');
    expect(window.localStorage.getItem(draftStorageKey('p1', 's1'))).toBeNull();
    expect(merged(fns).map((e: any) => e.executionId)).toEqual(['e1', 'c1']);
    expect(fns.setJustUpdatedExecutionId).toHaveBeenCalledWith('e1');
    expect(fns.setRecentSessionsEpoch).toHaveBeenCalledTimes(1);
    expect(fns.setLoading.mock.calls.map(([v]) => v)).toEqual([true, false]);
  });

  it('launch surface and capability apply to the first message only; the page surface is used on the page', async () => {
    create.mockImplementation(() => ok(exec('e1')));
    const first = setup({ launchSurface: 'WARRANTIES_PAGE', launchCapabilityId: 'cap-1', mode: 'page' });
    await act(async () => { await first.hook.result.current.ask('hi'); });
    expect(create.mock.calls[0][0].launchContext).toMatchObject({ surface: 'WARRANTIES_PAGE', capabilityId: 'cap-1' });
    create.mockClear();
    const later = setup({ launchSurface: 'WARRANTIES_PAGE', launchCapabilityId: 'cap-1', mode: 'page', executions: [exec('old')] });
    await act(async () => { await later.hook.result.current.ask('again'); });
    expect(create.mock.calls[0][0].launchContext.surface).toBe('ASK_PAGE');
    expect(create.mock.calls[0][0].launchContext.capabilityId).toBeUndefined();
  });

  it('passes prompt context and the safe back link through', async () => {
    create.mockImplementation(() => ok(exec('e1')));
    const { hook } = setup({ safeBackTo: '/dashboard/x' });
    await act(async () => { await hook.result.current.ask('go', undefined, { propertyId: 'p2', entityType: 'WARRANTY', entityId: 'w1', operationId: 'OP2', documentId: 'd1' } as any); });
    expect(create.mock.calls[0][0]).toMatchObject({ propertyId: 'p2', launchContext: { entityType: 'WARRANTY', entityId: 'w1', operationId: 'OP2', documentId: 'd1', returnTo: '/dashboard/x' } });
  });

  it('returns a workspace execution without exposing its proposal in the conversation', async () => {
    const proposed = exec('workspace-proposal', { status: 'NEEDS_CONFIRMATION' });
    create.mockImplementation(() => ok(proposed));
    const { hook, fns } = setup();
    let result: unknown;
    await act(async () => { result = await hook.result.current.ask('Reschedule this task', undefined, { entityType: 'MAINTENANCE_TASK', entityId: 'task-1' }, { presentInConversation: false }); });
    expect(result).toBe(proposed);
    expect(fns.setExecutions).not.toHaveBeenCalled();
    expect(fns.setJustUpdatedExecutionId).not.toHaveBeenCalled();
    expect(fns.setRecentSessionsEpoch).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an empty question, no session, or a running question', async () => {
    const empty = setup();
    await act(async () => { await empty.hook.result.current.ask('   '); });
    const noSession = setup({ sessionId: '' });
    await act(async () => { await noSession.hook.result.current.ask('hi'); });
    const busy = setup({ loading: true });
    await act(async () => { await busy.hook.result.current.ask('hi'); });
    expect(create).not.toHaveBeenCalled();
  });

  it('synchronously refuses a duplicate submission before React paints loading state', async () => {
    let resolve!: (value: unknown) => void;
    create.mockImplementation(() => new Promise((done) => { resolve = done; }));
    const { hook } = setup();
    let first!: Promise<unknown>;
    act(() => {
      first = hook.result.current.ask('How many items are in each room?');
      void hook.result.current.ask('How many items are in each room?');
    });
    expect(create).toHaveBeenCalledTimes(1);
    resolve({ success: true, data: exec('e1') });
    await act(async () => { await first; });
  });

  it('a failure puts the question back with its draft and shows the message; a paused service shows no message', async () => {
    create.mockRejectedValueOnce(new Error('offline'));
    const a = setup();
    await act(async () => { await a.hook.result.current.ask('Is my roof ok?'); });
    expect(a.fns.setInput).toHaveBeenLastCalledWith('Is my roof ok?');
    expect(window.localStorage.getItem(draftStorageKey('p1', 's1'))).toBe('Is my roof ok?');
    expect(a.fns.setError).toHaveBeenLastCalledWith('offline');
    expect(a.fns.setExecutions).not.toHaveBeenCalled();
    create.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'ASK_ACCOUNT_ROLE_ELIGIBILITY_DISABLED' }));
    const b = setup();
    await act(async () => { await b.hook.result.current.ask('hi'); });
    expect(b.fns.setServiceUnavailable).toHaveBeenCalledWith(true);
    expect(b.fns.setError).toHaveBeenLastCalledWith(null);
    create.mockResolvedValueOnce({ success: false, message: 'Nope' });
    const c = setup();
    await act(async () => { await c.hook.result.current.ask('hi'); });
    expect(c.fns.setError).toHaveBeenLastCalledWith('Nope');
  });

  it('discards an answer that arrives after the person moved to another session or lost the home, without restoring text', async () => {
    let release: (v: unknown) => void = () => {};
    create.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const moved = setup();
    let pending: Promise<unknown> = Promise.resolve();
    act(() => { pending = moved.hook.result.current.ask('hi'); });
    moved.refs.activeSessionRef.current = 'other';
    await act(async () => { release({ success: true, data: exec('e1') }); await pending; });
    expect(moved.fns.setExecutions).not.toHaveBeenCalled();
    const denied = setup();
    act(() => { pending = denied.hook.result.current.ask('hi'); });
    denied.refs.deniedProperties.current.add('s1:p1');
    await act(async () => { release({ success: true, data: exec('e1') }); await pending; });
    expect(denied.fns.setExecutions).not.toHaveBeenCalled();
    create.mockImplementation(() => new Promise((_, reject) => { release = reject; }));
    const failed = setup();
    act(() => { pending = failed.hook.result.current.ask('hi'); });
    failed.refs.activeSessionRef.current = 'other';
    await act(async () => { release(new Error('late')); await pending; });
    expect(failed.fns.setInput.mock.calls.map(([v]) => v)).toEqual(['']);
    expect(failed.fns.setError).not.toHaveBeenCalledWith('late');
  });

  it('"this task" uses the one selected task from the result on screen', async () => {
    create.mockImplementation(() => ok(exec('e2')));
    const source = exec('e1', { viewState: { resultId: 'r1' } });
    writeResultView(window.sessionStorage, resultViewKey('s1', 'p1', 'r1'), { ...EMPTY_RESULT_VIEW, selectedTaskId: 'task-9' });
    const { hook } = setup({ executions: [source] });
    await act(async () => { await hook.result.current.ask('Reschedule this task'); });
    expect(create.mock.calls[0][0].launchContext).toMatchObject({ sourceExecutionId: 'e1', entityType: 'MAINTENANCE_TASK', entityId: 'task-9' });
    create.mockClear();
    const none = setup({ executions: [exec('e1', { viewState: { resultId: 'r-none' } })] });
    await act(async () => { await none.hook.result.current.ask('Reschedule this task'); });
    expect(create.mock.calls[0][0].launchContext.entityType).toBeUndefined();
    create.mockClear();
    writeResultView(window.sessionStorage, resultViewKey('s1', 'p1', 'r2'), { ...EMPTY_RESULT_VIEW, selectedTaskId: 'task-10' });
    const two = setup({ executions: [source, exec('e3', { viewState: { resultId: 'r2' } })] });
    await act(async () => { await two.hook.result.current.ask('Reschedule this task'); });
    expect(create.mock.calls[0][0].launchContext.entityType).toBeUndefined();
  });

  it('records the prompt outcome when the question came from a suggested prompt', async () => {
    const attribution = { promptId: 'pr1', categoryId: 'MAINTAIN', source: 'DISCOVERY' } as any;
    create.mockImplementationOnce(() => ok(exec('e1', { status: 'ANSWERED' })));
    const a = setup();
    await act(async () => { await a.hook.result.current.ask('hi', attribution); });
    expect(tracked).toHaveBeenLastCalledWith('ask_prompt_outcome', expect.objectContaining({ promptId: 'pr1', executionId: 'e1', operationId: 'OP', status: 'ANSWERED', succeeded: true }));
    create.mockImplementationOnce(() => ok(exec('e2', { status: 'FAILED_TERMINAL' })));
    await act(async () => { await a.hook.result.current.ask('hi', attribution); });
    expect(tracked).toHaveBeenLastCalledWith('ask_prompt_outcome', expect.objectContaining({ succeeded: false }));
    create.mockRejectedValueOnce(new Error('x'));
    await act(async () => { await a.hook.result.current.ask('hi', attribution); });
    expect(tracked).toHaveBeenLastCalledWith('ask_prompt_outcome', expect.objectContaining({ status: 'REQUEST_FAILED', succeeded: false }));
    tracked.mockClear();
    create.mockImplementationOnce(() => ok(exec('e3')));
    await act(async () => { await a.hook.result.current.ask('plain'); });
    expect(tracked).not.toHaveBeenCalled();
  });
});

describe('stopAsking and editAndResend', () => {
  it('stopping brings the question back, says so, and discards the late answer without touching the loading state of the stop', async () => {
    let release: (v: unknown) => void = () => {};
    create.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const { hook, fns, refs } = setup();
    let pending: Promise<unknown> = Promise.resolve();
    act(() => { pending = hook.result.current.ask('Is my roof ok?'); });
    expect(refs.inFlight.current).toMatchObject({ message: 'Is my roof ok?' });
    act(() => hook.result.current.stopAsking());
    expect(refs.inFlight.current).toBeNull();
    expect(fns.setInput).toHaveBeenLastCalledWith('Is my roof ok?');
    expect(window.localStorage.getItem(draftStorageKey('p1', 's1'))).toBe('Is my roof ok?');
    // BICC-TRN-002: stopping is a calm notice, never an error alert.
    expect(fns.setNotice).toHaveBeenLastCalledWith(expect.stringMatching(/^Stopped\./));
    expect(fns.setError).not.toHaveBeenCalledWith(expect.stringMatching(/./));
    expect(fns.setLoading).toHaveBeenLastCalledWith(false);
    const loadingCalls = fns.setLoading.mock.calls.length;
    await act(async () => { release({ success: true, data: exec('late') }); await pending; });
    expect(fns.setExecutions).not.toHaveBeenCalled();
    expect(fns.setLoading).toHaveBeenCalledTimes(loadingCalls);
  });

  it('stop with nothing running does nothing', () => {
    const { hook, fns } = setup();
    act(() => hook.result.current.stopAsking());
    expect(fns.setInput).not.toHaveBeenCalled();
    expect(fns.setError).not.toHaveBeenCalled();
  });

  it('edit and send again puts an earlier question in the box with its draft and clears the error', () => {
    const { hook, fns } = setup();
    act(() => hook.result.current.editAndResend(exec('earlier', { question: 'Earlier question' })));
    expect(fns.setError).toHaveBeenCalledWith(null);
    expect(fns.setInput).toHaveBeenCalledWith('Earlier question');
    expect(window.localStorage.getItem(draftStorageKey('p1', 's1'))).toBe('Earlier question');
  });

  it('preserves a declared operation only when the resent text is unchanged', async () => {
    create.mockImplementation(() => ok(exec('next')));
    const unchanged = setup();
    act(() => unchanged.hook.result.current.editAndResend(exec('seasonal', { question: 'What should I do to get ready for next season?', declaredOperationId: 'SEASONAL_HOME_CARE' })));
    await act(async () => { await unchanged.hook.result.current.ask('What should I do to get ready for next season?'); });
    expect(create.mock.calls[0][0].launchContext.operationId).toBe('SEASONAL_HOME_CARE');

    create.mockClear();
    const changed = setup();
    act(() => changed.hook.result.current.editAndResend(exec('seasonal', { question: 'What should I do to get ready for next season?', declaredOperationId: 'SEASONAL_HOME_CARE' })));
    await act(async () => { await changed.hook.result.current.ask('What should I do to get ready for winter?'); });
    expect(create.mock.calls[0][0].launchContext.operationId).toBeUndefined();
  });
});

it('sends buyer mode on the initial comparison even before the state rerender', async () => {
  create.mockImplementation(() => ok(exec('e1')));
  const { hook } = setup({ lifecycleMode: null });
  await act(async () => { await hook.result.current.ask('Compare my candidate homes', undefined, undefined, { buyerMode: 'PROSPECTIVE_BUYER' }); });
  expect(create.mock.calls[0][0].lifecycleMode).toBe('PROSPECTIVE_BUYER');
});

it('keeps a selected closing task scoped to its property and operation', async () => {
  create.mockImplementation(() => ok(exec('e2')));
  const source = exec('e1', { operation: { id: 'BUYER_DEADLINES' }, viewState: { resultId: 'r1' },
    blocks: [{ type: 'GROUPED_LIST', sections: [{ items: [{ id: 'task-9', entityType: 'BUYER_TASK' }] }] }] });
  writeResultView(window.sessionStorage, resultViewKey('s1', 'p1', 'r1'), { ...EMPTY_RESULT_VIEW, selectedTaskId: 'task-9' });
  const { hook } = setup({ executions: [source] });
  await act(async () => { await hook.result.current.ask('Reschedule this task to tomorrow'); });
  expect(create.mock.calls[0][0].launchContext).toMatchObject({ entityType: 'BUYER_TASK', entityId: 'task-9', operationId: 'BUYER_TASK_UPDATE' });
  const other = setup({ executions: [source], selectedPropertyId: 'p2' });
  await act(async () => { await other.hook.result.current.ask('Reschedule this task to tomorrow'); });
  expect(create.mock.calls[1][0].launchContext.entityId).toBeUndefined();
});

it('carries the property and exact buyer task into the initial read only', async () => {
  create.mockImplementation(() => ok(exec('answer')));
  const message = 'Why does this task matter before closing?';
  const { hook } = setup({ launchRecord: { message, operationId: 'BUYER_PLAN_STATUS', entityId: 'insurance', entityType: 'BUYER_TASK' } });
  await act(async () => { await hook.result.current.ask(message); });
  expect(create.mock.calls[0][0]).toMatchObject({ propertyId: 'p1', launchContext: { operationId: 'BUYER_PLAN_STATUS', entityType: 'BUYER_TASK', entityId: 'insurance' } });
});

it.each([
  ['Who owns this?', 'BUYER_PLAN_STATUS'],
  ['When is it due?', 'BUYER_PLAN_STATUS'],
  ['Why is this important?', 'BUYER_PLAN_STATUS'],
  ['Move it to Friday', 'BUYER_TASK_UPDATE'],
  ['Assign it to Alex', 'BUYER_TASK_UPDATE'],
])('resolves %s only for the current selected purchase task', async (message, operationId) => {
  create.mockClear().mockImplementation(() => ok(exec('e2')));
  const source = exec('e1', { operation: { id: 'BUYER_DEADLINES' }, viewState: { resultId: 'selected' },
    blocks: [{ type: 'GROUPED_LIST', sections: [{ items: [{ id: 'buyer', entityType: 'BUYER_TASK' }] }] }] });
  writeResultView(window.sessionStorage, resultViewKey('s1', 'p1', 'selected'), { ...EMPTY_RESULT_VIEW, selectedTaskId: 'buyer' });
  const { hook } = setup({ executions: [source] });
  await act(async () => { await hook.result.current.ask(message); });
  expect(create.mock.calls[0][0].launchContext).toMatchObject({ entityId: 'buyer', operationId });
  const later = setup({ executions: [source, exec('homeowner')] });
  await act(async () => { await later.hook.result.current.ask(message); });
  expect(create.mock.calls[1][0].launchContext.entityId).toBeUndefined();
});

it('scopes an ambiguous closing announcement to the selected active purchase', async () => {
  create.mockClear().mockImplementation(() => ok(exec('e2')));
  for (const activePurchaseId of ['p1', null]) {
    const { hook } = setup({ activePurchaseId });
    await act(async () => { await hook.result.current.ask('I closed yesterday'); });
  }
  expect(create.mock.calls[0][0].launchContext.operationId).toBe('BUYER_CLOSING_DAY_READINESS');
  expect(create.mock.calls[1][0].launchContext.operationId).toBeUndefined();
});
