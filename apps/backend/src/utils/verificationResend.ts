// Shared settings for the public verification resend (POST /api/auth/resend-verification-by-email).
export const PUBLIC_VERIFICATION_RESEND_MESSAGE =
  'If your account requires verification, a verification email will be sent.';
/** At most one email per address per window; later requests in the window are silently dropped. */
export const VERIFICATION_RESEND_COOLDOWN_SECONDS = 60;
export const VERIFICATION_RESEND_PER_EMAIL_PER_HOUR = 5;
export const VERIFICATION_RESEND_PER_IP_PER_HOUR = 20;
/** Key for throttling only; the account lookup uses the address as submitted, like login. */
export const normalizeEmailForLimit = (email: string) => email.trim().toLowerCase();
