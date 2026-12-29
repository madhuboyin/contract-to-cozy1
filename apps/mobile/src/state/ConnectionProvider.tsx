import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { OnlineContext, watchConnection } from './connection';
import { onReconnect, runReconnect } from './resume';

const RETRY_MS = [3_000, 10_000, 30_000];

/**
 * Follows the connection. Offline, reads pause and submissions are disabled (`useOnline`). When it returns, the session
 * is confirmed before anything else runs, and queries stay paused until access and unsettled operations were checked.
 */
export function ConnectionProvider({ children }: { children: ReactNode }) {
  const { recheck } = useAuth();
  const client = useQueryClient();
  const [online, setOnline] = useState(true);
  const recheckRef = useRef(recheck);
  recheckRef.current = recheck;

  useEffect(() => onReconnect('data', async () => {
    onlineManager.setOnline(true);
    await client.invalidateQueries();
  }), [client]);

  useEffect(() => {
    let run = 0;
    let wasOnline = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const back = async (mine: number, attempt: number) => {
      const result = await recheckRef.current();
      if (mine !== run) return;
      if (result === 'ok') return runReconnect(() => mine === run);
      // Not signed in (any more): nothing of theirs to refresh, and the next sign-in must not find reads paused.
      if (result === 'none' || attempt >= RETRY_MS.length) { onlineManager.setOnline(true); return; }
      timer = setTimeout(() => void back(mine, attempt + 1), RETRY_MS[attempt]);
    };
    const stop = watchConnection(next => {
      if (next === wasOnline) return;
      wasOnline = next;
      run += 1;
      if (timer) clearTimeout(timer);
      setOnline(next);
      if (next) void back(run, 0);
      else onlineManager.setOnline(false);
    });
    return () => { run += 1; if (timer) clearTimeout(timer); stop(); onlineManager.setOnline(true); };
  }, []);

  return <OnlineContext.Provider value={online}>{children}</OnlineContext.Provider>;
}
