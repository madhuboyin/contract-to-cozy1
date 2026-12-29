import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api } from '../services';
import { pendingOperations } from './pendingOperations';
import { registerPurge } from './purge';
import { reconcileOperation, type RecoveryNotice } from './reconcile';

const RECHECK_MS = 30_000;

/**
 * Outcomes of operations left unsettled, for this account and home. They are looked up at launch, on return to the
 * app, when a screen lets go of one, and every 30 seconds while one is still running. An entry stays on the device
 * until the person has dealt with its notice, so closing the app again does not lose it.
 */
export function useRecoveryNotices(accountId: string | null, propertyId: string | null) {
  const [notices, setNotices] = useState<RecoveryNotice[]>([]);
  // Bumped when the account or home changes, or on sign-out; a pass from an older scope is dropped.
  const generation = useRef(0);
  const known = useRef(new Map<string, RecoveryNotice>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const check = useCallback(async () => {
    if (!accountId || !propertyId) return;
    const started = generation.current;
    const entries = (await pendingOperations.list(accountId, propertyId)).filter(e => !pendingOperations.isLive(e.operationId));
    const unknown = entries.filter(e => !known.current.has(e.operationId));
    const found = await Promise.all(unknown.map(entry => reconcileOperation(api, entry)));
    if (started !== generation.current) return;
    for (const notice of found) if (notice) known.current.set(notice.operationId, notice);
    setNotices([...known.current.values()]);
    if (timer.current) clearTimeout(timer.current);
    timer.current = found.some(notice => !notice) ? setTimeout(() => void check(), RECHECK_MS) : null;
  }, [accountId, propertyId]);

  useEffect(() => {
    const clear = () => {
      generation.current += 1;
      known.current.clear();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setNotices([]);
    };
    clear();
    void check();
    const app = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    const unsubscribe = pendingOperations.onRelease(() => void check());
    const unregister = registerPurge(clear);
    return () => { app.remove(); unsubscribe(); unregister(); clear(); };
  }, [check]);

  /** The person has seen it (dismissed, or opened where it stands): forget the operation. */
  const dismiss = useCallback(async (operationId: string) => {
    setNotices(list => list.filter(n => n.operationId !== operationId));
    await pendingOperations.remove(operationId);
    known.current.delete(operationId);
  }, []);

  return { notices, dismiss };
}
