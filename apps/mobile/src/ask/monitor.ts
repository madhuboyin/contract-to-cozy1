import { ApiError } from '../api/errors';
import type { Endpoints } from '../api/endpoints';
import { MONITOR_TARGET, type MonitorAction, type MonitorStatus } from './blocks/wave2dRules';

/**
 * Pause, resume or stop a rate monitor (web MonitorBlock). The route sets an absolute status, so a lost or 5xx
 * response is settled by reading the monitor: if it already has the asked status the change happened; if not, the
 * same request is sent once more. Nothing else is retried.
 */
export type MonitorOutcome =
  | { kind: 'done'; status: MonitorStatus }
  | { kind: 'gone'; message: string }
  | { kind: 'failed'; message: string };

const GONE = 'This monitor is no longer available.';
const UNKNOWN = 'We couldn’t confirm the change. Check your connection and try again.';
const FAILED = 'Could not update this monitor.';

const uncertain = (error: unknown) => error instanceof ApiError && (error.isNetwork || (typeof error.status === 'number' && error.status >= 500));
const gone = (error: unknown) => error instanceof ApiError && (error.status === 404 || error.status === 403);

async function readStatus(api: Endpoints['monitors'], monitorId: string): Promise<MonitorStatus | 'GONE' | null> {
  try {
    return (await api.get(monitorId)).status;
  } catch (error) {
    return gone(error) ? 'GONE' : null;
  }
}

export async function setMonitorStatus(api: Endpoints['monitors'], monitorId: string, action: MonitorAction): Promise<MonitorOutcome> {
  const target = MONITOR_TARGET[action];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return { kind: 'done', status: (await api.update(monitorId, action)).status };
    } catch (error) {
      if (gone(error)) return { kind: 'gone', message: GONE };
      if (!uncertain(error)) return { kind: 'failed', message: error instanceof ApiError && error.message ? error.message : FAILED };
      const status = await readStatus(api, monitorId);
      if (status === 'GONE') return { kind: 'gone', message: GONE };
      if (status === target) return { kind: 'done', status };
      if (status === null) return { kind: 'failed', message: UNKNOWN };
    }
  }
  return { kind: 'failed', message: UNKNOWN };
}

/** The monitor's current status, read fresh when the card appears (the answer's copy may be old). */
export async function currentMonitorStatus(api: Endpoints['monitors'], monitorId: string): Promise<MonitorStatus | 'GONE' | null> {
  return readStatus(api, monitorId);
}
