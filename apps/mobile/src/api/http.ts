import { ApiError, errorFromBody } from './errors';
import { multipart, type UploadForm } from './multipart';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface AccessProvider {
  /** Current in-memory access token, refreshing first when it is about to expire. */
  accessToken(): Promise<string | null>;
  /** Called once after a 401 INVALID_TOKEN on a protected read; returns a new access token or null. */
  refreshAfterRejection(rejected: string, generation?: number): Promise<string | null>;
  /** The session generation; it changes on sign-in, sign-out and local credential drops. */
  generation?(): number;
}

/** A response that arrived after the session it was sent under ended or was replaced. Never shown as a failure. */
export const SESSION_CHANGED = 'SESSION_CHANGED';

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  form?: UploadForm;
  /** 'access' (default) attaches the access token; 'none' sends no credential; a string is sent as the Bearer. */
  auth?: 'access' | 'none' | { bearer: string };
  signal?: AbortSignal;
}

export interface Http {
  request<T>(path: string, options?: RequestOptions): Promise<{ status: number; data: T }>;
}

/**
 * JSON over fetch with no cookies. A protected GET that gets 401 INVALID_TOKEN refreshes once and is sent again
 * (plan: only safe reads retry automatically; a write's 401 can also come from the error handler after the
 * handler ran, so a write is returned to its caller, which reconciles it). The request records the session
 * generation it was sent under: no retry crosses a generation change, and a response that arrives after one is
 * discarded as SESSION_CHANGED, so one account's late request never runs or lands under another's.
 * Every other failure is returned to the caller unchanged.
 */
export function createHttp(baseUrl: string, access: AccessProvider, fetchImpl: Fetch = fetch, newRequestId?: () => string): Http {
  async function send(path: string, options: RequestOptions, bearer: string | null, requestId: string | null) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    // The backend adopts X-Request-Id as its request ID and logs it, so client reports and server logs line up.
    if (requestId) headers['X-Request-Id'] = requestId;
    let body: BodyInit | undefined;
    if (options.form) {
      const made = await multipart(options.form).catch(() => { throw new ApiError('That file could not be read. Choose it again.', 0, 'FILE_UNREADABLE', null, requestId); });
      headers['Content-Type'] = made.contentType;
      body = made.body;
    }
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
      const generation = mode === 'access' ? access.generation?.() : undefined;
      let bearer = mode === 'none' ? null : mode === 'access' ? await access.accessToken() : mode.bearer;
      const requestId = newRequestId?.() ?? null;
      const fail = (error: ApiError) => {
        error.correlationId = requestId;
        return error;
      };
      const stale = () => generation !== undefined && access.generation?.() !== generation;
      // The token is read asynchronously: if the session changed meanwhile, never send under the new one.
      if (stale()) throw fail(new ApiError('You signed out before this finished.', 0, SESSION_CHANGED));
      let { response, parsed } = await send(path, options, bearer, requestId);
      const safeRead = (options.method ?? 'GET') === 'GET';
      if (mode === 'access' && bearer && safeRead && !stale() && response.status === 401 && errorFromBody(401, parsed).code === 'INVALID_TOKEN') {
        const renewed = await access.refreshAfterRejection(bearer, generation);
        if (renewed) {
          bearer = renewed;
          ({ response, parsed } = await send(path, options, bearer, requestId));
        }
      }
      if (stale()) throw fail(new ApiError('You signed out before this finished.', 0, SESSION_CHANGED));
      if (!response.ok) throw fail(errorFromBody(response.status, parsed));
      const envelope = parsed as { success?: boolean; data?: T } | null;
      if (envelope && envelope.success === false) throw fail(errorFromBody(response.status, parsed));
      return { status: response.status, data: (envelope && 'data' in envelope ? envelope.data : envelope) as T };
    },
  };
}
