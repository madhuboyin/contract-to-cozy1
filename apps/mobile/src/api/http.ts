import { ApiError, errorFromBody } from './errors';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface AccessProvider {
  /** Current in-memory access token, refreshing first when it is about to expire. */
  accessToken(): Promise<string | null>;
  /** Called once after a 401 INVALID_TOKEN on a protected call; returns a new access token or null. */
  refreshAfterRejection(rejected: string): Promise<string | null>;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  form?: FormData;
  /** 'access' (default) attaches the access token; 'none' sends no credential; a string is sent as the Bearer. */
  auth?: 'access' | 'none' | { bearer: string };
  signal?: AbortSignal;
}

export interface Http {
  request<T>(path: string, options?: RequestOptions): Promise<{ status: number; data: T }>;
}

/**
 * JSON over fetch with no cookies. A protected call that gets 401 INVALID_TOKEN refreshes once and is
 * sent again: that 401 comes from the auth middleware before any handler runs, so nothing executed and
 * the resend is not a duplicate. Every other failure is returned to the caller unchanged.
 */
export function createHttp(baseUrl: string, access: AccessProvider, fetchImpl: Fetch = fetch, newRequestId?: () => string): Http {
  async function send(path: string, options: RequestOptions, bearer: string | null, requestId: string | null) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    // The backend adopts X-Request-Id as its request ID and logs it, so client reports and server logs line up.
    if (requestId) headers['X-Request-Id'] = requestId;
    let body: BodyInit | undefined;
    if (options.form) body = options.form;
    else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    let response: Response;
    try {
      response = await fetchImpl(baseUrl + path, {
        method: options.method ?? 'GET', headers, body, signal: options.signal, credentials: 'omit',
      });
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') throw error;
      throw new ApiError('Network error. Check your connection.', 'NETWORK', null, null, requestId);
    }
    let parsed: unknown = null;
    if (response.status !== 204) {
      try { parsed = await response.json(); } catch { parsed = null; }
    }
    return { response, parsed };
  }

  return {
    async request<T>(path: string, options: RequestOptions = {}) {
      const mode = options.auth ?? 'access';
      let bearer = mode === 'none' ? null : mode === 'access' ? await access.accessToken() : mode.bearer;
      const requestId = newRequestId?.() ?? null;
      const fail = (error: ApiError) => {
        error.correlationId = requestId;
        return error;
      };
      let { response, parsed } = await send(path, options, bearer, requestId);
      if (mode === 'access' && bearer && response.status === 401 && errorFromBody(401, parsed).code === 'INVALID_TOKEN') {
        const renewed = await access.refreshAfterRejection(bearer);
        if (renewed) {
          bearer = renewed;
          ({ response, parsed } = await send(path, options, bearer, requestId));
        }
      }
      if (!response.ok) throw fail(errorFromBody(response.status, parsed));
      const envelope = parsed as { success?: boolean; data?: T } | null;
      if (envelope && envelope.success === false) throw fail(errorFromBody(response.status, parsed));
      return { status: response.status, data: (envelope && 'data' in envelope ? envelope.data : envelope) as T };
    },
  };
}
