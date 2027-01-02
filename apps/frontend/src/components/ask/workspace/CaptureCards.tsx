'use client';

import { FormEvent, Ref, useEffect, useId, useRef, useState } from 'react';
import { Camera, ChevronDown, ExternalLink, Leaf } from 'lucide-react';
import { api } from '@/lib/api/client';
import { usePropertyContext } from '@/lib/property/PropertyContext';
import { cn } from '@/lib/utils';
import type { AskCaptureRequest, AskClarification, AskConfirmation, AskConfirmationEditableField, AskExecutionResponse, AskRecordEditor, AskRecordEditorField } from '@/features/ask/types';
import { CaptureFieldControl } from '@/components/property-context/CaptureFieldControl';
import { useCalmAnswers } from '@/features/ask/calmAnswers';
import { canAskConversationally } from '@/features/ask/conversationalCapture';
import { ConversationalCapture } from '../calm/ConversationalCapture';
import { AskContextLink } from '../blocks/context';
import { HomeContinuityCaptureField } from '../HomeContinuityCaptureField';
import { RecordEditor } from '../recordEditor/RecordEditor';
import { PLANT_ADVISOR_WORKFLOW_WIDTH_CLASS } from '../plantAdvisorLayout';
import { PushNotificationSetting } from '@/components/system/PushNotificationSetting';
import { ACCESS_LOST_CODES, FOCUSABLE_SELECTOR, askFailureCode, captureDraftStorageKey, capturePolicy, confirmationAttemptStorageKey, newId, useAutoFocusFirstControl } from './support';

// Pending conversational panels share one responsive measure policy:
// compact prompts remain easy to scan, while field-heavy reviews can use the
// desktop workspace instead of wrapping into a tall, narrow card.
const COMPACT_PENDING_PANEL = 'w-full max-w-[680px]';
const FIELD_HEAVY_REVIEW_PANEL = 'w-full max-w-[880px]';
const FIELD_HEAVY_REVIEW_MIN_FIELDS = 6;
const FORM_FIRST_CAPTURE_KEYS = new Set(['ROOM_CREATE_INPUTS', 'INVENTORY_ITEM_CREATE_INPUTS']);
/** The add-item form's "no room" choice (backend INVENTORY_NO_ROOM_VALUE); it is not a room to carry into a label scan. */
const INVENTORY_NO_ROOM_VALUE = 'NONE';
/** Its "Add a new room" choice (backend INVENTORY_NEW_ROOM_VALUE), not a recorded room either. */
const INVENTORY_NEW_ROOM_VALUE = 'NEW_ROOM';
/** What a label scan started from the add-item form carries: the room picked and the name typed, either of which may be missing. */
export type AskLabelScanPreset = { roomId: string | null; name: string | null };

/** The one rule the warranty forms share: the expiration date must be after the start date (the server enforces it too). */
const warrantyDateOrder = (values: Record<string, string>): Record<string, string> => (
  values.startDate && values.expiryDate && values.expiryDate <= values.startDate ? { expiryDate: 'The expiration date must be after the start date.' } : {}
);

/** Date ordering for the two mutually exclusive coverage-detail sections. */
const coverageDateOrder = (values: Record<string, string>): Record<string, string> => {
  if (values.coverageChoice === 'ADD_INSURANCE' && values.insuranceStartDate && values.insuranceExpiryDate && values.insuranceExpiryDate <= values.insuranceStartDate) {
    return { insuranceExpiryDate: 'The policy expiration date must be after the start date.' };
  }
  if (values.coverageChoice === 'ADD_WARRANTY' && values.warrantyStartDate && values.warrantyExpiryDate && values.warrantyExpiryDate <= values.warrantyStartDate) {
    return { warrantyExpiryDate: 'The warranty expiration date must be after the start date.' };
  }
  return {};
};

const friendlyEnumLabel = (value: string) => value.toLowerCase().split('_').map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join(' ');

const hoaDuesPair = (values: Record<string, string>): Record<string, string> => {
  if (Boolean(values.duesAmount) === Boolean(values.duesFrequency)) return {};
  return values.duesAmount
    ? { duesFrequency: 'Choose how often these dues are paid.' }
    : { duesAmount: 'Enter the dues amount, or clear the payment frequency.' };
};

export function PropertySelectionCard({ executionId, onCompleted, autoFocus = false }: { executionId: string; onCompleted: (execution: AskExecutionResponse) => void; autoFocus?: boolean }) {
  const { setSelectedPropertyId } = usePropertyContext();
  const containerRef = useRef<HTMLElement>(null);
  const [properties, setProperties] = useState<{ id: string; label: string }[] | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.getProperties()
      .then((response) => {
        if (!active) return;
        const list = response.success && response.data ? response.data.properties : [];
        setProperties(list.map((property) => ({ id: property.id, label: property.name?.trim() || `${property.address}, ${property.city}` })));
      })
      .catch(() => { if (active) setProperties([]); });
    return () => { active = false; };
  }, []);
  // Unlike the other pending-action cards, this one's real content is
  // gated behind an async fetch, so the mount-only focus hook would fire
  // before the property buttons exist. Focus once the list actually
  // renders instead.
  useEffect(() => {
    if (autoFocus && properties && properties.length > 0) {
      containerRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [properties]);

  const choose = async (propertyId: string) => {
    if (selecting) return;
    setSelecting(propertyId);
    setError(null);
    try {
      const response = await api.resolveAskExecutionProperty(executionId, propertyId);
      if (!response.success || !response.data) throw new Error(response.message || 'Could not select that home.');
      onCompleted(response.data);
      setSelectedPropertyId(propertyId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not select that home.');
      setSelecting(null);
    }
  };

  if (properties === null) return <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs"><p className="text-sm text-slate-500">Loading your homes…</p></section>;
  if (properties.length === 0) return null;

  return (
    <section ref={containerRef} className={cn(COMPACT_PENDING_PANEL, 'rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:p-5')} aria-busy={Boolean(selecting)} data-pending-panel="property-selection">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-teal-700">Select a home</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {properties.map((property) => (
          <button key={property.id} type="button" disabled={Boolean(selecting)} onClick={() => void choose(property.id)} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:border-teal-300 hover:bg-teal-50/50 disabled:opacity-50">
            {selecting === property.id ? 'Selecting…' : property.label}
          </button>
        ))}
      </div>
      {error && <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>}
    </section>
  );
}

