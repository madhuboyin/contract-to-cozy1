import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Property } from '../api/types';
import type { AskRequest } from '../ask/decode';
import { api } from '../services';
import { namedHome, openDestination, type Opening } from './openDestination';
import { pendingDestination } from './pendingDestination';

export type DestinationState =
  | { kind: 'opening' }
  /** It is about another of the person's homes: they agree to the switch first. */
  | { kind: 'switch'; home: Property }
  | { kind: 'retry' }
  | { kind: 'unavailable' }
  | null;

interface Deps {
  ready: boolean;
  homes: Property[];
  selected: Property | null;
  /** Ask is open about no home. */
  shopping?: boolean;
  select(home: Property): Promise<void>;
  /** The current list of homes; null when it could not be read. */
  refresh(): Promise<Property[] | null>;
  openSession(sessionId: string): Promise<{ opened: boolean }>;
  askFresh(request: AskRequest): Promise<boolean>;
}

/**
 * Opens a waiting tap or link in Ask. Mounted by the Ask screen, so it only ever runs signed in and unlocked. The home is
 * agreed first, then the server says what is there now, then it is shown. `focus` is the answer to scroll to.
 */
export function useDestination(deps: Deps) {
  const waiting = useSyncExternalStore(pendingDestination.subscribe, pendingDestination.current);
  const [state, setState] = useState<DestinationState>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(deps);
  latest.current = deps;
  const read = useRef<{ id: number; opening: Opening } | null>(null);
  const run = useRef(0);
  const homeId = deps.selected?.id ?? null;

  useEffect(() => {
    // Not ready (also: offline, or still being checked after a reconnect): it keeps waiting, and nothing is asked.
    if (waiting && !deps.ready) setState(null);
    if (!waiting || !deps.ready || (!homeId && !deps.shopping)) return;
    const mine = ++run.current;
    const current = () => mine === run.current;
    const giveUp = () => { pendingDestination.finish(waiting.id); setState({ kind: 'unavailable' }); };
    void (async () => {
      setState({ kind: 'opening' });
      try {
        for (;;) {
          const opening: Opening | null = read.current?.id === waiting.id ? read.current.opening : null;
          if (opening?.kind === 'unavailable') return giveUp();
          const wanted = opening ? opening.propertyId : namedHome(waiting.destination);
          if (wanted && wanted !== homeId) {
            let home = latest.current.homes.find(h => h.id === wanted);
            if (!home) {
              // Shared with them since the list was loaded, or not theirs.
              const list = await latest.current.refresh();
              if (!current()) return;
              if (!list) return setState({ kind: 'retry' });
              home = list.find(h => h.id === wanted);
            }
            return home ? setState({ kind: 'switch', home }) : giveUp();
          }
          if (opening) {
            if (opening.kind === 'question') {
              // Finished first: whatever happens to the question now shows on its own turn, and it is never asked twice.
              pendingDestination.finish(waiting.id);
              setState(null);
              void latest.current.askFresh(opening.request);
              return;
            }
            if (opening.kind === 'conversation') {
              const { opened } = await latest.current.openSession(opening.sessionId);
              if (!current()) return;
              if (opened) setFocus(opening.executionId);
            }
            pendingDestination.finish(waiting.id);
            setState(null);
            return;
          }
          const found = await openDestination(api, waiting.destination);
          if (!current()) return;
          read.current = { id: waiting.id, opening: found };
        }
      } catch {
        if (current()) setState({ kind: 'retry' });
      }
    })();
    return () => { run.current += 1; };
  }, [waiting, deps.ready, homeId, deps.shopping, attempt]);

  const dismiss = useCallback(() => {
    run.current += 1;
    const now = pendingDestination.current();
    if (now) pendingDestination.finish(now.id);
    setState(null);
  }, []);
  const agree = useCallback(() => { if (state?.kind === 'switch') void latest.current.select(state.home); }, [state]);
  const retry = useCallback(() => setAttempt(n => n + 1), []);
  return { state, focus, dismiss, agree, retry };
}
