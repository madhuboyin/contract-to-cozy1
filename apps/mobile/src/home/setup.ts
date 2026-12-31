import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useState } from 'react';
import type { Property } from '../api/types';
import type { AskRequest } from '../ask/decode';
import type { ConciergeHomeView } from '../ask/contracts';
import { registerPurge } from '../state/purge';

/** Setting up a home that was just added: what to offer, and until when. */

const LATER_KEY = 'ctc.setup.later';
const NEW_FOR_MS = 14 * 86_400_000;
/** At this share of the details, what is left is better asked for where it matters. */
const ENOUGH = 90;

/** One tap opens the first part of the home that still has questions; the server offers the next after each. */
export const SET_UP: AskRequest = { message: 'Fill in the missing core property details.', launchContext: { surface: 'MOBILE_ASK', operationId: 'PROPERTY_CONTEXT_AREA_CAPTURE' } };

export const isNewHome = (home: Pick<Property, 'createdAt'>, now = Date.now()) => {
  const added = home.createdAt ? Date.parse(home.createdAt) : NaN;
  return Number.isFinite(added) && now - added < NEW_FOR_MS;
};

/** How much of the home's details is filled in, or null when the server could not say. */
export function filledIn(view: ConciergeHomeView | undefined): number | null {
  const indicator = view?.discoveryTopics?.find(t => t.id === 'HOME_RECORD')?.indicator;
  const percent = indicator?.freshness === 'CURRENT' ? /^(\d+)%$/.exec(String(indicator.value)) : null;
  return percent ? Number(percent[1]) : null;
}
export const offersSetup = (percent: number | null) => percent !== null && percent < ENOUGH;

type Item = NonNullable<ConciergeHomeView['priorityList']>['items'][number];
/** Something that can't wait for the home to be set up. A seasonal checklist made the day the home was added can. */
export const cannotWait = (item: Item) => item.consumerPriority === 'DO_NOW' && !/\bchecklist\b/i.test(item.title);

const readLater = async (): Promise<string[]> => {
  try {
    const saved: unknown = JSON.parse((await SecureStore.getItemAsync(LATER_KEY)) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
};

/** Whether this home is new and its owner has not put setting it up off. False until that has been read. */
export function useHomeSetup(home: Property | null): { open: boolean; later(): void } {
  const [later, setLater] = useState<string[] | null>(null);
  useEffect(() => {
    let here = true;
    void readLater().then(ids => { if (here) setLater(ids); });
    return () => { here = false; };
  }, []);
  useEffect(() => registerPurge(async () => { setLater([]); await SecureStore.deleteItemAsync(LATER_KEY).catch(() => undefined); }), []);
  const id = home?.id;
  const putOff = useCallback(() => {
    if (!id) return;
    setLater(current => {
      const ids = [...new Set([...(current ?? []), id])].slice(-20);
      void SecureStore.setItemAsync(LATER_KEY, JSON.stringify(ids)).catch(() => undefined);
      return ids;
    });
  }, [id]);
  return { open: !!home && later !== null && !later.includes(home.id) && isNewHome(home), later: putOff };
}
