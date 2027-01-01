import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { IntakeConfig, IntakeStep } from '../api/endpoints';
import type { AskIntakeView } from '../ask/contracts';
import { nativeMedia } from '../media/nativeMedia';
import { prepareUpload, UploadRejected, type PickedFile, type PreparedUpload } from '../media/prepareUpload';
import { api } from '../services';
import { haptics } from '../ui/haptics';
import { NOT_SAVED, pendingOperations, STILL_OUTSTANDING } from '../state/pendingOperations';
import {
  bindIntakeOutcome, bindView, checkStep, checkUpload, failureMessage, resendStep, resendUpload, runIntakeStep, uploadIntake,
  type IntakeOutcome, type StepInput, type UploadInput,
} from './intakeFlow';

export type IntakeBusy = 'UPLOADING' | 'READING' | 'SAVING' | null;
export type IntakeKind = NonNullable<AskIntakeView['kind']>;
type Pending = { type: 'upload'; input: UploadInput } | { type: 'step'; input: StepInput };

/** Several files added together, each kept on its own. Their reading is left for later, one at a time. */
export interface Batch { total: number; saved: Array<{ recordId: string; title: string; /** From the record, not from what was chosen for these files. */ visibility?: string; /** Kept before; nothing about it changed. */ existing: boolean }>; failed: Array<{ file: PickedFile; name: string; message: string }> }

const PENDING_MESSAGE = 'We lost the connection before hearing back. Checking picks up the result and won’t do it twice.';
const UNRESOLVED_MESSAGE = 'We couldn’t confirm whether that went through. Check again, or try again: trying again reuses the same request, so it can’t happen twice.';
const REVIEW_AGAIN = 'Here is the latest version of this file. Review it, then try again.';
/** An unexpected failure never proves nothing happened. */
const unconfirmed = (): IntakeOutcome => ({ kind: 'unresolved' });
const deps = () => ({ ...api.intake, operation: api.ask.operation });

/**
 * The file intake for one home (web useAskIntake). The server owns every state; this sequences the calls, holds the
 * latest view, and makes each step safe to repeat: one step in flight at a time (checked synchronously, so a double
 * tap sends nothing twice), one operation ID per intent, and a lost response is checked rather than resent under a
 * new ID. A home switch or closing the sheet drops late results.
 */
