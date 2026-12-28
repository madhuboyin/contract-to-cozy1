'use client';

import { sectionHasNextPage } from '@/features/ask/collectionStatus';
import { useCalmAnswer, useCalmChrome } from './blocks/calmContext';
import { ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { ArrowUpDown, CheckCircle2, ChevronRight, Droplets, ExternalLink, Flame, Home, Loader2, Package, ShieldAlert, X, Zap } from 'lucide-react';
import { collectActionEffects, splitActionEffect } from '@/features/ask/actionLabel';
import type { AskItemActionInteractionType, AskPresentationBlock } from '@/features/ask/types';
import { ResultViewContext } from '@/features/ask/useResultView';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { CorrectionActions } from './CorrectionActions';
import { AttachEvidenceControl, EVIDENCE_ATTACH_MESSAGES } from './AttachEvidenceControl';
import type { InventoryItem } from '@/types';
import { ActionLink } from './blocks/context';

type Block = Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>;
export type InventoryAskItem = Block['sections'][number]['items'][number];
type Item = InventoryAskItem;
const COMPLETE_MISSING_DETAILS_ACTION_ID = 'complete-missing-details';
const REVIEW_COVERAGE_ACTION_ID = 'review-coverage-information';
// Governed row actions chosen by the server's action-enrichment registry. At most this many rows per result block show the action inline, counted
// in rendered order over rows that carry it; every other row keeps it in its inline detail (Actionable Result Enrichment FRD FR-ACT-4).
const ENRICHMENT_ROW_ACTION_IDS: ReadonlySet<string> = new Set(['record-warranty-item', 'review-replacement-item', 'complete-missing-details-item', 'complete-replacement-guidance-details', 'update-coverage-status-item']);
const ENRICHMENT_INLINE_ROW_LIMIT = 5;

function inventoryCategoryVisual(item: Item): { Icon: typeof Package; badge: string } {
  const text = `${item.title} ${item.meta.join(' ')}`.toLowerCase();
  if (/\b(?:hvac|furnace|heat pump|boiler|air conditioner|a\/c|thermostat)\b/.test(text)) return { Icon: Flame, badge: 'bg-amber-50 text-amber-700 ring-amber-200/60' };
  if (/\b(?:plumb|water heater|sump|pipe|faucet|drain|disposal)\b/.test(text)) return { Icon: Droplets, badge: 'bg-sky-50 text-sky-700 ring-sky-200/60' };
  if (/\b(?:electri|breaker|panel|generator|solar)\b/.test(text)) return { Icon: Zap, badge: 'bg-yellow-50 text-yellow-700 ring-yellow-200/60' };
  if (/\b(?:safety|smoke|carbon monoxide|detector|alarm|security)\b/.test(text)) return { Icon: ShieldAlert, badge: 'bg-rose-50 text-rose-700 ring-rose-200/60' };
  if (/\b(?:roof|siding|gutter|window|door|exterior|structural)\b/.test(text)) return { Icon: Home, badge: 'bg-stone-100 text-stone-700 ring-stone-200/70' };
  return { Icon: Package, badge: 'bg-emerald-50/80 text-emerald-800 ring-emerald-200/60' };
}

function normalizeDisplayToken(token: string): string {
  return token.replace(/\b([A-Z]{4,})\b/g, (word) => (
    word === 'HVAC' ? word : word.charAt(0) + word.slice(1).toLowerCase()
  ));
}

function errorStatus(error: unknown): number | null {
  return error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number'
    ? (error as { status: number }).status
    : null;
}

// The propertyAuthMiddleware access-denial 404 ("Property not found or
// access denied.") and the item-not-found 404 (the service's own APIError,
// ITEM_NOT_FOUND) share the same HTTP status here, unlike Maintenance's
// clean 401/403 access-loss split -- must distinguish by the response
// body's error code, not status alone.
function errorCode(error: unknown): string | null {
  const payload = error && typeof error === 'object' ? (error as { payload?: unknown }).payload : null;
  const code = payload && typeof payload === 'object' ? (payload as { error?: { code?: unknown } }).error?.code : null;
  return typeof code === 'string' ? code : null;
}

export type InventoryItemActionHandler = (entityType: string | null | undefined, entityId: string, message: string, operationId: string, interactionType: AskItemActionInteractionType, documentId?: string) => void;

function formatDate(value: string | null | undefined): string {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  const isUtcDateOnly = /^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.000)?Z)?$/.test(value.trim());
  return isUtcDateOnly ? date.toLocaleDateString(undefined, { timeZone: 'UTC' }) : date.toLocaleDateString();
}

