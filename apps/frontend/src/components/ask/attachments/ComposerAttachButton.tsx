'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api/client';
import { SENSITIVITY_CHOICES } from '@/components/ask/intake/intakePresentation';
import { CHAT_ATTACHMENT_ACCEPT, expiresLabel, formatFileSize, preflightProblem, stateLabel, typeLabel, type ChatAttachment } from '@/features/ask/chatAttachments';

const PRIMARY = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-800 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600';
const BUTTON = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:opacity-50';

interface Pending { key: string; file: File; error: string | null; busy: boolean; previewUrl: string | null; retryable?: boolean }

// A refusal about the file itself (type, contents, size, sensitive content) is the same on every retry; only a failure of the service is worth retrying.
const isRetryableUploadFailure = (caught: unknown): boolean => {
  const status = (caught as { status?: unknown })?.status;
  return typeof status !== 'number' || status >= 500 || status === 429;
};
const errorCode = (caught: unknown): string | null => (caught as { payload?: { error?: { code?: unknown } } })?.payload?.error?.code as string ?? null;
const errorDetails = (caught: unknown): Record<string, unknown> => ((caught as { payload?: { error?: { details?: unknown } } })?.payload?.error?.details as Record<string, unknown>) ?? {};

/**
 * MM-001/002: add a photo or PDF to this conversation only. It shows the file's preview, type and size, its state, and lets the person remove it or retry a failed upload.
 * It is kept for a day at most and is not saved to Home Records unless the person separately confirms. Nothing is read until the person asks.
 *
 * Saving a chat file to Home Records is the same flow as "Save a file to Home Records" (UI review 2026-12-15, item 5): the person says who can see it,
 * the file is kept as an unread record exactly as Add a file keeps one, and the Add a file steps take over (what it is, agreement to reading, reading, review).
 * There is no second form with its own document-type list.
 */
