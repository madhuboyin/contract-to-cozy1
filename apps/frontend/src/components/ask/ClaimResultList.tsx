'use client';

import { type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { ChevronRight, ExternalLink, Loader2, X } from 'lucide-react';
import type { AskItemActionInteractionType, AskPresentationBlock } from '@/features/ask/types';
import { ResultViewContext } from '@/features/ask/useResultView';
import { getClaim } from '@/app/(dashboard)/dashboard/properties/[id]/claims/claimsApi';
import type { ClaimDTO, ClaimStatus } from '@/types/claims.types';
import { cn } from '@/lib/utils';
import { useCalmAnswer } from './blocks/calmContext';
import { ActionLink } from './blocks/context';
import { formatStatusLabel } from '@/features/ask/statusLabel';

type Block = Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>;
type Item = Block['sections'][number]['items'][number];
type ItemAction = NonNullable<Item['actions']>[number];
type OnAction = (entityType: string | null | undefined, entityId: string, message: string, operationId: string, interactionType: AskItemActionInteractionType) => void;

// The canonical claim lifecycle (backend claims.transitions.ts ALLOWED_TRANSITIONS), used only to choose which of the
// declared actions to show for the LIVE status. The server re-checks the transition before proposing and again on
// confirm, so a stale copy here can hide a button but never allow an illegal change.
const NEXT_STATUSES: Record<ClaimStatus, ClaimStatus[]> = {
  DRAFT: ['IN_PROGRESS', 'SUBMITTED', 'CLOSED'],
  IN_PROGRESS: ['SUBMITTED', 'UNDER_REVIEW', 'CLOSED'],
  SUBMITTED: ['UNDER_REVIEW', 'APPROVED', 'DENIED', 'CLOSED'],
  UNDER_REVIEW: ['APPROVED', 'DENIED', 'CLOSED'],
  APPROVED: ['CLOSED'],
  DENIED: ['CLOSED'],
  CLOSED: [],
};
const ACTION_STATUS: Record<string, ClaimStatus> = {
  'claim-start': 'IN_PROGRESS',
  'claim-submit': 'SUBMITTED',
  'claim-under-review': 'UNDER_REVIEW',
  'claim-approve': 'APPROVED',
  'claim-deny': 'DENIED',
  'claim-close': 'CLOSED',
};

export function claimActionsForLiveStatus(actions: ItemAction[], status: ClaimStatus): ItemAction[] {
  const next = NEXT_STATUSES[status] ?? [];
  return actions.filter((action) => ACTION_STATUS[action.id] !== undefined && next.includes(ACTION_STATUS[action.id]));
}

function errorStatus(error: unknown): number | null {
  return error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number'
    ? (error as { status: number }).status
    : null;
}

// The claims GET answers a missing claim with 404 { message: 'Claim not found' }, while propertyAuthMiddleware's
// access denial is also a 404 (with a different message), so the body decides which one it is.
function isClaimNotFound(error: unknown): boolean {
  const payload = error && typeof error === 'object' ? (error as { payload?: unknown }).payload : null;
  const message = payload && typeof payload === 'object' ? (payload as { message?: unknown }).message : null;
  return typeof message === 'string' && /claim not found/i.test(message);
}

const label = (value: string | null | undefined) => formatStatusLabel(value, 'Not recorded');
const formatDate = (value: string | null | undefined) => {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleDateString();
};
const formatMoney = (value: string | null | undefined) => {
  if (value == null || value === '') return 'Not recorded';
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toLocaleString(undefined, { style: 'currency', currency: 'USD' }) : 'Not recorded';
};

// Claims capability-card slice (FRD v1.42). Reads the same canonical GET /claims/:claimId the traditional claim page
// uses. Status changes are the declared CLAIM_TRANSITION actions; everything else the claim page edits (checklist,
// documents, timeline notes, claim fields) stays on the Claims page, which this detail links to.
function ClaimDetail({ claimId, expectedPropertyId, fallbackItem, disabled, onAction, onAccessLost, onClose, link }: {
  claimId: string;
  expectedPropertyId?: string;
  fallbackItem: Item;
  disabled?: boolean;
  onAction?: OnAction;
  onAccessLost: () => void;
  onClose: () => void;
  link: (href: string, label: ReactNode) => ReactNode;
}) {
  const [claim, setClaim] = useState<ClaimDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'NOT_FOUND' | 'REVALIDATION_FAILED' | null>(null);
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
    setClaim(null);
    getClaim(expectedPropertyId, claimId)
      .then((fetched) => { if (active) setClaim(fetched); })
      .catch((caught) => {
        if (!active) return;
        const status = errorStatus(caught);
        if (status === 404 && isClaimNotFound(caught)) { setError('NOT_FOUND'); return; }
        if (status === 401 || status === 403 || status === 404) { callbacksRef.current.onAccessLost(); return; }
        setError('REVALIDATION_FAILED');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [expectedPropertyId, claimId]);

  useEffect(() => {
    if (!loading) headingRef.current?.focus();
  }, [loading]);

  const actions = claim && onAction ? claimActionsForLiveStatus(fallbackItem.actions ?? [], claim.status) : [];
  const checklist = claim?.checklistItems ?? [];
  const recentEvents = [...(claim?.timelineEvents ?? [])].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, 3);

  return (
    <aside className="border-t border-teal-100 bg-teal-50/40 p-4" aria-labelledby={`claim-detail-${claimId}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-teal-700">Claim detail</p>
          <h4 ref={headingRef} tabIndex={-1} id={`claim-detail-${claimId}`} className="mt-1 text-lg font-semibold text-slate-950 outline-none">{claim?.title ?? fallbackItem.title}</h4>
        </div>
        <button type="button" onClick={onClose} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-white" aria-label={`Close claim detail for ${fallbackItem.title}`}><X className="h-4 w-4" /></button>
      </div>
      {loading && <p className="mt-4 flex items-center gap-2 text-sm text-slate-600" role="status"><Loader2 className="h-4 w-4 animate-spin" />Loading the current claim…</p>}
      {error && <div className="mt-4 rounded-xl border border-amber-200 bg-white p-3" role="alert">
        <p className="text-sm font-semibold text-amber-900">{error === 'NOT_FOUND' ? 'Claim no longer exists' : 'Could not verify the current claim'}</p>
        <p className="mt-1 text-sm text-slate-700">{error === 'NOT_FOUND' ? 'This claim was removed after the Ask result was created.' : 'The current claim record could not be loaded.'}</p>
        <p className="mt-2 text-xs text-slate-500">The conversation remains available. Refresh this Ask result to reconcile with Claims.</p>
      </div>}
      {claim && <>
        {claim.description && <p className="mt-3 text-sm leading-6 text-slate-700">{claim.description}</p>}
        <dl className="mt-4 grid gap-x-5 gap-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-xs text-slate-500">Status</dt><dd className="mt-0.5 font-medium text-slate-900">{label(claim.status)}</dd></div>
          <div><dt className="text-xs text-slate-500">Type</dt><dd className="mt-0.5 font-medium text-slate-900">{label(claim.type)}</dd></div>
          <div><dt className="text-xs text-slate-500">Provider</dt><dd className="mt-0.5 font-medium text-slate-900">{claim.providerName || 'Not recorded'}</dd></div>
          <div><dt className="text-xs text-slate-500">Claim number</dt><dd className="mt-0.5 font-medium text-slate-900">{claim.claimNumber || 'Not recorded'}</dd></div>
          <div><dt className="text-xs text-slate-500">Incident date</dt><dd className="mt-0.5 font-medium text-slate-900">{formatDate(claim.incidentAt)}</dd></div>
          <div><dt className="text-xs text-slate-500">Submitted</dt><dd className="mt-0.5 font-medium text-slate-900">{formatDate(claim.submittedAt)}</dd></div>
          <div><dt className="text-xs text-slate-500">Estimated loss</dt><dd className="mt-0.5 font-medium text-slate-900">{formatMoney(claim.estimatedLossAmount)}</dd></div>
          <div><dt className="text-xs text-slate-500">Deductible</dt><dd className="mt-0.5 font-medium text-slate-900">{formatMoney(claim.deductibleAmount)}</dd></div>
          <div><dt className="text-xs text-slate-500">Settlement</dt><dd className="mt-0.5 font-medium text-slate-900">{formatMoney(claim.settlementAmount)}</dd></div>
          {claim.nextFollowUpAt && <div><dt className="text-xs text-slate-500">Next follow-up</dt><dd className="mt-0.5 font-medium text-slate-900">{formatDate(claim.nextFollowUpAt)}</dd></div>}
        </dl>
        {checklist.length > 0 && (
          <p className="mt-3 text-sm text-slate-700">
            Checklist: {checklist.filter((item) => item.status === 'DONE').length} of {checklist.length} done{typeof claim.checklistCompletionPct === 'number' ? ` (${Math.round(claim.checklistCompletionPct)}%)` : ''}.
          </p>
        )}
        {recentEvents.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Recent activity</p>
            <ul className="mt-2 space-y-1.5">
              {recentEvents.map((event) => <li key={event.id} className="text-sm text-slate-700">{formatDate(event.occurredAt)} · {event.title || label(event.type)}</li>)}
            </ul>
          </div>
        )}
        {claim.status === 'CLOSED' && <p className="mt-4 text-sm text-slate-600">This claim is closed. Closed claims cannot change status.</p>}
        {actions.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{actions.map((action) => <button key={action.id} type="button" disabled={disabled} data-claim-action={action.id}
          className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 disabled:opacity-50"
          onClick={() => onAction?.(fallbackItem.entityType, fallbackItem.id, action.message, action.operationId, action.interactionType)}>{action.label}</button>)}</div>}
        <p className="mt-3 text-xs text-slate-500">
          Checklist items, documents, notes and claim details are edited on the claim page.{' '}
          {fallbackItem.href && link(fallbackItem.href, <>Open this claim<ExternalLink className="ml-1 inline h-3.5 w-3.5" aria-hidden="true" /></>)}
        </p>
      </>}
    </aside>
  );
}

function IncidentDetail({ item, disabled, onAction, onClose }: {
  item: Item;
  disabled?: boolean;
  onAction?: OnAction;
  onClose: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { headingRef.current?.focus(); }, []);
  return (
    <aside className="border-t border-amber-100 bg-amber-50/40 p-4" aria-labelledby={`incident-detail-${item.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-amber-800">Incident detail</p>
          <h4 ref={headingRef} tabIndex={-1} id={`incident-detail-${item.id}`} className="mt-1 text-lg font-semibold text-slate-950 outline-none">{item.title}</h4>
        </div>
        <button type="button" onClick={onClose} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-white" aria-label={`Close incident detail for ${item.title}`}><X className="h-4 w-4" /></button>
      </div>
      {item.description && <p className="mt-3 text-sm leading-6 text-slate-700">{item.description}</p>}
      <dl className="mt-4 grid gap-x-5 gap-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-slate-500">Status</dt><dd className="mt-0.5 font-medium text-slate-900">{label(item.status)}</dd></div>
        {item.meta.filter((value) => label(value) !== label(item.status)).map((value, index) => <div key={`${value}-${index}`}><dt className="text-xs text-slate-500">Recorded detail</dt><dd className="mt-0.5 font-medium text-slate-900">{label(value)}</dd></div>)}
      </dl>
      {item.actions && item.actions.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{item.actions.map((action) => <button key={action.id} type="button" disabled={disabled}
        className="min-h-10 rounded-xl bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        onClick={() => onAction?.(item.entityType, item.id, action.message, action.operationId, action.interactionType)}>{action.label}</button>)}</div>}
      <p className="mt-3 text-xs text-slate-500">This is the recorded incident summary. Ask does not provide live emergency troubleshooting.</p>
    </aside>
  );
}

// Claims capability-card slice (FRD v1.42): renders INCIDENT_CLAIM_STATUS's incident-claim-list. Claim rows open the
// canonical claim inline; emergency-follow-up incident rows open their recorded summary and governed next step inline.
export function ClaimResultList({ block, propertyId, disabled, onAction, onFilter, onAccessLost, link }: {
  block: Block;
  propertyId?: string;
  disabled?: boolean;
  onAction?: OnAction;
  /** A declared filter chip (C-2) sends its own message through the source execution. */
  onFilter?: (message: string) => void;
  onAccessLost: () => void;
  link: (href: string, label: ReactNode) => ReactNode;
}) {
  const controls = useContext(ResultViewContext);
  // Claims C-1 (FRD v1.127): in an adopted calm answer the summary carries no actions, so the record pages ride here as quiet text links.
  // The answer has no filled step: filing a claim and changing a status stay behind their own confirmation flows. Outside the calm answer
  // the summary shows the same links, so this row is not drawn.
  const calm = useCalmAnswer();
  const [localDetailId, setLocalDetailId] = useState<string | null>(null);
  const detailId = controls ? controls.detailIdFor(block.id) : localDetailId;
  const detailItem = block.sections.flatMap((section) => section.items).find((item) => item.id === detailId && (item.entityType === 'CLAIM' || item.entityType === 'INCIDENT'));
  const openDetail = (item: Item) => {
    if (controls) controls.openDetail(block.id, item.id);
    else setLocalDetailId(item.id);
  };
  const closeDetail = () => {
    const closingId = detailId;
    if (controls) controls.closeDetail();
    else setLocalDetailId(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-claim-detail-trigger="${CSS.escape(closingId ?? '')}"]`)?.focus());
  };

  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
    <div className="border-b border-slate-100 p-4">
      <h3 className="font-semibold text-slate-950">{block.title}</h3>
      {block.description && <p className="mt-1 text-xs text-slate-500">{block.description}</p>}
      {calm && block.actions.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{block.actions.map((action) => <ActionLink key={action.id} action={action} />)}</div>}
      {/* Question-derived filters restate the question, so they are folded behind one quiet control that names what is applied (owner review 2026-11-21). */}
      {block.filters.length > 0 && <details className="mt-2" data-claim-refine="">
        <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-800">{(() => {
          const applied = block.filters.filter((filter) => filter.active && filter.id !== 'scope-both' && filter.id !== 'state-all').map((filter) => filter.label);
          return applied.length > 0 ? `Showing ${applied.join(' · ')} · Refine` : 'Refine';
        })()}</summary>
        {(calm
        // C-2: the two filter dimensions (scope, state) and the way back are separate quiet groups, so it is clear which chip replaces which.
        ? <div className="mt-2 space-y-1" data-claim-filters="">
          {([['scope-', 'Claim scope filters'], ['state-', 'Claim status filters'], ['clear-', 'Clear claim filters']] as const).map(([prefix, groupLabel]) => {
            const group = block.filters.filter((filter) => filter.id.startsWith(prefix));
            return group.length > 0 ? <div key={prefix} className="flex flex-wrap gap-0.5" role="group" aria-label={groupLabel}>{group.map((filter) => <button key={filter.id} type="button" disabled={disabled || filter.active} aria-pressed={prefix === 'clear-' ? undefined : filter.active}
              onClick={() => onFilter?.(filter.message)} className={cn('min-h-8 rounded-md px-2.5 py-1 text-sm disabled:opacity-100', filter.active ? 'bg-slate-100 font-semibold text-slate-900' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900', prefix === 'clear-' && 'underline underline-offset-2')}>{filter.label}</button>)}</div> : null;
          })}
        </div>
        : <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Claim filters">
          {block.filters.map((filter) => <button key={filter.id} type="button" aria-pressed={filter.active} disabled={disabled}
            onClick={() => onFilter?.(filter.message)} className={cn('min-h-10 rounded-full border px-3 py-1 text-xs font-semibold', filter.active ? 'bg-teal-700 text-white' : 'bg-white text-slate-700')}>{filter.label}</button>)}
        </div>)}
      </details>}
    </div>
    {block.sections.length === 0 && <p className="border-b border-slate-100 p-4 text-sm text-slate-500">Nothing matches these filters.</p>}
    {block.sections.map((section) => <div key={section.id} className="border-b border-slate-100 p-4">
      <h4 className="font-semibold">{section.title} · {section.count}</h4>
      {section.items.length === 0 && <p className="mt-2 text-sm text-slate-500">Nothing in this group.</p>}
      <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
        {section.items.map((item) => <li key={item.id} className={cn('flex h-full flex-col justify-between rounded-2xl border p-4 transition-all', detailId === item.id ? 'border-emerald-700 bg-emerald-50/40' : 'border-stone-200/85 bg-white shadow-[0_2px_8px_rgba(15,36,29,0.03)] hover:-translate-y-0.5 hover:border-stone-300 hover:shadow-[0_10px_24px_-12px_rgba(15,36,29,0.12)]')}>
          <div>
            <div className="flex items-start justify-between gap-2.5">
              {item.entityType === 'CLAIM' || item.entityType === 'INCIDENT'
                ? <button type="button" aria-label={item.title} data-claim-detail-trigger={item.id} data-ask-detail-trigger={item.id} data-ask-detail-block={block.id} aria-expanded={detailId === item.id} aria-controls={`${item.entityType === 'CLAIM' ? 'claim' : 'incident'}-detail-${item.id}`} onClick={() => openDetail(item)} className="group flex min-w-0 flex-1 items-center justify-between gap-2 text-left text-sm font-semibold tracking-[-0.01em] text-[#0F241D] hover:text-teal-800"><span className="truncate group-hover:underline">{item.title}</span><ChevronRight className={cn('h-4 w-4 shrink-0 text-stone-300 transition-transform group-hover:text-teal-700', detailId === item.id && 'rotate-90 text-teal-700')} aria-hidden="true" /></button>
                : item.href ? <span className="inline-flex items-center text-sm font-semibold text-[#0F241D]">{link(item.href, item.title)}</span> : <span className="text-sm font-semibold text-[#0F241D]">{item.title}</span>}
              {item.status && <span className="shrink-0 rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] font-semibold text-stone-700">{formatStatusLabel(item.status)}</span>}
            </div>
            {item.description && <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-stone-600">{item.description}</p>}
          </div>
          {item.meta.filter((value) => label(value) !== label(item.status)).length > 0 && <p className="mt-3 border-t border-stone-100 pt-2.5 text-xs text-stone-500">{item.meta.filter((value) => label(value) !== label(item.status)).map(label).join(' · ')}</p>}
        </li>)}
      </ul>
      {section.count > section.items.length && <p className="mt-3 text-sm text-slate-500">+{section.count - section.items.length} more are available on the full page.</p>}
    </div>)}
    {detailId && detailItem?.entityType === 'CLAIM' && <ClaimDetail key={detailId} claimId={detailId} expectedPropertyId={propertyId} fallbackItem={detailItem} disabled={disabled} onAction={onAction} onAccessLost={onAccessLost} onClose={closeDetail} link={link} />}
    {detailId && detailItem?.entityType === 'INCIDENT' && <IncidentDetail key={detailId} item={detailItem} disabled={disabled} onAction={onAction} onClose={closeDetail} />}
  </section>;
}
