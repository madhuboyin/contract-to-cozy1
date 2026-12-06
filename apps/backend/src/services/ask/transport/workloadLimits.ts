// BICC-TRN-005/006: Ask declares workload-aware limits by authenticated identity and by household/property scope, and a refusal says exactly when to try again. Pure
// and deterministic except for the clock-free counters; limits are held per process (a multi-pod fleet therefore allows up to limit x pods in total, which is a
// stated property of this version, not a hidden one). A refused request is rejected BEFORE anything is created, so its draft and client request id stay reusable.
export type WorkloadClass = 'EXECUTION' | 'MODEL_CALL' | 'ATTACHMENT_ANALYSIS' | 'EXPENSIVE_OPERATION';

export interface WorkloadLimit {
  /** Concurrent in-flight units one person may hold. */
  perUser: number;
  /** Concurrent in-flight units one household/property scope may hold across its members. */
  perScope: number;
  /** The wait suggested to a refused caller, in seconds: about one typical unit of this class, never zero. */
  retryAfterSeconds: number;
}

export const DEFAULT_WORKLOAD_LIMITS: Readonly<Record<WorkloadClass, WorkloadLimit>> = Object.freeze({
  EXECUTION: { perUser: 4, perScope: 8, retryAfterSeconds: 5 },
  MODEL_CALL: { perUser: 3, perScope: 6, retryAfterSeconds: 10 },
  ATTACHMENT_ANALYSIS: { perUser: 2, perScope: 4, retryAfterSeconds: 20 },
  EXPENSIVE_OPERATION: { perUser: 2, perScope: 4, retryAfterSeconds: 15 },
});

export type WorkloadGrant = { granted: true; release: () => void };
export type WorkloadRefusal = { granted: false; reason: 'USER_LIMIT' | 'SCOPE_LIMIT'; workloadClass: WorkloadClass; retryAfterSeconds: number };

const positiveInt = (value: unknown, fallback: number): number => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : fallback;
};

/** Limits with optional environment overrides (ASK_MAX_<CLASS>_PER_USER / _PER_SCOPE); a malformed or non-positive override is ignored, never read as "unlimited". */
export function workloadLimitsFromEnv(env: Record<string, string | undefined> = process.env): Record<WorkloadClass, WorkloadLimit> {
  const out = {} as Record<WorkloadClass, WorkloadLimit>;
  for (const key of Object.keys(DEFAULT_WORKLOAD_LIMITS) as WorkloadClass[]) {
    const base = DEFAULT_WORKLOAD_LIMITS[key];
    out[key] = { perUser: positiveInt(env[`ASK_MAX_${key}_PER_USER`], base.perUser), perScope: positiveInt(env[`ASK_MAX_${key}_PER_SCOPE`], base.perScope), retryAfterSeconds: base.retryAfterSeconds };
  }
  return out;
}

export interface WorkloadLimitStore {
  get(key: string): number;
  increment(key: string): number;
  decrement(key: string): number;
}

class InMemoryWorkloadLimitStore implements WorkloadLimitStore {
  private readonly counts = new Map<string, number>();
  get(key: string): number { return this.counts.get(key) ?? 0; }
  increment(key: string): number {
    const next = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, next);
    return next;
  }
  decrement(key: string): number {
    const next = (this.counts.get(key) ?? 1) - 1;
    if (next <= 0) { this.counts.delete(key); return 0; }
    this.counts.set(key, next);
    return next;
  }
}

export interface SelectWorkloadClassesInput {
  hasAttachments?: boolean;
  mayUseModel?: boolean;
  isExpensive?: boolean;
}

/**
 * Selects only the workload classes a request may actually consume so ordinary
 * deterministic reads are not throttled by attachment or expensive-operation caps.
 */
export function selectWorkloadClasses(input: SelectWorkloadClassesInput = {}): WorkloadClass[] {
  const classes: WorkloadClass[] = ['EXECUTION'];
  if (input.mayUseModel) classes.push('MODEL_CALL');
  if (input.hasAttachments) classes.push('ATTACHMENT_ANALYSIS');
  if (input.isExpensive) classes.push('EXPENSIVE_OPERATION');
  return classes;
}

