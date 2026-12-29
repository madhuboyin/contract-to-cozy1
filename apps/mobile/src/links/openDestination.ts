import { ApiError } from '../api/errors';
import type { Endpoints } from '../api/endpoints';
import type { AskNotificationOpenResult } from '../ask/contracts';
import type { AskRequest } from '../ask/decode';
import type { Destination } from './destination';

/** What Ask does with a destination once the server has confirmed it. */
export type Opening =
  | { kind: 'conversation'; propertyId: string | null; sessionId: string; executionId: string | null }
  | { kind: 'question'; propertyId: string | null; request: AskRequest }
  /** Only the home was named (or nothing at all). */
  | { kind: 'home'; propertyId: string | null }
  /** Missing, no longer accessible, mismatched or not understood. One wording for all, so nothing private is disclosed. */
  | { kind: 'unavailable' };

type Api = { ask: Pick<Endpoints['ask'], 'execution' | 'session' | 'openNotification'> };

const UNAVAILABLE: Opening = { kind: 'unavailable' };
const ask = (propertyId: string | null, message: string, operationId?: string): Opening => ({
  kind: 'question', propertyId, request: { message, ...(operationId ? { launchContext: { surface: 'MOBILE_ASK' as const, operationId } } : {}) },
});

/** The home a destination says it is about, before anything is read. */
export const namedHome = (destination: Destination) => ('propertyId' in destination ? destination.propertyId : null);

/** A conversation is opened only when the server returns it and every identifier given belongs together. */
async function conversation(api: Api, propertyId: string | null, sessionId: string | null, executionId: string | null): Promise<Opening> {
  if (executionId) {
    const execution = await api.ask.execution(executionId);
    const home = execution.property?.id ?? null;
    if ((sessionId && execution.sessionId !== sessionId) || (propertyId && home && home !== propertyId)) return UNAVAILABLE;
    return { kind: 'conversation', propertyId: home ?? propertyId, sessionId: execution.sessionId, executionId };
  }
  if (!sessionId) return { kind: 'home', propertyId };
  const { executions } = await api.ask.session(sessionId);
  // The server answers with an empty list for a conversation that is not this person's.
  if (!executions.length) return UNAVAILABLE;
  const homes = executions.flatMap(e => (e.property ? [e.property.id] : []));
  if (propertyId && homes.length && !homes.includes(propertyId)) return UNAVAILABLE;
  return { kind: 'conversation', propertyId: propertyId ?? homes[homes.length - 1] ?? null, sessionId, executionId: null };
}

async function notification(api: Api, propertyId: string | null, result: AskNotificationOpenResult): Promise<Opening> {
  if (result.outcome !== 'AVAILABLE' || !result.destination) return UNAVAILABLE;
  if (propertyId && result.propertyId && result.propertyId !== propertyId) return UNAVAILABLE;
  const home = result.propertyId ?? propertyId;
  const to = result.destination;
  switch (to.kind) {
    case 'CONVERSATION': return conversation(api, home, to.sessionId, to.executionId);
    case 'QUESTION': return ask(home, to.question);
    // The same questions the server's own notification list opens these with (notificationsOverview.handler).
    case 'WORK': return ask(home, 'What needs me?', 'WORK_OVERVIEW');
    case 'SAVED': return ask(home, 'Show my saved results', 'SAVED_RESULTS');
    // A stored website address: the app never opens those, so show the notification itself.
    case 'LEGACY_LINK': return ask(home, "What's new?");
    default: return UNAVAILABLE;
  }
}

/** Not there, not theirs, or not a valid identifier: the same answer for all three. Everything else can be tried again. */
const refused = (error: unknown) => error instanceof ApiError && [400, 403, 404, 410].includes(error.status as number);

/** Read what a destination points at now, under the signed-in account. Throws when the read failed and is worth trying again. */
export async function openDestination(api: Api, destination: Destination): Promise<Opening> {
  try {
    switch (destination.kind) {
      case 'notification': return await notification(api, destination.propertyId, await api.ask.openNotification(destination.notificationId));
      // The current analysis, not the snapshot the alert was about (the backend's own refinance continuation).
      case 'refinance': return ask(destination.propertyId, 'Should I refinance my mortgage?');
      case 'link': return await conversation(api, destination.propertyId, destination.sessionId, destination.executionId);
      default: return UNAVAILABLE;
    }
  } catch (error) {
    if (refused(error)) return UNAVAILABLE;
    throw error;
  }
}
