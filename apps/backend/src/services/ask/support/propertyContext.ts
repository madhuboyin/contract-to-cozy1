// Ask handler support: propertyContext. Moved out of askHandlerSupport.ts unchanged (FRD v1.110); that file re-exports these modules.
import { resolvePropertyAccess } from '../../propertyAccess.service';
import { prisma } from '../../../lib/prisma';
import { createHash } from 'node:crypto';
import { readAskOperationalControls } from '../../../config/askOperationalControls';
import { ASK_ACCOUNT_ROLE_ELIGIBILITY_DISABLED, ASK_ACCOUNT_ROLE_ELIGIBILITY_DISABLED_MESSAGE, assertAskAccountRoleEligible, type AskAccountRole } from '../askAccountEligibility';
import { enterAskExecutionContext, type AskExecutionContext } from '../askExecutionContext';

export async function ensurePropertyAccess(userId: string, propertyId: string) {
  const access = await resolvePropertyAccess(userId, propertyId);
  if (!access) {
    const error = new Error('Property not found or access denied.');
    (error as Error & { code?: string }).code = 'ASK_PROPERTY_NOT_FOUND';
    throw error;
  }
  return access;
}

export function safeTimezone(value: string | null | undefined): string {
  if (!value) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return value;
  } catch {
    return 'UTC';
  }
}

// Most of the state's homes; a home in the other part of a split state can still set its own.
const STATES_BY_ZONE: Record<string, string> = {
  'America/New_York': 'CT DC DE FL GA IN KY MA MD ME MI NC NH NJ NY OH PA RI SC VA VT WV',
  'America/Chicago': 'AL AR IA IL KS LA MN MO MS ND NE OK SD TN TX WI',
  'America/Denver': 'CO ID MT NM UT WY',
  'America/Phoenix': 'AZ',
  'America/Los_Angeles': 'CA NV OR WA',
  'America/Anchorage': 'AK',
  'Pacific/Honolulu': 'HI',
};

/** Where a home with no recorded timezone most likely is. Read in UTC, something added in the evening is dated the next day. */
export function stateTimezone(state: string | null | undefined): string | null {
  const code = state?.trim().toUpperCase();
  return code?.length === 2 ? Object.entries(STATES_BY_ZONE).find(([, states]) => states.split(' ').includes(code))?.[0] ?? null : null;
}

export function propertyLabel(property: { name: string | null; address: string; city: string; state: string }): string {
  return property.name?.trim() || `${property.address}, ${property.city}, ${property.state}`;
}

export async function propertySummary(propertyId: string | null | undefined) {
  if (!propertyId) return null;
  const property = await prisma.property.findUnique({
    where: { id: propertyId },
    select: { id: true, name: true, address: true, city: true, state: true },
  });
  return property ? { id: property.id, label: propertyLabel(property) } : null;
}

export function askContextFingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
}

export async function ensureAskServiceAccountEligibility(userId: string, knownRole?: AskAccountRole): Promise<void> {
  if (!readAskOperationalControls().accountRoleEligibilityEnabled) {
    const error = new Error(ASK_ACCOUNT_ROLE_ELIGIBILITY_DISABLED_MESSAGE);
    (error as Error & { code?: string }).code = ASK_ACCOUNT_ROLE_ELIGIBILITY_DISABLED;
    throw error;
  }
  const role = knownRole ?? (await prisma.user.findUnique({ where: { id: userId }, select: { role: true } }))?.role;
  assertAskAccountRoleEligible(role);
}

// Sets the property timezone that humanDate() implicitly reads for the
// remainder of this request, instead of always formatting in UTC.
//
// The context is entered before the read, and filled in after it. Entered after an await, it belongs to this function alone and the caller never
// sees it, so every date in Ask was formatted in UTC whatever the home's timezone (found 2026-12-30).
export async function enterAskPropertyTimezoneContext(propertyId: string | null | undefined): Promise<void> {
  const context: AskExecutionContext = {};
  enterAskExecutionContext(context);
  const property = propertyId ? await prisma.property.findUnique({ where: { id: propertyId }, select: { timezone: true, state: true } }) : null;
  context.propertyTimezone = property?.timezone || stateTimezone(property?.state);
}