export function useIntake(propertyId: string | null, open: boolean, accountId: string | null) {
  const [loaded, setLoaded] = useState<{ propertyId: string; config: IntakeConfig } | null>(null);
  // What can be chosen depends on the person's role in this home, so another home's settings are never used.
  const config = loaded && loaded.propertyId === propertyId ? loaded.config : null;
  const [configFailed, setConfigFailed] = useState(false);
  const [view, setView] = useState<AskIntakeView | null>(null);
  const [busy, setBusy] = useState<IntakeBusy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [unresolved, setUnresolved] = useState(false);
  // The revision of the view on screen, read with it. Every step names it; none is sent without one.
  const revision = useRef<string | null>(null);
  const inFlight = useRef(false);
  // The file on screen was kept before this upload.
  const [existing, setExisting] = useState(false);
  const [batch, setBatch] = useState<Batch | null>(null);
  // What is still to be sent, read by the loop that sends it; `batch` is what is shown.
  const queue = useRef<{ files: PickedFile[]; visibility: string } | null>(null);
  const generation = useRef(0);
  // A photo re-encoded for upload is kept until its upload is settled, so a resend sends the same bytes.
  const prepared = useRef<PreparedUpload | null>(null);

  const dropPrepared = useCallback(async () => {
    const file = prepared.current;
    prepared.current = null;
    if (file?.temporary) await nativeMedia.remove(file.uri).catch(() => undefined);
  }, []);

  // The operation in flight or awaiting its outcome, kept so a closed sheet hands it back to launch reconciliation.
  const tracked = useRef<string | null>(null);
  // Set while its request is on the wire. It is handed back only once that returns: until then a lookup could find
  // no record of a request that is about to arrive, and an upload still needs its file.
  const flying = useRef<string | null>(null);

  const reset = useCallback(() => {
    generation.current += 1;
    inFlight.current = false;
    revision.current = null;
    const inTheAir = tracked.current !== null && flying.current === tracked.current;
    if (tracked.current && !inTheAir) pendingOperations.release(tracked.current);
    tracked.current = null;
    // Files that were never sent go with the sheet; the one on its way still needs its own.
    const unsent = (queue.current?.files ?? []).slice(inTheAir ? 1 : 0);
    for (const file of unsent) void nativeMedia.remove(file.uri).catch(() => undefined);
    queue.current = null;
    setBatch(b => { for (const { file } of b?.failed ?? []) void nativeMedia.remove(file.uri).catch(() => undefined); return null; });
    setExisting(false);
    setView(null); setBusy(null); setError(null); setNotice(null); setPending(null); setUnresolved(false);
    if (inTheAir) prepared.current = null; else void dropPrepared();
  }, [dropPrepared]);

  /** Persisted before the request goes out; only identifiers, scope and the reviewed revision. */
  const track = useCallback(async (retry: Pending, started: number, keepFile = false): Promise<boolean> => {
    tracked.current = retry.input.operationId;
    flying.current = retry.input.operationId;
    const saved = !accountId || !propertyId ? 'failed' : await pendingOperations.save({
      operationId: retry.input.operationId, kind: retry.type, accountId, propertyId,
      resourceId: retry.type === 'step' ? retry.input.recordId : null,
      operation: retry.type === 'step' ? retry.input.step.path : 'upload',
      ...(retry.type === 'step' ? { expectedRevision: retry.input.expectedRevision } : {}),
      createdAt: Date.now(),
    });
    if (saved === 'saved') return true;
    // Nothing is sent without its recovery entry, or while an earlier one on the same thing is unsettled.
    if (tracked.current === retry.input.operationId) tracked.current = null;
    if (flying.current === retry.input.operationId) flying.current = null;
    if (!keepFile && retry.type === 'upload' && retry.input.file.temporary) await nativeMedia.remove(retry.input.file.uri).catch(() => undefined);
    if (started === generation.current) {
      if (retry.type === 'upload') prepared.current = null;
      setError(saved === 'outstanding' ? STILL_OUTSTANDING : NOT_SAVED);
      haptics.failed();
    }
    return false;
  }, [accountId, propertyId]);

  const showView = useCallback((next: AskIntakeView | null, nextRevision?: string) => {
    setView(next);
    revision.current = next ? nextRevision ?? null : null;
  }, []);

  useEffect(() => { reset(); }, [propertyId, open, reset]);
  useEffect(() => () => reset(), [reset]);

  const loadConfig = useCallback(() => {
    setConfigFailed(false);
    if (propertyId) api.intake.config(propertyId).then(next => setLoaded({ propertyId, config: next })).catch(() => setConfigFailed(true));
  }, [propertyId]);
  useEffect(() => { if (open && !config) loadConfig(); }, [open, config, loadConfig]);

  const apply = useCallback(async (raw: IntakeOutcome, started: number, retry: Pending): Promise<boolean> => {
    const settled = raw.kind !== 'pending' && raw.kind !== 'unresolved';
    if (flying.current === retry.input.operationId) flying.current = null;
    if (started !== generation.current) {
      // The sheet closed or the home changed meanwhile: an unsettled outcome is launch reconciliation's now.
      if (!settled) pendingOperations.release(retry.input.operationId);
      if (retry.type === 'upload' && retry.input.file.temporary) void nativeMedia.remove(retry.input.file.uri).catch(() => undefined);
    }
    if (settled) {
      void pendingOperations.remove(retry.input.operationId);
      if (tracked.current === retry.input.operationId) tracked.current = null;
    }
    if (started !== generation.current || !propertyId) return false;
    if (queue.current && retry.type === 'upload') {
      // One of several: what happened to it is listed, and the next one goes.
      if (!settled) {
        setPending(retry);
        if (raw.kind === 'unresolved') { setUnresolved(true); setError(UNRESOLVED_MESSAGE); haptics.failed(); } else setError(PENDING_MESSAGE);
        return false;
      }
      setPending(null); setUnresolved(false); setError(null);
      queue.current = { ...queue.current, files: queue.current.files.slice(1) };
      // The phone's own copy of a photo is gone once it was prepared, so what is sent again is the prepared one.
      const { uri, mimeType, name, size } = retry.input.file;
      const file = { uri, mimeType, name, size };
      setBatch(b => b && (raw.kind === 'view' ? { ...b, saved: [...b.saved, { recordId: raw.view.recordId, title: raw.view.title, visibility: raw.view.visibility, existing: !!raw.existing }] }
        : { ...b, failed: [...b.failed, { file, name, message: raw.kind === 'failed' ? raw.message : 'It could not be saved.' }] }));
      prepared.current = null;
      if (retry.input.file.temporary && raw.kind === 'view') await nativeMedia.remove(retry.input.file.uri).catch(() => undefined);
      return raw.kind === 'view';
    }
    // The next step names the revision of what is shown, so read it with the view now.
    const outcome = await bindIntakeOutcome(api.intake, propertyId, raw);
    if (started !== generation.current) return false;
    if (settled) setUnresolved(false);
    switch (outcome.kind) {
      case 'view':
        showView(outcome.view, outcome.revision); setPending(null); setNotice(outcome.notice ?? null); haptics.tap();
        if (retry.type === 'upload') { setExisting(!!outcome.existing); void dropPrepared(); }
        return true;
      case 'changed':
        if (outcome.view) showView(outcome.view, outcome.revision);
        setPending(null); setError('This file changed since it was shown. Review the latest version.'); haptics.failed();
        return false;
      case 'pending':
        setPending(retry); setError(PENDING_MESSAGE);
        return false;
      case 'unresolved':
        setPending(retry); setUnresolved(true); setError(UNRESOLVED_MESSAGE); haptics.failed();
        return false;
      case 'failed':
        if (outcome.view) showView(outcome.view, outcome.revision);
        setPending(null); setError(outcome.message); haptics.failed();
        if (retry.type === 'upload') void dropPrepared();
        return false;
      case 'gone':
        showView(null); setPending(null); setError('That file is no longer available.'); haptics.failed();
        if (retry.type === 'upload') void dropPrepared();
        return false;
    }
  }, [dropPrepared, propertyId, showView]);

  const guarded = useCallback(async (kind: Exclude<IntakeBusy, null>, work: (started: number) => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const started = generation.current;
    setBusy(kind); setError(null); setNotice(null);
    try {
      await work(started);
    } finally {
      if (started === generation.current) { inFlight.current = false; setBusy(null); }
    }
  }, []);

  const upload = useCallback((file: PickedFile, visibility: string) => guarded('UPLOADING', async started => {
    if (!propertyId || view) return;
    let ready: PreparedUpload;
    try {
      ready = await prepareUpload(file, nativeMedia);
    } catch (caught) {
      if (started === generation.current) setError(caught instanceof UploadRejected ? caught.message : 'That file could not be added.');
      return;
    }
    if (started !== generation.current) { if (ready.temporary) await nativeMedia.remove(ready.uri).catch(() => undefined); return; }
    prepared.current = ready;
    const input: UploadInput = { propertyId, file: ready, sensitivity: 'STANDARD', visibility, operationId: randomUUID() };
    if (!(await track({ type: 'upload', input }, started))) return;
    await apply(await uploadIntake(deps(), input).catch(unconfirmed), started, { type: 'upload', input });
  }), [propertyId, view, guarded, apply, track]);

  /** Sends what is waiting, one after the other. Stops at one whose outcome isn't known: checking it goes on with the rest. */
  const sendQueue = useCallback(async (started: number) => {
    while (queue.current?.files.length && started === generation.current) {
      const { files, visibility } = queue.current;
      const drop = (message: string, gone: PickedFile[]) => {
        queue.current = { visibility, files: files.slice(gone.length) };
        setBatch(b => b && { ...b, failed: [...b.failed, ...gone.map(file => ({ file, name: file.name ?? 'Photo', message }))] });
      };
      let ready: PreparedUpload;
      try {
        ready = await prepareUpload(files[0], nativeMedia);
      } catch (caught) {
        if (started === generation.current) drop(caught instanceof UploadRejected ? caught.message : 'That file could not be added.', files.slice(0, 1));
        continue;
      }
      if (started !== generation.current) { if (ready.temporary) await nativeMedia.remove(ready.uri).catch(() => undefined); return; }
      prepared.current = ready;
      const input: UploadInput = { propertyId: propertyId!, file: ready, sensitivity: 'STANDARD', visibility, operationId: randomUUID() };
      if (!(await track({ type: 'upload', input }, started, true))) {
        if (started === generation.current) { setError(null); drop(NOT_SAVED, [ready, ...files.slice(1)]); } else if (ready.temporary) await nativeMedia.remove(ready.uri).catch(() => undefined);
        return;
      }
      const before = files.length;
      await apply(await uploadIntake(deps(), input).catch(unconfirmed), started, { type: 'upload', input });
      if (queue.current?.files.length === before) return;
    }
  }, [propertyId, apply, track]);

  /** Several separate documents. The ones that fail are listed and can be sent again. */
  const uploadAll = useCallback((files: PickedFile[], visibility: string) => guarded('UPLOADING', async started => {
    if (!propertyId || view || !files.length) return;
    queue.current = { files, visibility };
    setBatch(b => ({ total: b?.total ?? files.length, saved: b?.saved ?? [], failed: [] }));
    await sendQueue(started);
  }), [propertyId, view, guarded, sendQueue]);

  const step = useCallback((kind: 'READING' | 'SAVING', intakeStep: IntakeStep, body: Record<string, unknown> = {}) => guarded(kind, async started => {
    if (!propertyId || !view || pending) return;
    const reviewed = revision.current;
    if (!reviewed) {
      // The view on screen was never read with its revision (that read failed). Read both now and show them: the
      // person reviews what is current before anything is sent.
      try {
        const bound = await bindView(api.intake, propertyId, view.recordId);
        if (started !== generation.current) return;
        showView(bound.view, bound.revision); setError(REVIEW_AGAIN);
      } catch {
        if (started === generation.current) setError('We couldn’t check the latest version of this file. Try again.');
      }
      return;
    }
    const input: StepInput = { propertyId, recordId: view.recordId, step: intakeStep, body, operationId: randomUUID(), expectedRevision: reviewed };
    if (!(await track({ type: 'step', input }, started))) return;
    await apply(await runIntakeStep(deps(), input).catch(unconfirmed), started, { type: 'step', input });
  }), [propertyId, view, pending, guarded, apply, track, showView]);

  /** The person keeps the file unread: a read that failed or is still unsettled no longer matters, and it added nothing to the home. */
  const setReadAside = useCallback(() => {
    if (inFlight.current) return;
    if (tracked.current) { void pendingOperations.remove(tracked.current); tracked.current = null; }
    setPending(null); setUnresolved(false); setError(null); setNotice(null);
  }, []);

  /** Look up the step whose response was lost, under its original operation. */
  const checkAgain = useCallback(() => {
    const retry = pending;
    if (!retry) return Promise.resolve();
    return guarded(retry.type === 'upload' ? 'UPLOADING' : 'SAVING', async started => {
      flying.current = retry.input.operationId;
      const outcome = await (retry.type === 'upload' ? checkUpload(deps(), retry.input) : checkStep(deps(), retry.input)).catch(unconfirmed);
      await apply(outcome, started, retry);
      if (retry.type === 'upload' && outcome.kind !== 'pending' && outcome.kind !== 'unresolved') await sendQueue(started);
    });
  }, [pending, guarded, apply, sendQueue]);

  /** Its name and what it is. Sent as plain values that replace what is there, so there is nothing to recover. True once they are saved and shown. */
  const describe = useCallback(async (details: { title?: string; recordType?: string }): Promise<boolean> => {
    let done = false;
    await guarded('SAVING', async started => {
      if (!propertyId || !view || pending) return;
      try {
        await api.homeRecords.setDetails(propertyId, view.recordId, details);
        // The name is part of what the next step checks, so what is shown is read again with it.
        const bound = await bindView(api.intake, propertyId, view.recordId);
        if (started !== generation.current) return;
        showView(bound.view, bound.revision);
        done = true;
      } catch (error) {
        if (started === generation.current) { setError(failureMessage(error, 'The name and type could not be saved. Try again.')); haptics.failed(); }
      }
    });
    return done;
  }, [propertyId, view, pending, guarded, showView]);

  /** The person chose to send it again after an unresolved outcome: the same operation ID, body, file and revision. */
  const tryAgain = useCallback(() => {
    const retry = pending;
    if (!retry || !unresolved) return Promise.resolve();
    return guarded(retry.type === 'upload' ? 'UPLOADING' : 'SAVING', async started => {
      flying.current = retry.input.operationId;
      const outcome = await (retry.type === 'upload' ? resendUpload(deps(), retry.input) : resendStep(deps(), retry.input)).catch(unconfirmed);
      await apply(outcome, started, retry);
      if (retry.type === 'upload' && outcome.kind !== 'pending' && outcome.kind !== 'unresolved') await sendQueue(started);
    });
  }, [pending, unresolved, guarded, apply, sendQueue]);

  /** Open a kept file where it was left (a step recovered after the app was closed). True once it is on screen. */
  const resume = useCallback(async (recordId: string) => {
    let shown = false;
    await guarded('READING', async started => {
      if (!propertyId || view) return;
      try {
        const bound = await bindView(api.intake, propertyId, recordId);
        if (started !== generation.current) return;
        showView(bound.view, bound.revision);
        shown = true;
      } catch {
        if (started === generation.current) setError('That file could not be opened. Close this and try again from the notice; the file may also have been removed.');
      }
    });
    return shown;
  }, [propertyId, view, guarded, showView]);

  /** Saves edits to a scanned label draft and immediately confirms it into inventory in one tap. */
  const saveAndConfirmLabel = useCallback((patch: Record<string, string | null>) => guarded('SAVING', async started => {
    if (!propertyId || !view || pending) return;
    const reviewed = revision.current;
    if (!reviewed) {
      try {
        const bound = await bindView(api.intake, propertyId, view.recordId);
        if (started !== generation.current) return;
        showView(bound.view, bound.revision); setError(REVIEW_AGAIN);
      } catch {
        if (started === generation.current) setError('We couldn’t check the latest version of this file. Try again.');
      }
      return;
    }
    const patchInput: StepInput = { propertyId, recordId: view.recordId, step: { path: 'label', method: 'PATCH' }, body: patch, operationId: randomUUID(), expectedRevision: reviewed };
    if (!(await track({ type: 'step', input: patchInput }, started))) return;
    const saved = await apply(await runIntakeStep(deps(), patchInput).catch(unconfirmed), started, { type: 'step', input: patchInput });
    if (!saved || started !== generation.current || !revision.current) return;
    const confirmInput: StepInput = { propertyId, recordId: view.recordId, step: { path: 'label/confirm', method: 'POST' }, body: {}, operationId: randomUUID(), expectedRevision: revision.current };
    if (!(await track({ type: 'step', input: confirmInput }, started))) return;
    await apply(await runIntakeStep(deps(), confirmInput).catch(unconfirmed), started, { type: 'step', input: confirmInput });
  }), [propertyId, view, pending, guarded, apply, track, showView]);

  return {
    config, configFailed, view, busy, error, notice, pending: pending !== null, unresolved,
    reloadConfig: loadConfig, reset, upload, uploadAll, batch, existing, describe, setReadAside, checkAgain, tryAgain, resume,
    read: (kind: IntakeKind | 'AUTO', acknowledgedProcessing: boolean, inspection?: { reportType: string; inspectionDate: string }) =>
      step('READING', { path: 'analyze', method: 'POST' }, { kind, acknowledgedProcessing, ...(inspection ? { inspection } : {}) }),
    review: (candidateId: string, action: 'CONFIRM' | 'CORRECT' | 'REJECT', value?: string) =>
      step('SAVING', { path: `candidates/${encodeURIComponent(candidateId)}/review`, method: 'POST' }, { action, ...(value !== undefined ? { value } : {}) }),
    supply: (fieldKey: string, value: string) => step('SAVING', { path: 'details', method: 'POST' }, { fieldKey, value }),
    addToHome: () => step('SAVING', { path: 'promote', method: 'POST' }),
    saveLabel: (patch: Record<string, string | null>) => step('SAVING', { path: 'label', method: 'PATCH' }, patch),
    saveAndConfirmLabel,
    confirmLabel: () => step('SAVING', { path: 'label/confirm', method: 'POST' }),
    rejectLabel: () => step('SAVING', { path: 'label/dismiss', method: 'POST' }),
    readLabelAgain: () => step('READING', { path: 'analyze', method: 'POST' }, { kind: 'APPLIANCE_LABEL', acknowledgedProcessing: false }),
    discard: () => step('SAVING', { path: 'discard', method: 'POST' }),
  };
}
