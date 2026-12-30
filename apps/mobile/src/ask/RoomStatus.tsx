import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import type { RoomTaskStatus } from '../api/endpoints';
import { api } from '../services';

const StatusContext = createContext<ReadonlyMap<string, RoomTaskStatus>>(new Map());

/** What is due in each room right now, for the tiles inside. Read when the tiles appear: an answer from last week shows today's. If it can't be read, the tiles say nothing about it. */
export function RoomStatuses({ propertyId, children }: { propertyId: string; children: ReactNode }) {
  const { data, isError } = useQuery({ queryKey: ['room-task-status', propertyId], queryFn: ({ signal }) => api.ask.roomTaskStatus(propertyId, signal), staleTime: 0 });
  return <StatusContext.Provider value={new Map((isError ? [] : data?.rooms ?? []).map(r => [r.roomId, r]))}>{children}</StatusContext.Provider>;
}

export const useRoomStatus = (roomId: string) => useContext(StatusContext).get(roomId);

/**
 * The tile's line. A room with no task linked to it says nothing, because that is not the same as nothing being due;
 * "Nothing due soon" needs a recorded task that is due later.
 */
export function roomStatusWords(status: RoomTaskStatus | undefined): { text: string; tone: 'CRITICAL' | 'CAUTION' | 'POSITIVE' | 'DEFAULT' } | null {
  if (!status) return null;
  const { overdue, dueSoon, noDate, later } = status;
  if (overdue) return { text: `${overdue} overdue${dueSoon ? `, ${dueSoon} due soon` : ''}`, tone: 'CRITICAL' };
  if (dueSoon) return { text: `${dueSoon} due soon`, tone: 'CAUTION' };
  if (noDate) return { text: `${noDate} open ${noDate === 1 ? 'task' : 'tasks'}`, tone: 'DEFAULT' };
  return later ? { text: 'Nothing due soon', tone: 'POSITIVE' } : null;
}