function formatCents(cents: number | null | undefined, currency: string): string {
  return cents == null
    ? 'Not recorded'
    : new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 0 }).format(cents / 100);
}

const FIELD_LABELS: Record<string, string> = {
  HVAC: 'HVAC',
  ROOF_EXTERIOR: 'Roof & exterior',
  SMART_HOME: 'Smart home',
};

function fieldLabel(value: string | null | undefined): string {
  if (!value) return 'Not recorded';
  return FIELD_LABELS[value] ?? value.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (letter) => letter.toUpperCase());
}

const WARRANTY_STATES = new Set(['NO_LINK_RECORDED', 'EXPLICIT_NO_COVERAGE', 'UNKNOWN', 'CONFLICTED_LINKS', 'PROPERTY_PLAN_LINKED', 'ITEM_WARRANTY_LINKED', 'BOTH_CONSISTENT']);

function compactStatus(value: string | null | undefined, warrantyResult: boolean): string {
  if (!value) return 'Not recorded';
  if (!warrantyResult) return fieldLabel(value);
  if (value === 'NO_LINK_RECORDED') return 'Not recorded';
  if (value === 'EXPLICIT_NO_COVERAGE') return 'No coverage recorded';
  if (value === 'UNKNOWN') return 'Unknown';
  if (value === 'CONFLICTED_LINKS') return 'Conflicting records';
  return 'Recorded';
}

function usefulMeta(item: Item, sharedScope: string | null): string[] {
  return item.meta
    .filter((value, index) => {
      if (!value || /^not recorded$/i.test(value)) return false;
      return !(index === 0 && sharedScope && value.trim().toLowerCase() === sharedScope);
    })
    .map((value, index) => (index === 0 && /^[a-z]/.test(value) ? `${value[0].toUpperCase()}${value.slice(1)}` : value));
}

type InventoryRowMeaning = {
  context: string[];
  recorded: string[];
  missing: string[];
  coverageUnconfirmed: boolean;
  lifecycleWarning: string | null;
  verified: boolean;
};

/** Turn the server's compact record facts into homeowner language. The raw facts remain available to assistive
 * technology through the individual labels, but are never presented as an undifferentiated metadata sentence. */
const CATEGORY_TOKEN_PATTERN = /^(?:Appliance|Appliances|HVAC|Electrical|Plumbing|Furniture|Safety|Roof(?: & exterior)?|Smart home|Electronics|Other)$/i;

function inventoryRowMeaning(item: Item, sharedScope: string | null): InventoryRowMeaning {
  const meta = usefulMeta(item, sharedScope);
  const context: string[] = [];
  const recorded: string[] = [];
  const missing: string[] = [];
  let coverageUnconfirmed = false;
  let lifecycleWarning: string | null = null;
  let verified = false;

  const describedMissing = item.description?.match(/^missing:\s*(.+)$/i)?.[1]
    ?.split(',')
    .map((value) => value.trim())
    .filter(Boolean) ?? [];

  for (const token of meta) {
    if (/^verified record$/i.test(token)) {
      verified = true;
    } else if (/^no warranty linked$|^coverage not confirmed$/i.test(token)) {
      coverageUnconfirmed = true;
      missing.push('Warranty or coverage');
    } else if (/^0 documents$/i.test(token)) {
      missing.push('Receipt or manual');
    } else if (/^brand\/model not recorded$/i.test(token)) {
      missing.push('Brand and model');
    } else if (/^purchase date not recorded$/i.test(token)) {
      missing.push('Purchase date');
    } else if (/^serial number not recorded$/i.test(token)) {
      missing.push('Serial number');
    } else if (/^expected lifecycle date\s+/i.test(token)) {
      const value = token.replace(/^expected lifecycle date\s+/i, '');
      const date = new Date(value);
      lifecycleWarning = !Number.isNaN(date.getTime()) && date.getTime() < Date.now()
        ? `Past expected life (${value})`
        : `Expected replacement around ${value}`;
    } else if (/^\d+ documents?$/i.test(token)) {
      const count = Number(token.match(/^\d+/)?.[0] ?? 0);
      recorded.push(`${count} document${count === 1 ? '' : 's'}`);
    } else if (/^warranty linked$/i.test(token)) {
      recorded.push('Warranty linked');
    } else if (/^(?:purchased|installed)\s+/i.test(token)) {
      recorded.push(token);
    } else if (CATEGORY_TOKEN_PATTERN.test(token)) {
      context.push(token);
    } else if (context.length === 0) {
      context.push(`In ${token}`);
    } else {
      recorded.push(token);
    }
  }

  for (const value of describedMissing) {
    if (/^brand or manufacturer$/i.test(value)) missing.push('Brand or manufacturer');
    else if (/^model$/i.test(value)) missing.push('Model');
    else if (/^serial number$/i.test(value)) missing.push('Serial number');
    else if (/^purchase date$/i.test(value)) missing.push('Purchase date');
    else if (/^documents?$/i.test(value)) missing.push('Receipt or manual');
    else if (/^coverage evidence$/i.test(value)) missing.push('Warranty or coverage');
    else missing.push(value);
  }

  const missingOrder = ['Brand or manufacturer', 'Brand and model', 'Model', 'Serial number', 'Purchase date', 'Warranty or coverage', 'Warranty or coverage information', 'Receipt or manual', 'Receipt, manual, or supporting document'];
  // The producer's structured list names brand and model separately; the compact
  // "Brand/model not recorded" token would repeat them as a third entry.
  if (missing.includes('Brand or manufacturer') || missing.includes('Model')) {
    for (let index = missing.length - 1; index >= 0; index -= 1) if (missing[index] === 'Brand and model') missing.splice(index, 1);
  }
  const uniqueMissing = [...new Set(missing)].sort((left, right) => {
    const leftIndex = missingOrder.indexOf(left); const rightIndex = missingOrder.indexOf(right);
    return (leftIndex < 0 ? missingOrder.length : leftIndex) - (rightIndex < 0 ? missingOrder.length : rightIndex);
  });
  return { context, recorded, missing: uniqueMissing, coverageUnconfirmed, lifecycleWarning, verified };
}

