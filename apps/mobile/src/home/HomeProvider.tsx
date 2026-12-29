import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Property } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { api } from '../services';
import { registerPurge } from '../state/purge';

const SELECTED_KEY = 'ctc.home';

interface HomeContextValue {
  status: 'loading' | 'ready' | 'error';
  homes: Property[];
  selected: Property | null;
  /** True when there are several homes and no valid saved choice. */
  needsChoice: boolean;
  select(home: Property): Promise<void>;
  reload(): Promise<void>;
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

  useEffect(() => registerPurge(async () => {
    setHomes([]);
    setSelectedId(null);
    setStatus('loading');
    await SecureStore.deleteItemAsync(SELECTED_KEY).catch(() => undefined);
  }), []);

  const reload = useCallback(async () => {
    setStatus('loading');
    try {
      const [list, saved] = await Promise.all([api.properties.list(), SecureStore.getItemAsync(SELECTED_KEY).catch(() => null)]);
      setHomes(list);
      // Validate the saved selection against current access; one home is selected automatically.
      const valid = list.find(h => h.id === saved) ?? (list.length === 1 ? list[0] : null);
      setSelectedId(valid?.id ?? null);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (phase === 'signedIn') void reload();
  }, [phase, reload]);

  const select = useCallback(async (home: Property) => {
    setSelectedId(home.id);
    await SecureStore.setItemAsync(SELECTED_KEY, home.id).catch(() => undefined);
  }, []);

  const value = useMemo<HomeContextValue>(() => {
    const selected = homes.find(h => h.id === selectedId) ?? null;
    return {
      status, homes, selected,
      needsChoice: status === 'ready' && homes.length > 1 && !selected,
      select, reload,
      async added(home) {
        setHomes(current => [...current.filter(h => h.id !== home.id), home]);
        await select(home);
      },
    };
  }, [status, homes, selectedId, select, reload]);

  return <HomeContext.Provider value={value}>{children}</HomeContext.Provider>;
}

export function useHomes(): HomeContextValue {
  const value = useContext(HomeContext);
  if (!value) throw new Error('useHomes outside HomeProvider');
  return value;
}
