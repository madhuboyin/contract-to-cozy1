export interface SessionUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: 'HOMEOWNER' | 'PROVIDER' | 'ADMIN';
  emailVerified: boolean;
  status: string;
  mfaEnabled?: boolean;
}

export type LoginResult =
  | { mfaRequired: true; mfaToken: string }
  | { user: SessionUser; accessToken: string; refreshToken: string; sessionEstablished: true };

export interface Property {
  id: string;
  name?: string | null;
  address: string;
  unit?: string | null;
  city: string;
  state: string;
  zipCode: string;
  isPrimary?: boolean;
  createdAt?: string;
}

export interface NewPropertyInput {
  name?: string;
  address: string;
  unit?: string | null;
  city: string;
  state: string;
  zipCode: string;
  timezone?: string;
}

/** GET /api/properties/address-suggestions and /address-details (addressAutocomplete.service). */
export interface AddressSuggestion { placeId: string; label: string }
export interface FoundAddress { address: string; unit?: string; city: string; state: string; zipCode: string }

export interface EmailCategorySetting {
  category: string;
  label: string;
  description: string;
  canPause: boolean;
  email: { mode: 'ON' | 'MUTED' | 'SNOOZED'; snoozedUntil: string | null };
  consent: { required: boolean; granted: boolean; disclosure: string | null };
}

/** Only the email parts of GET /api/ask/notification-settings; the web PUSH entry is ignored on Expo. */
export interface EmailNotificationSettings {
  channels: Array<{ channel: string; configurable: boolean; disclosure: string }>;
  categories: EmailCategorySetting[];
}
