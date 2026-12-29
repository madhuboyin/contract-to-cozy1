import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { ConnectionContext, OnlineContext, watchConnection, type ConnectionState } from './connection';
import { onReconnect, runReconnect } from './resume';

/** Between attempts; the last one repeats until the checks pass. */
const RETRY_MS = [3_000, 10_000, 30_000];

/**
 * Follows the connection. Having one again is not enough to send: the session and access to homes are confirmed and
 * unsettled operations looked up first. Until then submissions stay disabled (`useOnline`) and reads stay paused.
 */
export function ConnectionProvider({ children }: { children: ReactNode }) {
  const { phase, recheck } = useAuth();
  const client = useQueryClient();
  const [state, setState] = useState<ConnectionState>('ready');
  const latest = useRef({ recheck });
  latest.current = { recheck };
  const connected = useRef(true);
  const run = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Ends whatever attempt is running; its late answers are ignored. */
  const next = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    return ++run.current;
  }, []);
  const ready = useCallback(() => { onlineManager.setOnline(true); setState('ready'); }, []);

  useEffect(() => onReconnect('data', () => { ready(); void client.invalidateQueries(); }), [client, ready]);

  const check = useCallback(() => {
    const mine = next();
    const current = () => mine === run.current;
    const attempt = async (n: number): Promise<void> => {
      setState('checking');
      const session = await latest.current.recheck();
      if (!current()) return;
      // Not signed in: nothing of theirs to check. Signing in, or restoring the session, loads everything afresh.
      if (session === 'none') return ready();
      if (session === 'ok' && await runReconnect(current)) return;
      if (!current()) return;
      setState('unconfirmed');
      timer.current = setTimeout(() => void attempt(n + 1), RETRY_MS[Math.min(n, RETRY_MS.length - 1)]);
    };
    void attempt(0);
  }, [next, ready]);

  useEffect(() => {
    const stop = watchConnection(online => {
      if (online === connected.current) return;
      connected.current = online;
      if (online) return check();
      next();
      onlineManager.setOnline(false);
      setState('offline');
    });
    return () => { next(); stop(); onlineManager.setOnline(true); };
  }, [check, next]);

  // Signed out while checking: the next sign-in must not find the previous person's check still holding it back.
  useEffect(() => {
    if (phase === 'signedIn' || !connected.current) return;
    next();
    ready();
  }, [phase, next, ready]);

  const connection = useMemo(() => ({ state, retry: check }), [state, check]);
  return (
    <ConnectionContext.Provider value={connection}>
      <OnlineContext.Provider value={state === 'ready'}>{children}</OnlineContext.Provider>
    </ConnectionContext.Provider>
  );
}
