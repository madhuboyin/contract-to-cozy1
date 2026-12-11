'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api/client';
import { CHAT_ATTACHMENT_ACCEPT, expiresLabel, formatFileSize, preflightProblem, stateLabel, typeLabel, type ChatAttachment } from '@/features/ask/chatAttachments';

const BUTTON = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:opacity-50';

interface Pending { key: string; file: File; error: string | null; busy: boolean; previewUrl: string | null }

/**
 * MM-001/002: add a photo or PDF to this conversation only. It shows the file's preview, type and size, its state, and lets the person remove it or retry a failed upload.
 * It is kept for a day at most and is not saved to Home Records unless the person separately reviews and confirms promotion. Nothing is read until the person asks.
 */
export function ComposerAttachButton({ propertyId, candidateId, buyerMode = false, sessionId, disabled, embedded = false, open: controlledOpen, onOpenChange, hideTrigger = false, returnFocusRef, onCountChange }: { propertyId: string | undefined; candidateId?: string; buyerMode?: boolean; sessionId?: string; disabled?: boolean; embedded?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; hideTrigger?: boolean; returnFocusRef?: React.RefObject<HTMLElement | null>; onCountChange?: (count: number) => void }) {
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
  const [promotionTitle, setPromotionTitle] = useState('');
  const [recordType, setRecordType] = useState('');
  const [sensitivity, setSensitivity] = useState<'STANDARD' | 'PERSONAL' | 'FINANCIAL' | 'INSURANCE' | 'CLAIM' | 'SECURITY' | 'LEGAL'>('STANDARD');
  const [visibility, setVisibility] = useState<'HOUSEHOLD' | 'OWNER_ONLY'>('HOUSEHOLD');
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
    try {
      const response = await api.uploadAskAttachment(item.file, activeScope, sessionId);
      if (!response.success) throw new Error(response.message || 'The file could not be added. Try again.');
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      setPending((current) => current.filter((p) => p.key !== item.key));
      setStatus(`${item.file.name} added. Ask about it in your next message.`);
      await load();
    } catch (caught) {
      setPending((current) => current.map((p) => (p.key === item.key ? { ...p, busy: false, error: caught instanceof Error ? caught.message : 'The file could not be added. Try again.' } : p)));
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
  const promote = async () => {
    if (!promoting || !recordType || !promotionTitle.trim()) return;
    try {
      const response = await api.promoteAskAttachment(promoting.id, { confirmed: true, title: promotionTitle.trim(), recordType, sensitivity, visibility });
      if (!response.success) throw new Error(response.message || 'The file could not be saved to Home Records.');
      setStatus(`${promoting.fileName} saved to Home Records. Its chat copy will still be removed on schedule.`);
      setPromoting(null); setPromotionTitle(''); setRecordType(''); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The file could not be saved to Home Records.'); }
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
          <DialogDescription className="text-sm text-slate-600">A photo or PDF you want to ask about. It stays in this conversation and is removed automatically within a day unless you separately review and save a canonical copy to Home Records. Nothing is read until you ask. For a PDF (selectable text or scanned pages via bounded local OCR), try “What does the PDF say about hail?” or “Find the deductible in the document.” Photo review is available when visual analysis is enabled.</DialogDescription>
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
                  {item.error && !preflightProblem(item.file) && <button type="button" className={BUTTON} onClick={() => void send(item)} aria-label={`Retry ${item.file.name}`}>Retry</button>}
                  <button type="button" className={BUTTON} disabled={item.busy} onClick={() => dropPending(item.key)} aria-label={`Remove ${item.file.name}`}>Remove</button>
                </span>
              </li>
            ))}
            {(files ?? []).map((file) => (
              <li key={file.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <span className="grid h-12 w-12 place-items-center rounded-lg bg-slate-100 text-xs text-slate-600" aria-hidden="true">{typeLabel(file.type) === 'PDF' ? 'PDF' : 'Photo'}</span>
                <span className="min-w-0 flex-1 text-sm"><span className="block truncate font-medium text-slate-900">{file.fileName}</span>
                  <span className="block text-slate-600">{typeLabel(file.type)} · {formatFileSize(file.sizeBytes)} · {stateLabel(file.state)}</span>
                  <span className="block text-xs text-slate-500">{expiresLabel(file.deleteAfter)}</span></span>
                <span className="flex flex-wrap gap-2">
                  {file.scopeKind === 'PROPERTY' && !file.promotedRecordId && <button type="button" className={BUTTON} onClick={() => { setPromoting(file); setPromotionTitle(file.fileName.replace(/\.[^.]+$/, '')); setRecordType(''); setSensitivity('STANDARD'); setVisibility('HOUSEHOLD'); }}>Save to Home Records</button>}
                  <button type="button" className={BUTTON} onClick={() => void remove(file)} aria-label={`Remove ${file.fileName}`}>Remove</button>
                </span>
              </li>
            ))}
          </ul>
          {promoting && (
            <section className="space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-3" aria-label={`Save ${promoting.fileName} to Home Records`}>
              <p className="text-sm font-semibold text-slate-900">Review before saving</p>
              <p className="text-xs text-slate-600">This creates a separate Home Record visible to your household. Removing the chat copy later will not remove that record.</p>
              <label className="block text-sm font-medium text-slate-800">Title<input className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3" value={promotionTitle} onChange={(event) => setPromotionTitle(event.target.value)} /></label>
              <label className="block text-sm font-medium text-slate-800">Document type<select className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3" value={recordType} onChange={(event) => setRecordType(event.target.value)}><option value="">Choose a type</option><option value="WARRANTY">Warranty</option><option value="RECEIPT">Receipt</option><option value="INSPECTION_REPORT">Inspection report</option><option value="INVOICE">Invoice</option><option value="CONTRACT">Contract</option><option value="PERMIT">Permit</option><option value="INSURANCE_POLICY">Insurance policy</option><option value="PHOTO">Photo</option><option value="OTHER">Other</option></select></label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-sm font-medium text-slate-800">Sensitivity<select className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" value={sensitivity} onChange={(event) => setSensitivity(event.target.value as typeof sensitivity)}><option value="STANDARD">Standard</option><option value="PERSONAL">Personal</option><option value="FINANCIAL">Financial</option><option value="INSURANCE">Insurance</option><option value="CLAIM">Claim</option><option value="SECURITY">Security</option><option value="LEGAL">Legal</option></select></label>
                <label className="block text-sm font-medium text-slate-800">Visibility<select className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" value={visibility} onChange={(event) => setVisibility(event.target.value as typeof visibility)}><option value="HOUSEHOLD">Household</option><option value="OWNER_ONLY">Owner only</option></select></label>
              </div>
              <div className="flex gap-2"><button type="button" className={BUTTON} disabled={!recordType || !promotionTitle.trim()} onClick={() => void promote()}>Confirm and save</button><button type="button" className={BUTTON} onClick={() => setPromoting(null)}>Cancel</button></div>
            </section>
          )}
          {files !== null && !files.length && !pending.length && <p className="text-sm text-slate-700">No files in this conversation yet.</p>}
          <input ref={input} type="file" accept={CHAT_ATTACHMENT_ACCEPT} className="sr-only" aria-label="Choose a photo or PDF" tabIndex={-1} onChange={(event) => choose(event.target.files)} />
          <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Take a photo" tabIndex={-1} onChange={(event) => choose(event.target.files)} />
          <p className={`rounded-xl border border-dashed px-3 py-2 text-sm ${dragging ? 'border-emerald-700 bg-emerald-50 text-emerald-900' : 'border-slate-300 text-slate-600'}`}>Drop one photo or PDF here, choose a file, or use the camera on a supported mobile device.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} onClick={() => input.current?.click()}>Add a photo or PDF</button>
            <button type="button" className={BUTTON} onClick={() => cameraInput.current?.click()}>Take a photo</button>
            <button type="button" className={BUTTON} onClick={() => setOpen(false)}>Close</button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
