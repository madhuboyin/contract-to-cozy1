import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { getPropertyRoleReadOnly } from '../propertyAccess.service';
import {
  ASK_PREFERENCE_CONSENT_POLICY_VERSION,
  type AskPreferenceCategory,
  parseAskPreferenceValue,
} from './preferenceMemory.contract';
import { savedPreferenceUseEnabled } from './preferenceUsageContext';

export class AskPreferenceMemoryError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

async function authorizeScope(userId: string, propertyId: string | null, category: AskPreferenceCategory): Promise<void> {
  if (!propertyId) return;
  const role = await getPropertyRoleReadOnly(prisma, userId, propertyId);
  if (!role) throw new AskPreferenceMemoryError('ASK_PREFERENCE_SCOPE_FORBIDDEN', 'That home is not available to you.');
  if (category === 'RISK_TOLERANCE' && role !== 'OWNER') {
    throw new AskPreferenceMemoryError('ASK_PREFERENCE_OWNER_REQUIRED', 'Only a home owner can approve saved risk tolerance.');
  }
}

export async function getAskPreferenceMemory(userId: string) {
  const [setting, items] = await Promise.all([
    prisma.askPreferenceMemorySetting.findUnique({ where: { userId } }),
    prisma.askPreferenceMemoryItem.findMany({ where: { userId }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] }),
  ]);
  return { enabled: setting?.enabled ?? false, items };
}

export async function setAskPreferenceMemoryEnabled(userId: string, enabled: boolean) {
  const setting = await prisma.askPreferenceMemorySetting.upsert({
    where: { userId },
    create: { userId, enabled, disabledAt: enabled ? null : new Date() },
    update: { enabled, disabledAt: enabled ? null : new Date() },
  });
  return { enabled: setting.enabled, disabledAt: setting.disabledAt };
}

export async function saveAskPreferenceMemoryItem(input: {
  userId: string; category: AskPreferenceCategory; value: unknown; propertyId?: string | null;
}) {
  const propertyId = input.propertyId ?? null;
  await authorizeScope(input.userId, propertyId, input.category);
  const value = parseAskPreferenceValue(input.category, input.value);
  return prisma.$transaction(async (tx) => {
    await tx.askPreferenceMemorySetting.upsert({
      where: { userId: input.userId },
      create: { userId: input.userId, enabled: true },
      update: { enabled: true, disabledAt: null },
    });
    return tx.askPreferenceMemoryItem.create({
      data: {
        userId: input.userId,
        propertyId,
        category: input.category,
        valueJson: value as Prisma.InputJsonValue,
        consentPolicyVersion: ASK_PREFERENCE_CONSENT_POLICY_VERSION,
        consentedAt: new Date(),
      },
    });
  });
}

export async function updateAskPreferenceMemoryItem(userId: string, itemId: string, valueInput: unknown) {
  const current = await prisma.askPreferenceMemoryItem.findFirst({ where: { id: itemId, userId } });
  if (!current) throw new AskPreferenceMemoryError('ASK_PREFERENCE_NOT_FOUND', 'Saved preference not found.');
  await authorizeScope(userId, current.propertyId, current.category as AskPreferenceCategory);
  const value = parseAskPreferenceValue(current.category as AskPreferenceCategory, valueInput);
  return prisma.askPreferenceMemoryItem.update({
    where: { id: current.id },
    data: { valueJson: value as Prisma.InputJsonValue, consentedAt: new Date(), consentPolicyVersion: ASK_PREFERENCE_CONSENT_POLICY_VERSION },
  });
}

export async function deleteAskPreferenceMemoryItem(userId: string, itemId: string): Promise<void> {
  await prisma.askPreferenceMemoryItem.deleteMany({ where: { id: itemId, userId } });
}

export async function deleteAllAskPreferenceMemory(userId: string): Promise<void> {
  await prisma.$transaction([
    prisma.askPreferenceMemoryItem.deleteMany({ where: { userId } }),
    prisma.askPreferenceMemorySetting.upsert({
      where: { userId }, create: { userId, enabled: false, disabledAt: new Date() }, update: { enabled: false, disabledAt: new Date() },
    }),
  ]);
}

/** Only this read may feed future Ask context. Disabled memory is inspectable but never returned here. */
export async function getActiveAskPreferences(userId: string, propertyId: string | null) {
  if (!savedPreferenceUseEnabled()) return [];
  const setting = await prisma.askPreferenceMemorySetting.findUnique({ where: { userId }, select: { enabled: true } });
  if (!setting?.enabled) return [];
  return prisma.askPreferenceMemoryItem.findMany({
    where: { userId, OR: [{ propertyId: null }, ...(propertyId ? [{ propertyId }] : [])] },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
  });
}

