import { useCallback, useEffect, useState } from 'react';

// ACUI-006 (FRD v1.116): on a fresh calm landing the desktop history rail is a narrow strip with a labeled History control, so
// unfinished work and the composer lead. An explicit choice is remembered and wins; a search in progress always keeps it open.
export const HISTORY_RAIL_STORAGE_KEY = 'askHistoryRail';
export const HISTORY_RAIL_WIDTH_STORAGE_KEY = 'askHistoryRailWidth';
export const HISTORY_RAIL_MIN_WIDTH = 272;
export const HISTORY_RAIL_DEFAULT_WIDTH = 320;
export const HISTORY_RAIL_MAX_WIDTH = 448;
export type HistoryRailPreference = 'expanded' | 'collapsed' | null;

export function clampHistoryRailWidth(width: number, viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth): number {
  const responsiveMax = Math.max(HISTORY_RAIL_MIN_WIDTH, Math.min(HISTORY_RAIL_MAX_WIDTH, Math.floor(viewportWidth * 0.35)));
  return Math.round(Math.max(HISTORY_RAIL_MIN_WIDTH, Math.min(responsiveMax, width)));
}

export function resolveHistoryRailExpanded({ calm, preference, searching }: { calm: boolean; landingVisible: boolean; preference: HistoryRailPreference; searching: boolean }): boolean {
  if (!calm) return true;
  if (searching) return true;
  if (preference) return preference === 'expanded';
  return false;
}

const read = (): HistoryRailPreference => {
  try {
    const value = window.localStorage.getItem(HISTORY_RAIL_STORAGE_KEY);
    return value === 'expanded' || value === 'collapsed' ? value : null;
  } catch { return null; }
};

export function useHistoryRailPreference(): [HistoryRailPreference, (next: Exclude<HistoryRailPreference, null>) => void] {
  // Read after mount so the server render and the first client render agree.
  const [preference, setPreference] = useState<HistoryRailPreference>(null);
  useEffect(() => { setPreference(read()); }, []);
  const choose = useCallback((next: Exclude<HistoryRailPreference, null>) => {
    setPreference(next);
    try { window.localStorage.setItem(HISTORY_RAIL_STORAGE_KEY, next); } catch { /* unavailable storage: the choice lasts for this visit */ }
  }, []);
  return [preference, choose];
}

const readWidth = (): number => {
  try {
    const value = Number(window.localStorage.getItem(HISTORY_RAIL_WIDTH_STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? clampHistoryRailWidth(value) : HISTORY_RAIL_DEFAULT_WIDTH;
  } catch { return HISTORY_RAIL_DEFAULT_WIDTH; }
};

export function useHistoryRailWidth(): [number, (next: number) => void, () => void] {
  const [width, setWidth] = useState(HISTORY_RAIL_DEFAULT_WIDTH);
  useEffect(() => {
    const restore = () => setWidth(readWidth());
    restore();
    window.addEventListener('resize', restore);
    return () => window.removeEventListener('resize', restore);
  }, []);
  const choose = useCallback((next: number) => {
    const clamped = clampHistoryRailWidth(next);
    setWidth(clamped);
    try { window.localStorage.setItem(HISTORY_RAIL_WIDTH_STORAGE_KEY, String(clamped)); } catch { /* unavailable storage */ }
  }, []);
  const reset = useCallback(() => choose(HISTORY_RAIL_DEFAULT_WIDTH), [choose]);
  return [width, choose, reset];
}
