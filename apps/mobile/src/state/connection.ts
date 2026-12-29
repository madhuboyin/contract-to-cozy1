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

/**
 * 'checking' and 'unconfirmed' have a connection but not yet a confirmed session and homes, so sending stays off:
 * the first while that is being checked, the second between attempts after one failed.
 */
export type ConnectionState = 'ready' | 'offline' | 'checking' | 'unconfirmed';
export const ConnectionContext = createContext<{ state: ConnectionState; retry(): void }>({ state: 'ready', retry: () => undefined });
export const useConnection = () => useContext(ConnectionContext);

export const OnlineContext = createContext(true);
/** Whether anything may be sent: connected, and checked since the connection returned. Nothing is queued for later. */
export const useOnline = () => useContext(OnlineContext);
