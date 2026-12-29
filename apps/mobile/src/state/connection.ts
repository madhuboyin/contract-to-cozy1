import * as Network from 'expo-network';
import { createContext, useContext } from 'react';

/**
 * Whether the device has a connection. `null` (not known yet, or the system will not say) counts as online: a wrong
 * "offline" would block the person, while a wrong "online" only shows the usual failure.
 */
const connected = (state: Network.NetworkState) => state.isConnected !== false && state.isInternetReachable !== false;

export function watchConnection(onChange: (online: boolean) => void): () => void {
  let stopped = false;
  let heard = false;
  const report = (state: Network.NetworkState) => { if (!stopped) onChange(connected(state)); };
  const subscription = Network.addNetworkStateListener(state => { heard = true; report(state); });
  // An event that arrives before this first read is newer than it.
  Network.getNetworkStateAsync().then(state => { if (!heard) report(state); }).catch(() => undefined);
  return () => { stopped = true; subscription.remove(); };
}

export const OnlineContext = createContext(true);
/** Submissions are off while this is false. Nothing is queued to be sent later. */
export const useOnline = () => useContext(OnlineContext);

export const OFFLINE_NOTE = 'You’re offline. You can read what’s on screen; sending is off until you’re connected.';
