/**
 * Everything the app keeps for a signed-in person registers a purge here: query cache, drafts,
 * temporary files, pending destinations, selected home. Sign-out, account closure and a refused
 * credential all run every purge, and a failing purge never stops the others.
 */
type Purge = () => void | Promise<void>;
const purges = new Set<Purge>();

export function registerPurge(purge: Purge): () => void {
  purges.add(purge);
  return () => purges.delete(purge);
}

export async function purgeAll(): Promise<void> {
  await Promise.all([...purges].map(async purge => {
    try { await purge(); } catch { /* keep purging */ }
  }));
}
