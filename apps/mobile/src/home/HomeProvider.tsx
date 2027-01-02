import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Property } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { api } from '../services';
import { registerPurge } from '../state/purge';
import { onReconnect } from '../state/resume';

const SELECTED_KEY = 'ctc.home';
/** Saved in place of a home by someone who is looking for one. */
const LOOKING = 'looking-to-buy';

interface HomeContextValue {
  status: 'loading' | 'ready' | 'error';
  homes: Property[];
  selected: Property | null;
  /** Looking to buy: Ask is about no home of theirs. Chosen by the person, and ended by choosing a home. */
  shopping: boolean;
  shop(): Promise<void>;
  /** True when there are several homes and no valid saved choice. */
  needsChoice: boolean;
  select(home: Property): Promise<void>;
  reload(): Promise<void>;
  /** Read the list again without leaving the screen; a home no longer shared is deselected. Null when it could not be read. */
  refresh(): Promise<Property[] | null>;
  added(home: Property): Promise<void>;
}

const HomeContext = createContext<HomeContextValue | null>(null);

export function homeLabel(home: Property): string {
  return home.name?.trim() || [home.address, home.unit].filter(Boolean).join(' ');
}

export function HomeProvider({ children }: { children: ReactNode }) {
  const { phase } = useAuth();
  const [status, setStatus] = useState<HomeContextValue['status']>('loading');
  const [homes, setHomes] = useState<Property[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [shopping, setShopping] = useState(false);

  // Bumped at sign-out: a list requested before it belongs to the previous person.
  const account = useRef(0);

  useEffect(() => registerPurge(async () => {
    account.current += 1;
    setHomes([]);
    setSelectedId(null);
    setShopping(false);
    setStatus('loading');
    await SecureStore.deleteItemAsync(SELECTED_KEY).catch(() => undefined);
  }), []);

  const reload = useCallback(async () => {
    const mine = account.current;
    setStatus('loading');
    try {
      const [list, saved] = await Promise.all([api.properties.list(), SecureStore.getItemAsync(SELECTED_KEY).catch(() => null)]);
      if (mine !== account.current) return;
      setHomes(list);
      // Validate the saved selection against current access; one home is selected automatically.
      const looking = saved === LOOKING;
      const valid = looking ? null : list.find(h => h.id === saved) ?? (list.length === 1 ? list[0] : null);
      setShopping(looking);
      setSelectedId(valid?.id ?? null);
      setStatus('ready');
    } catch {
      if (mine === account.current) setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (phase === 'signedIn') void reload();
  }, [phase, reload]);

  const refresh = useCallback(async () => {
    const mine = account.current;
    try {
      const list = await api.properties.list();
      if (mine !== account.current) return null;
      setHomes(list);
      return list;
    } catch {
      return null;
    }
  }, []);
  useEffect(() => onReconnect('homes', async () => {
    if (!(await refresh())) throw new Error('Homes could not be confirmed.');
  }), [refresh]);

  const select = useCallback(async (home: Property) => {
    setShopping(false);
    setSelectedId(home.id);
    await SecureStore.setItemAsync(SELECTED_KEY, home.id).catch(() => undefined);
  }, []);

  const shop = useCallback(async () => {
    setSelectedId(null);
    setShopping(true);
    await SecureStore.setItemAsync(SELECTED_KEY, LOOKING).catch(() => undefined);
  }, []);

  const value = useMemo<HomeContextValue>(() => {
    const selected = homes.find(h => h.id === selectedId) ?? null;
    return {
      status, homes, selected, shopping, shop,
      needsChoice: status === 'ready' && homes.length > 1 && !selected && !shopping,
      select, reload, refresh,
      async added(home) {
        setHomes(current => [...current.filter(h => h.id !== home.id), home]);
        await select(home);
      },
    };
  }, [status, homes, selectedId, shopping, shop, select, reload, refresh]);

  return <HomeContext.Provider value={value}>{children}</HomeContext.Provider>;
}

export function useHomes(): HomeContextValue {
  const value = useContext(HomeContext);
  if (!value) throw new Error('useHomes outside HomeProvider');
  return value;
}
