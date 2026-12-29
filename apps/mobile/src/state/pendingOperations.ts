import * as SecureStore from 'expo-secure-store';
import { registerPurge } from './purge';

/**
 * Operations sent through the Phase 0A recovery ledger whose outcome is not yet known, kept in the device's secure
 * store so they survive the app being closed. An entry is written before the request goes out and removed once
 * the outcome is settled. It holds only what reconciliation needs: identifiers, scope and the reviewed revision.
 * Never a message, a confirmation body, field values or file contents.
 */
export type PendingKind = 'action' | 'step' | 'upload' | 'attachment';

export interface PendingOperation {
  operationId: string;
  kind: PendingKind;
  /** The signed-in account that sent it. Reconciliation only reads entries of the current account. */
  accountId: string;
  propertyId: string;
  /** The execution (action), kept file (step) or null (an upload that has no resource yet). */
  resourceId: string | null;
  /** The conversation it belongs to (action, attachment), so a recovered outcome can open it. */
  sessionId?: string;
  /** The route it ran: an execution action or an intake step path, never its body. */
  operation: string;
  expectedRevision?: string;
  createdAt: number;
}

const INDEX = 'ctc.pendingOps';
const entryKey = (operationId: string) => 'ctc.op.' + operationId;
/** Small enough for the secure store's per-item limits; the oldest is dropped past it. */
export const MAX_PENDING = 20;
/** Past this an outcome is no longer worth reporting; the canonical reads already show the result. */
export const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

let queue: Promise<unknown> = Promise.resolve();
/** One read-modify-write at a time, so two saves never lose each other's index entry. */
function serial<T>(step: () => Promise<T>): Promise<T> {
  const run = queue.then(step, step);
  queue = run.catch(() => undefined);
  return run;
}

async function readIndex(): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(INDEX);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

const writeIndex = (ids: string[]) => SecureStore.setItemAsync(INDEX, JSON.stringify(ids));

const isEntry = (value: unknown): value is PendingOperation => {
  const v = value as PendingOperation | null;
  return !!v && typeof v.operationId === 'string' && typeof v.accountId === 'string' && typeof v.propertyId === 'string'
    && typeof v.kind === 'string' && typeof v.createdAt === 'number';
};

/** Operations this run of the app is settling itself; reconciliation leaves them to it. */
const live = new Set<string>();
const releaseListeners = new Set<() => void>();

export const pendingOperations = {
  /** Record an operation before it is sent. A storage failure never blocks the request. */
  save(entry: PendingOperation): Promise<void> {
    live.add(entry.operationId);
    return serial(async () => {
      const ids = (await readIndex()).filter(id => id !== entry.operationId);
      ids.push(entry.operationId);
      const dropped = ids.splice(0, Math.max(0, ids.length - MAX_PENDING));
      await SecureStore.setItemAsync(entryKey(entry.operationId), JSON.stringify(entry));
      await writeIndex(ids);
      await Promise.all(dropped.map(id => SecureStore.deleteItemAsync(entryKey(id)).catch(() => undefined)));
    }).catch(() => undefined);
  },

  /** The outcome is settled: forget it. */
  remove(operationId: string): Promise<void> {
    live.delete(operationId);
    return serial(async () => {
      const ids = await readIndex();
      await SecureStore.deleteItemAsync(entryKey(operationId)).catch(() => undefined);
      if (ids.includes(operationId)) await writeIndex(ids.filter(id => id !== operationId));
    }).catch(() => undefined);
  },

  /** No longer settled by this run (the screen that held it went away); reconciliation may pick it up. */
  release(operationId: string) {
    if (!live.delete(operationId)) return;
    for (const listener of releaseListeners) listener();
  },

  /** Runs when a screen lets go of an unsettled operation. */
  onRelease(listener: () => void): () => void {
    releaseListeners.add(listener);
    return () => { releaseListeners.delete(listener); };
  },

  isLive: (operationId: string) => live.has(operationId),

  /** This account's entries for this home, oldest first. Expired and unreadable entries are removed. */
  list(accountId: string, propertyId: string): Promise<PendingOperation[]> {
    return serial(async () => {
      const ids = await readIndex();
      const keep: string[] = [];
      const found: PendingOperation[] = [];
      for (const id of ids) {
        let entry: PendingOperation | null = null;
        try {
          const raw = await SecureStore.getItemAsync(entryKey(id));
          const parsed: unknown = raw ? JSON.parse(raw) : null;
          entry = isEntry(parsed) ? parsed : null;
        } catch {
          // Unreadable right now (a locked keychain): keep it for a later pass.
          keep.push(id);
          continue;
        }
        if (!entry || Date.now() - entry.createdAt > PENDING_TTL_MS) {
          await SecureStore.deleteItemAsync(entryKey(id)).catch(() => undefined);
          continue;
        }
        keep.push(id);
        if (entry.accountId === accountId && entry.propertyId === propertyId) found.push(entry);
      }
      if (keep.length !== ids.length) await writeIndex(keep).catch(() => undefined);
      return found;
    }).catch(() => []);
  },

  /** Sign-out and account changes remove every entry. */
  clear(): Promise<void> {
    live.clear();
    return serial(async () => {
      const ids = await readIndex();
      await Promise.all(ids.map(id => SecureStore.deleteItemAsync(entryKey(id)).catch(() => undefined)));
      await SecureStore.deleteItemAsync(INDEX);
    }).catch(() => undefined);
  },
};

registerPurge(() => pendingOperations.clear());
