/** @jest-environment jsdom */
// BICC-UX-006: offline state is disclosed before submission, the question is kept, nothing is sent, and no write can start offline.
import { act, render, renderHook, screen } from '@testing-library/react';
import { OfflineNotice } from '../OfflineNotice';
import { useAskRequest } from '../workspace/useAskRequest';
import { createResultRequestTracker } from '@/features/ask/resultViewState';
import { OFFLINE_NOTICE, isBrowserOffline } from '@/features/ask/offline';
import { api } from '@/lib/api/client';
import fs from 'node:fs';
import path from 'node:path';

jest.mock('@/lib/api/client', () => ({ api: { createAskExecution: jest.fn() } }));
jest.mock('@/lib/analytics/events', () => ({ track: jest.fn() }));
const create = api.createAskExecution as jest.Mock;
const setOnLine = (value: boolean) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value });

function setup() {
  const fns = { setInput: jest.fn(), setError: jest.fn(), setNotice: jest.fn(), setLoading: jest.fn(), setServiceUnavailable: jest.fn(), setExecutions: jest.fn(), setJustUpdatedExecutionId: jest.fn(), setRecentSessionsEpoch: jest.fn() };
  const refs = { requests: { current: createResultRequestTracker() }, inFlight: { current: null as any }, stoppedRequests: { current: new Set<number>() }, deniedProperties: { current: new Set<string>() }, activeSessionRef: { current: 's1' }, textareaRef: { current: null } };
  const props = { sessionId: 's1', loading: false, executions: [] as any[], selectedPropertyId: 'p1', mode: 'panel' as const, launchSurface: '', launchCapabilityId: '', safeBackTo: '', ...refs, ...fns };
  return { hook: renderHook(() => useAskRequest(props as any)), fns };
}

beforeEach(() => { create.mockReset(); window.localStorage.clear(); });
afterEach(() => setOnLine(true));

describe('offline disclosure (BICC-UX-006)', () => {
  it('only an explicit offline signal counts as offline', () => {
    setOnLine(true); expect(isBrowserOffline()).toBe(false);
    setOnLine(false); expect(isBrowserOffline()).toBe(true);
  });

  it('the notice is an accessible status that says nothing can be sent or changed and that the question is kept', () => {
    render(<OfflineNotice />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(OFFLINE_NOTICE);
    expect(OFFLINE_NOTICE).toMatch(/nothing can be sent or changed/);
    expect(OFFLINE_NOTICE).toMatch(/question is kept/);
  });

  it('offline: no request is made, the box and draft are untouched, loading never starts, and the person is told why', async () => {
    setOnLine(false);
    window.localStorage.setItem('draft-key', 'my question');
    const { hook, fns } = setup();
    await act(async () => { await hook.result.current.ask('Is my roof ok?'); });
    expect(create).not.toHaveBeenCalled();
    expect(fns.setInput).not.toHaveBeenCalled();
    expect(fns.setLoading).not.toHaveBeenCalled();
    expect(fns.setExecutions).not.toHaveBeenCalled();
    expect(fns.setNotice).toHaveBeenCalledWith(OFFLINE_NOTICE);
    expect(window.localStorage.getItem('draft-key')).toBe('my question');
  });

  it('the guard sits in ask(), so a prompt chip or an action button that would start a write is blocked offline too, and back online it sends', async () => {
    setOnLine(false);
    const offline = setup();
    await act(async () => { await offline.hook.result.current.ask('Mark the filter task complete', undefined, { operationId: 'MAINTENANCE_TASK_UPDATE' } as any); });
    expect(create).not.toHaveBeenCalled();
    setOnLine(true);
    create.mockResolvedValue({ success: true, data: { executionId: 'e1', sessionId: 's1', status: 'ANSWERED', question: 'q', property: { id: 'p1' }, operation: { id: 'OP' }, updatedAt: '2026-12-01T00:00:00Z' } });
    const online = setup();
    await act(async () => { await online.hook.result.current.ask('Is my roof ok?'); });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('(STATIC) the workspace shows the notice and disables Send while offline, and stays within its size guardrail', () => {
    const source = fs.readFileSync(path.join(__dirname, '../AskWorkspace.tsx'), 'utf8');
    expect(source).toMatch(/const online = useOnline\(\)/);
    expect(source).toMatch(/\{!online && <OfflineNotice \/>\}/);
    expect(source).toMatch(/disabled=\{!input\.trim\(\) \|\| loading \|\| !sessionId \|\| !online\}/);
    expect(source.split('\n').length).toBeLessThanOrEqual(600);
  });
});
