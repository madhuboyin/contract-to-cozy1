// What a homeowner gives when starting a draft claim. The date, room and photos are optional: a claim can be started before they are known.
import { ClaimType } from '@prisma/client';
import { z } from 'zod';

export const CLAIM_DESCRIPTION_MAX = 2000;
export const CLAIM_PHOTOS_MAX = 10;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  // It is already tomorrow in some time zones, so the latest day anywhere on earth is allowed.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && value <= new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);
}, 'The date it happened cannot be in the future.');

export const ClaimFileWorkflowInputSchema = z.object({
  type: z.nativeEnum(ClaimType),
  title: z.string().trim().min(3).max(160).nullish(),
  description: z.string().trim().min(1).max(CLAIM_DESCRIPTION_MAX),
  incidentOn: z.union([day, z.object({ precision: z.literal('EXACT_DATE'), value: day }).strict().transform((answer) => answer.value)]).nullish(),
  roomId: z.string().min(1).max(100).nullish(),
  recordIds: z.array(z.string().min(1).max(100)).max(CLAIM_PHOTOS_MAX).nullish(),
}).strict();
export type ClaimFileWorkflowInput = z.infer<typeof ClaimFileWorkflowInputSchema>;

/** A request to start a claim that says nothing about the incident beyond its kind ("Start a claim", "File a water damage claim"). */
export const isBareClaimRequest = (message: string): boolean =>
  /^\s*(?:please\s+)?(?:(?:can you\s+)?help me(?: to)?\s+|i (?:want|need|would like) to\s+)?(?:start|file|open|create|make|begin|submit)\s+(?:(?:a|an|my|the|new|draft|home|homeowners?|insurance|warranty|water|fire|smoke|storm|wind|hail|theft|vandalism|liability|hvac|plumbing|electrical|appliance|damage|or|and)\s+)*claims?\s*[.!?]*\s*$/i.test(message);

/** The one room of this home the words name in full; null when they name none, or more than one. */
export function roomNamedIn(message: string, rooms: ReadonlyArray<{ id: string; name: string }>): string | null {
  const text = ` ${message.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const named = rooms.map((room) => ({ id: room.id, words: room.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() })).filter((room) => room.words && text.includes(` ${room.words} `));
  // "Primary bathroom" also contains "bathroom": the fuller name is the one meant.
  const fullest = named.filter((room) => !named.some((other) => other !== room && other.words.length > room.words.length && ` ${other.words} `.includes(` ${room.words} `)));
  return fullest.length === 1 ? fullest[0].id : null;
}
