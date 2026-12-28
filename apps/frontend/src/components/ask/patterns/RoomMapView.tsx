'use client';

import { useState } from 'react';
import { Baby, Bath, BedDouble, Car, ChevronRight, DoorOpen, Laptop, Layers, Plus, Sofa, UtensilsCrossed, WashingMachine } from 'lucide-react';
import { cn } from '@/lib/utils';
import { roomFloors } from '@/features/ask/displayPatterns';
import type { AskGroupedListItem } from '@/features/ask/types';
import { ItemDetailSheet, type ItemActionHandler } from './PatternParts';

function RoomIcon({ room }: { room: AskGroupedListItem }) {
  const hint = `${room.title} ${(room.meta ?? []).join(' ')}`.toLowerCase();
  if (/\bkitchen\b|\bdining\b|\bpantry\b/.test(hint)) return <UtensilsCrossed className="h-4 w-4" />;
  if (/\bnursery\b/.test(hint)) return <Baby className="h-4 w-4" />;
  if (/\bbed\s*room\b|\bmaster\b|\bguest\b/.test(hint)) return <BedDouble className="h-4 w-4" />;
  if (/\blaundry\b|\butility\b/.test(hint)) return <WashingMachine className="h-4 w-4" />;
  if (/\boffice\b|\bstudy\b/.test(hint)) return <Laptop className="h-4 w-4" />;
  if (/\bbasement\b|\battic\b|\bcellar\b/.test(hint)) return <Layers className="h-4 w-4" />;
  if (/\bbath\b|\bpowder\b/.test(hint)) return <Bath className="h-4 w-4" />;
  if (/\bliving\b|\bfamily\b|\blounge\b|\bden\b/.test(hint)) return <Sofa className="h-4 w-4" />;
  if (/\bgarage\b/.test(hint)) return <Car className="h-4 w-4" />;
  return <DoorOpen className="h-4 w-4" />;
}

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
  if (items.length === 0) return null;
  return (
    <div className="space-y-2.5 py-2">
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
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3" aria-label={`${visibleLabel}, ${visibleRooms.length} room${visibleRooms.length === 1 ? '' : 's'}`}>
        {visibleRooms.map((room) => {
          const isEmpty = /^no items/i.test(room.countLabel ?? '') || /^0 items?$/i.test(room.countLabel ?? '');
          // Review 2026-12-16: an empty room the person can add to offers that next step on the tile itself, as the server declared it.
          const addFirst = isEmpty ? room.actions?.find((action) => action.operationId === 'INVENTORY_ITEM_CREATE') : undefined;
          return (
            <li key={room.id} className="relative h-full">
              <button type="button" onClick={() => (onOpenRoom ? onOpenRoom(room) : setOpenItem(room))} data-ask-room-tile={room.id} data-room-detail-trigger={room.id}
                className={cn('group flex h-full min-h-[4.5rem] w-full items-center gap-3 rounded-xl border border-stone-200/90 bg-white px-3 py-2.5 text-left shadow-[0_2px_8px_rgba(15,36,29,0.03)] transition hover:-translate-y-0.5 hover:border-teal-400 hover:shadow-[0_10px_24px_-12px_rgba(15,36,29,0.12)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-600', addFirst && 'pb-11')}>
                <span className={cn('inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors', isEmpty ? 'bg-slate-100 text-slate-500 group-hover:bg-teal-50 group-hover:text-teal-700' : 'bg-teal-50 text-teal-700')} aria-hidden="true">
                  <RoomIcon room={room} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-950">{room.title}</span>
                  {room.countLabel && (
                    <span className={cn('mt-0.5 block text-xs', isEmpty ? 'text-slate-400' : 'font-medium text-slate-600')}>
                      {room.countLabel}
                    </span>
                  )}
                </span>
                {room.badgeLabel && <span className="mt-auto self-start rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">{room.badgeLabel}</span>}
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-teal-700" aria-hidden="true" />
              </button>
              {addFirst && (
                <button type="button" disabled={disabled} data-room-add-first={room.id}
                  onClick={() => onItemAction(room.entityType, room.id, addFirst.message, addFirst.operationId, addFirst.interactionType)}
                  className="absolute bottom-2 left-[3.75rem] inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />{addFirst.label}<span className="sr-only"> to {room.title}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!onOpenRoom && <ItemDetailSheet item={openItem} open={Boolean(openItem)} onOpenChange={(open) => { if (!open) setOpenItem(null); }} onItemAction={onItemAction} disabled={disabled} />}
    </div>
  );
}
