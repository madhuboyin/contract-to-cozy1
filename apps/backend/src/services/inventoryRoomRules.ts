import { prisma } from '../lib/prisma';

/**
 * Room rules shared by the inventory service and Ask (owner request 2026-12-15).
 *
 * Room names: the database keeps (propertyId, name) unique, but that comparison is exact, so "Basement" and "basement", or "Home office" and
 * "Home  Office", could both exist. A name is now compared by its key: trimmed, inner spaces collapsed, case ignored.
 *
 * Basement: a Basement room is checked against the home profile. When the profile says the home has no basement, or its foundation type has
 * none, adding the room still works (the profile may be wrong) but the review says so.
 */
export function roomNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The stored form of a room name: trimmed, inner spaces collapsed, case kept as typed. */
export function normalizeRoomName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/** The existing room of this home whose name matches by key, other than `excludeRoomId`. */
export async function findRoomNameClash(propertyId: string, name: string, excludeRoomId?: string | null): Promise<{ id: string; name: string } | null> {
  const key = roomNameKey(name);
  if (!key) return null;
  const rooms = await prisma.inventoryRoom.findMany({ where: { propertyId }, select: { id: true, name: true } });
  return rooms.find((room) => room.id !== excludeRoomId && roomNameKey(room.name) === key) ?? null;
}

const FOUNDATIONS_WITHOUT_BASEMENT = new Set(['SLAB', 'CRAWL_SPACE', 'PIER_AND_BEAM', 'RAISED']);

export function isBasementRoom(room: { type?: string | null; name?: string | null }): boolean {
  return room.type === 'BASEMENT' || /\b(?:basement|cellar)\b/i.test(room.name ?? '');
}

/** Why the home profile says this home has no basement, or null when it does not say so (including when the profile is unknown). */
export function profileSaysNoBasement(profile: { basementConfiguration?: string | null; foundationType?: string | null }): string | null {
  if (profile.basementConfiguration === 'NONE') return 'Your home profile says this home has no basement.';
  if (profile.foundationType && FOUNDATIONS_WITHOUT_BASEMENT.has(profile.foundationType)) {
    const label = profile.foundationType.toLowerCase().replace(/_/g, ' ');
    return `Your home profile says this home is built on a ${label} foundation, which has no basement.`;
  }
  return null;
}

/** The basement caution for a room about to be added, or null. Reads the two profile facts only when the room is a basement. */
export async function basementProfileConflict(propertyId: string, room: { type?: string | null; name?: string | null }): Promise<string | null> {
  if (!isBasementRoom(room)) return null;
  const property = await prisma.property.findUnique({ where: { id: propertyId }, select: { basementConfiguration: true, foundationType: true } });
  return property ? profileSaysNoBasement(property) : null;
}