export class AskWorkloadGate {
  private readonly users: WorkloadLimitStore;
  private readonly scopes: WorkloadLimitStore;
  constructor(
    private readonly limits: Record<WorkloadClass, WorkloadLimit> = workloadLimitsFromEnv(),
    stores?: { users?: WorkloadLimitStore; scopes?: WorkloadLimitStore },
  ) {
    this.users = stores?.users ?? new InMemoryWorkloadLimitStore();
    this.scopes = stores?.scopes ?? new InMemoryWorkloadLimitStore();
  }

  /** In-flight units now, for tests and metrics. */
  inFlight(workloadClass: WorkloadClass, userId: string, scopeId?: string | null): { user: number; scope: number } {
    return { user: this.users.get(`${workloadClass}:${userId}`), scope: scopeId ? this.scopes.get(`${workloadClass}:${scopeId}`) : 0 };
  }

  /** Takes one unit, or refuses without taking anything. The returned release is idempotent, so a double release can never free another caller's unit. */
  acquire(workloadClass: WorkloadClass, userId: string, scopeId?: string | null): WorkloadGrant | WorkloadRefusal {
    const limit = this.limits[workloadClass];
    const userKey = `${workloadClass}:${userId}`;
    const scopeKey = scopeId ? `${workloadClass}:${scopeId}` : null;
    if (this.users.get(userKey) >= limit.perUser) return { granted: false, reason: 'USER_LIMIT', workloadClass, retryAfterSeconds: limit.retryAfterSeconds };
    if (scopeKey && this.scopes.get(scopeKey) >= limit.perScope) return { granted: false, reason: 'SCOPE_LIMIT', workloadClass, retryAfterSeconds: limit.retryAfterSeconds };
    this.users.increment(userKey);
    if (scopeKey) this.scopes.increment(scopeKey);
    let released = false;
    return {
      granted: true,
      release: () => {
        if (released) return;
        released = true;
        this.users.decrement(userKey);
        if (scopeKey) this.scopes.decrement(scopeKey);
      },
    };
  }

  /**
   * Atomically reserves every resource class a turn may consume. A turn is
   * admitted only when all of its declared classes have room; a refusal rolls
   * back earlier reservations before returning. Reserving a conservative
   * superset is intentional: routing must not start merely to discover that a
   * later model, attachment, or expensive-operation budget is exhausted.
   */
  acquireMany(workloadClasses: readonly WorkloadClass[], userId: string, scopeId?: string | null): WorkloadGrant | WorkloadRefusal {
    const releases: Array<() => void> = [];
    for (const workloadClass of [...new Set(workloadClasses)]) {
      const slot = this.acquire(workloadClass, userId, scopeId);
      if (!slot.granted) {
        for (const release of releases.reverse()) release();
        return slot;
      }
      releases.push(slot.release);
    }
    let released = false;
    return {
      granted: true,
      release: () => {
        if (released) return;
        released = true;
        for (const release of releases.reverse()) release();
      },
    };
  }
}

/** The person-facing sentence for a refusal: what happened, that the question is kept, and exactly how long to wait. */
export function workloadRefusalMessage(refusal: WorkloadRefusal): string {
  const wait = `${refusal.retryAfterSeconds} second${refusal.retryAfterSeconds === 1 ? '' : 's'}`;
  const who = refusal.reason === 'SCOPE_LIMIT' ? 'Ask is handling several requests for this home right now.' : 'Ask is still working on your earlier requests.';
  return `${who} Your question is kept, so nothing is lost. Try again in about ${wait}.`;
}

import { tryCreateRedisWorkloadStore } from './redisWorkloadStore';

export const askWorkloadGate = new AskWorkloadGate(
  workloadLimitsFromEnv(),
  (() => {
    const users = tryCreateRedisWorkloadStore('ask:workload:user:');
    const scopes = tryCreateRedisWorkloadStore('ask:workload:scope:');
    return users && scopes ? { users, scopes } : undefined;
  })(),
);
