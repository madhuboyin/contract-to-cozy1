import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import type { OpenTaskStatus, RoomTaskStatus } from '../api/endpoints';
import { api } from '../services';

interface HomeStatus { rooms: ReadonlyMap<string, RoomTaskStatus>; wholeHome: OpenTaskStatus | null; pending: boolean }
const StatusContext = createContext<HomeStatus>({ rooms: new Map(), wholeHome: null, pending: false });

/** What is due in each room right now, for the tiles inside. Read when the tiles appear: an answer from last week shows today's. If it can't be read, the tiles say nothing about it. */
export function RoomStatuses({ propertyId, children }: { propertyId: string; children: ReactNode }) {
  const { data, isError, isPending } = useQuery({ queryKey: ['room-task-status', propertyId], queryFn: ({ signal }) => api.ask.roomTaskStatus(propertyId, signal), staleTime: 0 });
  const read = isError ? undefined : data;
  return <StatusContext.Provider value={{ rooms: new Map((read?.rooms ?? []).map(r => [r.roomId, r])), wholeHome: read?.wholeHome ?? null, pending: isPending }}>{children}</StatusContext.Provider>;
}

export const useRoomStatus = (roomId: string) => useContext(StatusContext).rooms.get(roomId);
/** Open tasks that are in no room; `pending` until they have been looked for. */
export const useWholeHome = () => { const { wholeHome, pending } = useContext(StatusContext); return { status: wholeHome, pending }; };

/**
 * The tile's line. A room with no task linked to it says nothing, because that is not the same as nothing being due;
 * "Nothing due soon" needs a recorded task that is due later.
 */
export function roomStatusWords(status: OpenTaskStatus | undefined): { text: string; tone: 'CRITICAL' | 'CAUTION' | 'POSITIVE' | 'DEFAULT' } | null {
  if (!status) return null;
  const { overdue, dueSoon, noDate, later } = status;
  if (overdue) return { text: `${overdue} overdue${dueSoon ? `, ${dueSoon} due soon` : ''}`, tone: 'CRITICAL' };
  if (dueSoon) return { text: `${dueSoon} due soon`, tone: 'CAUTION' };
  if (noDate) return { text: `${noDate} open ${noDate === 1 ? 'task' : 'tasks'}`, tone: 'DEFAULT' };
  return later ? { text: 'Nothing due soon', tone: 'POSITIVE' } : null;
}