export function ClarificationCard({ executionId, clarification, onCompleted, autoFocus = false }: { executionId: string; clarification: AskClarification; onCompleted: (execution: AskExecutionResponse) => void; autoFocus?: boolean }) {
  const containerRef = useAutoFocusFirstControl<HTMLElement>(autoFocus);
  const [answer, setAnswer] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [idempotencyKey] = useState(newId);
  const expired = new Date(clarification.expiresAt) <= new Date();
  // Production re-run 2026-12-17: a one-question card (a corrected date, which room "downstairs" means, a different room name) had no way out but
  // typing something else. "Never mind" cancels the pending request; nothing has changed yet.
  const neverMind = async () => {
    if (saving || cancelling) return;
    setCancelling(true); setError(null);
    try {
      const response = await api.cancelAskExecution(executionId);
      if (!response.success || !response.data) throw new Error(response.message || 'Could not cancel this request.');
      onCompleted(response.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not cancel this request.');
      setCancelling(false);
    }
  };

  // A press sends the option's own id when it has one (two options may run the same operation with different typed payloads, which stay on the server); a plain option
  // sends its operation id as before.
  const submitClarification = async (option?: { operationId: string; optionId?: string }) => {
    if (saving || expired || (!option && !answer.trim())) return;
    setSaving(true); setError(null);
    try {
      const response = await api.submitAskClarification(executionId, {
        clarificationVersion: clarification.version,
        idempotencyKey,
        ...(option ? (option.optionId ? { optionId: option.optionId } : { operationId: option.operationId }) : { answer: answer.trim() }),
      });
      if (!response.success || !response.data) throw new Error(response.message || 'Could not apply that clarification.');
      onCompleted(response.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not apply that clarification.');
    } finally { setSaving(false); }
  };

  return (
    <section ref={containerRef} className={cn(COMPACT_PENDING_PANEL, 'rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:p-5')} aria-busy={saving} data-pending-panel="clarification">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-200/80 bg-teal-50/70 px-2.5 py-0.5 text-[11px] font-semibold text-teal-900">One detail needed</span>
      <h3 className="mt-2 text-base font-semibold text-slate-950">{clarification.question}</h3>
      {clarification.options.length > 0 && <div className="mt-3 flex flex-wrap gap-2">
        {clarification.options.map((option) => <button key={option.optionId ?? option.operationId} type="button" disabled={saving || cancelling || expired} onClick={() => void submitClarification(option)} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:border-teal-300 hover:bg-teal-50/50 disabled:opacity-50">{option.label}</button>)}
      </div>}
      {clarification.allowFreeText && <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); void submitClarification(); }}><input id={`ask-clarification-${executionId}`} name="clarificationDetail" value={answer} onChange={(event) => setAnswer(event.target.value)} maxLength={500} disabled={saving || expired} placeholder={clarification.options.length > 0 ? 'Or type a specific detail…' : 'Type your answer…'} aria-label="Clarification detail" className="min-h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15" /><button type="submit" disabled={saving || expired || !answer.trim()} className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">{saving ? 'Continuing…' : 'Continue'}</button></form>}
      {!expired && <div className="mt-3 border-t border-slate-100 pt-2.5"><button type="button" disabled={saving || cancelling} onClick={() => void neverMind()} className="min-h-9 rounded-xl px-3 py-1.5 text-sm font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50">{cancelling ? 'Cancelling…' : 'Never mind'}</button></div>}
      {expired && <p className="mt-3 text-sm text-amber-700">This clarification expired. Ask the question again to use current records.</p>}
      {error && <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>}
    </section>
  );
}

// Renders the input for one editable confirmation field, by its declared type.
export function EditableFieldInput({ field, value, onChange }: { field: AskConfirmationEditableField; value: string; onChange: (next: string) => void }) {
  const generatedId = useId();
  const inputId = `ask-confirm-${generatedId.replace(/:/g, '')}`;
  const inputName = `confirmation_${field.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'field'}`;
  const base = 'rounded-lg border border-slate-300 px-2 py-1 text-sm';
  if (field.type === 'SELECT') {
    return (
      <select id={inputId} name={inputName} aria-label={field.label} value={value} onChange={(event) => onChange(event.target.value)} className={`min-h-9 pr-8 ${base}`}>
        {!(field.options ?? []).some((option) => option.value === value) && <option value="" disabled>Choose…</option>}
        {(field.options ?? []).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    );
  }
  if (field.type === 'TEXTAREA') {
    return <textarea id={inputId} name={inputName} aria-label={field.label} rows={4} maxLength={2000} value={value} onChange={(event) => onChange(event.target.value)} className={`w-full ${base}`} />;
  }
  if (field.type === 'MONEY') {
    return (
      <span className="inline-flex items-center gap-1">
        <span aria-hidden="true" className="text-slate-500">$</span>
        <input id={inputId} name={inputName} type="text" inputMode="decimal" maxLength={11} aria-label={field.label} value={value} onChange={(event) => onChange(event.target.value)} className={`min-h-9 w-32 ${base}`} />
      </span>
    );
  }
  return (
    <input
      id={inputId} name={inputName} type={field.type === 'TEXT' ? 'text' : 'date'} maxLength={field.type === 'TEXT' ? 160 : undefined} aria-label={field.label}
      value={value} onChange={(event) => onChange(event.target.value)} className={`min-h-9 ${base}`}
    />
  );
}

// How an editable field's current value reads when it is not being edited.
export function editableFieldDisplay(field: AskConfirmationEditableField, value: string): string {
  if (!value) return 'Not set';
  if (field.type === 'SELECT') return field.options?.find((option) => option.value === value)?.label ?? value;
  if (field.type === 'MONEY') return `$${value}`;
  return value;
}

// A short, stable digest of a proposal (djb2): enough to give each distinct proposal its own attempt-key slot.
function confirmationProposalDigest(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}

export function ConfirmationCard({ executionId, confirmation, onCompleted, autoFocus = false, onAccessLost }: { executionId: string; confirmation: AskConfirmation; onCompleted: (execution: AskExecutionResponse) => void; autoFocus?: boolean; onAccessLost: () => void }) {
  const calm = useCalmAnswers();
  const fieldCount = confirmation.fields.length + confirmation.editableFields.length;
  const fieldHeavy = fieldCount >= FIELD_HEAVY_REVIEW_MIN_FIELDS;
  const containerRef = useRef<HTMLElement>(null);
  // The review card is the next thing the homeowner must read, so on first appearance focus the card itself
  // (not just its first control) so screen readers announce it. Scrolling is done by AskWorkspace, which
  // targets [data-ask-review-card]; preventScroll keeps focus from fighting that smooth scroll.
  useEffect(() => {
    if (autoFocus) containerRef.current?.focus({ preventScroll: true });
    // Mount-only, like useAutoFocusFirstControl.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // ASK_COZY_INTERACTION_MODEL_UI_FRD CONF-003: an edit bumps
  // confirmation.version, and this same component instance stays mounted
  // (it isn't remounted, only the confirmation prop changes) -- the
  // idempotency key must resync to the new version's own sessionStorage
  // slot, not stay pinned to whatever version the component first mounted
  // with.
  const [idempotencyKey, setIdempotencyKey] = useState('');
  // Browser run 2026-12-14 (RI-10): a re-submitted capture form can return a different proposal at the same version
  // (the room changed from Kitchen to Basement, still version 1). Consent and the attempt key follow the proposal itself.
  const proposalKey = `${confirmation.confirmationId}:${confirmation.version}:${JSON.stringify(confirmation.fields)}`;
  const attemptStorageKey = `${confirmationAttemptStorageKey(executionId, confirmation.version)}:${confirmationProposalDigest(proposalKey)}`;
  useEffect(() => {
    const key = attemptStorageKey;
    const existing = window.sessionStorage.getItem(key);
    if (existing) { setIdempotencyKey(existing); return; }
    const created = newId();
    window.sessionStorage.setItem(key, created);
    setIdempotencyKey(created);
  }, [attemptStorageKey]);
  // Editable-field state (CONF-002/CONF-003). Keyed only off
  // confirmation.version, not the editableFields array itself (a fresh
  // array reference every render) -- resyncing on every render would wipe
  // an in-progress edit before the homeowner can save it.
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  useEffect(() => {
    setEditValues(Object.fromEntries(confirmation.editableFields.map((field) => [field.key, field.value])));
    // A field with no value yet (e.g. a reschedule with no date chosen) opens
    // straight into its picker instead of waiting for an "Edit" click.
    setEditingKey(confirmation.editableFields.find((field) => !field.optional && !field.value)?.key ?? null); setEditError(null);
    // External review finding (CONF-003): editing must invalidate the
    // previous confirmation's consent, not just its version/idempotency
    // key. Without this, a homeowner who had already checked the consent
    // box could edit the proposed date and immediately click Confirm
    // against the NEW proposal without ever re-affirming consent for it.
    setConsent(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmation.version, proposalKey]);
  const saveEdit = async (key: string) => {
    setEditSaving(true); setEditError(null);
    try {
      const response = await api.editAskConfirmation(executionId, { confirmationVersion: confirmation.version, edits: { [key]: editValues[key] ?? '' } });
      if (!response.success || !response.data) throw new Error(response.message || 'Could not save this edit.');
      onCompleted(response.data);
    } catch (caught) {
      // External review [P1]: the backend correctly rejects this once
      // access is revoked, but that alone leaves the old proposal/consent/
      // controls fully rendered and usable -- redact via the same path
      // refreshResult uses, rather than just showing an error message
      // beside still-live controls.
      if (ACCESS_LOST_CODES.includes(askFailureCode(caught) ?? '')) { onAccessLost(); return; }
      // Retain the homeowner's typed value (editValues is untouched here) so
      // they don't have to re-enter it after a validation error.
      setEditError(caught instanceof Error ? caught.message : 'Could not save this edit.');
    } finally { setEditSaving(false); }
  };
  const expired = new Date(confirmation.expiresAt) <= new Date();

  const requiresExplicitConsent = /\b(?:delete|remove|cancel|file\s+claim|submit\s+claim|invite|share|export|abandon|revoke|stop\s+project|dispute|appeal|book)\b/i.test(`${confirmation.confirmLabel} ${confirmation.title}`);
  const effectiveConsent = !requiresExplicitConsent || consent;

  const confirm = async () => {
    if (!effectiveConsent || saving || expired || editingKey) return;
    setSaving(true); setError(null);
    try {
      const response = await api.confirmAskExecution(executionId, { confirmationVersion: confirmation.version, idempotencyKey, consentConfirmed: true });
      if (!response.success || !response.data) throw new Error(response.message || 'Could not complete this action.');
      window.sessionStorage.removeItem(attemptStorageKey);
      onCompleted(response.data);
    } catch (caught) {
      // External review [P1]: same redaction as saveEdit/cancel below --
      // an access-lost rejection must remove the stale proposal/consent/
      // controls, not just display an error next to them.
      if (ACCESS_LOST_CODES.includes(askFailureCode(caught) ?? '')) { onAccessLost(); return; }
      // A disconnected client cannot cancel a server-side mutation. Reconcile
      // the durable execution before inviting the homeowner to retry.
      try {
        const reconciled = await api.getAskExecution(executionId);
        if (reconciled.success && reconciled.data && reconciled.data.status !== 'NEEDS_CONFIRMATION') {
          onCompleted(reconciled.data);
          if (reconciled.data.status !== 'RUNNING' && reconciled.data.status !== 'OUTCOME_UNKNOWN') window.sessionStorage.removeItem(attemptStorageKey);
          return;
        }
      } catch (reconcileError) {
        // External review [P1] follow-up: this used to be a bare catch that
        // swallowed a reconciliation failure entirely, including access
        // having been revoked between the original confirm attempt and this
        // GET -- leaving the stale proposal/consent/controls fully rendered
        // under an unrelated error message instead of redacting them.
        if (ACCESS_LOST_CODES.includes(askFailureCode(reconcileError) ?? '')) { onAccessLost(); return; }
        /* otherwise retain the original actionable error below */
      }
      setError(caught instanceof Error ? caught.message : 'Could not complete this action.');
    }
    finally { setSaving(false); }
  };
  const cancel = async () => {
    if (saving) return;
    setSaving(true); setError(null);
    try {
      const response = await api.cancelAskExecution(executionId);
      if (!response.success || !response.data) throw new Error(response.message || 'Could not cancel this action.');
      onCompleted(response.data);
    } catch (caught) {
      if (ACCESS_LOST_CODES.includes(askFailureCode(caught) ?? '')) { onAccessLost(); return; }
      setError(caught instanceof Error ? caught.message : 'Could not cancel this action.');
    }
    finally { setSaving(false); }
  };
  return (
    <section ref={containerRef} tabIndex={-1} aria-label="Review before saving" data-ask-review-card="" data-conversational-review={calm ? '' : undefined} data-review-density={fieldHeavy ? 'field-heavy' : 'compact'} className={cn(fieldHeavy ? FIELD_HEAVY_REVIEW_PANEL : COMPACT_PENDING_PANEL, 'space-y-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs outline-none focus:outline-none sm:p-5')}>
      {!calm && <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-violet-800">Confirmation required</p>}
      {/* ACUI-005: the stage in plain words. The consent box and the confirm button below are the "Confirm" step. */}
      {calm && (() => {
        const destructive = /^delete\b/i.test(confirmation.confirmLabel);
        return (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold', destructive ? 'border-red-200 bg-red-50 text-red-900' : 'border-teal-200/80 bg-teal-50/80 text-teal-900')} data-conversational-stage="review">
              <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', destructive ? 'bg-red-600' : 'bg-teal-600')} />
              {destructive ? 'Permanent delete · nothing changed yet' : 'Review · nothing is saved until you confirm'}
            </span>
          </div>
        );
      })()}
      <div>
        <h3 className={calm ? 'text-base font-bold leading-snug tracking-tight text-slate-950 sm:text-lg' : 'mt-1 font-semibold text-slate-950'}>{confirmation.title}</h3>
        <p className={calm ? 'mt-0.5 text-xs leading-5 text-slate-600 sm:text-sm' : 'mt-1 text-sm leading-5 text-slate-700'}>{confirmation.description}</p>
      </div>
      <dl data-confirmation-fields="" className={cn('grid gap-x-5 sm:grid-cols-2', fieldHeavy && 'lg:grid-cols-3', calm ? 'rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-1' : 'mt-4 rounded-xl border border-violet-100 bg-white px-3')}>
        {confirmation.fields.map((field) => <div key={field.label} className="min-w-0 border-b border-slate-200/70 py-2.5 text-sm last:border-b-0 sm:[&:nth-last-child(-n+2)]:border-b-0"><dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{field.label}</dt><dd className="mt-0.5 whitespace-pre-wrap font-semibold text-slate-900">{field.value}</dd></div>)}
        {confirmation.editableFields.map((field) => (
          <div key={field.key} className="min-w-0 border-b border-slate-200/70 py-2.5 text-sm last:border-b-0 sm:col-span-2">
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{field.label}</dt>
            <dd className="mt-0.5">
              {editingKey === field.key ? (
                <div className="flex flex-wrap items-center gap-2">
                  <EditableFieldInput field={field} value={editValues[field.key] ?? field.value} onChange={(next) => setEditValues((current) => ({ ...current, [field.key]: next }))} />
                  <button type="button" disabled={editSaving} onClick={() => void saveEdit(field.key)} className="min-h-8 rounded-lg bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50">{editSaving ? 'Saving…' : 'Save'}</button>
                  {(field.value || field.optional) && <button type="button" disabled={editSaving} onClick={() => { setEditingKey(null); setEditValues((current) => ({ ...current, [field.key]: field.value })); setEditError(null); }} className="min-h-8 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 disabled:opacity-50">Cancel</button>}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="whitespace-pre-wrap font-semibold text-slate-900">{editableFieldDisplay(field, field.value)}</span>
                  <button type="button" onClick={() => setEditingKey(field.key)} className="text-xs font-semibold text-teal-700 underline underline-offset-2">Edit</button>
                </div>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {editError && <p className="mt-2 text-sm text-red-700" role="alert">{editError}</p>}
      {requiresExplicitConsent && <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200/90 bg-slate-50/70 px-3 py-2.5 text-sm text-slate-700 transition-colors hover:border-teal-300/80"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700" /><span>{confirmation.consentText}</span></label>}
      {expired && <p className="mt-3 text-sm text-amber-700">This review expired. Ask again to use current settings.</p>}{error && <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3"><button type="button" disabled={saving} onClick={() => void cancel()} className="min-h-10 rounded-xl px-3.5 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button><button type="button" disabled={!effectiveConsent || saving || expired || Boolean(editingKey) || confirmation.editableFields.some((field) => !field.optional && !field.value)} onClick={() => void confirm()} className={cn('min-h-10 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50', /^delete\b/i.test(confirmation.confirmLabel) ? 'bg-red-700 hover:bg-red-800' : 'bg-teal-700 hover:bg-teal-800')}>{saving ? 'Working…' : confirmation.confirmLabel}</button></div>
    </section>
  );
}

// External review [P2]: once a confirmation is claimed, the execution
// transitions to RUNNING, but its resultJson.confirmation is left
// populated (the claim transaction only touches status/reasonCode) --
// so re-fetching the execution while a lease is stuck (a crashed request,
// a slow domain write) still returned a confirmation object, and
// ConfirmationCard doesn't check status before rendering "Confirmation
// required" over it, inviting a resubmit of something that may already
// be running or done. Rendered instead of ConfirmationCard whenever
// status is RUNNING with a confirmation still present.
//
// "Check status" resubmits confirmAskExecution with the SAME
// confirmationVersion (a fresh idempotencyKey is fine -- confirmAskExecution's
// receipt-recovery match is keyed on inputHash, which is derived from
// confirmationVersion/consent/binding/params, not the idempotencyKey), which
// is the actual recovery path this execution already supports
// (confirmAskExecution's recoveringClaim branch): if the original attempt's
// lease already expired, this re-claims it and safely replays the confirm
// through the domain command's own idempotency guard (e.g.
// confirmMaintenanceTaskComplete's completedByThisExecution check) rather
// than silently double-applying it; if the lease has not expired yet, the
// backend returns an explicit "already being completed" message instead
// of a duplicate action. Passively reading the execution instead (via
// getAskExecution) cannot make progress here at all -- the previously
// reported gap this review specifically named ("'Check action status' can
// simply return the same RUNNING state").
export function PendingOutcomeCard({ executionId, confirmationVersion, onCompleted, onAccessLost }: { executionId: string; confirmationVersion: number; onCompleted: (execution: AskExecutionResponse) => void; onAccessLost: () => void }) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    if (checking) return;
    setChecking(true); setError(null);
    try {
      const response = await api.confirmAskExecution(executionId, { confirmationVersion, idempotencyKey: newId(), consentConfirmed: true });
      if (!response.success || !response.data) throw new Error(response.message || "Could not check this action's status.");
      onCompleted(response.data);
    } catch (caught) {
      // External review [P1] follow-up: this card had no access-loss
      // handling at all, unlike ConfirmationCard's confirm/cancel/saveEdit --
      // an access-revoked "Check status" click just showed a generic error
      // beside the still-live, now-stale card instead of redacting it.
      if (ACCESS_LOST_CODES.includes(askFailureCode(caught) ?? '')) { onAccessLost(); return; }
      setError(caught instanceof Error ? caught.message : "Could not check this action's status.");
    } finally { setChecking(false); }
  };
  // ACUI-005: the outcome is reconciled, never re-offered as a second execution. Calm wording is shorter; the safeguard is the same.
  const calm = useCalmAnswers();
  if (calm) return (
    <section data-calm-outcome-unknown="" className="space-y-2 border-l-2 border-amber-300 pl-3">
      <p className="text-xs font-medium text-slate-500">Outcome not yet known</p>
      <p className="text-sm leading-5 text-slate-700">This may still be running, or it may have finished. Checking picks up the result and will not apply it twice.</p>
      <button type="button" disabled={checking} onClick={() => void check()} className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{checking ? 'Checking…' : 'Check status'}</button>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
    </section>
  );
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-amber-800">Outcome not yet known</p>
      <p className="mt-1 text-sm leading-5 text-slate-700">This action is still being processed. Checking will safely pick up its result if it already finished, or resume it if the previous attempt was interrupted -- it will not apply the action twice.</p>
      <button type="button" disabled={checking} onClick={() => void check()} className="mt-3 min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{checking ? 'Checking…' : 'Check status'}</button>
      {error && <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>}
    </section>
  );
}

export function InlineCaptureCard({
  executionId,
  request,
  onCompleted,
  autoFocus = false,
  propertyId,
  onScanLabel,
}: {
  executionId: string;
  request: AskCaptureRequest;
  onCompleted: (execution: AskExecutionResponse) => void;
  autoFocus?: boolean;
  propertyId?: string;
  /** Opens the appliance-label scan with what the form already holds. Given only where the scan is available (a selected home). */
  onScanLabel?: (opener: HTMLButtonElement, preset: AskLabelScanPreset) => void;
}) {
  const calm = useCalmAnswers();
  const containerRef = useAutoFocusFirstControl<HTMLElement>(autoFocus && !calm);
  const schema = request.inputSchema;
  const policy = capturePolicy[request.classification];
  const scalarCapture = schema.type !== 'RELATIONAL_UPDATE' && schema.type !== 'RELATIONAL_SELECT_CREATE' && schema.type !== 'GROUP';
  // UX-04: the homeowner can leave the one-question-at-a-time flow for the full form (and back); the entered values live above both.
  const [fullFormChosen, setFullFormChosen] = useState(() => FORM_FIRST_CAPTURE_KEYS.has(request.captureKey));
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const canonical = schema.type === 'RELATIONAL_UPDATE'
      ? schema.currentValues
      : request.currentAnswer && typeof request.currentAnswer === 'object' && !Array.isArray(request.currentAnswer)
        ? scalarCapture && (request.currentAnswer as Record<string, unknown>).value === null
          ? {}
          : request.currentAnswer as Record<string, unknown>
        : {};
    try {
      const stored = window.localStorage.getItem(captureDraftStorageKey(executionId, request.requirementId));
      return stored ? { ...canonical, ...JSON.parse(stored) as Record<string, unknown> } : canonical;
    } catch { return canonical; }
  });
  const [saving, setSaving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // One key per distinct answer: a retry of the same answer replays safely, while the next step of a multi-step form
  // (same card, different answer) is a new submission rather than an idempotency conflict.
  const answerKeys = useRef(new Map<string, string>());
  const idempotencyKeyFor = (answer: unknown): string => {
    const signature = JSON.stringify([request.requirementId, request.expectedContextVersion, answer]);
    const existing = answerKeys.current.get(signature);
    if (existing) return existing;
    const next = newId();
    answerKeys.current.set(signature, next);
    return next;
  };
  const [dismissed, setDismissed] = useState(false);
  const [sensitiveDataConfirmed, setSensitiveDataConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeGroupIndex, setActiveGroupIndex] = useState(0);
  const [groupValidationAttempted, setGroupValidationAttempted] = useState(false);
  useEffect(() => {
    window.localStorage.setItem(captureDraftStorageKey(executionId, request.requirementId), JSON.stringify(values));
  }, [executionId, request.requirementId, values]);
  if (dismissed) return null;
  if (schema.type === 'RELATIONAL_SELECT_CREATE') {
    const activeCreateFields = schema.createFields.filter((field) => {
      if (!field.when) return true;
      const actual = values[field.when.fieldKey];
      return field.when.operator === 'EQUALS' ? actual === field.when.value : actual !== field.when.value;
    });
    const missingCreateRequired = activeCreateFields.some((field) => {
      if (!field.required) return false;
      const value = values[field.key];
      if (value === undefined || value === '' || (value === null && !request.allowNotSure)) return true;
      if (field.inputSchema.type !== 'APPROXIMATE_DATE' || value === null) return false;
      if (typeof value !== 'object' || Array.isArray(value)) return true;
      const date = value as { precision?: string; value?: string; rangeEnd?: string };
      if (date.precision === 'UNKNOWN') return !request.allowNotSure;
      return !date.value || (date.precision === 'RANGE' && !date.rangeEnd);
    });

    const submitRelational = async (answer: Record<string, unknown>) => {
      if (saving) return;
      setSaving(true);
      setError(null);
      try {
        const response = await api.submitAskCapture(executionId, {
          requirementId: request.requirementId,
          captureKey: request.captureKey,
          expectedContextVersion: request.expectedContextVersion,
          idempotencyKey: idempotencyKeyFor(answer),
          answer,
          sensitiveDataConfirmed: request.sensitivity === 'FINANCIAL' || request.sensitivity === 'SECURITY' ? sensitiveDataConfirmed : undefined,
        });
        if (!response.success || !response.data) throw new Error(response.message || 'Could not save this home detail.');
        window.localStorage.removeItem(captureDraftStorageKey(executionId, request.requirementId));
        onCompleted(response.data);
        if (!['WORKFLOW_INPUT', 'SCENARIO_INPUT', 'PREFERENCE_INPUT'].includes(request.classification)) {
          window.dispatchEvent(new CustomEvent('property-context:updated', { detail: { contextVersion: response.data.contextVersion } }));
        }
      } catch (caught) {
        const refreshed = caught && typeof caught === 'object' && 'payload' in caught
          ? (caught as { payload?: { data?: AskExecutionResponse } }).payload?.data
          : undefined;
        if (refreshed?.executionId === executionId) {
          onCompleted(refreshed);
          setError('The home record changed while this form was open. Review the refreshed values and continue.');
        } else {
          setError(caught instanceof Error ? caught.message : 'Could not save this home detail.');
        }
      } finally {
        setSaving(false);
      }
    };

    return (
      <section ref={containerRef} className="rounded-2xl border border-sky-200 bg-sky-50/80 p-4" aria-busy={saving}>
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-sky-800">More information needed</p>
        <h3 className="mt-1 font-semibold text-slate-950">{request.title}</h3>
        <p className="mt-1 text-sm leading-5 text-slate-700">{request.question}</p>
        {schema.options.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold text-slate-600">{schema.selectLabel}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {schema.options.map((option) => (
                <button key={option.id} type="button" disabled={saving} onClick={() => void submitRelational({ mode: 'SELECT', entityId: option.id })} className="min-h-11 rounded-xl border border-sky-300 bg-white px-3 py-2 text-left text-sm font-medium text-sky-900 hover:bg-sky-100 disabled:opacity-50">
                  {option.label}
                  {option.description && <span className="block text-xs font-normal text-slate-500">{option.description}</span>}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="mt-5 border-t border-sky-100 pt-4">
          <p className="text-xs font-semibold text-slate-600">{schema.createLabel}</p>
          <div className="mt-3 space-y-4">
            {activeCreateFields.map((field) => <CaptureFieldControl key={field.key} field={field} value={values[field.key]} disabled={saving} allowNotSure={request.allowNotSure} propertyId={propertyId} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />)}
          </div>
          <button type="button" disabled={saving || missingCreateRequired} onClick={() => void submitRelational({ mode: 'CREATE', values })} className="mt-4 min-h-11 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : schema.createLabel}</button>
        </div>
        {error && <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>}
        {request.fallbackHref && <AskContextLink href={request.fallbackHref} onClick={() => void api.recordAskCaptureEvent(executionId, { requirementId: request.requirementId, captureKey: request.captureKey, event: 'FULL_FORM_OPENED' }).catch(() => undefined)} className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-teal-800 hover:underline">Open full form instead <ExternalLink className="h-4 w-4" /></AskContextLink>}
      </section>
    );
  }

  const fields = schema.type === 'RELATIONAL_UPDATE' || schema.type === 'GROUP'
    ? schema.fields
    : [{ key: 'value', label: 'Answer', required: true, inputSchema: schema, helpText: undefined, when: undefined }];

  const compactEventAdd = schema.type === 'GROUP' && request.captureKey === 'CAPTURE_EVENT_ADD';
  const compactActivationContext = schema.type === 'GROUP' && request.captureKey === 'ACTIVATION_CONTEXT_INPUTS' && request.requirementId === 'activation-trigger-details';
  // Work-item forms (snooze, due date, attach or remove evidence) can be abandoned before the review; nothing has been saved at this stage.
  const workItemForm = request.captureKey.startsWith('WORK_ITEM_');
  const compactWorkItemReschedule = schema.type === 'GROUP' && request.captureKey === 'WORK_ITEM_RESCHEDULE';
  const eventType = typeof values.type === 'string' ? values.type : null;
  const activeFields = fields.filter((field) => {
    if (!field.when) return true;
    const actual = values[field.when.fieldKey];
    return field.when.operator === 'EQUALS' ? actual === field.when.value : actual !== field.when.value;
  }).filter((field) => {
    if (!compactEventAdd || !eventType) return true;
    if (field.key === 'amount') return ['PURCHASE', 'REPAIR', 'MAINTENANCE', 'CLAIM', 'IMPROVEMENT', 'VALUE_UPDATE'].includes(eventType);
    if (field.key === 'providerName') return ['PURCHASE', 'REPAIR', 'MAINTENANCE', 'CLAIM', 'IMPROVEMENT', 'INSPECTION'].includes(eventType);
    return true;
  });
  const compactMaintenanceTask = schema.type === 'GROUP' && request.captureKey === 'MAINTENANCE_TASK_INPUTS';
  const compactInventoryCreate = schema.type === 'GROUP' && request.captureKey === 'INVENTORY_ITEM_CREATE_INPUTS';
  const compactInventoryCompletion = schema.type === 'GROUP' && request.captureKey === 'INVENTORY_ITEM_COMPLETE_DETAILS';
  const compactMaterialSpec = schema.type === 'GROUP' && request.captureKey === 'MATERIAL_SPEC_INPUTS';
  const compactPlantAdvisor = schema.type === 'GROUP' && request.captureKey === 'ROOM_PLANT_RECOMMENDATION_INPUTS';
  const compactServicePriceCheck = schema.type === 'GROUP' && request.captureKey === 'SERVICE_PRICE_CHECK_INPUTS';
  const compactOwnershipScenario = schema.type === 'GROUP' && request.captureKey === 'OWNERSHIP_COST_SCENARIO_INPUTS';
  const refinanceScenario = schema.type === 'GROUP' && request.captureKey === 'REFINANCE_SCENARIO_INPUTS';
  const sellHoldRentAssumptions = schema.type === 'GROUP' && request.captureKey === 'sell-hold-rent-assumptions';
  const financingProfile = schema.type === 'GROUP' && request.captureKey === 'FINANCING_PROFILE_UPDATE';
  const refinanceAlertSettings = schema.type === 'GROUP' && request.captureKey === 'REFINANCE_ALERT_SETTINGS_INPUTS';
  const decisionInputWorkflow = sellHoldRentAssumptions || financingProfile;
  const compactProjectCreate = schema.type === 'GROUP' && request.captureKey === 'PROJECT_TRACKER_CREATE_INPUTS';
  const compactProjectCommand = schema.type === 'GROUP' && request.captureKey === 'PROJECT_TRACKER_COMMAND_INPUTS';
  const compactContinuityPlan = schema.type === 'GROUP' && (request.captureKey === 'HOME_DIGITAL_WILL_EDITOR_INPUTS' || request.captureKey === 'HOME_DIGITAL_WILL_METADATA_INPUTS');
  const formGroups = schema.type === 'GROUP' ? schema.groups ?? [] : [];
  const activeGroup = formGroups[activeGroupIndex] ?? null;
  // Every structured workflow uses the shared compact field treatment. The
  // named flags below only own exceptional column spans; compactness itself is
  // structural, so a new tool cannot accidentally fall back to one padded
  // white card per field merely because its capture key was not added here.
  const compactWorkflow = schema.type === 'GROUP';
  const activationRecordIds = Array.isArray(values.recordIds) ? values.recordIds : [];
  const activationContextMissing = compactActivationContext && (!(typeof values.detail === 'string' && values.detail.trim()) && activationRecordIds.length === 0 || (activationRecordIds.length > 0 && !values.evidenceKind));
  const missingRequired = activationContextMissing || activeFields.some((field) => {
    if (!field.required) return false;
    const value = values[field.key];
    if (value === undefined || value === '') return true;
    if (value === null && !(field.inputSchema.type === 'BOOLEAN' && field.inputSchema.unknownLabel) && !request.allowNotSure) return true;
    if (field.inputSchema.type !== 'APPROXIMATE_DATE' || value === null) return false;
    if (typeof value !== 'object' || Array.isArray(value)) return true;
    const date = value as { precision?: string; value?: string; rangeEnd?: string };
    if (date.precision === 'UNKNOWN') return !request.allowNotSure;
    return !date.value || (date.precision === 'RANGE' && !date.rangeEnd);
  });
  const activeGroupFields = activeGroup ? activeFields.filter((field) => activeGroup.fieldKeys.includes(field.key)) : activeFields;
  const activeGroupMissingRequired = activeGroupFields.some((field) => {
    if (!field.required) return false;
    const value = values[field.key];
    if (value === undefined || value === '') return true;
    if (value === null && !(field.inputSchema.type === 'BOOLEAN' && field.inputSchema.unknownLabel) && !request.allowNotSure) return true;
    if (field.inputSchema.type !== 'APPROXIMATE_DATE' || value === null) return false;
    if (typeof value !== 'object' || Array.isArray(value)) return true;
    const date = value as { precision?: string; value?: string; rangeEnd?: string };
    return date.precision === 'UNKNOWN' ? !request.allowNotSure : !date.value || (date.precision === 'RANGE' && !date.rangeEnd);
  });
  const finalGroupActive = !activeGroup || activeGroupIndex === formGroups.length - 1;
  const recordedValues = request.currentAnswer && typeof request.currentAnswer === 'object' && !Array.isArray(request.currentAnswer)
    ? request.currentAnswer as Record<string, unknown>
    : {};
  const changedFieldCount = activeFields.filter((field) => JSON.stringify(values[field.key]) !== JSON.stringify(recordedValues[field.key])).length;
  const assumptionFieldByKey = new Map(activeFields.map((field) => [field.key, field]));
  const renderAssumptionRow = (key: string) => {
    const field = assumptionFieldByKey.get(key);
    if (!field) return null;
    const shortLabel = field.label.replace(/\s*\((?:\$|%|\$\/month)\)\s*$/i, '');
    const savedOverrideNote = field.helpText?.startsWith('Saved override') ? 'Saved override' : null;
    return <div key={key} className="min-w-0 space-y-1">
      <div className="flex items-baseline justify-between gap-2"><p className="truncate text-xs font-semibold text-slate-700">{shortLabel}</p>{savedOverrideNote && <span className="shrink-0 text-[10px] font-medium text-teal-700">{savedOverrideNote}</span>}</div>
      <CaptureFieldControl field={field} value={values[field.key]} disabled={saving || values.resetAll === 'YES'} allowNotSure={request.allowNotSure} bare dense propertyId={propertyId} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />
    </div>;
  };
  const renderFinancingRow = (key: string) => {
    const field = assumptionFieldByKey.get(key);
    if (!field) return null;
    const shortLabel = field.label.replace(/\s*\((?:\$|%|\$\/month)\)\s*$/i, '');
    return <div key={key} className="min-w-0 space-y-1">
      <p className="truncate text-xs font-semibold text-slate-700">{shortLabel}</p>
      <CaptureFieldControl field={field} value={values[field.key]} disabled={saving} allowNotSure={request.allowNotSure} bare dense propertyId={propertyId} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />
    </div>;
  };
  const renderFinancingChoice = (key: string) => {
    const field = assumptionFieldByKey.get(key);
    if (!field) return null;
    return <div key={key} className="space-y-1.5">
      <p className="text-xs font-semibold text-slate-700">{field.label}</p>
      <CaptureFieldControl field={field} value={values[field.key]} disabled={saving} allowNotSure={request.allowNotSure} bare dense propertyId={propertyId} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />
    </div>;
  };
  const renderPlantField = (key: string) => {
    const field = assumptionFieldByKey.get(key);
    if (!field) return null;
    if (key === 'hasPets') {
      return (
        <div>
          <CaptureFieldControl
            field={{ ...field, helpText: undefined }}
            value={values[field.key]}
            disabled={saving}
            allowNotSure={request.allowNotSure}
            compact
            propertyId={propertyId}
            onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
          />
          {field.helpText && <p className="mt-1 text-[11px] leading-4 text-slate-400">{field.helpText}</p>}
        </div>
      );
    }
    if (key === 'goals' && field.inputSchema.type === 'MULTI_SELECT') {
      const schema = field.inputSchema;
      const current = Array.isArray(values.goals) ? values.goals.filter((item): item is string => typeof item === 'string') : [];
      return (
        <fieldset className="min-w-0 border-0 p-0">
          <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
            <legend className="text-xs font-semibold leading-4 text-slate-800">{field.label}</legend>
            {field.helpText && <p className="text-xs leading-4 text-slate-500">{field.helpText}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {schema.options.map((option) => {
              const selected = current.includes(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  disabled={saving}
                  onClick={() => {
                    const next = selected ? current.filter((item) => item !== option.value) : [...current, option.value].slice(0, schema.maxItems);
                    setValues((prev) => ({ ...prev, goals: next }));
                  }}
                  className={cn(
                    'rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm',
                    selected ? 'border-teal-700 bg-teal-700 text-white shadow-2xs' : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:bg-teal-50',
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </fieldset>
      );
    }
    if (key === 'notes' && field.inputSchema.type === 'LONG_TEXT') {
      return (
        <div>
          <label htmlFor={`plant-notes-${executionId}`} className="mb-1 block text-xs font-semibold leading-4 text-slate-800">
            {field.label}
          </label>
          <textarea
            id={`plant-notes-${executionId}`}
            aria-label={field.label}
            rows={1}
            maxLength={field.inputSchema.maxLength}
            placeholder={field.helpText ?? 'For example, an AC vent, a narrow shelf or limited floor space.'}
            value={typeof values.notes === 'string' ? values.notes : ''}
            disabled={saving}
            onChange={(event) => setValues((current) => ({ ...current, notes: event.target.value }))}
            className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-600/15"
          />
        </div>
      );
    }
    return <CaptureFieldControl key={key} field={field} value={values[field.key]} disabled={saving} allowNotSure={request.allowNotSure} compact propertyId={propertyId} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />;
  };
  const plantRoomField = assumptionFieldByKey.get('roomId');
  const selectedPlantRoomLabel = plantRoomField?.inputSchema.type === 'SINGLE_SELECT' && typeof values.roomId === 'string'
    ? plantRoomField.inputSchema.options.find((opt) => opt.value === values.roomId)?.label ?? null
    : null;
  const plantLightField = assumptionFieldByKey.get('lightLevel');
  const selectedPlantLightLabel = plantLightField?.inputSchema.type === 'SINGLE_SELECT' && typeof values.lightLevel === 'string'
    ? plantLightField.inputSchema.options.find((opt) => opt.value === values.lightLevel)?.label ?? null
    : null;
  const serviceCategoryField = assumptionFieldByKey.get('serviceCategory');
  const selectedServiceLabel = serviceCategoryField?.inputSchema.type === 'SINGLE_SELECT' && typeof values.serviceCategory === 'string'
    ? serviceCategoryField.inputSchema.options.find((opt) => opt.value === values.serviceCategory)?.label ?? null
    : null;
  const formattedQuoteAmount = typeof values.quoteAmount === 'number' && Number.isFinite(values.quoteAmount) && values.quoteAmount > 0
    ? `$${values.quoteAmount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
    : null;
  const renderPriceCheckField = (key: string, defaultHelpText?: string) => {
    const field = assumptionFieldByKey.get(key);
    if (!field) return null;
    const normalizedField = defaultHelpText && !field.helpText ? { ...field, helpText: defaultHelpText } : field;
    return <CaptureFieldControl key={key} field={normalizedField} value={values[field.key]} disabled={saving} allowNotSure={request.allowNotSure} compact propertyId={propertyId} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />;
  };

  // `skipping` answers the question with the reserved skip marker: the server saves nothing and moves to the next question.
  const save = async (event: FormEvent | null, skipping = false, override?: Record<string, unknown>) => {
    event?.preventDefault();
    if (saving || (missingRequired && !skipping && !override)) return;
    setSaving(true);
    setError(null);
    try {
      const answer = skipping ? { $skip: true } : schema.type === 'RELATIONAL_UPDATE' ? { mode: 'UPDATE', entityId: schema.entityId, values: override ?? values } : override ?? values;
      const response = await api.submitAskCapture(executionId, {
        requirementId: request.requirementId,
        captureKey: request.captureKey,
        expectedContextVersion: request.expectedContextVersion,
        idempotencyKey: idempotencyKeyFor(answer),
        answer,
        sensitiveDataConfirmed: !skipping && (request.sensitivity === 'FINANCIAL' || request.sensitivity === 'SECURITY') ? sensitiveDataConfirmed : undefined,
      });
      if (!response.success || !response.data) throw new Error(response.message || 'Could not save this home detail.');
      window.localStorage.removeItem(captureDraftStorageKey(executionId, request.requirementId));
      onCompleted(response.data);
      if (!['WORKFLOW_INPUT', 'SCENARIO_INPUT', 'PREFERENCE_INPUT'].includes(request.classification)) {
        window.dispatchEvent(new CustomEvent('property-context:updated', {
          detail: { contextVersion: response.data.contextVersion },
        }));
      }
    } catch (caught) {
      const refreshed = caught && typeof caught === 'object' && 'payload' in caught
        ? (caught as { payload?: { data?: AskExecutionResponse } }).payload?.data
        : undefined;
      if (refreshed?.executionId === executionId) {
        onCompleted(refreshed);
        setError('The home record changed while this form was open. Review the refreshed values and continue.');
      } else {
        setError(caught instanceof Error ? caught.message : 'Could not save this home detail.');
      }
    } finally {
      setSaving(false);
    }
  };

  const cancelContinuityWorkflow = async (reason?: 'SWITCHED_TO_LABEL_SCAN') => {
    if (saving || cancelling) return;
    setCancelling(true);
    setError(null);
    try {
      const response = await (reason ? api.cancelAskExecution(executionId, { reason }) : api.cancelAskExecution(executionId));
      if (!response.success || !response.data) throw new Error(response.message || 'Could not cancel this workflow.');
      window.localStorage.removeItem(captureDraftStorageKey(executionId, request.requirementId));
      onCompleted(response.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not cancel this workflow.');
      setCancelling(false);
    }
  };

  // Shared RecordEditor (FRD v1.385): one existing record edited as a whole; the server sent the fields and the fresh values.
  if (request.editor) {
    const entered = request.currentAnswer && typeof request.currentAnswer === 'object' && !Array.isArray(request.currentAnswer)
      ? Object.fromEntries(Object.entries(request.currentAnswer as Record<string, unknown>).map(([key, value]) => [key, typeof value === 'string' ? value : ''])) as Record<string, string>
      : request.editor.original;
    const hoa = request.captureKey === 'HOA_ASSOCIATION';
    return <RecordEditor mode={request.editor.mode ?? (hoa && !request.editor.original.name ? 'add' : 'edit')} saveLabel={request.editor.saveLabel} editor={request.editor} initialValues={entered} crossFieldErrors={request.captureKey === 'WARRANTY_UPDATE_INPUTS' ? warrantyDateOrder : hoa ? hoaDuesPair : undefined} title={request.title} saving={saving} cancelling={cancelling} error={error} autoFocus={autoFocus}
      sensitiveConsent={request.sensitivity === 'FINANCIAL' || request.sensitivity === 'SECURITY' ? { checked: sensitiveDataConfirmed, label: 'I’m ready to review these financial details.', onChange: setSensitiveDataConfirmed } : undefined}
      onSubmit={(editorValues) => void save(null, false, editorValues)} onCancel={() => void cancelContinuityWorkflow()} />;
  }

  // Item coverage is one record-level decision. Keep its source and the conditional insurance/warranty details in the
  // same shared editor instead of presenting every field as an unrelated card.
  if (schema.type === 'RELATIONAL_UPDATE' && request.captureKey === 'INVENTORY_ITEM_COVERAGE_EVIDENCE') {
    const sectionFor = (key: string) => key === 'coverageChoice' ? 'source' : key.startsWith('insurance') || key === 'carrierName' ? 'insurance' : 'warranty';
    const kindFor = (field: typeof schema.fields[number]): AskRecordEditorField['kind'] => {
      if (field.key.endsWith('StartDate') || field.key.endsWith('ExpiryDate')) return 'DATE';
      if (field.inputSchema.type === 'SINGLE_SELECT') return 'SELECT';
      if (field.inputSchema.type === 'DECIMAL' && field.inputSchema.unit === 'USD') return 'MONEY';
      return 'TEXT';
    };
    const editorFields: AskRecordEditorField[] = schema.fields.map((field) => {
      const options = field.inputSchema.type === 'SINGLE_SELECT'
        ? field.inputSchema.options.map((option) => ({ ...option, label: option.label === option.value ? friendlyEnumLabel(option.value) : option.label }))
        : undefined;
      const conditionalValue = field.when?.operator === 'EQUALS' && typeof field.when.value === 'string' ? field.when.value : null;
      return {
        key: field.key,
        label: field.key === 'coverageChoice' ? 'Coverage source' : field.label,
        shortLabel: field.key === 'coverageChoice' ? 'coverage source' : field.label.toLowerCase(),
        kind: kindFor(field),
        section: sectionFor(field.key),
        required: field.required,
        ...(field.inputSchema.type === 'SHORT_TEXT' ? { maxLength: field.inputSchema.maxLength } : {}),
        ...(options ? { options } : {}),
        ...(field.key === 'coverageChoice' ? { helpText: 'Choose existing coverage, record new coverage, or confirm that coverage is unknown or unavailable.' } : {}),
        ...(conditionalValue ? { visibleWhen: { field: field.when!.fieldKey, in: [conditionalValue] } } : {}),
      };
    });
    const asStrings = (source: Record<string, unknown>) => Object.fromEntries(editorFields.map((field) => {
      const raw = source[field.key];
      return [field.key, raw === null || raw === undefined ? '' : String(raw)];
    }));
    const coverageEditor: AskRecordEditor = {
      recordLabel: request.title,
      saveLabel: 'Save coverage',
      sections: [
        { id: 'source', title: 'Coverage source' },
        { id: 'insurance', title: 'Insurance policy' },
        { id: 'warranty', title: 'Warranty' },
      ],
      fields: editorFields,
      original: asStrings(schema.currentValues),
    };
    return <RecordEditor mode="edit" savesOnSubmit saveLabel={coverageEditor.saveLabel} editor={coverageEditor} initialValues={asStrings(values)} title={request.title} saving={saving} cancelling={cancelling} error={error} autoFocus={autoFocus}
      crossFieldErrors={coverageDateOrder} sensitiveConsent={{ checked: sensitiveDataConfirmed, label: 'I want to save this coverage information.', onChange: setSensitiveDataConfirmed }}
      onSubmit={(entered) => void save(null, false, entered)} onCancel={() => void cancelContinuityWorkflow()} />;
  }

  // Record warranty, formerly "Add a warranty" (FRD v1.385): the same RecordEditor as Edit warranty, started empty, so the two forms cannot drift apart.
  if (schema.type === 'GROUP' && request.captureKey === 'CAPTURE_WARRANTY_EDIT') {
    const keyed = (key: string) => schema.fields.find((field) => field.key === key);
    const sectionOf: Record<string, string> = { providerName: 'warranty', category: 'warranty', policyNumber: 'warranty', coverageDetails: 'coverage', startDate: 'dates-cost', expiryDate: 'dates-cost', cost: 'dates-cost' };
    const kindOf = (field: { inputSchema: { type: string } }) => field.inputSchema.type === 'SINGLE_SELECT' ? 'SELECT' : field.inputSchema.type === 'LONG_TEXT' ? 'TEXTAREA' : field.inputSchema.type === 'APPROXIMATE_DATE' ? 'DATE' : field.inputSchema.type === 'MONEY' ? 'MONEY' : 'TEXT';
    const fields = ['providerName', 'category', 'policyNumber', 'coverageDetails', 'startDate', 'expiryDate', 'cost'].flatMap((key) => {
      const field = keyed(key);
      if (!field) return [];
      const inputSchema = field.inputSchema as { options?: Array<{ label: string; value: string }>; maxLength?: number };
      return [{
        key, label: field.label.replace(/ \(estimated\)$/, ''), kind: kindOf(field) as 'TEXT', section: sectionOf[key], required: field.required,
        ...(inputSchema.options ? { options: inputSchema.options } : {}), ...(inputSchema.maxLength ? { maxLength: inputSchema.maxLength } : {}),
        ...(field.helpText ? { helpText: field.helpText } : {}),
        ...(key === 'expiryDate' ? { pastDateNote: 'This date has already passed, so the warranty will show as expired.' } : {}),
      }];
    });
    const current = (request.currentAnswer ?? {}) as Record<string, unknown>;
    const initial = Object.fromEntries(fields.map((field) => {
      const raw = current[field.key];
      const text = raw && typeof raw === 'object' ? String((raw as { value?: unknown }).value ?? '') : raw === null || raw === undefined ? '' : String(raw);
      return [field.key, text];
    })) as Record<string, string>;
    const addEditor = {
      recordLabel: request.title, fields, original: initial,
      sections: [{ id: 'warranty', title: 'Warranty' }, { id: 'coverage', title: 'Coverage' }, { id: 'dates-cost', title: 'Dates and cost' }],
    };
    const toAnswer = (entered: Record<string, string>) => ({
      ...entered,
      startDate: { precision: 'EXACT_DATE', value: entered.startDate }, expiryDate: { precision: 'EXACT_DATE', value: entered.expiryDate },
      cost: entered.cost ? Number(entered.cost) : null,
    });
    return <RecordEditor mode="add" editor={addEditor} initialValues={initial} title={request.title} saving={saving} cancelling={cancelling} error={error} autoFocus={autoFocus}
      crossFieldErrors={warrantyDateOrder} onSubmit={(entered) => void save(null, false, toAnswer(entered))} onCancel={() => void cancelContinuityWorkflow()} />;
  }

  // FRD §11.12 IW-CONV-004: a plain workflow group is asked one question at a time, then submitted as the same single request.
  if (calm && request.presentation !== 'FORM' && !fullFormChosen && canAskConversationally(request) && schema.type === 'GROUP') {
    return <ConversationalCapture request={request} fields={schema.fields} values={values} saving={saving} error={error} autoFocus={autoFocus} onSwitchToForm={() => setFullFormChosen(true)}
      onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))} onSubmit={(final) => void save(null, false, final)}
      onCancel={(workItemForm || request.classification === 'WORKFLOW_INPUT') ? () => void cancelContinuityWorkflow() : undefined} cancelling={cancelling} />;
  }

  return (<>
    {/* Browser run 2026-12-16: a form-first capture (add a room, add an item) opens as the form, so the switch back to one-at-a-time was a stray link. */}
    {fullFormChosen && !FORM_FIRST_CAPTURE_KEYS.has(request.captureKey) && calm && request.presentation !== 'FORM' && canAskConversationally(request) && <div className="mb-2"><button type="button" disabled={saving} onClick={() => setFullFormChosen(false)} className="min-h-9 rounded-lg px-2 text-sm font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50">Ask one at a time</button></div>}
    <form ref={containerRef as unknown as Ref<HTMLFormElement>} onSubmit={save} className={cn('rounded-2xl border', decisionInputWorkflow ? 'mx-auto mb-6 w-full max-w-[880px] border-slate-200 bg-white p-4 shadow-sm' : refinanceScenario ? 'mx-auto w-full max-w-[820px] border-teal-200/80 bg-gradient-to-br from-white via-white to-teal-50/50 p-4 shadow-sm sm:p-5' : compactContinuityPlan ? 'mx-auto w-full max-w-[820px] border-slate-200 bg-white p-4 shadow-sm sm:p-5' : compactPlantAdvisor ? cn(PLANT_ADVISOR_WORKFLOW_WIDTH_CLASS, 'border-slate-200/90 bg-white p-4 shadow-2xs sm:p-5') : compactServicePriceCheck ? 'w-full max-w-[780px] border-slate-200/90 bg-white p-4 shadow-2xs sm:p-5' : compactInventoryCreate ? 'w-full max-w-[720px] border-slate-200/90 bg-white p-4 shadow-2xs sm:p-5' : compactWorkItemReschedule ? 'mx-auto w-full max-w-[680px] border-sky-200 bg-sky-50/80 p-4 sm:p-5' : compactEventAdd ? 'border-slate-200 bg-white p-4 shadow-sm sm:p-5' : compactProjectCreate ? 'p-3 sm:p-4' : 'p-4', !decisionInputWorkflow && !refinanceScenario && !compactContinuityPlan && !compactPlantAdvisor && !compactServicePriceCheck && !compactInventoryCreate && !compactWorkItemReschedule && !compactEventAdd && policy.border)} aria-busy={saving || cancelling} aria-label={request.title} data-refinance-scenario-planner={refinanceScenario ? '' : undefined} data-home-continuity-capture={compactContinuityPlan ? '' : undefined} data-work-item-reschedule={compactWorkItemReschedule ? '' : undefined} data-service-price-check-capture={compactServicePriceCheck ? '' : undefined} data-plant-advisor-capture={compactPlantAdvisor ? '' : undefined} data-decision-input-workflow={decisionInputWorkflow ? request.captureKey : undefined}>
      {compactWorkItemReschedule ? (
        <div>
          <h3 className="text-lg font-semibold tracking-tight text-slate-950">{request.title}</h3>
          <p className="mt-1 text-sm font-medium text-slate-700">{request.question}</p>
          {request.helpText && <p className="mt-1 text-xs text-slate-500">{request.helpText}</p>}
          {request.destinationLabel && <p className="mt-2 text-xs font-medium text-sky-900">{request.destinationLabel}.</p>}
        </div>
      ) : compactServicePriceCheck ? (
        <div className="border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-900 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-teal-100">
              Service Price Radar
            </span>
            {selectedServiceLabel && formattedQuoteAmount ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-emerald-900">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                {selectedServiceLabel} · {formattedQuoteAmount}
              </span>
            ) : selectedServiceLabel || formattedQuoteAmount ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50/80 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-teal-900">
                {selectedServiceLabel ?? formattedQuoteAmount}
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                Step 1 of 2 · Quote details
              </span>
            )}
          </div>
          <h3 className="mt-1.5 text-base font-bold tracking-tight text-slate-950 sm:text-lg">{request.title}</h3>
          <p className="mt-0.5 text-xs font-medium text-slate-700 sm:text-sm">{request.question}</p>
          {request.helpText && <p className="mt-0.5 text-xs leading-5 text-slate-500">{request.helpText}</p>}
        </div>
      ) : compactEventAdd || compactProjectCreate ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className={compactEventAdd ? 'text-lg font-semibold tracking-tight text-slate-950' : 'text-sm font-semibold text-slate-950'}>{compactEventAdd ? 'Add a timeline event' : 'Project setup'}</p>
          <p className="text-xs leading-4 text-slate-600">{compactEventAdd ? 'Nothing is saved until you review and confirm.' : 'Add the essentials and one real milestone. You’ll review before anything is created.'}</p>
        </div>
      ) : compactPlantAdvisor ? (
        <div className="border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-900 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-teal-100">
              <Leaf className="h-3 w-3 text-emerald-300" aria-hidden="true" />
              Plant Advisor
            </span>
            {selectedPlantRoomLabel && selectedPlantLightLabel ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-900">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                {selectedPlantRoomLabel} · {selectedPlantLightLabel} light
              </span>
            ) : selectedPlantRoomLabel || selectedPlantLightLabel ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50/80 px-2.5 py-0.5 text-xs font-semibold text-teal-900">
                {selectedPlantRoomLabel ?? `${selectedPlantLightLabel} light`}
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                Step 1 of 2 · Room conditions
              </span>
            )}
          </div>
          <h3 className="mt-1.5 text-base font-bold tracking-tight text-slate-950 sm:text-lg">{request.title}</h3>
          <p className="mt-0.5 text-xs leading-5 text-slate-600 sm:text-sm">Tell Cozy about the room. You’ll review before its recommendations change.</p>
        </div>
      ) : compactContinuityPlan ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div><p className="text-xs font-bold uppercase tracking-[0.12em] text-teal-700">Home Continuity Plan</p><h3 className="mt-1 text-lg font-semibold tracking-tight text-slate-950">{request.title}</h3><p className="mt-1 text-sm text-slate-500">Nothing is saved until you review and confirm.</p></div>
          {activeGroup && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">Step {activeGroupIndex + 1} of {formGroups.length}</span>}
        </div>
      ) : decisionInputWorkflow ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold tracking-tight text-slate-950">{request.title}</h3>
            <p className="mt-0.5 text-xs leading-4 text-slate-600">{request.helpText}</p>
          </div>
          <span className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', changedFieldCount ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-600')}>{changedFieldCount ? `${changedFieldCount} changed` : 'No changes yet'}</span>
        </div>
      ) : refinanceScenario ? (
        <div className="border-b border-teal-100 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-teal-900 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-teal-100">Mortgage Refinance Radar</span>
            <span className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800">Private what-if · Nothing saved</span>
          </div>
          <h3 className="mt-3 text-xl font-semibold tracking-[-0.02em] text-[#0F241D] sm:text-2xl">{request.title}</h3>
          <p className="mt-1 text-sm leading-6 text-slate-600">{request.question} Change any assumption, then compare the result with your current mortgage.</p>
        </div>
      ) : compactInventoryCreate ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold tracking-tight text-slate-950 sm:text-lg">{request.title}</h3>
            <p className="mt-0.5 text-xs leading-5 text-slate-500 sm:text-sm">{onScanLabel ? 'Enter the name, category, and room, or scan the appliance label' : 'Enter the name, category, and room'} — you’ll review before saving.</p>
          </div>
          {/* Scanning was only in the message bar and never reached this form (owner report 2026-12-28). The scan reads the label into its own draft item,
              so the form steps aside: the room picked and any name typed go with it, and this form is cancelled so only one item is proposed. */}
          {onScanLabel && <button type="button" disabled={saving || cancelling} data-ask-scan-label="" onClick={(event) => {
            const roomId = typeof values.roomId === 'string' && values.roomId && values.roomId !== INVENTORY_NO_ROOM_VALUE && values.roomId !== INVENTORY_NEW_ROOM_VALUE ? values.roomId : null;
            const name = typeof values.name === 'string' && values.name.trim() ? values.name.trim() : null;
            onScanLabel(event.currentTarget, { roomId, name });
            window.localStorage.removeItem(captureDraftStorageKey(executionId, request.requirementId));
            void cancelContinuityWorkflow('SWITCHED_TO_LABEL_SCAN');
          }} className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:border-teal-300 hover:bg-teal-50/50 disabled:opacity-50">
            <Camera className="h-4 w-4" aria-hidden="true" />Scan the label instead
          </button>}
        </div>
      ) : (
        <>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-sky-800">{policy.eyebrow}</p>
          <h3 className="mt-1 font-semibold text-slate-950">{request.title}</h3>
          <p className="mt-1 text-sm leading-5 text-slate-700">{request.question}</p>
          {request.helpText && <p className="mt-1 text-xs leading-5 text-slate-500">{request.helpText}</p>}
          {policy.note && <p className="mt-2 text-xs font-semibold leading-5 text-slate-700">{policy.note}</p>}
          {request.destinationLabel && <p className="mt-2 text-xs font-medium text-sky-900">{request.classification === 'WORKFLOW_INPUT' ? `${request.destinationLabel}.` : `${request.destinationLabel} after you continue.`}</p>}
        </>
      )}
      <div className={sellHoldRentAssumptions || financingProfile ? 'mt-4' : refinanceScenario ? 'mt-4 grid gap-3 sm:grid-cols-2' : compactEventAdd || compactProjectCreate ? 'mt-3 grid gap-x-3 gap-y-2.5 md:grid-cols-6' : compactInventoryCompletion ? 'mt-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3' : compactWorkItemReschedule ? 'mt-4 max-w-md' : compactServicePriceCheck || compactPlantAdvisor ? 'mt-3' : compactWorkflow ? 'mt-4 grid gap-3 md:grid-cols-2' : 'mt-4 space-y-4'} data-compact-capture={compactActivationContext ? 'activation-context' : refinanceScenario ? 'refinance-scenario' : sellHoldRentAssumptions ? 'sell-hold-rent-assumptions' : financingProfile ? 'financing-profile' : compactContinuityPlan ? 'home-continuity-plan' : compactMaintenanceTask ? 'maintenance-task' : compactInventoryCreate ? 'inventory-item-create' : compactInventoryCompletion ? 'inventory-item-completion' : compactMaterialSpec ? 'material-spec' : compactPlantAdvisor ? 'plant-advisor' : compactServicePriceCheck ? 'service-price-check' : compactOwnershipScenario ? 'ownership-cost-scenario' : compactEventAdd ? 'timeline-event' : compactProjectCreate ? 'project-create' : compactProjectCommand ? 'project-command' : compactWorkItemReschedule ? 'work-item-reschedule' : undefined}>
        {activeGroup && !compactActivationContext && <div className={compactProjectCreate || compactEventAdd ? 'md:col-span-6' : 'md:col-span-2'}>
          <div className="mb-3 flex items-start justify-between gap-3">
            <div><p className="text-sm font-semibold text-slate-950">{activeGroup.title}</p>{activeGroup.description && <p className="mt-0.5 text-xs text-slate-500">{activeGroup.description}</p>}</div>
            {!compactContinuityPlan && <span className="shrink-0 text-xs font-semibold text-slate-500">Step {activeGroupIndex + 1} of {formGroups.length}</span>}
          </div>
          <ol className={cn('flex', compactContinuityPlan ? 'gap-3 border-b border-slate-100 pb-3' : 'gap-1')} aria-label="Completion form progress">{formGroups.map((group, index) => <li key={group.id} aria-current={index === activeGroupIndex ? 'step' : undefined} className={cn(compactContinuityPlan ? 'flex min-w-0 flex-1 items-center gap-2 text-xs font-semibold' : 'h-1.5 flex-1 rounded-full', compactContinuityPlan ? index === activeGroupIndex ? 'text-teal-800' : index < activeGroupIndex ? 'text-slate-700' : 'text-slate-400' : index <= activeGroupIndex ? 'bg-teal-700' : 'bg-slate-200')}><span className={compactContinuityPlan ? cn('grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px]', index <= activeGroupIndex ? 'bg-teal-700 text-white' : 'bg-slate-200 text-slate-500') : 'sr-only'}>{compactContinuityPlan ? index + 1 : group.title}</span>{compactContinuityPlan && <span className="truncate">{group.title}</span>}</li>)}</ol>
        </div>}
        {compactActivationContext ? <div className="space-y-3 md:col-span-2">
          {activeGroupFields.filter((field) => field.key === 'detail').map((field) => <CaptureFieldControl key={field.key} field={field} value={values[field.key]} disabled={saving} allowNotSure={request.allowNotSure} compact propertyId={propertyId} siblingValues={values} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />)}
          <details className="rounded-xl border border-sky-200 bg-white/70 p-3">
            <summary className="cursor-pointer text-sm font-semibold text-teal-800">Attach supporting evidence <span className="font-normal text-slate-500">(optional)</span></summary>
            <p className="mt-2 text-xs text-slate-500">Choose the evidence type before selecting or uploading a Home Record.</p>
            <div className="mt-3 grid gap-3 md:grid-cols-2">{activeGroupFields.filter((field) => field.key !== 'detail').map((field) => <CaptureFieldControl key={field.key} field={field} value={values[field.key]} disabled={saving} allowNotSure={request.allowNotSure} compact propertyId={propertyId} siblingValues={values} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />)}</div>
          </details>
        </div> : compactServicePriceCheck ? <div className="space-y-3" data-service-price-check-redesign="compact">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <div>{renderPriceCheckField('serviceCategory')}</div>
            <div>{renderPriceCheckField('serviceLabelRaw')}</div>
          </div>
          <div className="grid gap-x-4 gap-y-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
            <div>{renderPriceCheckField('quoteAmount')}</div>
            <div>{renderPriceCheckField('quoteVendorName', 'Optional: contractor or company name.')}</div>
          </div>
        </div> : compactPlantAdvisor ? <div className="space-y-3 md:col-span-2" data-plant-advisor-redesign="compact">
          <div className="space-y-3" aria-label="Room and growing conditions">
            <div>{renderPlantField('roomId')}</div>
            <div className="border-t border-slate-100 pt-2.5">{renderPlantField('lightLevel')}</div>
            <div className="grid gap-3 border-t border-slate-100 pt-2.5 sm:grid-cols-2">
              <div>{renderPlantField('hasPets')}</div>
              <div>{renderPlantField('maintenancePreference')}</div>
            </div>
          </div>
          <section aria-label="Optional plant goals" className="border-t border-slate-100 pt-2.5">{renderPlantField('goals')}</section>
          <div className="border-t border-slate-100 pt-2.5">{renderPlantField('notes')}</div>
        </div> : sellHoldRentAssumptions ? <div className="space-y-3">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Property, rent, and growth">
            {renderAssumptionRow('homeValueNow')}{renderAssumptionRow('monthlyRentNow')}{renderAssumptionRow('appreciationPct')}{renderAssumptionRow('rentGrowthPct')}
          </div>
          <div className="grid gap-x-4 gap-y-3 border-t border-slate-100 pt-3 sm:grid-cols-3" aria-label="Selling and rental costs">
            {renderAssumptionRow('sellingCostPct')}{renderAssumptionRow('vacancyPct')}{renderAssumptionRow('managementPct')}
          </div>
        </div> : financingProfile ? <div className="space-y-3">
          {activeGroupIndex === 0 && <>
            {renderFinancingChoice('mortgageStatus')}
            <div className="grid gap-x-4 gap-y-3 border-t border-slate-100 pt-3 sm:grid-cols-2">{renderFinancingRow('purchasePrice')}{renderFinancingRow('purchaseDate')}</div>
          </>}
          {activeGroupIndex === 1 && <>
            {renderFinancingChoice('mortgageType')}
            <div className="grid gap-x-4 gap-y-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-3">{['originalBalance', 'currentBalance', 'balanceAsOf', 'ratePct', 'remainingYears', 'monthlyPayment'].map(renderFinancingRow)}</div>
          </>}
          {activeGroupIndex === 2 && <>
            <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">{renderFinancingChoice('hasSecondMortgage')}{renderFinancingChoice('hasPMI')}</div>
            <div className="border-t border-slate-100 pt-3 sm:max-w-xs">{renderFinancingRow('secondBalance')}</div>
          </>}
        </div> : compactInventoryCreate ? (() => {
          const fieldByKey = new Map(activeGroupFields.map((field) => [field.key, field]));
          const optionalFields = activeGroupFields.filter((field) => !field.required && field.key !== 'newRoomName');
          const filledOptionalCount = optionalFields.filter((field) => values[field.key] !== null && values[field.key] !== undefined && values[field.key] !== '').length;
          const inventoryPlaceholder: Record<string, string> = {
            name: 'e.g., Bosch dishwasher, LG washer',
            category: 'Choose a category…',
            roomId: 'Choose a room…',
            brand: 'e.g., Bosch, LG',
            model: 'e.g., SHPM88Z75N',
            serialNo: 'Serial number',
            notes: 'Purchase, condition, service, or warranty notes',
          };
          const renderInventoryField = (key: string, opts?: { selectAs?: 'chips' | 'dropdown'; hideHelpText?: boolean }) => {
            const field = fieldByKey.get(key);
            if (!field) return null;
            return (
              <CaptureFieldControl
                key={field.key}
                field={field}
                value={values[field.key]}
                disabled={saving}
                allowNotSure={request.allowNotSure}
                compact
                placeholder={inventoryPlaceholder[field.key]}
                selectAs={opts?.selectAs}
                hideHelpText={opts?.hideHelpText}
                propertyId={propertyId}
                siblingValues={values}
                onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
              />
            );
          };
          const roomField = fieldByKey.get('roomId');
          const roomSelectAs = roomField?.inputSchema.type === 'SINGLE_SELECT' && roomField.inputSchema.options.length > 7 ? 'dropdown' : 'chips';
          const placedKeys = new Set(['name', 'category', 'roomId', 'newRoomType', 'newRoomName', 'brand', 'model', 'serialNo', 'condition', 'purchasedOn', 'installedOn', 'lastServicedOn', 'purchaseCostUsd', 'replacementCostUsd', 'notes']);
          const extraRequired = activeGroupFields.filter((field) => field.required && !placedKeys.has(field.key));
          const extraOptional = optionalFields.filter((field) => !placedKeys.has(field.key));
          return <div className="space-y-3.5 md:col-span-2">
            <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
              <div>{renderInventoryField('name')}</div>
              <div>{renderInventoryField('category', { selectAs: 'dropdown' })}</div>
            </div>
            {roomField && <div>{renderInventoryField('roomId', { selectAs: roomSelectAs })}</div>}
            {fieldByKey.has('newRoomType') && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>{renderInventoryField('newRoomType', { selectAs: 'dropdown' })}</div>
                <div>{renderInventoryField('newRoomName')}</div>
              </div>
            )}
            {extraRequired.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {extraRequired.map((field) => renderInventoryField(field.key))}
              </div>
            )}
            {optionalFields.length > 0 && (
              <details open={filledOptionalCount > 0} className="group rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-2.5">
                <summary className="flex cursor-pointer list-none select-none items-center justify-between gap-2 text-xs font-semibold text-slate-700 hover:text-teal-800 [&::-webkit-details-marker]:hidden">
                  <span>Add brand, model, dates, or cost <span className="font-normal text-slate-500">(optional{filledOptionalCount > 0 ? ` · ${filledOptionalCount} added` : ''})</span></span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="mt-3 space-y-3 border-t border-slate-200/70 pt-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>{renderInventoryField('brand', { hideHelpText: true })}</div>
                    <div>{renderInventoryField('model', { hideHelpText: true })}</div>
                    <div>{renderInventoryField('serialNo', { hideHelpText: true })}</div>
                  </div>
                  {fieldByKey.has('condition') && (
                    <div>{renderInventoryField('condition', { hideHelpText: true })}</div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>{renderInventoryField('purchasedOn', { hideHelpText: true })}</div>
                    {fieldByKey.has('installedOn') && <div>{renderInventoryField('installedOn', { hideHelpText: true })}</div>}
                    <div>{renderInventoryField('lastServicedOn', { hideHelpText: true })}</div>
                    <div>{renderInventoryField('purchaseCostUsd', { hideHelpText: true })}</div>
                    <div>{renderInventoryField('replacementCostUsd', { hideHelpText: true })}</div>
                  </div>
                  {fieldByKey.has('notes') && (
                    <div>{renderInventoryField('notes', { hideHelpText: true })}</div>
                  )}
                  {extraOptional.length > 0 && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {extraOptional.map((field) => renderInventoryField(field.key, { hideHelpText: true }))}
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>;
        })() : activeGroupFields.map((field, fieldIndex) => {
          const inventoryCreateFullWidth = compactInventoryCreate && (field.key === 'name' || field.key === 'category');
          const fullWidth = compactMaintenanceTask
            ? field.key === 'title' || field.key === 'description'
            : inventoryCreateFullWidth
              || (compactMaterialSpec && ['category', 'label', 'roomId', 'supplier', 'notes'].includes(field.key))
              || (compactPlantAdvisor && ['goals', 'notes'].includes(field.key))
              || (compactOwnershipScenario && field.key === 'name')
              || (sellHoldRentAssumptions && field.key === 'resetAll')
              || (financingProfile && ['mortgageStatus', 'mortgageType'].includes(field.key))
              || (compactEventAdd && ['title', 'type', 'summary'].includes(field.key))
              || (compactProjectCreate && field.key === 'projectType')
              || (compactContinuityPlan && (['content', 'summary', 'notes', 'targetSectionId'].includes(field.key) || (request.requirementId.includes('entry') && field.key === 'title')))
              || (compactProjectCommand && (field.inputSchema.type === 'LONG_TEXT' || (field.inputSchema.type === 'SINGLE_SELECT' && field.inputSchema.options.length > 3)));
          const fieldLayout = compactEventAdd
            ? fullWidth ? 'md:col-span-6' : 'md:col-span-2'
            : compactProjectCreate
              ? fullWidth ? 'md:col-span-6'
                : ['name', 'fulfillmentMode', 'contractorName', 'permitApplicability', 'permitApplicabilityBasis', 'hoaApplicability', 'hoaApplicabilityBasis'].includes(field.key) ? 'md:col-span-3'
                  : field.key === 'initialMilestoneName' ? 'md:col-span-4' : 'md:col-span-2'
            : fullWidth ? 'md:col-span-2' : undefined;
          const assumptionsSection = sellHoldRentAssumptions
            ? field.key === 'homeValueNow' ? 'Property and rent' : field.key === 'appreciationPct' ? 'Growth assumptions' : field.key === 'sellingCostPct' ? 'Selling and rental costs' : field.key === 'resetAll' ? 'Defaults' : null
            : null;
          return <div key={field.key} className={fieldLayout}>
            {assumptionsSection && <div className={cn('mb-2', fieldIndex > 0 && 'mt-2', field.key !== 'resetAll' && 'md:col-span-2')}><p className="text-sm font-semibold text-slate-950">{assumptionsSection}</p>{field.key === 'homeValueNow' && <p className="mt-0.5 text-xs text-slate-500">Use values for the planning case you want to compare.</p>}</div>}
            {compactContinuityPlan ? <HomeContinuityCaptureField field={field} value={values[field.key]} disabled={saving || cancelling} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} /> : <CaptureFieldControl field={field} value={values[field.key]} disabled={saving} allowNotSure={request.allowNotSure} buyerAppointment={(request.captureKey === 'BUYER_SETUP_INSPECTION_PLAN' || request.captureKey === 'BUYER_WALKTHROUGH_PLAN') && field.key.endsWith('Date')} compact={compactWorkflow} dense={decisionInputWorkflow} propertyId={propertyId} siblingValues={values} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />}
          </div>;
        })}
      </div>
      {refinanceAlertSettings && values.pushEnabled === true && (
        <section className="mt-4 rounded-xl border border-sky-200 bg-sky-50/70 p-3" aria-label="Push delivery on this device">
          <p className="mb-2 text-xs text-slate-600">
            Push alerts also need this browser to be registered. This permission applies only to this device; your refinance preference is saved separately after review and confirmation.
          </p>
          <PushNotificationSetting />
        </section>
      )}
      {error && <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>}
      {(request.sensitivity === 'FINANCIAL' || request.sensitivity === 'SECURITY') && !refinanceScenario && (!compactContinuityPlan || finalGroupActive) && (!financingProfile || finalGroupActive) && (
        <label className={cn('flex cursor-pointer items-center gap-2.5 rounded-xl border border-sky-200 bg-white text-slate-700', sellHoldRentAssumptions ? 'mt-3 px-3 py-2 text-xs' : 'mt-4 items-start gap-3 p-3 text-sm')}>
          <input type="checkbox" checked={sensitiveDataConfirmed} onChange={(event) => setSensitiveDataConfirmed(event.target.checked)} className="h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700" />
          <span>{request.confirmationText ?? 'I confirm this information can be saved to the home record.'}</span>
        </label>
      )}
      <div className={cn('flex flex-wrap items-center gap-2', (refinanceScenario || decisionInputWorkflow || compactContinuityPlan || compactPlantAdvisor || compactServicePriceCheck || compactEventAdd || workItemForm || request.classification === 'WORKFLOW_INPUT') && cn('justify-between border-t border-slate-100 pt-3', sellHoldRentAssumptions ? 'mt-3' : 'mt-4'), !refinanceScenario && !decisionInputWorkflow && !compactContinuityPlan && !compactPlantAdvisor && !compactServicePriceCheck && !compactEventAdd && !workItemForm && request.classification !== 'WORKFLOW_INPUT' && (compactProjectCreate ? 'mt-3' : 'mt-4'))}>
        <div className="flex flex-wrap items-center gap-2">
          {(decisionInputWorkflow || compactContinuityPlan || compactPlantAdvisor || compactServicePriceCheck || compactEventAdd || workItemForm || request.classification === 'WORKFLOW_INPUT') && <button type="button" disabled={saving || cancelling} onClick={() => void cancelContinuityWorkflow()} className="min-h-10 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">{cancelling ? 'Cancelling…' : decisionInputWorkflow ? 'Back to comparison' : 'Cancel'}</button>}
          {sellHoldRentAssumptions && assumptionFieldByKey.has('resetAll') && (
            <button type="button" disabled={saving} onClick={() => setValues((current) => ({ ...current, resetAll: current.resetAll === 'YES' ? 'NO' : 'YES' }))} className={cn('min-h-10 rounded-xl px-3 py-2 text-xs font-semibold transition disabled:opacity-50', values.resetAll === 'YES' ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')}>
              {values.resetAll === 'YES' ? 'Resetting all to defaults (Undo)' : 'Reset to defaults'}
            </button>
          )}
          {compactServicePriceCheck && request.destinationLabel && <span className="text-xs text-slate-500">{request.destinationLabel}.</span>}
        </div>
        <div className="flex flex-wrap gap-2">
        {activeGroupIndex > 0 && <button type="button" disabled={saving} onClick={() => { setGroupValidationAttempted(false); setActiveGroupIndex((index) => Math.max(0, index - 1)); }} className="min-h-10 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">Previous</button>}
        {activeGroup && activeGroupIndex < formGroups.length - 1
          ? <button type="button" disabled={saving} aria-describedby={groupValidationAttempted && activeGroupMissingRequired ? `capture-group-error-${executionId}` : undefined} onClick={() => {
            if (activeGroupMissingRequired) { setGroupValidationAttempted(true); return; }
            setGroupValidationAttempted(false);
            setActiveGroupIndex((index) => Math.min(formGroups.length - 1, index + 1));
          }} className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">Next: {formGroups[activeGroupIndex + 1].title}</button>
          : <button type="submit" aria-describedby={activeGroup && finalGroupActive && missingRequired ? `capture-final-hint-${executionId}` : undefined} disabled={saving || missingRequired || (!refinanceScenario && (request.sensitivity === 'FINANCIAL' || request.sensitivity === 'SECURITY') && !sensitiveDataConfirmed)} className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">{saving ? (refinanceScenario ? 'Running scenario…' : 'Saving…') : refinanceScenario ? 'Run this scenario' : compactWorkItemReschedule ? 'Review change' : compactActivationContext ? 'Save context' : request.classification === 'WORKFLOW_INPUT' ? 'Continue to review' : 'Save and update answer'}</button>}
        {request.skippable && <button type="button" disabled={saving} onClick={(event) => void save(event as unknown as FormEvent, true)} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Skip for now</button>}
        {request.classification === 'ENHANCEMENT_ACCURACY' && (request.captureKey === 'ACTIVATION_CONTEXT_INPUTS'
          ? <button type="button" disabled={saving} onClick={(event) => void save(event as unknown as FormEvent, true)} className="min-h-10 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-white">Skip for this conversation</button>
          : <button type="button" disabled={saving} onClick={() => { window.localStorage.removeItem(captureDraftStorageKey(executionId, request.requirementId)); setDismissed(true); void api.recordAskCaptureEvent(executionId, { requirementId: request.requirementId, captureKey: request.captureKey, event: 'DISMISSED' }).catch(() => undefined); }} className="min-h-10 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-white">Use general estimate</button>)}
        {request.fallbackHref && <AskContextLink href={request.fallbackHref} onClick={() => void api.recordAskCaptureEvent(executionId, { requirementId: request.requirementId, captureKey: request.captureKey, event: 'FULL_FORM_OPENED' }).catch(() => undefined)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700">Open full form <ExternalLink className="h-4 w-4" /></AskContextLink>}
        {activeGroup && activeGroupIndex < formGroups.length - 1 && groupValidationAttempted && activeGroupMissingRequired && <p id={`capture-group-error-${executionId}`} className="basis-full text-right text-xs font-medium text-amber-700" role="alert">Choose an answer for the required field above to continue.</p>}
        {activeGroup && finalGroupActive && missingRequired && !saving && <p id={`capture-final-hint-${executionId}`} className="basis-full text-xs font-medium text-amber-700" role="status">{compactActivationContext ? 'Add a short note, or attach supporting evidence and choose its type.' : activeGroupMissingRequired ? `Choose an answer above to continue${request.allowNotSure ? ' (“I’m not sure” counts)' : ''}.` : 'A required answer on an earlier step is still missing. Use Previous to find it.'}</p>}
        {compactEventAdd && missingRequired && <p className="basis-full text-right text-xs font-medium text-amber-700">Add a title, choose a type, and enter when it happened.</p>}
        </div>
      </div>
    </form>
  </>
  );
}
