'use client';

import { type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { ChevronRight, ExternalLink, Loader2, LockKeyhole, Package, Pencil, Plus, X } from 'lucide-react';
import { getRoomInsights, type RoomInsightsDTO } from '@/app/(dashboard)/dashboard/inventory/inventoryApi';
import type { AskItemActionInteractionType, AskPresentationBlock } from '@/features/ask/types';
import { ResultViewContext } from '@/features/ask/useResultView';
import { cn } from '@/lib/utils';
import { ActionLink } from './blocks/context';
import { RoomMapView } from './patterns/RoomMapView';
import { InventoryItemDetail, type InventoryAskItem, type InventoryItemActionHandler } from './InventoryResultList';

type Block = Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>;
type Item = Block['sections'][number]['items'][number];

function errorStatus(error: unknown): number | null {
  return error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number'
    ? (error as { status: number }).status
    : null;
}

function errorCode(error: unknown): string | null {
  const payload = error && typeof error === 'object' ? (error as { payload?: unknown }).payload : null;
  const code = payload && typeof payload === 'object' ? (payload as { error?: { code?: unknown } }).error?.code : null;
  return typeof code === 'string' ? code : null;
}

function label(value: string | null | undefined): string {
  return value ? value.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (letter) => letter.toUpperCase()) : 'Not recorded';
}

// The operation of a room row's own "add an item here" action, as the server declares it.
const ROOM_ADD_ITEM_OPERATION = 'INVENTORY_ITEM_CREATE';

type RoomItemActionHandler = (entityType: string | null | undefined, entityId: string, message: string, operationId: string, interactionType: AskItemActionInteractionType, documentId?: string) => void;

