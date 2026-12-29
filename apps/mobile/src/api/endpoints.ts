import type { Http } from './http';
import type { EmailNotificationSettings, LoginResult, NewPropertyInput, Property, SessionUser } from './types';
import type {
  AskExecutionResponse, AskRecentSessionPage, ConciergeHomeView, MobileOperationStatus,
} from '../ask/contracts';

const enc = encodeURIComponent;

export function createEndpoints(http: Http) {
  const get = async <T>(path: string, signal?: AbortSignal) => (await http.request<T>(path, { signal })).data;

  return {
    auth: {
      login: async (email: string, password: string) =>
        (await http.request<LoginResult>('/api/auth/mobile/login', { method: 'POST', auth: 'none', body: { email, password } })).data,
      mfa: async (mfaToken: string, code: string) =>
        (await http.request<LoginResult>('/api/auth/mobile/mfa/challenge', { method: 'POST', auth: 'none', body: { mfaToken, code } })).data,
      mfaRecovery: async (mfaToken: string, recoveryCode: string) =>
        (await http.request<LoginResult>('/api/auth/mobile/mfa/challenge/recovery', { method: 'POST', auth: 'none', body: { mfaToken, recoveryCode } })).data,
      /** Refresh-proof routes: the refresh credential is the only Bearer and the body is empty. */
      refreshProof: async (path: '/api/auth/mobile/refresh' | '/api/auth/mobile/logout', refreshToken: string) =>
        (await http.request<unknown>(path, { method: 'POST', auth: { bearer: refreshToken } })).data,
      register: async (input: { email: string; password: string; firstName: string; lastName: string; acceptedTerms: true }) =>
        (await http.request<{ message: string }>('/api/auth/register', { method: 'POST', auth: 'none', body: { ...input, role: 'HOMEOWNER' } })).data,
      forgotPassword: async (email: string) => {
        await http.request('/api/auth/forgot-password', { method: 'POST', auth: 'none', body: { email } });
      },
      resendVerification: async (email: string) => {
        await http.request('/api/auth/resend-verification-by-email', { method: 'POST', auth: 'none', body: { email } });
      },
      me: async () => get<SessionUser>('/api/auth/me'),
    },
    account: {
      deactivate: async () => { await http.request('/api/users/account/deactivate', { method: 'POST' }); },
      delete: async () => { await http.request('/api/users/account', { method: 'DELETE' }); },
      emailSettings: () => get<EmailNotificationSettings>('/api/ask/notification-settings'),
      setEmailCategory: async (category: string, mode: 'ON' | 'MUTED') =>
        (await http.request(`/api/ask/notification-settings/categories/${enc(category)}`, { method: 'PUT', body: { mode } })).data,
      setEmailConsent: async (category: string, granted: boolean) =>
        (await http.request(`/api/ask/notification-settings/consents/${enc(category)}`, { method: 'PUT', body: { granted } })).data,
    },
    properties: {
      list: async () => (await get<{ properties: Property[] }>('/api/properties')).properties,
      create: async (input: NewPropertyInput) =>
        (await http.request<Property>('/api/properties', { method: 'POST', body: input })).data,
    },
    ask: {
      conciergeHome: (propertyId: string, signal?: AbortSignal) =>
        get<ConciergeHomeView>(`/api/ask/concierge-home?propertyId=${enc(propertyId)}`, signal),
      recentSessions: (propertyId: string, options: { cursor?: string; archived?: boolean } = {}) => {
        const q = new URLSearchParams({ propertyId });
        if (options.cursor) q.set('cursor', options.cursor);
        if (options.archived) q.set('view', 'archived');
        return get<AskRecentSessionPage>(`/api/ask/sessions/recent?${q.toString()}`);
      },
      session: (sessionId: string) =>
        get<{ executions: AskExecutionResponse[] }>(`/api/ask/sessions/${enc(sessionId)}`),
      updateSession: async (sessionId: string, update: { title: string } | { pinned: boolean } | { archived: boolean }) =>
        (await http.request(`/api/ask/sessions/${enc(sessionId)}`, { method: 'PATCH', body: update })).data,
      deleteSession: async (sessionId: string) => {
        await http.request(`/api/ask/sessions/${enc(sessionId)}`, { method: 'DELETE' });
      },
      execution: (executionId: string) => get<AskExecutionResponse>(`/api/ask/executions/${enc(executionId)}`),
      /** POST /api/ask/executions with the Phase 0A recovery envelope; `operationId` equals `clientRequestId`. */
      createExecution: (body: { clientRequestId: string; sessionId: string; message: string; propertyId: string }) =>
        http.request<AskExecutionResponse | MobileOperationStatus>('/api/ask/executions', {
          method: 'POST',
          body: { ...body, mobileRecovery: { version: 1, operationId: body.clientRequestId } },
        }),
      operation: (operationId: string) => get<MobileOperationStatus>(`/api/ask/mobile/operations/${enc(operationId)}`),
      attachments: (sessionId: string) =>
        get<{ attachments: Array<{ id: string; fileName: string; state: string }> }>(`/api/ask/attachments?sessionId=${enc(sessionId)}`),
      deleteAttachment: (id: string) =>
        http.request<{ deleted: boolean }>(`/api/ask/attachments/${enc(id)}`, { method: 'DELETE' }),
      uploadAttachment: (form: FormData) =>
        http.request<{ id: string; fileName: string }>('/api/ask/attachments', { method: 'POST', form }),
    },
  };
}

export type Endpoints = ReturnType<typeof createEndpoints>;
