import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api } from '../services';
import { blocks, pendingOperations, scopeOf } from './pendingOperations';
import { registerPurge } from './purge';
import { reconcileOperation, type RecoveryNotice } from './reconcile';
import { onReconnect } from './resume';

const RECHECK_MS = 30_000;
const NONE: ReadonlySet<string> = new Set();

/**
 * Operations left unsettled, for this account and home. They are looked up at launch, on return to the app, when a
 * screen lets go of one, and every 30 seconds while one is still running.
 *  - `held`: what may not be acted on yet (`scopeOf`), because an earlier operation on it has no known outcome.
 *    This only disables controls; `pendingOperations.save` is what refuses a second submission.
 *  - `notices`: outcomes to show. An entry stays on the device until the person has seen where it stands or dismissed
 *    it, so closing the app again does not lose it.
 */
export function useRecoveryNotices(accountId: string | null, propertyId: string | null) {
  const [notices, setNotices] = useState<RecoveryNotice[]>([]);
  const [held, setHeld] = useState<ReadonlySet<string>>(NONE);
  // Bumped by every pass, dismissal, scope change and sign-out: only the latest pass may change what is shown.
  const pass = useRef(0);
  // The check of the account and home on screen; one captured under an earlier home no longer matches it.
  const active = useRef<(() => Promise<void>) | null>(null);
  const known = useRef(new Map<string, RecoveryNotice>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const check = useCallback(async () => {
    if (!accountId || !propertyId) return;
    const mine = ++pass.current;
    const again = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void check(), RECHECK_MS);
    };
    const listed = await pendingOperations.list(accountId, propertyId);
    if (mine !== pass.current) return;
    // Unreadable is not empty: keep what is held and look again.
    if (!listed) { again(); return; }
    const entries = listed.filter(e => !pendingOperations.isLive(e.operationId));
    const show = () => {
      setHeld(new Set(entries.filter(e => {
        const tone = known.current.get(e.operationId)?.tone;
        return blocks(e) && tone !== 'done' && tone !== 'failed';
      }).map(scopeOf)));
      setNotices(entries.flatMap(e => known.current.get(e.operationId) ?? []));
    };
    // Held before the lookups, not after: they can take as long as the network does.
    show();
    const unknown = entries.filter(e => !known.current.has(e.operationId));
    const found = await Promise.all(unknown.map(entry => reconcileOperation(api, entry)));
    if (mine !== pass.current) return;
    for (const notice of found) {
      if (!notice) continue;
      known.current.set(notice.operationId, notice);
      if (notice.tone !== 'unresolved') void pendingOperations.settle(notice.operationId);
    }
    show();
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (found.some(notice => !notice)) again();
  }, [accountId, propertyId]);

  useEffect(() => {
    const clear = () => {
      pass.current += 1;
      known.current.clear();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setNotices([]);
      setHeld(NONE);
    };
    clear();
    active.current = check;
    void check();
    const app = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    const unsubscribe = pendingOperations.onRelease(() => void check());
    const unregister = registerPurge(clear);
    const reconnect = onReconnect('operations', check);
    return () => { reconnect(); app.remove(); unsubscribe(); unregister(); clear(); active.current = null; };
  }, [check]);

  /** The person dismissed it, or has where it stands on screen: forget the operation and free what it held. */
  const dismiss = useCallback(async (operationId: string) => {
    // It may be called, or its removal may finish, after the home or account changed. The operation is still
    // forgotten, but what is shown and looked up belongs to the new scope by then.
    const current = () => active.current === check;
    if (current()) {
      pass.current += 1;
      setNotices(list => list.filter(n => n.operationId !== operationId));
    }
    await pendingOperations.remove(operationId);
    if (!current()) return;
    known.current.delete(operationId);
    await check();
  }, [check]);

  return { notices, held, dismiss };
}
