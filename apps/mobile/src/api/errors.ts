/** A failed API call. `status` is the HTTP status, or 'NETWORK' when no response arrived. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number | 'NETWORK',
    public readonly code: string | null = null,
    public readonly payload: unknown = null,
    /** The X-Request-Id this request was sent with; the backend logs it, so it ties a report to server logs. */
    public correlationId: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** True when the request may never have reached the server (no response at all). */
  get isNetwork(): boolean {
    return this.status === 'NETWORK';
  }
}

/** Pull `{ error: { code, message } }` or `{ message }` out of an error body. */
export function errorFromBody(status: number, body: unknown): ApiError {
  const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const error = record.error;
  let code: string | null = null;
  let message: string | null = null;
  if (error && typeof error === 'object') {
    const e = error as Record<string, unknown>;
    if (typeof e.code === 'string') code = e.code;
    if (typeof e.message === 'string') message = e.message;
  } else if (typeof error === 'string') {
    message = error;
  }
  if (!message && typeof record.message === 'string') message = record.message;
  // Some routes (account deletion) put the code beside the message rather than inside `error`.
  if (!code && typeof record.code === 'string') code = record.code;
  return new ApiError(message ?? `Request failed (${status})`, status, code, body);
}