function roomInventoryItem(item: RoomInsightsDTO['items'][number], canManage: boolean): InventoryAskItem {
  return {
    id: item.id,
    title: item.name,
    entityType: 'INVENTORY_ITEM',
    description: null,
    status: item.condition,
    href: null,
    meta: [label(item.category), item.condition ? label(item.condition) : 'Condition not recorded'],
    actions: canManage ? [
      { id: 'edit-inventory-item', label: 'Edit item', message: 'Edit this inventory item.', style: 'PRIMARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'INVENTORY_ITEM_CORRECT' },
      { id: 'review-coverage-information', label: 'Review coverage information', message: 'Review the coverage information for this inventory item.', style: 'SECONDARY' as const, interactionType: 'CONVERSATION_CONTINUE' as const, operationId: 'COVERAGE_GAPS' },
    ] : undefined,
  };
}

function RoomDetail({ roomId, expectedPropertyId, fallbackItem, disabled, onAction, onAccessLost, onClose }: {
  roomId: string;
  expectedPropertyId?: string;
  fallbackItem: Item;
  disabled?: boolean;
  onAction?: RoomItemActionHandler;
  onAccessLost: () => void;
  onClose: () => void;
}) {
  const [room, setRoom] = useState<RoomInsightsDTO | null>(null);
  const [detailItem, setDetailItem] = useState<InventoryAskItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'ROOM_NOT_FOUND' | 'REVALIDATION_FAILED' | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const callbacksRef = useRef({ onAccessLost });
  callbacksRef.current = { onAccessLost };

  useEffect(() => {
    if (!expectedPropertyId) {
      setLoading(false);
      setError('REVALIDATION_FAILED');
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    setRoom(null);
    getRoomInsights(expectedPropertyId, roomId)
      .then((result) => { if (active) setRoom(result); })
      .catch((caught) => {
        if (!active) return;
        const status = errorStatus(caught);
        const code = errorCode(caught);
        if (status === 401 || status === 403 || (status === 404 && code !== 'ROOM_NOT_FOUND')) {
          callbacksRef.current.onAccessLost();
          return;
        }
        setError(status === 404 ? 'ROOM_NOT_FOUND' : 'REVALIDATION_FAILED');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [expectedPropertyId, roomId]);

  useEffect(() => {
    if (!loading) headingRef.current?.focus();
  }, [loading]);

  // Review 2026-12-16: the right to add an item is its own server declaration (INVENTORY_ITEM_CREATE on the room row), never inferred
  // from unrelated room-correction actions. An explicitly empty declaration means a viewer: say who can add instead of hiding it silently.
  const addItemAction = fallbackItem.actions?.find((action) => action.operationId === ROOM_ADD_ITEM_OPERATION);
  const roomSettingsActions = (fallbackItem.actions ?? []).filter((action) => action.operationId !== ROOM_ADD_ITEM_OPERATION);
  const canManageItems = Boolean(onAction && addItemAction);
  const declaredReadOnly = fallbackItem.actions !== undefined && fallbackItem.actions.length === 0;
  const itemAction: InventoryItemActionHandler | undefined = onAction;

  if (detailItem) return <InventoryItemDetail itemId={detailItem.id} expectedPropertyId={expectedPropertyId} fallbackItem={detailItem} disabled={disabled} onAction={itemAction} onAccessLost={onAccessLost} onClose={() => setDetailItem(null)} backLabel={`Back to ${room?.room.name ?? fallbackItem.title}`} />;

  return <aside className="border-t border-teal-100 bg-teal-50/40 p-4" aria-labelledby={`room-detail-${roomId}`}>
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-teal-700">Room</p>
        <h4 ref={headingRef} tabIndex={-1} id={`room-detail-${roomId}`} className="mt-0.5 text-xl font-semibold tracking-tight text-slate-950 outline-none">{room?.room.name ?? fallbackItem.title}</h4>
      </div>
      <button type="button" onClick={onClose} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-white" aria-label={`Close room detail for ${fallbackItem.title}`}><X className="h-4 w-4" /></button>
    </div>
    {loading && <p className="mt-4 flex items-center gap-2 text-sm text-slate-600" role="status"><Loader2 className="h-4 w-4 animate-spin" />Loading the current room…</p>}
    {error && <div className="mt-4 rounded-xl border border-amber-200 bg-white p-3" role="alert">
      <p className="text-sm font-semibold text-amber-900">{error === 'ROOM_NOT_FOUND' ? 'Room no longer exists' : 'Could not verify the current room'}</p>
      <p className="mt-1 text-sm text-slate-700">{error === 'ROOM_NOT_FOUND' ? 'This room was removed after the Ask result was created.' : 'The current canonical room record could not be loaded.'}</p>
      <p className="mt-2 text-xs text-slate-500">The conversation remains available. Refresh this Ask result to reconcile with your home record.</p>
    </div>}
    {room && <>
      <p className="mt-1 text-sm text-slate-500">{label(room.room.type)} · {room.stats.itemCount} recorded item{room.stats.itemCount === 1 ? '' : 's'}</p>
      <div className="mt-2.5 rounded-xl border border-slate-200 bg-white p-3">
        <h5 className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">Items in this room</h5>
        {room.items.length ? <ul className="mt-2 divide-y divide-slate-100">
          {room.items.map((item) => <li key={item.id} className="flex items-center gap-3 py-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600" aria-hidden="true"><Package className="h-4 w-4" /></span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-slate-900">{item.name}</span><span className="block text-xs text-slate-500">{label(item.category)}{item.condition ? ` · ${label(item.condition)}` : ''}</span>{!canManageItems && <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-slate-500"><LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />View only</span>}</span>
            <button type="button" onClick={() => setDetailItem(roomInventoryItem(item, canManageItems))} className="inline-flex min-h-10 shrink-0 items-center gap-1 text-sm font-semibold text-teal-800" aria-label={`View details for ${item.name}`}>View details <ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
          </li>)}
        </ul> : <p className="mt-2 text-sm text-slate-500">No items are recorded in this room yet.</p>}
        {room.itemsTruncated && <p className="mt-2 text-xs text-slate-500">Showing the first 20 of {room.stats.itemCount} items. Open the full room record below to see every item.</p>}
      </div>
      {declaredReadOnly && <p className="mt-3 flex items-center gap-1.5 text-sm text-slate-600" data-room-add-role-note=""><LockKeyhole className="h-4 w-4 shrink-0" aria-hidden="true" />Only an owner or contributor can add items.</p>}
      {onAction && (addItemAction || roomSettingsActions.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {addItemAction && <button type="button" disabled={disabled} onClick={() => onAction(fallbackItem.entityType, fallbackItem.id, addItemAction.message, addItemAction.operationId, addItemAction.interactionType)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"><Plus className="h-3.5 w-3.5" aria-hidden="true" />{room.stats.itemCount === 0 ? 'Add the first item' : 'Add an item'} to {room.room.name}</button>}
          {roomSettingsActions.length > 0 && <details className="relative">
            <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              Room settings
            </summary>
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`Corrections for ${room.room.name}`}>
              {roomSettingsActions.map((action) => <button key={action.id} type="button" disabled={disabled}
                className="min-h-8 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                onClick={() => onAction(fallbackItem.entityType, fallbackItem.id, action.message, action.operationId, action.interactionType)}>{action.label}<span className="sr-only"> for {room.room.name}</span></button>)}
            </div>
          </details>}
        </div>
      )}
    </>}
  </aside>;
}

export function RoomResultList({ block, propertyId, disabled, onAction, onAccessLost, link, layout = 'LIST', onChooseLayout }: {
  block: Block;
  propertyId?: string;
  disabled?: boolean;
  onAction?: RoomItemActionHandler;
  onAccessLost: () => void;
  link: (href: string, label: ReactNode) => ReactNode;
  // IW-PRES-019 / IW-PRES-022 (FRD v1.79): the server-declared room map, and the homeowner's switch between it and
  // the list. Both open the same live room detail; the map shows it in the drawer or bottom sheet.
  layout?: 'LIST' | 'MAP';
  onChooseLayout?: (layout: 'LIST' | 'MAP') => void;
}) {
  const controls = useContext(ResultViewContext);
  const [localDetailRoomId, setLocalDetailRoomId] = useState<string | null>(null);
  const detailRoomId = controls ? controls.detailIdFor(block.id) : localDetailRoomId;
  const detailItem = block.sections.flatMap((section) => section.items).find((item) => item.id === detailRoomId);
  const openDetail = (item: Item) => {
    if (controls) controls.openDetail(block.id, item.id);
    else setLocalDetailRoomId(item.id);
  };
  const closeDetail = () => {
    const closingId = detailRoomId;
    if (controls) controls.closeDetail();
    else setLocalDetailRoomId(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-room-detail-trigger="${CSS.escape(closingId ?? '')}"]`)?.focus());
  };

  const allRooms = block.sections.flatMap((section) => section.items);
  const total = block.sections.reduce((sum, section) => sum + section.count, 0);
  const focused = block.presentation?.pattern === 'ROOM_MAP' && block.presentation.focused === true;
  const roomDetail = (roomId: string, item: Item) => <RoomDetail key={roomId} roomId={roomId} expectedPropertyId={propertyId} fallbackItem={item} disabled={disabled} onAction={onAction} onAccessLost={onAccessLost} onClose={closeDetail} />;

  return <section className={cn('overflow-hidden', focused ? '' : 'rounded-2xl border border-slate-200 bg-white')} data-display-pattern={layout === 'MAP' ? 'room_map' : undefined}>
    {!focused && <div className="border-b border-slate-100 px-4 py-3">
      <h3 className="font-semibold text-slate-950">{block.title}</h3>
      {block.description && <p className="mt-0.5 text-xs text-slate-500">{block.description}</p>}
      {onChooseLayout && <div className="mt-2 inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1" role="group" aria-label={`View ${block.title}`}>
        {(['MAP', 'LIST'] as const).map((option) => <button key={option} type="button" aria-pressed={layout === option} onClick={() => onChooseLayout(option)}
          className={cn('min-h-8 rounded-lg px-2.5 text-xs font-semibold', layout === option ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-600 hover:bg-white')}>{option === 'MAP' ? 'Room map' : 'List'}</button>)}
      </div>}
    </div>}
    {layout === 'MAP' && <div className="border-b border-slate-100">
      {allRooms.length === 0 ? <p className="p-4 text-sm text-slate-500">No rooms are recorded yet.</p>
        : <RoomMapView items={allRooms} disabled={Boolean(disabled)} onItemAction={(entityType, entityId, message, operationId, interactionType) => onAction?.(entityType, entityId, message, operationId, interactionType)} onOpenRoom={openDetail} />}
      {total > allRooms.length && <p className="px-4 pb-3 text-sm text-slate-500">+{total - allRooms.length} more rooms are available through the full Rooms collection.</p>}
    </div>}
    {layout === 'LIST' && block.sections.map((section) => {
      const duplicateTitle = block.sections.length === 1 && (!section.title.trim() || section.title.trim().toLowerCase() === block.title.trim().toLowerCase());
      return <div key={section.id} className="border-b border-slate-100 px-4 py-2.5">
      <h4 className={cn('text-sm font-semibold text-slate-900', duplicateTitle && 'sr-only')}>{section.title} · {section.count}</h4>
      {section.items.length === 0 && <p className="mt-2 text-sm text-slate-500">No rooms are recorded yet.</p>}
      <ul className={cn('space-y-1.5', duplicateTitle ? 'mt-0' : 'mt-2')}>
        {section.items.map((item) => {
          const selected = controls?.view.selectedTaskId === item.id;
          return <li key={item.id} data-ask-task-id={item.id} tabIndex={-1} className={cn('rounded-xl border px-3.5 py-2.5 outline-offset-2 transition-colors', selected ? 'border-teal-600 bg-teal-50' : 'border-slate-200/80 bg-white hover:border-slate-300')}>
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <button type="button" data-room-detail-trigger={item.id} data-ask-detail-trigger={item.id} data-ask-detail-block={block.id} aria-expanded={detailRoomId === item.id} aria-controls={`room-detail-${item.id}`} onClick={() => openDetail(item)} className="text-left text-sm font-semibold text-slate-950 underline-offset-4 hover:text-teal-800 hover:underline">{item.title}</button>
                  <span className="text-xs text-slate-500">{item.countLabel ?? 'Item count unavailable'}{item.badgeLabel ? ` · ${item.badgeLabel}` : ''}</span>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                {item.status && <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">{item.status.replace(/_/g, ' ')}</span>}
                {(() => {
                  const add = onAction ? item.actions?.find((action) => action.operationId === ROOM_ADD_ITEM_OPERATION) : undefined;
                  return add ? <button type="button" disabled={disabled} onClick={() => onAction?.(item.entityType, item.id, add.message, add.operationId, add.interactionType)}
                    className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 hover:border-teal-300 hover:bg-teal-50/60 disabled:opacity-50"><Plus className="h-3.5 w-3.5" aria-hidden="true" />{add.label}<span className="sr-only"> to {item.title}</span></button> : null;
                })()}
              </div>
            </div>
          </li>;
        })}
      </ul>
      {section.count > section.items.length && <p className="mt-2 text-sm text-slate-500">+{section.count - section.items.length} more rooms are available through the full Rooms collection.</p>}
    </div>; })}
    {detailRoomId && detailItem && <div data-inline-room-detail="" className="border-b border-slate-100">{roomDetail(detailRoomId, detailItem)}</div>}
    {block.actions.some((action) => action.href || action.interactionType === 'START_WORKFLOW') && <div data-ask-action-footer="" className={cn('flex flex-wrap gap-2 text-sm font-semibold text-teal-800', focused ? 'px-4 pb-2 pt-3' : 'px-4 py-3')}>{block.actions.map((action) => action.href ? <span key={action.id}>{link(action.href, <>{action.label}<ExternalLink className="ml-1 inline h-3.5 w-3.5" aria-hidden="true" /></>)}</span> : action.interactionType === 'START_WORKFLOW' ? <ActionLink key={action.id} action={action} /> : null)}</div>}
  </section>;
}
