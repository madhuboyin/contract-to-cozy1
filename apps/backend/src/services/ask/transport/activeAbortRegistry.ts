// BICC-TRN-001: Registry of in-flight Ask AbortControllers so explicit POST /ask/executions/:id/cancel
// aborts active server-side work in addition to updating persisted execution state.
interface ActiveAbortEntry {
  userId: string;
  controller: AbortController;
  executionIds: Set<string>;
}

const activeByController = new Map<AbortController, ActiveAbortEntry>();
const activeByExecution = new Map<string, ActiveAbortEntry>();

const execKey = (userId: string, executionId: string) => `${userId}:${executionId}`;

export function registerActiveAskAbort(userId: string, controller: AbortController, initialExecutionId?: string | null): () => void {
  const entry: ActiveAbortEntry = { userId, controller, executionIds: new Set() };
  activeByController.set(controller, entry);
  if (initialExecutionId) {
    entry.executionIds.add(initialExecutionId);
    activeByExecution.set(execKey(userId, initialExecutionId), entry);
  }
  return () => {
    activeByController.delete(controller);
    for (const id of entry.executionIds) {
      const key = execKey(userId, id);
      if (activeByExecution.get(key) === entry) activeByExecution.delete(key);
    }
    entry.executionIds.clear();
  };
}

export function bindActiveAskExecutionId(signal: AbortSignal | undefined, userId: string, executionId: string): void {
  if (!signal) return;
  for (const entry of activeByController.values()) {
    if (entry.controller.signal === signal && entry.userId === userId) {
      entry.executionIds.add(executionId);
      activeByExecution.set(execKey(userId, executionId), entry);
      return;
    }
  }
}

/** Aborts any in-flight request bound to this user + executionId. Returns true if an active controller was aborted. */
export function abortActiveAskExecution(userId: string, executionId: string): boolean {
  const entry = activeByExecution.get(execKey(userId, executionId));
  if (!entry || entry.controller.signal.aborted) return false;
  entry.controller.abort();
  return true;
}
