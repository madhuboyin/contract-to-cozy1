'use client';

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { IntakeCandidates, IntakeLabelReview, IntakePicker, IntakeProvenance, IntakeReadStep } from './IntakeSteps';
import { RESULT_COPY, intakeResultQuestion, originalQuestion, pickSingleFile } from './intakePresentation';
import { useAskInline } from '../inline/AskInlineContext';
import { useAskIntake } from './useAskIntake';
import type { AskIntakeKind } from '@/features/ask/types';

const LINK = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700';
const PRIMARY_LINK = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-950 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700';

/**
 * Add a file (FR-INPUT-001..005). One dialog from the composer: the file is kept first, then read only after the person has seen what that
 * involves, then each proposed detail is accepted, edited, rejected or left for later. Nothing reaches the home without "Add to my home" or
 * "Add to inventory". Every step has a keyboard and form path: the camera, drop and paste are shortcuts to the same file chooser.
 */
export function AskIntakeDialog({ open, onOpenChange, propertyId, returnFocusRef, onRecordChanged, presetKind, seedFiles, onSeedConsumed, resumeRecordId, onResumeConsumed, labelPreset = null }: { presetKind?: AskIntakeKind;
  /** From the add-item form's "Scan the label instead": its room and name, written onto the label's draft once the label is read. */
  labelPreset?: { roomId: string | null; name: string | null } | null;
  /** A file already in Home Records to open where it was left (a chat file handed over by "Save to Home Records"). */
  resumeRecordId?: string | null; onResumeConsumed?: () => void;
  // UX-07: files dropped or pasted on the workspace/composer arrive here and take the same one-file path as the dialog's own drop; nothing uploads before the dialog opens.
  seedFiles?: File[] | null; onSeedConsumed?: () => void; open: boolean; onOpenChange: (open: boolean) => void; propertyId: string | undefined; returnFocusRef?: React.RefObject<HTMLElement | null>; onRecordChanged?: () => void }) {
  const intake = useAskIntake(propertyId, open);
  const { view, config, busy, error, notice } = intake;
  const [kept, setKept] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const reportedRecordId = useRef<string | null>(null);
  // The error sits next to the step's buttons and is scrolled to: at the top of a scrolled dialog it was out of sight, so "Read this file"
  // looked like it did nothing (browser run 2026-12-15).
  const errorRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, [error]);

  useEffect(() => { if (!open) { intake.reset(); setKept(false); setProblem(null); setDragging(false); autoRead.current = null; presetApplied.current = null; } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) { reportedRecordId.current = null; return; }
    if (!view?.recordId || reportedRecordId.current === view.recordId) return;
    reportedRecordId.current = view.recordId;
    onRecordChanged?.();
  }, [onRecordChanged, open, view?.recordId]);

  // "Scan an appliance label": the photo is read on our own server, so there is no AI disclosure to agree to and no type to choose; the
  // label is read as soon as it is kept. A PDF chosen here falls back to the normal read step.
  const labelScan = presetKind === 'APPLIANCE_LABEL';
  // The form's room and name are saved onto the draft once, before the review is shown, so the review opens with them and needs no extra save.
  // A draft that already has a room keeps it; only a draft (never an inventory item) is changed here.
  const presetApplied = useRef<string | null>(null);
  useEffect(() => {
    // Keyed by the draft, not the file: a rejected label read again is a new draft, and it gets the form's room and name too.
    if (!open || !labelPreset || busy || !view?.labelDraft || view.state !== 'REVIEW' || presetApplied.current === view.labelDraft.id) return;
    presetApplied.current = view.labelDraft.id;
    const patch: Record<string, string | null> = {};
    if (labelPreset.roomId && !view.labelDraft.roomId && (view.labelDraft.rooms ?? []).some((room) => room.id === labelPreset.roomId)) patch.roomId = labelPreset.roomId;
    if (labelPreset.name) patch.name = labelPreset.name;
    if (Object.keys(patch).length) void intake.saveLabel(patch);
  }, [open, labelPreset, busy, view]); // eslint-disable-line react-hooks/exhaustive-deps
  const autoRead = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !labelScan || !view || view.state !== 'UPLOADED' || busy || autoRead.current === view.recordId) return;
    if (!view.provenance.original.mimeType.startsWith('image/')) return;
    autoRead.current = view.recordId;
    void intake.read('APPLIANCE_LABEL', false);
  }, [open, labelScan, view, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const accept = (files: ArrayLike<File> | null | undefined, sensitivity = 'STANDARD') => {
    if (view || busy) return;
    const { file, problem: issue } = pickSingleFile(files);
    setProblem(issue);
    if (file) void intake.upload(file, sensitivity);
  };
  useEffect(() => {
    if (!open || !resumeRecordId || !config || view || busy) return;
    void intake.resume(resumeRecordId, 'Saved to Home Records. Say what it is and choose whether Cozy reads it.');
    onResumeConsumed?.();
  }, [open, resumeRecordId, config, view, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !seedFiles || !config || view || busy) return;
    accept(seedFiles);
    onSeedConsumed?.();
  }, [open, seedFiles, config, view, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const onDrop = (event: DragEvent) => { event.preventDefault(); setDragging(false); accept(event.dataTransfer?.files); };
  const onPaste = (event: ClipboardEvent) => { if (event.clipboardData?.files?.length) { event.preventDefault(); accept(event.clipboardData.files); } };
  const startOver = () => { intake.reset(); setKept(false); setProblem(null); };

  const inline = useAskInline();
  // Asking about it is the next turn of the conversation behind this dialog, so the dialog closes first.
  const askAbout = (question: string) => { onOpenChange(false); inline?.launch({ question }); };
  const resultQuestion = view ? intakeResultQuestion(view) : null;
  let body: React.ReactNode;
  if (!propertyId) body = <p className="text-sm text-slate-600" role="status">Select a home to add a file to it.</p>;
  else if (intake.paused) body = <p className="text-sm text-amber-950" role="status">Adding files is temporarily unavailable. Nothing was lost.</p>;
  else if (!config) body = intake.configFailed
    ? <p className="text-sm text-amber-950" role="alert">This could not be loaded. <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>Reload the page</button></p>
    : <p className="text-sm text-slate-600" role="status">Loading…</p>;
  else if (!view) body = <IntakePicker config={config} busy={busy === 'UPLOADING'} problem={problem} labelScan={labelScan} onFile={(file, sensitivity) => accept([file], sensitivity)} />;
  else if (view.state === 'DISCARDED') body = (
    <div className="space-y-3"><p className="text-sm text-slate-800" role="status">The file was removed. It stays in the Home Records trash for 30 days in case you change your mind.</p><button type="button" className={LINK} onClick={startOver}>Add another file</button></div>
  );
  else if (kept) body = (
    <div className="space-y-3"><p className="text-sm text-slate-800" role="status">Kept in your Home Records without being read. Nothing was added to your home.</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={PRIMARY_LINK} onClick={() => askAbout(originalQuestion())}>Show it in my documents</button><button type="button" className={LINK} onClick={startOver}>Add another file</button></div></div>
  );
  // Reading a label takes several seconds, also when a label is read again from its finished view.
  else if ((view.state === 'UPLOADED' || view.state === 'COMPLETED') && busy === 'READING' && (labelScan || view.kind === 'APPLIANCE_LABEL')) body = <p className="text-sm text-slate-700" role="status">Reading the label…</p>;
  else if (view.state === 'UPLOADED') body = (
    <IntakeReadStep presetKind={presetKind} key={`${view.recordId}:${view.choice?.reason ?? ''}:${Boolean(view.needsDetails)}`} view={view} config={config} busy={busy === 'READING' || busy === 'SAVING'}
      onRead={(kind, acknowledged, inspection) => void intake.read(kind, acknowledged, inspection)} onKeep={() => setKept(true)} onDiscard={() => void intake.discard()} />
  );
  else if (view.state === 'REVIEW' && view.labelDraft) body = (
    <IntakeLabelReview key={view.generatedAt} view={view} busy={busy === 'SAVING'} onSave={(patch) => void intake.saveLabel(patch)} onConfirm={() => void intake.confirmLabel()} onReject={() => void intake.rejectLabel()} />
  );
  else if (view.state === 'REVIEW' && view.inspection) body = (
    <div className="space-y-3" data-intake-inspection>
      <p className="text-sm text-slate-800" role="status">An inspection report was created with the {view.inspection.findingCount} {view.inspection.findingCount === 1 ? 'finding' : 'findings'} you accepted. Go through them to decide what to do about each one. Findings you rejected or left undecided were not added.</p>
      <div className="flex flex-wrap gap-2">{resultQuestion && <button type="button" className={PRIMARY_LINK} onClick={() => askAbout(resultQuestion)}>Review the findings</button>}<button type="button" className={LINK} onClick={startOver}>Add another file</button></div>
    </div>
  );
  else if (view.state === 'REVIEW') body = <IntakeCandidates view={view} busy={busy === 'SAVING'} onReview={(id, action, value) => void intake.reviewCandidate(id, action, value)} onSupply={(fieldKey, value) => void intake.supplyDetail(fieldKey, value)} onAdd={() => void intake.addToHome()} onDiscard={() => void intake.discard()} />;
  else body = (
    <div className="space-y-3" data-intake-done>
      {/* A label added before whose item was deleted since is not "Rejected" (browser run 2026-12-29). */}
      <p className="text-sm text-slate-800" role="status">{view.result ? RESULT_COPY[view.result.entityType].done
        : view.labelDraft?.status === 'CONFIRMED' ? 'This label was added to your inventory before, but that item has since been deleted. The original is still in your Home Records.'
        : 'Rejected. Nothing was added to your home. The original is still in your Home Records.'}</p>
      <div className="flex flex-wrap gap-2">{resultQuestion && view.result && <button type="button" className={PRIMARY_LINK} onClick={() => askAbout(resultQuestion)}>Show it in my home record</button>}
        {/* A rejected label is not a dead end: the same photo, added again or reopened, can be read into a new draft (browser run 2026-12-28). */}
        {!view.result && (view.labelDraft?.status === 'DISMISSED' || view.labelDraft?.status === 'CONFIRMED') && <button type="button" className={PRIMARY_LINK} disabled={Boolean(busy)} onClick={() => void intake.read('APPLIANCE_LABEL', false)}>Read the label again</button>}<button type="button" className={LINK} onClick={startOver}>Add another file</button></div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`flex max-h-[85vh] w-[calc(100vw-2rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0 sm:rounded-2xl ${dragging ? 'ring-2 ring-emerald-700' : ''}`} aria-describedby="ask-intake-description" onCloseAutoFocus={(event) => { if (returnFocusRef?.current) { event.preventDefault(); returnFocusRef.current.focus(); } }}
        onDragOver={(event) => { if (!view) { event.preventDefault(); setDragging(true); } }} onDragLeave={() => setDragging(false)} onDrop={onDrop} onPaste={onPaste}
      >
        <div className="shrink-0 border-b border-slate-200 bg-white px-4 pb-3 pt-4 pr-16">
          <DialogTitle className="text-lg font-semibold text-slate-950">{labelScan ? 'Scan an appliance label' : 'Add a file to your home'}</DialogTitle>
          <DialogDescription id="ask-intake-description" className="mt-1 text-sm text-slate-600">{labelScan ? 'Cozy reads the brand, model and serial number; you check them before the item is added.' : 'Add a document or photo. Cozy proposes the details; you decide what is added.'}</DialogDescription>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite" aria-busy={busy !== null}>
          {notice && <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status" data-intake-notice>{notice}</p>}
          {body}
          {error && <p ref={errorRef} className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert" data-intake-error>{error}</p>}
          {view && view.state !== 'DISCARDED' && !kept && <IntakeProvenance view={view} onOpenOriginal={() => askAbout(originalQuestion())} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
