import type { Prisma } from '@prisma/client';

export const ASK_SESSION_HISTORY_PAGE_SIZE = 20;

export function askHistoryAccessiblePropertyWhere(userId: string): Prisma.PropertyWhereInput {
  return { OR: [{ homeownerProfile: { userId } }, { householdMembers: { some: { userId } } }] };
}

export interface AskSessionHistoryCursor {
  lastActiveAt: Date;
  id: string;
}

export function encodeAskSessionHistoryCursor(cursor: AskSessionHistoryCursor): string {
  return Buffer.from(JSON.stringify({ lastActiveAt: cursor.lastActiveAt.toISOString(), id: cursor.id }), 'utf8').toString('base64url');
}

export function decodeAskSessionHistoryCursor(value: string): AskSessionHistoryCursor | null {
  if (!value || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) return null;
    const parsed: unknown = JSON.parse(bytes.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.id !== 'string' || !record.id || record.id.length > 160 || typeof record.lastActiveAt !== 'string') return null;
    const lastActiveAt = new Date(record.lastActiveAt);
    if (Number.isNaN(lastActiveAt.getTime()) || lastActiveAt.toISOString() !== record.lastActiveAt) return null;
    return { lastActiveAt, id: record.id };
  } catch {
    return null;
  }
}

export function askSessionHistoryWhere(input: {
  userId: string;
  now: Date;
  retentionDays: number;
  cursor: AskSessionHistoryCursor | null;
  searchQuery?: string;
  // IW-HIST-003/011: RECENT (default) excludes archived and pinned conversations (pinned have their own group);
  // PINNED lists only pinned, unarchived ones; ARCHIVED lists only archived ones. Search spans every unarchived one.
  list?: 'RECENT' | 'PINNED' | 'ARCHIVED';
} & ({ /** null: conversations that are about no home (someone looking to buy). */ propertyId: string | null; accessiblePropertyIds?: never } | { propertyId?: never; accessiblePropertyIds: string[] })): Prisma.AskSessionWhereInput {
  const retentionWindowMs = input.retentionDays * 24 * 60 * 60 * 1000;
  const retainedSince = new Date(input.now.getTime() - retentionWindowMs);
  const allHomes = input.accessiblePropertyIds !== undefined;
  const liveExecution = { OR: [{ expiresAt: null }, { expiresAt: { gt: input.now } }] };
  const scopedExecution = allHomes
    ? { propertyId: { in: input.accessiblePropertyIds } }
    : { propertyId: input.propertyId };
  const searchMatch = input.searchQuery ? { OR: [
    { title: { contains: input.searchQuery, mode: 'insensitive' as const } },
    { executions: { some: {
      userId: input.userId,
      ...scopedExecution,
      createdAt: { gte: retainedSince },
      message: { contains: input.searchQuery, mode: 'insensitive' as const },
      ...liveExecution,
    } } },
  ] } : null;
  const list = input.list ?? 'RECENT';
  return {
    userId: input.userId,
    propertyId: allHomes ? { in: input.accessiblePropertyIds } : input.propertyId,
    lastActiveAt: { gte: retainedSince },
    archivedAt: list === 'ARCHIVED' ? { not: null } : null,
    ...(list === 'PINNED' ? { pinnedAt: { not: null } } : list === 'RECENT' && !input.searchQuery ? { pinnedAt: null } : {}),
    OR: [{ expiresAt: null }, { expiresAt: { gt: input.now } }],
    executions: allHomes
      ? { some: liveExecution, every: { propertyId: { in: input.accessiblePropertyIds } } }
      : { some: liveExecution, every: { propertyId: input.propertyId } },
    ...(searchMatch || input.cursor ? { AND: [
      ...(searchMatch ? [searchMatch] : []),
      ...(input.cursor ? [{ OR: [
        { lastActiveAt: { lt: input.cursor.lastActiveAt } },
        { lastActiveAt: input.cursor.lastActiveAt, id: { lt: input.cursor.id } },
      ] }] : []),
    ] } : {}),
  };
}
