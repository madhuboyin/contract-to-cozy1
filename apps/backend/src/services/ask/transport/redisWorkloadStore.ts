// BICC-TRN-005/006: Optional Redis-backed WorkloadLimitStore for multi-replica coordination.
// Maintains a local write-through cache for synchronous admission checks while asynchronously
// synchronizing atomic INCR/DECR with TTL to Redis when REDIS_HOST is configured.
import type { WorkloadLimitStore } from './workloadLimits';

export interface RedisLikeClient {
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  get(key: string): Promise<string | null>;
}

const DEFAULT_TTL_SECONDS = 120;

export class RedisBackedWorkloadLimitStore implements WorkloadLimitStore {
  private readonly local = new Map<string, number>();
  constructor(
    private readonly client: RedisLikeClient,
    private readonly prefix = 'ask:workload:',
    private readonly ttlSeconds = DEFAULT_TTL_SECONDS,
  ) {}

  get(key: string): number {
    return this.local.get(key) ?? 0;
  }

  increment(key: string): number {
    const next = (this.local.get(key) ?? 0) + 1;
    this.local.set(key, next);
    const fullKey = `${this.prefix}${key}`;
    void this.client.incr(fullKey)
      .then((remoteCount) => {
        if (Number.isFinite(remoteCount) && remoteCount > next) this.local.set(key, remoteCount);
        return this.client.expire(fullKey, this.ttlSeconds);
      })
      .catch(() => undefined);
    return next;
  }

  decrement(key: string): number {
    const next = (this.local.get(key) ?? 1) - 1;
    if (next <= 0) this.local.delete(key);
    else this.local.set(key, next);
    const fullKey = `${this.prefix}${key}`;
    void this.client.decr(fullKey)
      .then((remoteCount) => {
        if (Number.isFinite(remoteCount) && remoteCount <= 0) this.local.delete(key);
      })
      .catch(() => undefined);
    return Math.max(0, next);
  }
}

/** Creates a Redis-backed WorkloadLimitStore when REDIS_HOST is configured and ioredis is available; otherwise returns null (falls back to in-memory). */
export function tryCreateRedisWorkloadStore(prefix = 'ask:workload:'): WorkloadLimitStore | null {
  if (!process.env.REDIS_HOST || process.env.ASK_WORKLOAD_REDIS_ENABLED === 'false') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Redis = require('ioredis');
    const client: RedisLikeClient = new Redis({
      host: process.env.REDIS_HOST,
      port: Number(process.env.REDIS_PORT ?? 6379),
      password: process.env.REDIS_PASSWORD || undefined,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    return new RedisBackedWorkloadLimitStore(client, prefix);
  } catch {
    return null;
  }
}
