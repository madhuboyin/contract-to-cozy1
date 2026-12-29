import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { IntakeConfig, IntakeStep } from '../api/endpoints';
import type { AskIntakeView } from '../ask/contracts';
import { nativeMedia } from '../media/nativeMedia';
import { prepareUpload, UploadRejected, type PickedFile, type PreparedUpload } from '../media/prepareUpload';
import { api } from '../services';
import { haptics } from '../ui/haptics';
import {
  checkStep, checkUpload, runIntakeStep, uploadIntake, type IntakeOutcome, type StepInput, type UploadInput,
} from './intakeFlow';

export type IntakeBusy = 'UPLOADING' | 'READING' | 'SAVING' | null;
export type IntakeKind = NonNullable<AskIntakeView['kind']>;
type Pending = { type: 'upload'; input: UploadInput } | { type: 'step'; input: StepInput };

const PENDING_MESSAGE = 'We lost the connection before hearing back. Checking picks up the result and won’t do it twice.';

/**
 * The file intake for one home (web useAskIntake). The server owns every state; this sequences the calls, holds the
 * latest view, and makes each step safe to repeat: one step in flight at a time (checked synchronously, so a double
 * tap sends nothing twice), one operation ID per intent, and a lost response is checked rather than resent under a
 * new ID. A home switch or closing the sheet drops late results.
 */
export function useIntake(propertyId: string | null, open: boolean) {
  const [config, setConfig] = useState<IntakeConfig | null>(null);
  const [configFailed, setConfigFailed] = useState(false);
  const [view, setView] = useState<AskIntakeView | null>(null);
  const [busy, setBusy] = useState<IntakeBusy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const inFlight = useRef(false);
  const generation = useRef(0);
  // A photo re-encoded for upload is kept until its upload is settled, so a resend sends the same bytes.
  const prepared = useRef<PreparedUpload | null>(null);

  const dropPrepared = useCallback(async () => {
    const file = prepared.current;
    prepared.current = null;
    if (file?.temporary) await nativeMedia.remove(file.uri).catch(() => undefined);
  }, []);

  const reset = useCallback(() => {
    generation.current += 1;
    inFlight.current = false;
    setView(null); setBusy(null); setError(null); setNotice(null); setPending(null);
    void dropPrepared();
  }, [dropPrepared]);

  useEffect(() => { reset(); }, [propertyId, open, reset]);

  const loadConfig = useCallback(() => {
    setConfigFailed(false);
    api.intake.config().then(setConfig).catch(() => setConfigFailed(true));
  }, []);
  useEffect(() => { if (open && !config) loadConfig(); }, [open, config, loadConfig]);

  const apply = useCallback((outcome: IntakeOutcome, started: number, retry: Pending) => {
    if (started !== generation.current) return;
    switch (outcome.kind) {
      case 'view':
        setView(outcome.view); setPending(null); setNotice(outcome.notice ?? null); haptics.tap();
        if (retry.type === 'upload') void dropPrepared();
        return;
      case 'changed':
        if (outcome.view) setView(outcome.view);
        setPending(null); setError('This file changed since it was shown. Review the latest version.'); haptics.failed();
        return;
      case 'pending':
        setPending(retry); setError(PENDING_MESSAGE);
        return;
      case 'failed':
        if (outcome.view) setView(outcome.view);
        setPending(null); setError(outcome.message); haptics.failed();
        if (retry.type === 'upload') void dropPrepared();
        return;
      case 'gone':
        setView(null); setPending(null); setError('That file is no longer available.'); haptics.failed();
        if (retry.type === 'upload') void dropPrepared();
    }
  }, [dropPrepared]);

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

  const upload = useCallback((file: PickedFile, sensitivity: string) => guarded('UPLOADING', async started => {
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
    const input: UploadInput = { propertyId, file: ready, sensitivity, operationId: randomUUID() };
    apply(await uploadIntake({ ...api.intake, operation: api.ask.operation }, input), started, { type: 'upload', input });
  }), [propertyId, view, guarded, apply]);

  const step = useCallback((kind: 'READING' | 'SAVING', intakeStep: IntakeStep, body: Record<string, unknown> = {}) => guarded(kind, async started => {
    if (!propertyId || !view) return;
    const input: StepInput = { propertyId, recordId: view.recordId, step: intakeStep, body, operationId: randomUUID() };
    apply(await runIntakeStep({ ...api.intake, operation: api.ask.operation }, input), started, { type: 'step', input });
  }), [propertyId, view, guarded, apply]);

  /** Look up the step whose response was lost, under its original operation. */
  const checkAgain = useCallback(() => {
    const retry = pending;
    if (!retry) return Promise.resolve();
    return guarded(retry.type === 'upload' ? 'UPLOADING' : 'SAVING', async started => {
      const deps = { ...api.intake, operation: api.ask.operation };
      const outcome = retry.type === 'upload' ? await checkUpload(deps, retry.input) : await checkStep(deps, retry.input);
      apply(outcome, started, retry);
    });
  }, [pending, guarded, apply]);

  return {
    config, configFailed, view, busy, error, notice, pending: pending !== null,
    reloadConfig: loadConfig, reset, upload, checkAgain,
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