function statusPillTone(label: string): { pill: string; dot: string | null } {
  if (/^(?:Recorded|Good|Excellent|New)$/i.test(label)) {
    return { pill: 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200/80', dot: 'bg-emerald-500' };
  }
  if (/^(?:No coverage recorded|Conflicting records|Fair|Aging|Poor|Needs attention|Replace soon)$/i.test(label)) {
    return { pill: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200/80', dot: 'bg-amber-500' };
  }
  return { pill: 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200/70', dot: null };
}

export function InventoryItemDetail({ itemId, expectedPropertyId, fallbackItem, disabled, onAction, onAccessLost, onClose, backLabel }: {
  itemId: string;
  expectedPropertyId?: string;
  fallbackItem: Item;
  disabled?: boolean;
  onAction?: InventoryItemActionHandler;
  onAccessLost: () => void;
  onClose: () => void;
  backLabel?: string;
}) {
  const canEdit = Boolean(onAction && fallbackItem.actions !== undefined);
  const [item, setItem] = useState<InventoryItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
    setItem(null);
    api.getInventoryItem(expectedPropertyId, itemId)
      .then((response) => {
        if (!active) return;
        if (!response.success || !response.data?.item) throw new Error(response.message || 'This inventory item is unavailable.');
        setItem(response.data.item);
      })
      .catch((caught) => {
        if (!active) return;
        const status = errorStatus(caught);
        const code = errorCode(caught);
        if (status === 401 || (status === 404 && code !== 'ITEM_NOT_FOUND')) {
          callbacksRef.current.onAccessLost();
          return;
        }
        setError(status === 404 ? 'ITEM_NOT_FOUND' : 'REVALIDATION_FAILED');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [expectedPropertyId, itemId]);

  useEffect(() => {
    if (!loading) headingRef.current?.focus();
  }, [loading]);

  const detailFields = item ? [
    { label: 'Category', value: fieldLabel(item.category) },
    { label: 'Condition', value: fieldLabel(item.condition) },
    { label: 'Room', value: item.room?.name ?? 'Not recorded' },
    { label: 'Brand', value: item.brand ?? (item as { manufacturer?: string | null }).manufacturer ?? 'Not recorded' },
    { label: 'Model', value: item.model ?? (item as { modelNumber?: string | null }).modelNumber ?? 'Not recorded' },
    { label: 'Serial number', value: item.serialNo ?? (item as { serialNumber?: string | null }).serialNumber ?? 'Not recorded' },
    { label: 'Installed', value: formatDate(item.installedOn) },
    { label: 'Purchased', value: formatDate(item.purchasedOn) },
    { label: 'Last serviced', value: formatDate(item.lastServicedOn) },
    { label: 'Purchase cost', value: formatCents(item.purchaseCostCents, item.currency) },
    { label: 'Replacement cost', value: formatCents(item.replacementCostCents, item.currency) },
    { label: 'Verification', value: item.isVerified ? 'Verified record' : 'Not verified' },
  ] : [];
  const recordedFields = detailFields.filter((f) => f.value !== 'Not recorded');
  const unrecordedLabels = detailFields.filter((f) => f.value === 'Not recorded').map((f) => f.label);

  return (
    <aside className="mt-4 rounded-2xl border border-stone-200/90 bg-white p-4 shadow-[0_10px_28px_-14px_rgba(15,36,29,0.14)] sm:p-5" aria-labelledby={`inventory-detail-${itemId}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-800">Item detail</p>
          <h4 ref={headingRef} tabIndex={-1} id={`inventory-detail-${itemId}`} className="mt-1 text-lg font-semibold normal-case tracking-[-0.02em] text-[#0F241D] outline-none sm:text-xl">{item?.name ?? fallbackItem.title}</h4>
          {!canEdit && <p className="text-xs font-medium text-stone-500">View only</p>}
        </div>
        <button type="button" onClick={onClose} className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-slate-600 hover:bg-white" aria-label={backLabel ?? `Close item detail for ${fallbackItem.title}`}>{backLabel ? <><ChevronRight className="h-4 w-4 rotate-180" aria-hidden="true" />{backLabel}</> : <X className="h-4 w-4" />}</button>
      </div>
      {loading && <p className="mt-3 flex items-center gap-2 text-sm text-slate-600" role="status"><Loader2 className="h-4 w-4 animate-spin" />Loading the current inventory record…</p>}
      {error && <div className="mt-3 rounded-xl border border-amber-200 bg-white p-3" role="alert">
        <p className="text-sm font-semibold text-amber-900">{error === 'ITEM_NOT_FOUND' ? 'Item no longer exists' : 'Could not verify the current item'}</p>
        <p className="mt-1 text-sm text-slate-700">{error === 'ITEM_NOT_FOUND' ? 'This item was removed after the Ask result was created.' : 'The current canonical record could not be loaded.'}</p>
        <p className="mt-2 text-xs text-slate-500">The conversation remains available. Refresh this Ask result to reconcile with your home inventory.</p>
      </div>}
      {item && <>
        {item.notes && <p className="mt-2 text-sm leading-5 text-slate-700">{item.notes}</p>}
        <div className="mt-2.5 rounded-xl border border-slate-200 bg-white p-3">
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {recordedFields.map((field) => (
              <div key={field.label}><dt className="text-[11px] text-slate-500">{field.label}</dt><dd className="font-medium text-slate-900">{field.value}</dd></div>
            ))}
          </dl>
          {unrecordedLabels.length > 0 && (
            <p className="mt-2.5 border-t border-slate-100 pt-2 text-xs text-slate-500">
              <span className="font-medium text-slate-600">Not recorded:</span> {unrecordedLabels.join(', ')}
            </p>
          )}
        </div>
        {onAction && <CorrectionActions actions={(fallbackItem.actions ?? []).filter((action) => action.id !== COMPLETE_MISSING_DETAILS_ACTION_ID)} subject={item.name} entityType={fallbackItem.entityType} entityId={fallbackItem.id} disabled={disabled} onAction={onAction} />}
        {onAction && fallbackItem.actions !== undefined && (
          <AttachEvidenceControl
            event={{ entityType: fallbackItem.entityType, id: fallbackItem.id, title: item.name }}
            propertyId={expectedPropertyId}
            disabled={disabled}
            label="Attach a document"
            onAttached={(documentId) => onAction(fallbackItem.entityType, fallbackItem.id, EVIDENCE_ATTACH_MESSAGES.INVENTORY_ITEM, 'CAPTURE_EVIDENCE_CONFIRM', 'MUTATE_RECORD', documentId)}
          />
        )}
        {(() => {
          const fallbackDocEntry = fallbackItem.meta.find((entry) => /^\d+\s+documents?$/i.test(entry.trim()));
          const fallbackDocCount = fallbackDocEntry ? Number.parseInt(fallbackDocEntry, 10) || 0 : 0;
          const totalDocs = Math.max(item.documents?.length ?? 0, fallbackDocCount);
          return <p className="mt-3 text-xs text-stone-500">{totalDocs} document{totalDocs === 1 ? '' : 's'} · {item.warranty ? 'Warranty on file' : 'No warranty on file'} · Updated {formatDate(item.updatedAt)}</p>;
        })()}
      </>}
    </aside>
  );
}

// ASK_COZY_INLINE_WORKSPACE_FRD Phase 3: modeled directly on
// MaintenanceResultList.tsx (the proven reference pattern) but simpler --
// opening detail is the canonical-item selection mechanic and its declared
// correction actions start confirmation-gated writes. Renders both `inventory-results` (the primary result) and
// `inventory-entity-selection` (the ambiguous-match disambiguation list,
// same INVENTORY_ITEM item shape) -- see GroupedListBlock.tsx's own id set.
export function InventoryResultList({ block, propertyId, disabled, onAction, onFilter, onPage, onAccessLost, link }: {
  block: Block;
  propertyId?: string;
  disabled?: boolean;
  onAction?: InventoryItemActionHandler;
  onFilter: (message: string) => void;
  onPage: (sectionId: string, direction: 'NEXT' | 'PREVIOUS') => void;
  onAccessLost: () => void;
  link: (href: string, label: ReactNode) => ReactNode;
}) {
  const controls = useContext(ResultViewContext);
  // IW-CALM-009 (FRD v1.111): the paging note says "Showing", not "Server results", inside a calm answer.
  const calmChrome = useCalmChrome();
  // ACUI I-1 (FRD v1.121): inside an adopted calm answer the first workflow action ("Add an item") is the one dominant step and the
  // full-inventory link is quiet text. The list's own copy of that link exists for the calm answer only.
  const calm = useCalmAnswer();
  const inlineEnrichedRowIds = new Set(
    block.sections.flatMap((section) => section.items).filter((entry) => (entry.actions ?? []).some((action) => ENRICHMENT_ROW_ACTION_IDS.has(action.id))).slice(0, ENRICHMENT_INLINE_ROW_LIMIT).map((entry) => entry.id),
  );
  const primaryActionId = calm ? block.actions.find((action) => action.interactionType === 'START_WORKFLOW')?.id ?? null : null;
  const listActions = block.actions.filter((action) => calm || action.id !== 'open-inventory-list');
  const [localDetailItemId, setLocalDetailItemId] = useState<string | null>(null);
  const detailItemId = controls ? controls.detailIdFor(block.id) : localDetailItemId;
  const detailItem = block.sections.flatMap((section) => section.items).find((item) => item.id === detailItemId);
  const openDetail = (item: Item) => {
    if (controls) controls.openDetail(block.id, item.id);
    else setLocalDetailItemId(item.id);
  };
  const closeDetail = () => {
    const closingId = detailItemId;
    if (controls) controls.closeDetail();
    else setLocalDetailItemId(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-inventory-detail-trigger="${CSS.escape(closingId ?? '')}"]`)?.focus());
  };

  const hideCalmEmptyHeader = calm && block.filters.length === 0 && !block.description;
  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
    {hideCalmEmptyHeader ? (
      <h3 className="sr-only">{block.title}</h3>
    ) : (
    <div className={cn('border-b border-slate-100 px-4 py-3', calm && 'border-b-0 pb-1.5 pt-2')}>
      <h3 className="font-semibold text-slate-950">{block.title}</h3>
      {block.description && <p className="mt-1 text-xs text-slate-500">{block.description}</p>}
      {block.filters.length > 0 && (calm
        // ACUI I-2: status filters, category filters, sort order, and clear live in a compact, clearly structured toolbar
        // so the homeowner can scan and refine without three unlabelled rows pushing the inventory table off-screen.
        ? (() => {
          const statusFilters = block.filters.filter((filter) => filter.id.startsWith('status-'));
          const categoryFilters = block.filters.filter((filter) => filter.id.startsWith('category-'));
          const orderFilters = block.filters.filter((filter) => filter.id.startsWith('order-'));
          const clearFilters = block.filters.filter((filter) => filter.id.startsWith('clear-'));
          const otherFilters = block.filters.filter((filter) => !/^(?:status|category|order|clear)-/.test(filter.id));
          const activeOrder = orderFilters.find((filter) => filter.active) ?? orderFilters[0];
          return (
            <div className="mt-1 space-y-2.5" data-inventory-filters="">
              {(statusFilters.length > 0 || orderFilters.length > 0 || clearFilters.length > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {statusFilters.length > 0 && (
                    <div className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-slate-100/90 p-1" role="group" aria-label="Inventory status filters">
                      {statusFilters.map((filter) => (
                        <button
                          key={filter.id}
                          type="button"
                          disabled={disabled || (filter.active && clearFilters.length === 0)}
                          aria-pressed={filter.active}
                          onClick={() => onFilter(filter.active && clearFilters[0] ? clearFilters[0].message : filter.message)}
                          className={cn(
                            'min-h-8 rounded-lg px-3 py-1 text-xs font-medium transition-all disabled:opacity-100',
                            filter.active
                              ? 'bg-white font-semibold text-slate-950 shadow-xs ring-1 ring-slate-200/80'
                              : 'text-slate-600 hover:text-slate-950',
                          )}
                        >
                          {filter.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {orderFilters.length > 0 && (
                      <label className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-2.5 text-xs text-slate-500 shadow-2xs transition-colors focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-600/15 hover:border-slate-300">
                        <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                        <span className="font-medium text-slate-500">Sort</span>
                        <select
                          aria-label="Sort inventory items"
                          disabled={disabled}
                          value={activeOrder?.id ?? ''}
                          onChange={(event) => {
                            const next = orderFilters.find((option) => option.id === event.target.value);
                            if (next && !next.active) onFilter(next.message);
                          }}
                          className="cursor-pointer bg-transparent py-1 pr-1 text-xs font-semibold text-slate-800 outline-none disabled:cursor-not-allowed"
                        >
                          {orderFilters.map((filter) => (
                            <option key={filter.id} value={filter.id}>{filter.label}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    {clearFilters.length > 0 && (
                      <div className="flex items-center" role="group" aria-label="Clear inventory filters">
                        {clearFilters.map((filter) => (
                          <button
                            key={filter.id}
                            type="button"
                            disabled={disabled}
                            onClick={() => onFilter(filter.message)}
                            className="min-h-8 rounded-lg px-2.5 py-1 text-xs font-medium text-teal-800 underline underline-offset-2 transition-colors hover:bg-teal-50 hover:text-teal-950"
                          >
                            {filter.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {categoryFilters.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Inventory category filters">
                  <span className="mr-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">Category</span>
                  {categoryFilters.map((filter) => (
                    <button
                      key={filter.id}
                      type="button"
                      disabled={disabled || (filter.active && clearFilters.length === 0)}
                      aria-pressed={filter.active}
                      onClick={() => onFilter(filter.active && clearFilters[0] ? clearFilters[0].message : filter.message)}
                      className={cn(
                        'min-h-8 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-100',
                        filter.active
                          ? 'border-teal-200 bg-teal-50/90 font-semibold text-teal-900'
                          : 'border-slate-200/80 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900',
                      )}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
              )}
              {otherFilters.length > 0 && (
                <div className="flex flex-wrap gap-1" role="group" aria-label="Inventory filters">
                  {otherFilters.map((filter) => (
                    <button
                      key={filter.id}
                      type="button"
                      disabled={disabled || (filter.active && clearFilters.length === 0)}
                      aria-pressed={filter.active}
                      onClick={() => onFilter(filter.active && clearFilters[0] ? clearFilters[0].message : filter.message)}
                      className={cn(
                        'min-h-8 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-100',
                        filter.active ? 'bg-slate-100 font-semibold text-slate-900' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900',
                      )}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })()
        : <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Inventory filters">
          {block.filters.map((filter) => {
            const clear = block.filters.find((candidate) => candidate.id.startsWith('clear-'));
            return <button key={filter.id} type="button" aria-pressed={filter.active}
              disabled={disabled || (filter.active && !clear)}
              onClick={() => onFilter(filter.active && clear ? clear.message : filter.message)} className={cn('min-h-10 rounded-full border px-3 py-1 text-xs font-semibold', filter.active ? 'bg-teal-700 text-white' : 'bg-white text-slate-700')}>{filter.label}</button>;
          })}
        </div>)}
    </div>
    )}
    {block.sections.map((section) => {
      const offset = section.offset ?? 0;
      const visible = controls?.view.visibleCounts[section.id] ?? 5;
      const renderedItems = section.items.slice(0, controls ? visible : section.items.length);
      const normalizedSectionTitle = section.title.replace(/\s*·.*$/, '').trim().toLowerCase();
      const sharedScope = section.items.length > 0 && section.items.every((item) => item.meta[0]?.trim().toLowerCase() === normalizedSectionTitle) ? normalizedSectionTitle : null;
      // UNKNOWN is also a condition, so it never decides the column alone (browser re-run 2026-12-15: a list with one Unknown-condition item headed its
      // column "Warranty" and showed every Good item as "Recorded").
      const warrantyResult = section.items.some((item) => Boolean(item.status && item.status !== 'UNKNOWN' && WARRANTY_STATES.has(item.status)));
      const sectionActionEffects = collectActionEffects(
        renderedItems.flatMap((item) =>
          (item.actions ?? [])
            .filter((action) => action.id === COMPLETE_MISSING_DETAILS_ACTION_ID || action.id === REVIEW_COVERAGE_ACTION_ID || (ENRICHMENT_ROW_ACTION_IDS.has(action.id) && inlineEnrichedRowIds.has(item.id)))
            .map((action) => action.label),
        ),
      );
      const genericSectionTitle = /^(?:living home record|items|inventory items|matching records|matching items)$/i.test(section.title.trim());
      const sectionHeading = genericSectionTitle
        ? `${section.count} item${section.count === 1 ? '' : 's'}`
        : `${section.title} · ${section.count}`;
      return <div key={section.id} className={cn('border-b border-slate-100 px-4 py-2.5', calm && 'border-b-0 px-3.5 py-2.5')}>
        <h4 className="text-sm font-semibold text-slate-900">{sectionHeading}</h4>
        {section.items.length === 0 && <p className="mt-2 text-sm text-slate-500">No matching items.</p>}
        <ul className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label={`${section.title} inventory items`}>
          {renderedItems.map((item) => {
            const selected = controls?.view.selectedTaskId === item.id;
            const directActions = (item.actions ?? []).filter((action) => action.id === COMPLETE_MISSING_DETAILS_ACTION_ID || action.id === 'select-inventory-item-correct' || (ENRICHMENT_ROW_ACTION_IDS.has(action.id) && inlineEnrichedRowIds.has(item.id)));
            const meaning = inventoryRowMeaning(item, sharedScope);
            const statusText = compactStatus(item.status, warrantyResult);
            const statusTone = statusPillTone(statusText);
            const isIncompleteList = /incomplete/i.test(block.title);
            const nonRedundantMissing = meaning.coverageUnconfirmed
              ? meaning.missing.filter((entry) => !/^warranty or coverage/i.test(entry))
              : meaning.missing;
            const { Icon: CategoryIcon, badge: categoryBadge } = inventoryCategoryVisual(item);
            return <li key={item.id} data-ask-task-id={item.id} tabIndex={-1} className={cn('flex flex-col justify-between rounded-2xl border border-stone-200/85 bg-white p-4 outline-offset-2 shadow-[0_2px_10px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 hover:-translate-y-0.5 hover:border-stone-300 hover:shadow-[0_10px_24px_rgba(15,23,42,0.08)]', selected && 'border-teal-500 bg-teal-50/40')}>
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span aria-hidden="true" className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1', categoryBadge)}>
                    <CategoryIcon className="h-4 w-4" />
                  </span>
                  <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold', statusTone.pill)}>
                    {statusTone.dot && <span className={cn('h-1.5 w-1.5 rounded-full', statusTone.dot)} aria-hidden="true" />}
                    {statusText === 'Not recorded' ? (warrantyResult ? 'Unconfirmed' : 'Condition unset') : statusText}
                  </span>
                </div>
                <div className="mt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" data-inventory-detail-trigger={item.id} data-ask-detail-trigger={item.id} data-ask-detail-block={block.id} aria-expanded={detailItemId === item.id} aria-controls={`inventory-detail-${item.id}`} onClick={() => openDetail(item)} className="text-left text-sm font-semibold tracking-[-0.01em] text-[#0F241D] underline-offset-4 transition-colors hover:text-teal-800 hover:underline">{item.title}</button>
                    {meaning.verified && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" aria-label="Verified" />}
                  </div>
                  {(meaning.context.length > 0 || meaning.recorded.length > 0) && (
                    <p className="mt-1 text-xs leading-5 text-stone-500">{[...meaning.context, ...meaning.recorded].map(normalizeDisplayToken).join(' · ')}</p>
                  )}
                  {item.description && !/^missing:/i.test(item.description) && <p className="mt-1 text-xs leading-5 text-stone-500">{item.description}</p>}
                  {meaning.lifecycleWarning && (
                    <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">{meaning.lifecycleWarning}</p>
                  )}
                  {meaning.coverageUnconfirmed && !warrantyResult && (
                    <p className="mt-1.5 text-xs text-stone-500">No warranty or insurance linked</p>
                  )}
                  {(isIncompleteList || nonRedundantMissing.some((entry) => /^serial number$/i.test(entry))) && nonRedundantMissing.length > 0 && (
                    <p className="mt-1.5 text-xs text-stone-500"><span className="font-medium text-stone-700">Missing:</span> {nonRedundantMissing.join(', ')}</p>
                  )}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-2.5">
                <button type="button" onClick={() => openDetail(item)} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-900 hover:text-teal-700">
                  View details <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {directActions.length > 0 && onAction && directActions.map((action) => {
                    const parsed = splitActionEffect(action.label);
                    const isPrimaryRowAction = action.id === COMPLETE_MISSING_DETAILS_ACTION_ID;
                    return (
                      <button
                        key={action.id}
                        type="button"
                        disabled={disabled}
                        title={parsed.effect ?? undefined}
                        onClick={() => onAction(item.entityType, item.id, action.message, action.operationId, action.interactionType)}
                        className={cn(
                          'inline-flex min-h-9 items-center whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                          isPrimaryRowAction
                            ? (calm
                              ? 'border border-teal-200 bg-teal-50/80 text-teal-900 hover:border-teal-700 hover:bg-teal-700 hover:text-white'
                              : 'bg-teal-700 text-white hover:bg-teal-800')
                            : 'border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950',
                        )}
                      >
                        {isPrimaryRowAction ? 'Complete this item' : parsed.text}
                        {parsed.effect && <span className="sr-only"> · {parsed.effect}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            </li>;
          })}
        </ul>
        {sectionActionEffects.length > 0 && (
          <p className="mt-2 text-[11px] leading-5 text-slate-500" data-ask-action-effect-legend="">
            {sectionActionEffects.map((entry, index) => (
              <span key={entry.text}>
                {index > 0 ? ' · ' : ''}
                <span className="font-medium text-slate-600">{entry.text}</span> {entry.effect}
              </span>
            ))}
          </p>
        )}
        {controls && visible < section.items.length && (() => {
          const sectionLabel = section.title.toLowerCase();
          const itemNoun = genericSectionTitle ? 'items' : /\bitems?\b|^appliances$/.test(sectionLabel) ? sectionLabel : `${sectionLabel} items`;
          return <button type="button" className="mt-3 min-h-10 text-sm font-semibold text-teal-800" onClick={() => controls.change((view) => ({ ...view, visibleCounts: { ...view.visibleCounts, [section.id]: Math.min(section.items.length, visible + 5) } }))}>Show more {itemNoun} ({offset + Math.min(visible, section.items.length)} of {section.count} shown)</button>;
        })()}
        {(offset > 0 || sectionHasNextPage(block, section) || section.count > offset + section.items.length) && <nav className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3" aria-label={`${section.title} pages`}>
          <p className="text-xs text-slate-500">{calmChrome ? 'Showing' : 'Server results'} {section.items.length ? offset + 1 : 0}–{offset + section.items.length} of {section.count}</p>
          <div className="flex gap-2">
            {offset > 0 && <button type="button" className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800" onClick={() => onPage(section.id, 'PREVIOUS')}>Previous page<span className="sr-only"> of {section.title}</span></button>}
            {sectionHasNextPage(block, section) && <button type="button" className={cn('min-h-10 rounded-xl px-3 py-2 text-sm font-semibold', calm ? 'border border-slate-200 bg-white text-slate-800' : 'bg-teal-700 text-white')} onClick={() => onPage(section.id, 'NEXT')}>Next page<span className="sr-only"> of {section.title}</span></button>}
          </div>
        </nav>}
      </div>;
    })}
    {detailItemId && detailItem && <InventoryItemDetail key={detailItemId} itemId={detailItemId} expectedPropertyId={propertyId} fallbackItem={detailItem} disabled={disabled} onAction={onAction} onAccessLost={onAccessLost} onClose={closeDetail} />}
    {listActions.some((action) => action.href || action.interactionType === 'START_WORKFLOW') && <div data-ask-action-footer="" className="flex flex-wrap gap-2 px-4 py-3 text-sm font-semibold text-teal-800">{listActions.map((action) => action.href ? <span key={action.id}>{link(action.href, <>{action.label}<ExternalLink className="ml-1 inline h-3.5 w-3.5" aria-hidden="true" /></>)}</span> : action.interactionType === 'START_WORKFLOW' ? <ActionLink key={action.id} action={calm ? { ...action, style: action.id === primaryActionId ? 'PRIMARY' : 'SECONDARY' } : action} /> : null)}</div>}
  </section>;
}
