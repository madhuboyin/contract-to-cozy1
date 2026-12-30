// The Home feed is the most expensive read in an Ask turn: it repairs work items, evaluates recommendations and builds the environment
// report. One question used to build it up to three times (the answer, the "what comes next" cards and the urgent-work chip). Inside a
// turn those readers share one build; outside a turn every call loads its own, so nothing is remembered from one question to the next.
import { AsyncLocalStorage } from 'node:async_hooks';

const turnFeeds = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

export function withTurnHomeFeed<T>(work: () => Promise<T>): Promise<T> {
  return turnFeeds.run(new Map(), work);
}

/** For reads only: a caller that has just changed the home must load the feed itself. */
export function sharedTurnHomeFeed<T>(propertyId: string, userId: string, load: () => Promise<T>): Promise<T> {
  const feeds = turnFeeds.getStore();
  if (!feeds) return load();
  const key = `${propertyId}:${userId}`;
  const existing = feeds.get(key);
  if (existing) return existing as Promise<T>;
  const feed = load();
  feeds.set(key, feed);
  return feed;
}
