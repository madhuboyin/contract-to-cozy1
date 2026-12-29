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
  /** The outcome is known and only its notice is left. */
  settled?: true;
}

export type SaveResult = 'saved' | 'outstanding' | 'failed';

export const NOT_SAVED = 'We couldn’t save this securely on your device, so it wasn’t sent. Try again. If this keeps happening, sign out and back in.';
export const STILL_OUTSTANDING = 'Something you sent earlier for this hasn’t been confirmed yet, so this wasn’t sent. We’re checking on it now.';

const INDEX = 'ctc.pendingOps';
const entryKey = (operationId: string) => 'ctc.op.' + operationId;
/** Small enough for the secure store's per-item limits. */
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

/**
 * The saved IDs. Only an absent index is empty. A failed read or a malformed index throws: taken for an empty list, the
 * next save would replace it and lose every operation already on it. Signing out clears one that stays unusable.
 */
async function readIndex(): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(INDEX);
  if (raw === null) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.every((id): id is string => typeof id === 'string')) throw new Error('Malformed pending-operations index.');
  return parsed;
}

/** One saved entry; null when it is missing or malformed. A failed read throws. */
async function readEntry(operationId: string): Promise<PendingOperation | null> {
  const raw = await SecureStore.getItemAsync(entryKey(operationId));
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isEntry(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const writeIndex = (ids: string[]) => SecureStore.setItemAsync(INDEX, JSON.stringify(ids));

const isEntry = (value: unknown): value is PendingOperation => {
  const v = value as PendingOperation | null;
  return !!v && typeof v.operationId === 'string' && typeof v.accountId === 'string' && typeof v.propertyId === 'string'
    && typeof v.kind === 'string' && typeof v.createdAt === 'number';
};

const expired = (entry: PendingOperation) => Date.now() - entry.createdAt > PENDING_TTL_MS;
/** Still without a known outcome, so nothing else may be sent for the same thing. */
export const blocks = (entry: PendingOperation) => !entry.settled && !expired(entry);

/** What an operation acts on, within its account and home. Two with the same scope never run side by side. */
export function scopeOf(entry: Pick<PendingOperation, 'kind' | 'resourceId' | 'sessionId'>): string {
  if (entry.kind === 'upload') return 'upload';
  return `${entry.kind}:${(entry.kind === 'attachment' ? entry.sessionId : entry.resourceId) ?? ''}`;
}

/** Operations this run of the app is settling itself; reconciliation leaves them to it. */
const live = new Set<string>();
const releaseListeners = new Set<() => void>();
const notify = () => { for (const listener of releaseListeners) listener(); };

export const pendingOperations = {
  /**
   * Record an operation before it is sent. Only 'saved' allows the request to go out:
   *  - 'outstanding': an earlier operation on the same answer, file or upload has no known outcome yet;
   *  - 'failed': the device could not store it (or could not show that nothing is outstanding), so its outcome
   *    could not be recovered if the app closed. Entries already saved are left as they are.
   */
  async save(entry: PendingOperation): Promise<SaveResult> {
    live.add(entry.operationId);
    const result = await serial(async (): Promise<SaveResult> => {
      const ids = (await readIndex()).filter(id => id !== entry.operationId);
      const entries = await Promise.all(ids.map(readEntry));
      if (entries.some(e => e && blocks(e) && e.accountId === entry.accountId && e.propertyId === entry.propertyId && scopeOf(e) === scopeOf(entry))) {
        return 'outstanding';
      }
      // Over the limit, only entries that no longer guard anything make room; an unsettled one is never dropped.
      const spare = ids.filter((_, i) => { const e = entries[i]; return !e || !blocks(e); });
      const dropped = spare.slice(0, Math.max(0, ids.length + 1 - MAX_PENDING));
      const keep = ids.filter(id => !dropped.includes(id));
      if (keep.length >= MAX_PENDING) return 'failed';
      await SecureStore.setItemAsync(entryKey(entry.operationId), JSON.stringify(entry));
      try {
        await writeIndex([...keep, entry.operationId]);
      } catch (error) {
        await SecureStore.deleteItemAsync(entryKey(entry.operationId)).catch(() => undefined);
        throw error;
      }
      await Promise.all(dropped.map(id => SecureStore.deleteItemAsync(entryKey(id)).catch(() => undefined)));
      return 'saved';
    }).catch((): SaveResult => 'failed');
    if (result !== 'saved') live.delete(entry.operationId);
    // Whatever is outstanding should be looked up now that someone is waiting on it.
    if (result === 'outstanding') notify();
    return result;
  },

  /** Its outcome is known but the person has not seen it yet: it stays for its notice and no longer blocks anything. */
  settle(operationId: string): Promise<void> {
    return serial(async () => {
      const entry = await readEntry(operationId);
      if (entry && !entry.settled) await SecureStore.setItemAsync(entryKey(operationId), JSON.stringify({ ...entry, settled: true }));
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
    notify();
  },

  /** Runs when a screen lets go of an unsettled operation, or a new one is refused because of it. */
  onRelease(listener: () => void): () => void {
    releaseListeners.add(listener);
    return () => { releaseListeners.delete(listener); };
  },

  isLive: (operationId: string) => live.has(operationId),

  /**
   * This account's entries for this home, oldest first; null when they could not all be read, which is not the same
   * as none. Expired and malformed entries are removed.
   */
  list(accountId: string, propertyId: string): Promise<PendingOperation[] | null> {
    return serial(async () => {
      const ids = await readIndex();
      const entries = await Promise.all(ids.map(readEntry));
      const usable = entries.filter((e): e is PendingOperation => !!e && !expired(e));
      const keep = new Set(usable.map(e => e.operationId));
      const gone = ids.filter(id => !keep.has(id));
      if (gone.length) {
        await Promise.all(gone.map(id => SecureStore.deleteItemAsync(entryKey(id)).catch(() => undefined)));
        await writeIndex(ids.filter(id => keep.has(id))).catch(() => undefined);
      }
      return usable.filter(e => e.accountId === accountId && e.propertyId === propertyId);
    }).catch(() => null);
  },

  /** Sign-out and account changes remove every entry. */
  clear(): Promise<void> {
    live.clear();
    return serial(async () => {
      // An unreadable index is still removed here: signing out is the way to recover from a broken store.
      const ids = await readIndex().catch(() => []);
      await Promise.all(ids.map(id => SecureStore.deleteItemAsync(entryKey(id)).catch(() => undefined)));
      await SecureStore.deleteItemAsync(INDEX);
    }).catch(() => undefined);
  },
};

registerPurge(() => pendingOperations.clear());
