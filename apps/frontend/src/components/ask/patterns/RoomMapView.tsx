'use client';

import { useState } from 'react';
import { ChevronRight, DoorOpen } from 'lucide-react';
import { cn } from '@/lib/utils';
import { roomFloors } from '@/features/ask/displayPatterns';
import type { AskGroupedListItem } from '@/features/ask/types';
import { ItemDetailSheet, type ItemActionHandler } from './PatternParts';

// IW-PRES-019 (FRD v1.72). Rooms as tiles, all visible by default with optional floor filters based on the stored
// floor level. The grid is an ordering, not a floor plan: tiles are all the same size and imply nothing about room sizes or positions.
// A domain list with its own live detail (Rooms, FRD v1.79) passes `onOpenRoom` and shows the detail itself.
export function RoomMapView({ items, onItemAction, disabled, onOpenRoom }: { items: AskGroupedListItem[]; onItemAction: ItemActionHandler; disabled: boolean; onOpenRoom?: (item: AskGroupedListItem) => void }) {
  const floors = roomFloors(items);
  const [floorKey, setFloorKey] = useState('all');
  const [openItem, setOpenItem] = useState<AskGroupedListItem | null>(null);
  const floor = floors.find((entry) => entry.key === floorKey);
  const visibleRooms = floor?.items ?? items;
  const visibleLabel = floor?.label ?? 'All rooms';
  const emptyRooms = items.filter((room) => /^no items/i.test(room.countLabel ?? '') || /^0 items?$/i.test(room.countLabel ?? ''));
  if (items.length === 0) return null;
  return (
    <div className="space-y-3 p-4">
      <div>
        <p className="text-sm font-semibold text-slate-900">{items.length} room{items.length === 1 ? '' : 's'} recorded</p>
        {emptyRooms.length > 0 && (
          <p className="mt-0.5 text-sm leading-5 text-slate-600">
            {emptyRooms.length === 1 ? `${emptyRooms[0].title} has` : `${emptyRooms.map((room) => room.title).join(', ')} have`} no items recorded yet.
          </p>
        )}
      </div>
      {floors.length > 1 && (
        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Floor">
          <button type="button" aria-pressed={!floor} onClick={() => setFloorKey('all')}
            className={cn('min-h-8 rounded-lg px-3 text-xs font-semibold', !floor ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-600 hover:bg-white')}>
            All rooms <span className="font-normal text-slate-500">({items.length})</span>
          </button>
          {floors.map((entry) => (
            <button key={entry.key} type="button" aria-pressed={entry.key === floor?.key} onClick={() => setFloorKey(entry.key)}
              className={cn('min-h-8 rounded-lg px-3 text-xs font-semibold', entry.key === floor?.key ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-600 hover:bg-white')}>
              {entry.label} <span className="font-normal text-slate-500">({entry.items.length})</span>
            </button>
          ))}
        </div>
      )}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label={`${visibleLabel}, ${visibleRooms.length} room${visibleRooms.length === 1 ? '' : 's'}`}>
        {visibleRooms.map((room) => (
          <li key={room.id}>
            <button type="button" onClick={() => (onOpenRoom ? onOpenRoom(room) : setOpenItem(room))} data-ask-room-tile={room.id} data-room-detail-trigger={room.id}
              className="group flex min-h-[4.75rem] w-full items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-teal-400 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-600">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700" aria-hidden="true"><DoorOpen className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-950">{room.title}</span>
                {room.countLabel && <span className="mt-0.5 block text-xs text-slate-500">{room.countLabel}</span>}
              </span>
              {room.badgeLabel && <span className="mt-auto self-start rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">{room.badgeLabel}</span>}
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-teal-700" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {!onOpenRoom && <ItemDetailSheet item={openItem} open={Boolean(openItem)} onOpenChange={(open) => { if (!open) setOpenItem(null); }} onItemAction={onItemAction} disabled={disabled} />}
    </div>
  );
}
