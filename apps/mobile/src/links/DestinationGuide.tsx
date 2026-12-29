import { router, usePathname } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { useHomes } from '../home/HomeProvider';
import { pendingDestination } from './pendingDestination';

/** Brings Ask to the front when a tap or link arrives over another signed-in screen. Choosing a first home comes before it. */
export function DestinationGuide() {
  const waiting = useSyncExternalStore(pendingDestination.subscribe, pendingDestination.current);
  const pathname = usePathname();
  const { status, selected } = useHomes();
  const ready = status === 'ready' && !!selected;
  useEffect(() => {
    if (waiting && ready && pathname !== '/ask' && pathname !== '/') router.dismissTo('/ask');
  }, [waiting, ready, pathname]);
  return null;
}
