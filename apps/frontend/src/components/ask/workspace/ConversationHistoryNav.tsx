'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Archive, ArrowLeft, Clock3, LogOut, Plus, Search, Sparkles, UserRound } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { askHistoryGroupLabel } from '@/features/ask/historyGrouping';
import { useCalmAnswers } from '@/features/ask/calmAnswers';
import { cn } from '@/lib/utils';
import type { AskPendingWorkItem, AskRecentSessionSummary, AskSessionBulkAction, AskSessionBulkActionResult, AskSessionChange } from '@/features/ask/types';
import { ConversationSessionRow } from '../ConversationSessionRow';

export function PendingWorkInbox({ items, loadingId, dismissingId, onResume, onDismiss, calm = false, onViewWork }: {
  /** IW-CONV-017 (FRD v1.113): unfinished work is one quiet line per item, not a titled card. */
  calm?: boolean;
  items: AskPendingWorkItem[];
  loadingId: string | null;
  dismissingId: string | null;
  onResume: (item: AskPendingWorkItem) => void;
  onDismiss: (item: AskPendingWorkItem) => void;
  onViewWork?: () => void;
}) {
  if (!items.length) return null;
  if (calm) return (
    <div className="mx-auto max-w-[1140px]" data-calm-pending=""><ul className="space-y-1.5" aria-label="Unfinished work">{items.slice(0, 2).map((item) => {
      const busy = loadingId === item.execution.executionId || dismissingId === item.execution.executionId;
      const canDismiss = item.pendingKind !== 'COMMAND_RECOVERY';
      return <li key={item.execution.executionId} className="flex items-center gap-2 rounded-2xl border border-stone-200/80 bg-white px-3.5 py-2 text-sm shadow-[0_1px_2px_rgba(28,25,23,0.03)]"><span className="min-w-0 flex-1 truncate text-stone-700"><span className="font-medium text-stone-500">Unfinished · </span>{item.execution.question}</span>
        {canDismiss && <button type="button" disabled={busy} onClick={() => onDismiss(item)} className="min-h-8 rounded-lg px-2 text-xs font-semibold text-stone-500 hover:bg-stone-100 disabled:opacity-50">{item.pendingKind === 'CONFIRMATION' ? 'Cancel' : 'Dismiss'}</button>}
        <button type="button" disabled={busy} onClick={() => onResume(item)} className="min-h-8 rounded-lg px-2.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50">{loadingId === item.execution.executionId ? 'Opening…' : 'Continue'}</button></li>;
    })}</ul>{onViewWork && items.length > 2 && <button type="button" onClick={onViewWork} className="mt-1.5 inline-flex min-h-8 items-center rounded-lg px-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-50">View all pending ({items.length})</button>}</div>
  );
  return (
    <section className="mx-auto mb-5 max-w-3xl rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3" aria-labelledby="ask-pending-title">
      <div className="flex items-center gap-2"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-indigo-700 text-white"><Clock3 className="h-3.5 w-3.5" /></span><div><h2 id="ask-pending-title" className="text-sm font-semibold text-slate-950">Pending Ask actions</h2><p className="text-xs text-slate-600">Unfinished actions that still need your input.</p></div></div>
      <ul className="mt-3 divide-y divide-indigo-100 overflow-hidden rounded-xl border border-indigo-100 bg-white">{items.slice(0, 3).map((item) => {
        const actionBusy = loadingId === item.execution.executionId || dismissingId === item.execution.executionId;
        const canDismiss = item.pendingKind !== 'COMMAND_RECOVERY';
        return <li key={item.execution.executionId} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-slate-900">{item.execution.question}</p><p className="mt-0.5 text-[11px] text-slate-500">{item.pendingKind.toLowerCase().replace(/_/g, ' ')} · {new Date(item.execution.updatedAt).toLocaleString()}</p></div><div className="flex shrink-0 items-center gap-1.5">{canDismiss && <button type="button" disabled={Boolean(loadingId || dismissingId)} onClick={() => onDismiss(item)} className="min-h-9 rounded-lg px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">{dismissingId === item.execution.executionId ? 'Dismissing…' : item.pendingKind === 'CONFIRMATION' ? 'Cancel' : 'Dismiss'}</button>}<button type="button" disabled={Boolean(loadingId || dismissingId)} onClick={() => onResume(item)} className="min-h-9 rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{loadingId === item.execution.executionId ? 'Opening…' : actionBusy ? 'Please wait…' : item.actionLabel}</button></div></li>;
      })}</ul>
      {onViewWork && <button type="button" onClick={onViewWork} className="mt-2 inline-flex min-h-9 items-center rounded-lg px-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100">View all in Work</button>}
    </section>
  );
}

