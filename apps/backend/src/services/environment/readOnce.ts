// apps/backend/src/services/environment/readOnce.ts
//
// The Environment-report sources remember their successes (TtlCache) but, except radon, not their failures. The Home feed reads all of
// them, so one outside service that was down cost every Home load and every Ask answer its full 8-12 second timeout. This remembers a
// failure for a few minutes (the same five minutes radon already used) and lets callers that arrive during a lookup share it.
import { TtlCache } from './ttlCache';

export const UNAVAILABLE_MEMORY_MS = 5 * 60 * 1000;

const pending = new Map<string, Promise<unknown>>();
const failures = new TtlCache<{ value: unknown }>(UNAVAILABLE_MEMORY_MS);

/** Runs `load`, sharing one in flight for the same key and repeating a failed result, as `isFailure` judges it, until it is forgotten. */
export function readOnce<T>(key: string, load: () => Promise<T>, isFailure: (value: T) => boolean): Promise<T> {
  const failed = failures.get(key);
  if (failed) return Promise.resolve(failed.value as T);
  const running = pending.get(key);
  if (running) return running as Promise<T>;
  const read = load()
    .then((value) => {
      if (isFailure(value)) failures.set(key, { value });
      return value;
    })
    .finally(() => pending.delete(key));
  pending.set(key, read);
  return read;
}

/** A place, at the ~110 m precision the sources' own caches use. */
export function placeKey(source: string, lat: number, lon: number): string {
  return `${source}:${lat.toFixed(3)},${lon.toFixed(3)}`;
}
