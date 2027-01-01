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
  bindIntakeOutcome, bindView, checkStep, checkUpload, resendStep, resendUpload, runIntakeStep, uploadIntake,
  type IntakeOutcome, type StepInput, type UploadInput,
} from './intakeFlow';

export type IntakeBusy = 'UPLOADING' | 'READING' | 'SAVING' | null;
export type IntakeKind = NonNullable<AskIntakeView['kind']>;
type Pending = { type: 'upload'; input: UploadInput } | { type: 'step'; input: StepInput };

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
    setView(null); setBusy(null); setError(null); setNotice(null); setPending(null); setUnresolved(false);
    if (inTheAir) prepared.current = null; else void dropPrepared();
  }, [dropPrepared]);

  /** Persisted before the request goes out; only identifiers, scope and the reviewed revision. */
  const track = useCallback(async (retry: Pending, started: number): Promise<boolean> => {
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
    if (retry.type === 'upload' && retry.input.file.temporary) await nativeMedia.remove(retry.input.file.uri).catch(() => undefined);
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

  const apply = useCallback(async (raw: IntakeOutcome, started: number, retry: Pending) => {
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
    if (started !== generation.current || !propertyId) return;
    // The next step names the revision of what is shown, so read it with the view now.
    const outcome = await bindIntakeOutcome(api.intake, propertyId, raw);
    if (started !== generation.current) return;
    if (settled) setUnresolved(false);
    switch (outcome.kind) {
      case 'view':
        showView(outcome.view, outcome.revision); setPending(null); setNotice(outcome.notice ?? null); haptics.tap();
        if (retry.type === 'upload') void dropPrepared();
        return;
      case 'changed':
        if (outcome.view) showView(outcome.view, outcome.revision);
        setPending(null); setError('This file changed since it was shown. Review the latest version.'); haptics.failed();
        return;
      case 'pending':
        setPending(retry); setError(PENDING_MESSAGE);
        return;
      case 'unresolved':
        setPending(retry); setUnresolved(true); setError(UNRESOLVED_MESSAGE); haptics.failed();
        return;
      case 'failed':
        if (outcome.view) showView(outcome.view, outcome.revision);
        setPending(null); setError(outcome.message); haptics.failed();
        if (retry.type === 'upload') void dropPrepared();
        return;
      case 'gone':
        showView(null); setPending(null); setError('That file is no longer available.'); haptics.failed();
        if (retry.type === 'upload') void dropPrepared();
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
    });
  }, [pending, guarded, apply]);

  /** The person chose to send it again after an unresolved outcome: the same operation ID, body, file and revision. */
  const tryAgain = useCallback(() => {
    const retry = pending;
    if (!retry || !unresolved) return Promise.resolve();
    return guarded(retry.type === 'upload' ? 'UPLOADING' : 'SAVING', async started => {
      flying.current = retry.input.operationId;
      const outcome = await (retry.type === 'upload' ? resendUpload(deps(), retry.input) : resendStep(deps(), retry.input)).catch(unconfirmed);
      await apply(outcome, started, retry);
    });
  }, [pending, unresolved, guarded, apply]);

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

  return {
    config, configFailed, view, busy, error, notice, pending: pending !== null, unresolved,
    reloadConfig: loadConfig, reset, upload, setReadAside, checkAgain, tryAgain, resume,
    read: (kind: IntakeKind | 'AUTO', acknowledgedProcessing: boolean, inspection?: { reportType: string; inspectionDate: string }) =>
      step('READING', { path: 'analyze', method: 'POST' }, { kind, acknowledgedProcessing, ...(inspection ? { inspection } : {}) }),
    review: (candidateId: string, action: 'CONFIRM' | 'CORRECT' | 'REJECT', value?: string) =>
      step('SAVING', { path: `candidates/${encodeURIComponent(candidateId)}/review`, method: 'POST' }, { action, ...(value !== undefined ? { value } : {}) }),
    supply: (fieldKey: string, value: string) => step('SAVING', { path: 'details', method: 'POST' }, { fieldKey, value }),
    addToHome: () => step('SAVING', { path: 'promote', method: 'POST' }),
    saveLabel: (patch: Record<string, string | null>) => step('SAVING', { path: 'label', method: 'PATCH' }, patch),
    confirmLabel: () => step('SAVING', { path: 'label/confirm', method: 'POST' }),
    rejectLabel: () => step('SAVING', { path: 'label/dismiss', method: 'POST' }),
    readLabelAgain: () => step('READING', { path: 'analyze', method: 'POST' }, { kind: 'APPLIANCE_LABEL', acknowledgedProcessing: false }),
    discard: () => step('SAVING', { path: 'discard', method: 'POST' }),
  };
}