export function recentSessionStatus(status: AskRecentSessionSummary['latestStatus']): string {
  if (['NEEDS_PROPERTY', 'NEEDS_ENTITY', 'NEEDS_CLARIFICATION', 'NEEDS_CONTEXT'].includes(status)) return 'Needs input';
  if (status === 'NEEDS_CONFIRMATION') return 'Awaiting confirmation';
  if (status === 'RUNNING') return 'In progress';
  if (status === 'OUTCOME_UNKNOWN') return 'Result not confirmed';
  if (['ANSWERED', 'COMPLETED', 'READY_WITH_LIMITATIONS'].includes(status)) return 'Completed';
  // IW-CALM-008/009 (FRD v1.111): a state the homeowner can act on says so; no raw status name is ever shown.
  if (['FAILED_RETRYABLE', 'UNAVAILABLE'].includes(status)) return 'Needs a retry';
  if (['FAILED_TERMINAL', 'BLOCKED'].includes(status)) return 'Could not finish';
  if (['RECEIVED', 'ROUTING'].includes(status)) return 'In progress';
  // A cancelled turn means its proposed change was abandoned; it does not
  // invalidate the answers already present in the conversation.
  if (status === 'CANCELLED') return 'No changes';
  if (status === 'EXPIRED') return 'Expired';
  return 'Not available';
}