export function ComposerAttachButton({ propertyId, candidateId, buyerMode = false, sessionId, disabled, embedded = false, open: controlledOpen, onOpenChange, hideTrigger = false, returnFocusRef, onCountChange, onContinueInHomeRecords }: { propertyId: string | undefined; candidateId?: string; buyerMode?: boolean; sessionId?: string; disabled?: boolean; embedded?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; hideTrigger?: boolean; returnFocusRef?: React.RefObject<HTMLElement | null>; onCountChange?: (count: number) => void;
  /** Hands a saved chat file to the Add a file steps. Without it, saving still keeps the file and says so. */
  onContinueInHomeRecords?: (recordId: string) => void }) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => { if (onOpenChange) onOpenChange(next); else setUncontrolledOpen(next); };
  const [files, setFiles] = useState<ChatAttachment[] | null>(null);
  const [candidates, setCandidates] = useState<Array<{ id: string; label: string }>>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string>(candidateId ?? '');
  const [pending, setPending] = useState<Pending[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [promoting, setPromoting] = useState<ChatAttachment | null>(null);
  const [sensitivity, setSensitivity] = useState('STANDARD');
  const [saving, setSaving] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const response = await api.listAskAttachments(sessionId);
      if (!response.success || !response.data) throw new Error(response.message || 'Your files could not be loaded.');
      setFiles(response.data.attachments); setError(null);
    } catch (caught) { setFiles([]); setError(caught instanceof Error ? caught.message : 'Your files could not be loaded.'); }
    if (!propertyId && !candidateId && buyerMode && typeof api.listAskCandidates === 'function') {
      try {
        const res = await api.listAskCandidates();
        const active = res.success && res.data
          ? res.data.candidates.map((c) => ({ id: c.id, label: c.label }))
          : [];
        setCandidates(active);
        setSelectedCandidateId((current) => (current && active.some((c) => c.id === current) ? current : active[0]?.id ?? ''));
      } catch { setCandidates([]); }
    }
  }, [sessionId, propertyId, candidateId, buyerMode]);

  useEffect(() => { if (open) void load(); else { setStatus(null); setError(null); } }, [open, load]);
  useEffect(() => { setFiles(null); onCountChange?.(0); }, [sessionId, onCountChange]);
  useEffect(() => {
    if (files !== null) onCountChange?.(files.length + pending.filter((p) => !p.error).length);
  }, [files, pending, onCountChange]);
  useEffect(() => () => { pending.forEach((item) => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const activeScope: { kind: 'PROPERTY' | 'CANDIDATE'; id: string } | null = propertyId
    ? { kind: 'PROPERTY', id: propertyId }
    : (candidateId || selectedCandidateId)
      ? { kind: 'CANDIDATE', id: candidateId ?? selectedCandidateId }
      : null;

  if (!propertyId && !candidateId && !buyerMode) return null;

  const send = async (item: Pending) => {
    if (!activeScope) {
      setPending((current) => current.map((p) => (p.key === item.key ? { ...p, busy: false, error: 'Add or select a candidate home first before attaching a file.' } : p)));
      return;
    }
    setPending((current) => current.map((p) => (p.key === item.key ? { ...p, busy: true, error: null } : p)));
    setError(null);
    try {
      const response = await api.uploadAskAttachment(item.file, activeScope, sessionId);
      if (!response.success) throw new Error(response.message || 'The file could not be added. Try again.');
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      setPending((current) => current.filter((p) => p.key !== item.key));
      setStatus(`${item.file.name} added. Ask about it in your next message.`);
      await load();
    } catch (caught) {
      setPending((current) => current.map((p) => (p.key === item.key ? { ...p, busy: false, retryable: isRetryableUploadFailure(caught), error: caught instanceof Error ? caught.message : 'The file could not be added. Try again.' } : p)));
    }
  };

  const choose = (list: FileList | null) => {
    if (!list?.length) return;
    const file = list[0];
    const problem = preflightProblem(file);
    const item: Pending = { key: `${Date.now()}-${file.name}`, file, error: problem, busy: false, previewUrl: !problem && file.type.startsWith('image/') ? URL.createObjectURL(file) : null };
    setPending((current) => [...current, item]);
    if (!problem) void send(item);
    if (input.current) input.current.value = '';
    if (cameraInput.current) cameraInput.current.value = '';
  };

  const dropPending = (key: string) => setPending((current) => { current.filter((p) => p.key === key && p.previewUrl).forEach((p) => URL.revokeObjectURL(p.previewUrl as string)); return current.filter((p) => p.key !== key); });
  const remove = async (file: ChatAttachment) => {
    try {
      const response = await api.deleteAskAttachment(file.id);
      if (!response.success) throw new Error(response.message || 'The file could not be removed. Try again.');
      setStatus(response.data?.deleted === false ? `${file.fileName} will be removed shortly.` : `${file.fileName} removed.`);
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The file could not be removed. Try again.'); }
  };
  // Kept as Add a file keeps a file: type Other until it is read, the household can see it, the title is the file's name in words.
  const promote = async () => {
    if (!promoting || saving) return;
    setSaving(true); setError(null);
    try {
      const response = await api.promoteAskAttachment(promoting.id, { confirmed: true, title: readableTitle(promoting.fileName), recordType: 'OTHER', sensitivity, visibility: 'HOUSEHOLD' });
      if (!response.success || !response.data) throw new Error(response.message || 'The file could not be saved to Home Records.');
      setPromoting(null);
      if (onContinueInHomeRecords) { onContinueInHomeRecords(response.data.recordId); return; }
      setStatus(`${promoting.fileName} saved to Home Records. Its chat copy will still be removed on schedule.`);
      await load();
    } catch (caught) {
      // Browser re-run 2026-12-15: the same file was already in Home Records and the panel stopped at "This exact file already exists". Pick that record up
      // where it was left, as Add a file does.
      const existingRecordId = errorDetails(caught).recordId;
      if (errorCode(caught) === 'PROPERTY_RECORD_DUPLICATE_CONTENT' && typeof existingRecordId === 'string' && onContinueInHomeRecords) {
        setPromoting(null);
        onContinueInHomeRecords(existingRecordId);
        return;
      }
      setError(caught instanceof Error ? caught.message : 'The file could not be saved to Home Records.');
    }
    finally { setSaving(false); }
  };

  return (
    <>
      {!hideTrigger && (
        <button ref={opener} type="button" disabled={disabled} onClick={() => setOpen(true)} aria-label="Ask about a photo or PDF" aria-haspopup="dialog" title="Ask about a photo or PDF in this conversation. It is not saved to your home records and is removed within a day."
          className={`grid h-10 w-10 shrink-0 place-items-center transition disabled:cursor-not-allowed disabled:opacity-40 ${embedded ? 'rounded-full text-slate-600 hover:bg-slate-100' : 'rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
          <ImagePlus className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-testid="chat-attachment-dropzone" className={`max-h-[90vh] max-w-lg overflow-y-auto ${dragging ? 'ring-2 ring-emerald-700' : ''}`}
          onCloseAutoFocus={(event) => { event.preventDefault(); (returnFocusRef?.current ?? opener.current)?.focus(); }}
          onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true); } }}
          onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
          onDrop={(event) => { event.preventDefault(); setDragging(false); choose(event.dataTransfer.files); }}>
          <DialogTitle>Files in this conversation</DialogTitle>
          <DialogDescription className="text-sm text-slate-600">Attach a photo or PDF to ask about in this conversation. Files are removed within 24 hours unless you save them to Home Records.</DialogDescription>
          {!propertyId && !candidateId && buyerMode && (
            candidates.length > 0 ? (
              <label className="block text-sm font-medium text-slate-800">
                Candidate home for new files
                <select className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" value={selectedCandidateId} onChange={(event) => setSelectedCandidateId(event.target.value)}>
                  {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
                </select>
              </label>
            ) : (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">Add a candidate home in “Homes I’m considering” first so this file stays scoped to that home.</p>
            )
          )}
          <p role="status" aria-live="polite" className="min-h-5 text-sm text-emerald-900">{status}</p>
          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 empty:hidden" aria-label="Files">
            {pending.map((item) => (
              <li key={item.key} className="flex flex-wrap items-center gap-3 px-3 py-2">
                {item.previewUrl ? <img src={item.previewUrl} alt={`Preview of ${item.file.name}`} className="h-12 w-12 rounded-lg object-cover" /> : <span className="grid h-12 w-12 place-items-center rounded-lg bg-slate-100 text-xs text-slate-600" aria-hidden="true">File</span>}
                <span className="min-w-0 flex-1 text-sm"><span className="block truncate font-medium text-slate-900">{item.file.name}</span><span className="block text-slate-600">{formatFileSize(item.file.size)} · {item.busy ? 'Adding…' : item.error ? 'Not added' : 'Waiting'}</span>
                  {item.error && <span role="alert" className="block text-red-800">{item.error}</span>}</span>
                <span className="flex gap-2">
                  {item.error && item.retryable && !preflightProblem(item.file) && <button type="button" className={BUTTON} onClick={() => void send(item)} aria-label={`Retry ${item.file.name}`}>Retry</button>}
                  <button type="button" className={BUTTON} disabled={item.busy} onClick={() => dropPending(item.key)} aria-label={`Remove ${item.file.name}`}>Remove</button>
                </span>
              </li>
            ))}
            {(files ?? []).map((file) => (
              // Name and details get the full width; the actions sit on their own row, so a long file name is never cut to a few characters
              // and the status no longer wraps over six lines beside two wide buttons (UI review 2026-12-15).
              <li key={file.id} className="space-y-2 px-3 py-3">
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-slate-100 text-xs text-slate-600" aria-hidden="true">{typeLabel(file.type) === 'PDF' ? 'PDF' : 'Photo'}</span>
                  <span className="min-w-0 flex-1 text-sm"><span className="block break-all font-medium text-slate-900">{file.fileName}</span>
                    <span className="block text-slate-600">{typeLabel(file.type)} · {formatFileSize(file.sizeBytes)} · {stateLabel(file.state)} <span className="text-xs text-slate-500">· {expiresLabel(file.deleteAfter)}</span></span></span>
                </div>
                <span className="flex flex-wrap justify-end gap-2">
                  {file.scopeKind === 'PROPERTY' && !file.promotedRecordId && <button type="button" className={BUTTON} onClick={() => { setPromoting(file); setSensitivity('STANDARD'); setError(null); }}>Save to Home Records</button>}
                  {file.scopeKind === 'PROPERTY' && file.promotedRecordId && onContinueInHomeRecords && <button type="button" className={BUTTON} onClick={() => onContinueInHomeRecords(file.promotedRecordId as string)} aria-label={`Continue with ${file.fileName} in Home Records`}>Continue in Home Records</button>}
                  <button type="button" className={BUTTON} onClick={() => void remove(file)} aria-label={`Remove ${file.fileName}`}>Remove</button>
                </span>
              </li>
            ))}
          </ul>
          {promoting && (
            <section className="space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-3" aria-label={`Save ${promoting.fileName} to Home Records`}>
              <p className="text-sm font-semibold text-slate-900">Save {promoting.fileName} to Home Records</p>
              <p className="text-xs text-slate-600">It is kept as a separate record; removing the chat copy later will not remove that record. Everyone in your household can open it. Next you can say what it is and choose whether Cozy reads it.</p>
              <label className="block text-sm font-medium text-slate-800">What the file contains
                <select className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" value={sensitivity} onChange={(event) => setSensitivity(event.target.value)}>
                  {SENSITIVITY_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}: {choice.hint}</option>)}
                </select></label>
              <div className="flex flex-wrap gap-2"><button type="button" className={PRIMARY} disabled={saving} onClick={() => void promote()}>{saving ? 'Saving…' : onContinueInHomeRecords ? 'Save and continue' : 'Save'}</button><button type="button" className={BUTTON} disabled={saving} onClick={() => setPromoting(null)}>Cancel</button></div>
            </section>
          )}
          {files !== null && !files.length && !pending.length && <p className="text-sm text-slate-700">No files in this conversation yet.</p>}
          <input ref={input} type="file" accept={CHAT_ATTACHMENT_ACCEPT} className="sr-only" aria-label="Choose a photo or PDF" tabIndex={-1} onChange={(event) => choose(event.target.files)} />
          <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Take a photo" tabIndex={-1} onChange={(event) => choose(event.target.files)} />
          <p className={`rounded-xl border border-dashed px-3 py-2 text-sm ${dragging ? 'border-emerald-700 bg-emerald-50 text-emerald-900' : 'border-slate-300 text-slate-600'}`}>Drop one photo or PDF here, choose a file, or use the camera on a supported mobile device.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} onClick={() => input.current?.click()}>Add a photo or PDF</button>
            <button type="button" className={`${BUTTON} sm:hidden`} onClick={() => cameraInput.current?.click()}>Take a photo</button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** "receipt_dishwasher_purchase_2026.jpg" → "receipt dishwasher purchase 2026": the record's title reads as words. */
export function readableTitle(fileName: string): string {
  const words = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (words || 'Saved file').slice(0, 240);
}