export function ConversationHistoryNav({ items, pinnedItems = [], view = 'RECENT', onViewChange, onSessionChange, onSessionDelete, onBulkAction, busySessionId = null, activeSessionId, loading, loadingMore, hasMore, issue, openingId, query, scope, selectedHomeAvailable, selectedPropertyId, selectedPropertyLabel, onQueryChange, onScopeChange, onOpen, onNew, onLoadMore, backHref, backLabel, statusSlot, discoverySlot, accountName, accountEmail, loggingOut = false, onLogout }: {
  items: AskRecentSessionSummary[];
  // IW-HIST-003/011 (FRD v1.71): the pinned group (recent view only) and the explicit archived view.
  pinnedItems?: AskRecentSessionSummary[];
  view?: 'RECENT' | 'ARCHIVED';
  onViewChange?: (view: 'RECENT' | 'ARCHIVED') => void;
  // IW-HIST-009..012, IW-HIST-014: the per-conversation session menu. Resolve false to keep the row's editor open.
  onSessionChange?: (session: AskRecentSessionSummary, change: AskSessionChange) => Promise<boolean>;
  onSessionDelete?: (session: AskRecentSessionSummary) => Promise<boolean>;
  onBulkAction?: (sessions: AskRecentSessionSummary[], action: AskSessionBulkAction) => Promise<AskSessionBulkActionResult | null>;
  busySessionId?: string | null;
  activeSessionId: string;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  issue: string | null;
  openingId: string | null;
  query: string;
  scope: 'THIS_HOME' | 'ALL_HOMES';
  selectedHomeAvailable: boolean;
  selectedPropertyId?: string | null;
  selectedPropertyLabel?: string | null;
  onQueryChange: (query: string) => void;
  onScopeChange: (scope: 'THIS_HOME' | 'ALL_HOMES') => void;
  onOpen: (session: AskRecentSessionSummary) => void;
  onNew: () => void;
  onLoadMore: () => void;
  backHref?: string;
  backLabel?: string;
  // IW-CALM-007 (FRD v1.112): the refresh-status dot, shown beside New conversation when the page header is hidden on wide screens.
  statusSlot?: ReactNode;
  // Explore with Cozy: the desktop rail's discovery group, kept visually apart from New conversation, search and history.
  discoverySlot?: ReactNode;
  accountName?: string;
  accountEmail?: string;
  loggingOut?: boolean;
  onLogout?: () => void;
}) {
  // IW-CALM-008 (FRD v1.111): in the calm shell the rail carries no brand block and no explanatory copy.
  const calm = useCalmAnswers();
  const [calendar, setCalendar] = useState({ now: new Date(), locale: 'en-US', timeZone: 'UTC' });
  useEffect(() => {
    const refresh = () => setCalendar({
      now: new Date(),
      locale: navigator.language || 'en-US',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    });
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const archivedView = view === 'ARCHIVED';
  const searching = Boolean(query.trim());
  const visiblePinnedItems = pinnedItems;
  const showPinned = !archivedView && !searching && visiblePinnedItems.length > 0;
  const pinnedIds = new Set(showPinned ? visiblePinnedItems.map((session) => session.sessionId) : []);
  const periodGroups = items.filter((session) => !pinnedIds.has(session.sessionId)).reduce<Array<{ label: string; items: AskRecentSessionSummary[] }>>((groups, session) => {
    const label = askHistoryGroupLabel(session.lastActiveAt, calendar);
    const group = groups.find((candidate) => candidate.label === label);
    if (group) group.items.push(session);
    else groups.push({ label, items: [session] });
    return groups;
  }, []);
  const grouped = [...(showPinned ? [{ label: 'Pinned', items: visiblePinnedItems }] : []), ...periodGroups];
  const loadedSessions = useMemo(() => {
    const byId = new Map<string, AskRecentSessionSummary>();
    for (const session of [...visiblePinnedItems, ...items]) byId.set(session.sessionId, session);
    return [...byId.values()];
  }, [items, visiblePinnedItems]);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmAction, setConfirmAction] = useState<AskSessionBulkAction | null>(null);
  const lastSelectedIndexRef = useRef<number | null>(null);
  const selectedSessions = loadedSessions.filter((session) => selectedIds.has(session.sessionId));
  const selectedPinnedCount = selectedSessions.filter((session) => session.pinned).length;
  const selectedActiveCount = selectedSessions.some((session) => session.sessionId === activeSessionId) ? 1 : 0;
  const terminalStatuses = ['ANSWERED', 'COMPLETED', 'READY_WITH_LIMITATIONS', 'FAILED_TERMINAL', 'BLOCKED', 'CANCELLED', 'EXPIRED'];
  const selectedUnfinishedCount = selectedSessions.filter((session) => !terminalStatuses.includes(session.latestStatus)).length;
  const exitSelection = () => { setSelecting(false); setSelectedIds(new Set()); setConfirmAction(null); lastSelectedIndexRef.current = null; };
  useEffect(() => {
    setSelecting(false); setSelectedIds(new Set()); setConfirmAction(null); lastSelectedIndexRef.current = null;
  }, [view, scope, query]);
  useEffect(() => {
    if (!selecting) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !confirmAction) exitSelection(); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [selecting, confirmAction]);
  const toggleSelection = (session: AskRecentSessionSummary, event?: MouseEvent) => {
    const index = loadedSessions.findIndex((item) => item.sessionId === session.sessionId);
    setSelectedIds((current) => {
      const next = new Set(current);
      if (event?.shiftKey && lastSelectedIndexRef.current !== null && index >= 0) {
        const [start, end] = [lastSelectedIndexRef.current, index].sort((a, b) => a - b);
        for (const item of loadedSessions.slice(start, end + 1)) next.add(item.sessionId);
      } else if (next.has(session.sessionId)) next.delete(session.sessionId);
      else next.add(session.sessionId);
      return next;
    });
    lastSelectedIndexRef.current = index;
  };
  const performBulkAction = async () => {
    if (!confirmAction || !onBulkAction) return;
    const result = await onBulkAction(selectedSessions, confirmAction);
    if (result) exitSelection();
  };
  return (
    <nav className="flex min-h-0 flex-1 flex-col" aria-label="Ask Cozy conversations">
      {/* One scroll region for everything above the account footer: the fixed controls plus the list used to share the viewport,
          and on a short laptop screen the list was crushed to a few pixels (live review, 749px viewport). Now the rail scrolls as a whole. */}
      <div data-history-rail-scroll="" className="min-h-0 flex-1 overflow-y-auto pr-1">
      {!calm && <div className="mb-4 flex items-center gap-2 px-1">
        <span className="grid h-8 w-8 place-items-center rounded-xl bg-teal-700 text-white"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
        <div><p className="text-sm font-semibold text-slate-950">Ask Cozy</p><p className="text-[11px] text-slate-700">Your home assistant</p></div>
      </div>}
      <div className="flex items-center gap-1">
        <button type="button" aria-label="New Ask Cozy session" onClick={onNew} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold text-slate-800 transition hover:bg-white hover:shadow-sm">
          <Plus className="h-4 w-4" aria-hidden="true" />New conversation
        </button>
        {calm && statusSlot && <div className="shrink-0 pr-2">{statusSlot}</div>}
        {onBulkAction && loadedSessions.length > 0 && <button type="button" onClick={() => selecting ? exitSelection() : setSelecting(true)} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-white">{selecting ? 'Cancel' : 'Select'}</button>}
      </div>
      {discoverySlot}
      <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="Conversation home scope">
        <button type="button" aria-pressed={scope === 'THIS_HOME'} disabled={!selectedHomeAvailable} onClick={() => onScopeChange('THIS_HOME')} className={cn('min-h-9 rounded-lg px-2 text-xs font-semibold disabled:opacity-50', scope === 'THIS_HOME' ? 'bg-white text-teal-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}>This home</button>
        <button type="button" aria-pressed={scope === 'ALL_HOMES'} onClick={() => onScopeChange('ALL_HOMES')} className={cn('min-h-9 rounded-lg px-2 text-xs font-semibold', scope === 'ALL_HOMES' ? 'bg-white text-teal-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}>All homes</button>
      </div>
      {archivedView ? (
        <div className="mt-4 flex items-center justify-between gap-2 rounded-xl bg-slate-100 px-3 py-2">
          <p className="text-xs font-semibold text-slate-700">Archived conversations</p>
          <button type="button" onClick={() => onViewChange?.('RECENT')} className="min-h-8 rounded-lg px-2 text-xs font-semibold text-teal-800 hover:bg-white">Back to recent</button>
        </div>
      ) : <label className="relative mt-4 block">
        <span className="sr-only">Search conversation titles and questions for {scope === 'ALL_HOMES' ? 'all homes' : 'this home'}</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input value={query} onChange={(event) => onQueryChange(event.target.value)} maxLength={120} placeholder="Search conversations" className="min-h-10 w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-100" />
      </label>}
      <div className="mt-4">
        {selecting && <div className="mb-3 flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-2 text-xs"><button type="button" onClick={() => setSelectedIds(new Set(loadedSessions.filter((session) => !session.pinned).map((session) => session.sessionId)))} className="min-h-8 rounded-lg px-2 font-semibold text-teal-800 hover:bg-white">Select all loaded unpinned</button><button type="button" onClick={() => setSelectedIds(new Set(loadedSessions.map((session) => session.sessionId)))} className="min-h-8 rounded-lg px-2 font-semibold text-slate-700 hover:bg-white">Select all loaded</button><button type="button" onClick={() => setSelectedIds(new Set())} className="min-h-8 rounded-lg px-2 font-semibold text-slate-600 hover:bg-white">Deselect all</button></div>}
        {issue && <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status">{issue}</p>}
        {loading && <p className="px-2 py-3 text-xs text-slate-600" role="status">{archivedView ? 'Loading archived conversations…' : query.trim() ? 'Searching conversations…' : 'Loading recent conversations…'}</p>}
        {grouped.length === 0 && !loading ? (
          // IW-CALM-008: with no history, no search and no error there is nothing to say, so the calm rail shows nothing.
          calm && !archivedView && !query.trim() && !issue ? null : <p className="rounded-xl bg-slate-50 px-3 py-4 text-sm text-slate-500">{archivedView ? issue ? 'Archived conversations are unavailable right now.' : 'No archived conversations.' : query.trim() ? issue ? 'Search results are unavailable right now.' : 'No conversations match this search.' : issue ? 'No conversations are available to show right now.' : 'Your recent conversations will appear here.'}</p>
        ) : grouped.map((group) => (
          <section key={group.label} className="mb-5" aria-labelledby={`ask-history-${group.label.replace(/\s+/g, '-').toLowerCase()}`}>
            <h3 id={`ask-history-${group.label.replace(/\s+/g, '-').toLowerCase()}`} className="px-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-700">{group.label}</h3>
            <ul className="mt-1 space-y-1">
              {group.items.map((session) => (
                <li key={session.sessionId}>
                  <ConversationSessionRow
                    session={session}
                    propertyDisplayLabel={session.property.id === selectedPropertyId && selectedPropertyLabel ? selectedPropertyLabel.split(',')[0].trim() : null}
                    active={session.sessionId === activeSessionId}
                    status={openingId === session.sessionId ? 'Opening…' : recentSessionStatus(session.latestStatus)}
                    disabled={Boolean(openingId)}
                    busy={busySessionId === session.sessionId}
                    archivedView={archivedView}
                    selecting={selecting}
                    selected={selectedIds.has(session.sessionId)}
                    onToggleSelect={(event) => toggleSelection(session, event)}
                    onOpen={() => onOpen(session)}
                    onChange={onSessionChange ? (change) => onSessionChange(session, change) : undefined}
                    onDelete={onSessionDelete ? () => onSessionDelete(session) : undefined}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {hasMore && <button type="button" onClick={onLoadMore} disabled={loading || loadingMore} className="mt-3 min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-teal-800 hover:border-teal-300 disabled:opacity-60">{loadingMore ? 'Loading older conversations…' : 'Load older conversations'}</button>}
        {onViewChange && !archivedView && !searching && <button type="button" onClick={() => onViewChange('ARCHIVED')} className="mt-3 flex min-h-9 w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-500 hover:bg-white hover:text-slate-800"><Archive className="h-3.5 w-3.5" aria-hidden="true" />Archived conversations</button>}
      </div>
      </div>
      {selecting && <div className="sticky bottom-0 z-10 border-t border-slate-200 bg-white p-2 shadow-[0_-8px_20px_rgba(15,23,42,0.08)]"><p className="mb-2 text-xs font-semibold text-slate-700" aria-live="polite">{selectedSessions.length} selected</p><div className="flex gap-2">{!archivedView && <button type="button" disabled={!selectedSessions.length || Boolean(busySessionId)} onClick={() => setConfirmAction('ARCHIVE')} className="min-h-9 flex-1 rounded-lg border border-slate-300 px-2 text-xs font-semibold text-slate-700 disabled:opacity-50">Archive</button>}<button type="button" disabled={!selectedSessions.length || Boolean(busySessionId)} onClick={() => setConfirmAction('DELETE')} className="min-h-9 flex-1 rounded-lg bg-red-700 px-2 text-xs font-semibold text-white disabled:opacity-50">Delete</button></div></div>}
      <div className="border-t border-slate-200 pt-3">
        {backHref && <Link href={backHref} className="flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-white hover:text-slate-950"><ArrowLeft className="h-4 w-4" />{backLabel || 'Back to Home'}</Link>}
        {!calm && <p className="mt-2 px-3 text-[11px] leading-4 text-slate-600">{scope === 'ALL_HOMES' ? 'Conversations across homes you can access.' : 'Recent conversations for the selected home.'} ContractToCozy navigation remains available above.</p>}
        {(accountName || accountEmail || onLogout) && <div className="mt-2 border-t border-slate-200 pt-3" aria-label="Account">
          <div className="flex items-center gap-2 px-3 py-1.5">
            <UserRound className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
            <div className="min-w-0"><p className="truncate text-xs font-semibold text-slate-800">{accountName || 'Signed in'}</p>{accountEmail && <p className="truncate text-[11px] text-slate-600">{accountEmail}</p>}</div>
          </div>
          {onLogout && <button type="button" disabled={loggingOut} onClick={onLogout} className="mt-1 flex min-h-10 w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-red-50 hover:text-red-700 disabled:opacity-60"><LogOut className="h-4 w-4" aria-hidden="true" />{loggingOut ? 'Logging out…' : 'Log out'}</button>}
        </div>}
      </div>
      <Dialog open={Boolean(confirmAction)} onOpenChange={(open) => { if (!open) setConfirmAction(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{confirmAction === 'DELETE' ? `Delete ${selectedSessions.length} ${selectedSessions.length === 1 ? 'conversation' : 'conversations'}?` : `Archive ${selectedSessions.length} ${selectedSessions.length === 1 ? 'conversation' : 'conversations'}?`}</DialogTitle><DialogDescription>{scope === 'ALL_HOMES' ? 'This selection may include conversations from multiple homes.' : 'This selection is for the currently selected home.'}</DialogDescription></DialogHeader>
          <div className="space-y-2 text-sm text-slate-700">{selectedPinnedCount > 0 && <p>{selectedPinnedCount} pinned {selectedPinnedCount === 1 ? 'conversation is' : 'conversations are'} included.{confirmAction === 'ARCHIVE' ? ' Archiving will unpin them.' : ''}</p>}{selectedActiveCount > 0 && <p>The open conversation is included. Deleting it will start a new conversation.</p>}{selectedUnfinishedCount > 0 && <p>{selectedUnfinishedCount} {selectedUnfinishedCount === 1 ? 'conversation has' : 'conversations have'} unfinished or pending work.</p>}{confirmAction === 'DELETE' && <p>Home records, tasks, documents, and decisions created through Ask will remain unchanged.</p>}</div>
          <DialogFooter><button type="button" onClick={() => setConfirmAction(null)} className="min-h-10 rounded-lg px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100">Cancel</button><button type="button" disabled={Boolean(busySessionId)} onClick={() => void performBulkAction()} className={cn('min-h-10 rounded-lg px-3 text-sm font-semibold text-white disabled:opacity-50', confirmAction === 'DELETE' ? 'bg-red-700' : 'bg-teal-700')}>{busySessionId ? 'Working…' : confirmAction === 'DELETE' ? 'Delete conversations' : 'Archive conversations'}</button></DialogFooter>
        </DialogContent>
      </Dialog>
    </nav>
  );
}
