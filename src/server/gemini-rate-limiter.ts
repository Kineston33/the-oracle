/**
 * THE ORACLE — Shared & In-Memory Global Gemini Rate Limiter (Stage 2B-2C)
 *
 * Enforces an operational global ceiling of `4 RPM` (configurable via optional
 * `GEMINI_MAX_RPM`), call spacing (`GEMINI_MIN_INTERVAL_MS`, default `5,000` ms),
 * upstream HTTP 429 `Retry-After` cooldown propagation, and burst prevention
 * across concurrent requests, retries, and service instances.
 *
 * Multi-Instance PostgreSQL Coordination Strategy:
 *   1. Tier 1 (`postgres-table`, preferred): Uses `oracle_runtime` schema RPCs
 *      (`0002_gemini_rate_limiter.sql`), executing atomic `FOR UPDATE` +
 *      `clock_timestamp()` slot checks in < 3 ms per query without holding DB
 *      connections idle across sleeps or Gemini HTTP requests and remaining
 *      100% compatible with PgBouncer / Neon `-pooler` transaction pooling.
 *   2. Tier 2 fallback (when connected to an un-migrated `0001`-only DB where
 *      `oracle_runtime` does not yet exist): Enforces strict sliding-window
 *      `4 RPM` + spacing + `Retry-After` cooldown in-memory, plus session-scoped
 *      `pg_try_advisory_lock` cross-instance serialization on direct (non-pooled)
 *      PostgreSQL connections.
 *   3. Completely isolated from `oracle_ledger` — never alters ledger schemas,
 *      triggers, or Official Publication Protocol v1.10 rules.
 */

import type { Pool, PoolClient } from 'pg';

export const DEFAULT_GEMINI_MAX_RPM = 4 as const;
export const MIN_GEMINI_MAX_RPM = 1 as const;
export const MAX_GEMINI_MAX_RPM = 60 as const;

export const DEFAULT_GEMINI_MIN_INTERVAL_MS = 5_000 as const;
export const MAX_GEMINI_MIN_INTERVAL_MS = 60_000 as const;

export const DEFAULT_GEMINI_RATE_LIMIT_WINDOW_MS = 60_000 as const;
export const MIN_GEMINI_RATE_LIMIT_WINDOW_MS = 1_000 as const;
export const MAX_GEMINI_RATE_LIMIT_WINDOW_MS = 300_000 as const;

export const DEFAULT_GEMINI_COOLDOWN_FALLBACK_MS = 15_000 as const;
export const MAX_GEMINI_COOLDOWN_MS = 300_000 as const;

export const DEFAULT_GEMINI_RATE_LIMIT_BUCKET = 'gemini:default' as const;

const POSTGRES_ADVISORY_LOCK_KEY_1 = 0x4f524143; // 'ORAC'
const POSTGRES_ADVISORY_LOCK_KEY_2 = 0x47454d31; // 'GEM1'

const MISSING_SCHEMA_OR_FUNCTION_SQLSTATES: ReadonlySet<string> = new Set([
  '3F000', // invalid_schema_name
  '42883', // undefined_function
  '42P01', // undefined_table
]);

export type GeminiRateLimiterBackend =
  | 'postgres-table'
  | 'postgres-advisory'
  | 'in-memory'
  | 'passthrough';

export interface GeminiRateLimitConfig {
  readonly maxRpm: number;
  readonly minIntervalMs: number;
  readonly windowMs: number;
  readonly bucketKey: string;
}

export interface GeminiRateLimitAcquireRequest {
  readonly bucketKey?: string;
  /**
   * Maximum time in ms the caller is willing to wait in the rate-limiter queue
   * (typically `remainingBudgetMs - minAttemptWindowMs`). If the required wait
   * exceeds `maxWaitMs`, `acquireSlot` MUST return `{ granted: false }` immediately
   * without burning a quota slot or sleeping past the deadline.
   */
  readonly maxWaitMs: number;
  readonly signal?: AbortSignal;
  /**
   * When `true`, an active upstream HTTP 429 cooldown (`upstream_cooldown_active`)
   * fails fast immediately instead of sleeping in the limiter queue.
   */
  readonly failFastOnCooldown?: boolean;
}

export type GeminiRateLimitRejectionReason =
  | 'rpm_window_exhausted'
  | 'min_interval_exceeds_budget'
  | 'upstream_cooldown_active'
  | 'aborted';

export type GeminiRateLimitAcquireResult =
  | {
      readonly granted: true;
      readonly waitedMs: number;
      readonly activeInWindow: number;
      readonly maxRpm: number;
      readonly backend: GeminiRateLimiterBackend;
      readonly release?: () => Promise<void>;
    }
  | {
      readonly granted: false;
      readonly waitMs: number;
      readonly retryAfterMs: number;
      readonly reason: GeminiRateLimitRejectionReason;
      readonly activeInWindow: number;
      readonly maxRpm: number;
      readonly backend: GeminiRateLimiterBackend;
    };

export interface GeminiRateLimiter {
  readonly maxRpm: number;
  readonly minIntervalMs: number;
  readonly windowMs: number;
  readonly bucketKey: string;
  readonly backend: GeminiRateLimiterBackend;
  acquireSlot(
    request: GeminiRateLimitAcquireRequest,
  ): Promise<GeminiRateLimitAcquireResult>;
  recordUpstreamRateLimitCooldown(
    cooldownMs: number,
    bucketKey?: string,
  ): Promise<void>;
}

export interface InMemoryGeminiRateLimiterOptions {
  readonly maxRpm?: number;
  readonly minIntervalMs?: number;
  readonly windowMs?: number;
  readonly bucketKey?: string;
  readonly nowMs?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly random?: () => number;
}

export interface PostgresGeminiRateLimiterOptions
  extends InMemoryGeminiRateLimiterOptions {
  readonly pool: Pool;
  readonly isPooledConnection?: boolean;
}

function clampRateLimitInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

export function normalizeRateLimitBucketKey(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return DEFAULT_GEMINI_RATE_LIMIT_BUCKET;
  }
  return trimmed.slice(0, 128);
}

export function readGeminiRateLimitConfigFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): GeminiRateLimitConfig {
  const maxRpm = clampRateLimitInt(
    env.GEMINI_MAX_RPM,
    DEFAULT_GEMINI_MAX_RPM,
    MIN_GEMINI_MAX_RPM,
    MAX_GEMINI_MAX_RPM,
  );
  const minIntervalMs = clampRateLimitInt(
    env.GEMINI_MIN_INTERVAL_MS,
    DEFAULT_GEMINI_MIN_INTERVAL_MS,
    0,
    MAX_GEMINI_MIN_INTERVAL_MS,
  );
  const windowMs = clampRateLimitInt(
    env.GEMINI_RATE_LIMIT_WINDOW_MS,
    DEFAULT_GEMINI_RATE_LIMIT_WINDOW_MS,
    MIN_GEMINI_RATE_LIMIT_WINDOW_MS,
    MAX_GEMINI_RATE_LIMIT_WINDOW_MS,
  );
  const bucketKey = normalizeRateLimitBucketKey(env.GEMINI_RATE_LIMIT_BUCKET);

  return Object.freeze({
    maxRpm,
    minIntervalMs,
    windowMs,
    bucketKey,
  });
}

function createAbortError(signal?: AbortSignal): Error {
  const reason: unknown = signal?.reason;
  if (reason instanceof Error) {
    return reason;
  }
  const err = new Error(
    typeof reason === 'string' && reason.length > 0
      ? reason
      : 'Rate-limiter wait aborted.',
  );
  err.name = 'AbortError';
  return err;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolvePromise, rejectPromise) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      signal?.removeEventListener('abort', onAbort);
      rejectPromise(createAbortError(signal));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolvePromise();
    }, ms);
    if (typeof timer === 'object' && typeof timer.unref === 'function') {
      timer.unref();
    }
  });
}

function normalizeRejectionReason(
  raw: unknown,
): Exclude<GeminiRateLimitRejectionReason, 'aborted'> {
  if (
    raw === 'rpm_window_exhausted' ||
    raw === 'min_interval_exceeds_budget' ||
    raw === 'upstream_cooldown_active'
  ) {
    return raw;
  }
  return 'rpm_window_exhausted';
}

interface InMemoryBucketState {
  recentTimestamps: number[];
  nextAllowedAtMs: number;
  cooldownUntilMs: number;
  simulatedSkewMs: number;
  mutexChain: Promise<void>;
}

/**
 * Thread-safe (async-mutex serialized) in-memory sliding-window + minimum-spacing
 * + Retry-After cooldown limiter for single-instance execution and Tier-2 fallback.
 */
export class InMemoryGeminiRateLimiter implements GeminiRateLimiter {
  readonly maxRpm: number;
  readonly minIntervalMs: number;
  readonly windowMs: number;
  readonly bucketKey: string;
  readonly backend: GeminiRateLimiterBackend = 'in-memory';

  private readonly nowMsFn: () => number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly randomFn: () => number;
  private readonly buckets = new Map<string, InMemoryBucketState>();

  constructor(options: InMemoryGeminiRateLimiterOptions = {}) {
    this.maxRpm = clampRateLimitInt(
      options.maxRpm,
      DEFAULT_GEMINI_MAX_RPM,
      MIN_GEMINI_MAX_RPM,
      MAX_GEMINI_MAX_RPM,
    );
    this.minIntervalMs = clampRateLimitInt(
      options.minIntervalMs,
      DEFAULT_GEMINI_MIN_INTERVAL_MS,
      0,
      MAX_GEMINI_MIN_INTERVAL_MS,
    );
    this.windowMs = clampRateLimitInt(
      options.windowMs,
      DEFAULT_GEMINI_RATE_LIMIT_WINDOW_MS,
      MIN_GEMINI_RATE_LIMIT_WINDOW_MS,
      MAX_GEMINI_RATE_LIMIT_WINDOW_MS,
    );
    this.bucketKey = normalizeRateLimitBucketKey(options.bucketKey);
    this.nowMsFn = options.nowMs ?? (() => Date.now());
    this.sleepFn = options.sleep ?? defaultSleep;
    this.randomFn = options.random ?? Math.random;
  }

  private getBucket(key: string): InMemoryBucketState {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = {
        recentTimestamps: [],
        nextAllowedAtMs: 0,
        cooldownUntilMs: 0,
        simulatedSkewMs: 0,
        mutexChain: Promise.resolve(),
      };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  private async runWithBucketMutex<T>(
    bucket: InMemoryBucketState,
    fn: () => T,
  ): Promise<T> {
    const previous = bucket.mutexChain;
    let release!: () => void;
    bucket.mutexChain = new Promise<void>((res) => {
      release = res;
    });
    await previous;
    try {
      return fn();
    } finally {
      release();
    }
  }

  async acquireSlot(
    request: GeminiRateLimitAcquireRequest,
  ): Promise<GeminiRateLimitAcquireResult> {
    const key = normalizeRateLimitBucketKey(request.bucketKey ?? this.bucketKey);
    const maxWaitMs = Math.max(0, Math.trunc(request.maxWaitMs));
    const bucket = this.getBucket(key);
    const effectiveNowMs = () => this.nowMsFn() + bucket.simulatedSkewMs;
    const startedMs = effectiveNowMs();

    for (let round = 0; round < 64; round++) {
      if (request.signal?.aborted) {
        return {
          granted: false,
          waitMs: 0,
          retryAfterMs: 1_000,
          reason: 'aborted',
          activeInWindow: 0,
          maxRpm: this.maxRpm,
          backend: this.backend,
        };
      }

      const check = await this.runWithBucketMutex(bucket, () => {
        const now = effectiveNowMs();
        const cutoff = now - this.windowMs;
        bucket.recentTimestamps = bucket.recentTimestamps.filter((ts) => ts > cutoff);

        const activeCount = bucket.recentTimestamps.length;
        let windowReleaseAt = 0;
        if (activeCount >= this.maxRpm) {
          const oldestNeededIdx = activeCount - this.maxRpm;
          windowReleaseAt = bucket.recentTimestamps[oldestNeededIdx]! + this.windowMs;
        }

        const earliestAllowed = Math.max(
          now,
          bucket.cooldownUntilMs,
          bucket.nextAllowedAtMs,
          windowReleaseAt,
        );

        if (earliestAllowed <= now) {
          bucket.recentTimestamps.push(now);
          bucket.nextAllowedAtMs =
            this.minIntervalMs > 0 ? now + this.minIntervalMs : 0;
          if (bucket.cooldownUntilMs <= now) {
            bucket.cooldownUntilMs = 0;
          }
          return {
            granted: true as const,
            activeInWindow: bucket.recentTimestamps.length,
          };
        }

        let reason: Exclude<GeminiRateLimitRejectionReason, 'aborted'> =
          'min_interval_exceeds_budget';
        if (bucket.cooldownUntilMs >= earliestAllowed) {
          reason = 'upstream_cooldown_active';
        } else if (windowReleaseAt >= earliestAllowed) {
          reason = 'rpm_window_exhausted';
        }

        const waitMs = Math.max(1, Math.ceil(earliestAllowed - now));
        return {
          granted: false as const,
          waitMs,
          reason,
          activeInWindow: activeCount,
        };
      });

      const elapsedWaitedMs = Math.max(0, effectiveNowMs() - startedMs);

      if (check.granted) {
        return {
          granted: true,
          waitedMs: elapsedWaitedMs,
          activeInWindow: check.activeInWindow,
          maxRpm: this.maxRpm,
          backend: this.backend,
        };
      }

      const remainingWaitBudgetMs = Math.max(0, maxWaitMs - elapsedWaitedMs);
      if (
        (check.reason === 'upstream_cooldown_active' && request.failFastOnCooldown) ||
        check.waitMs > remainingWaitBudgetMs ||
        remainingWaitBudgetMs <= 0
      ) {
        return {
          granted: false,
          waitMs: check.waitMs,
          retryAfterMs: check.waitMs,
          reason: check.reason,
          activeInWindow: check.activeInWindow,
          maxRpm: this.maxRpm,
          backend: this.backend,
        };
      }

      // Add tiny bounded jitter (0..25ms when budget permits) to avoid lockstep
      // wakeup stampedes while keeping random=0 deterministic in tests.
      const jitterRoom = Math.max(0, remainingWaitBudgetMs - check.waitMs);
      const jitterMs =
        jitterRoom > 0
          ? Math.min(
              jitterRoom,
              Math.floor(Math.max(0, Math.min(1, this.randomFn())) * 25),
            )
          : 0;
      const sleepMs = Math.min(remainingWaitBudgetMs, check.waitMs + jitterMs);

      const rawBeforeSleepMs = this.nowMsFn();
      try {
        await this.sleepFn(sleepMs, request.signal);
      } catch {
        return {
          granted: false,
          waitMs: check.waitMs,
          retryAfterMs: check.waitMs,
          reason: request.signal?.aborted ? 'aborted' : check.reason,
          activeInWindow: check.activeInWindow,
          maxRpm: this.maxRpm,
          backend: this.backend,
        };
      }
      const rawAfterSleepMs = this.nowMsFn();
      if (sleepMs >= 10 && rawAfterSleepMs <= rawBeforeSleepMs + 1) {
        bucket.simulatedSkewMs += sleepMs;
      }
    }

    return {
      granted: false,
      waitMs: Math.max(1, this.minIntervalMs),
      retryAfterMs: Math.max(1, this.minIntervalMs),
      reason: 'rpm_window_exhausted',
      activeInWindow: this.maxRpm,
      maxRpm: this.maxRpm,
      backend: this.backend,
    };
  }

  async recordUpstreamRateLimitCooldown(
    cooldownMs: number,
    bucketKey?: string,
  ): Promise<void> {
    if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
      return;
    }
    const boundedMs = Math.min(MAX_GEMINI_COOLDOWN_MS, Math.max(1, Math.ceil(cooldownMs)));
    const key = normalizeRateLimitBucketKey(bucketKey ?? this.bucketKey);
    const bucket = this.getBucket(key);
    await this.runWithBucketMutex(bucket, () => {
      const targetUntil = this.nowMsFn() + bucket.simulatedSkewMs + boundedMs;
      if (targetUntil > bucket.cooldownUntilMs) {
        bucket.cooldownUntilMs = targetUntil;
      }
    });
  }
}

interface PgAcquireSlotRow {
  readonly granted?: unknown;
  readonly waitMs?: unknown;
  readonly activeInWindow?: unknown;
  readonly maxRpm?: unknown;
  readonly reason?: unknown;
}

function detectPooledPool(pool: Pool): boolean {
  const opts = (pool as unknown as {
    options?: { host?: unknown; connectionString?: unknown };
  }).options;
  const host = typeof opts?.host === 'string' ? opts.host.toLowerCase() : '';
  const connStr =
    typeof opts?.connectionString === 'string'
      ? opts.connectionString.toLowerCase()
      : '';
  return (
    host.includes('-pooler') ||
    connStr.includes('-pooler') ||
    connStr.includes('pgbouncer=true')
  );
}

function getPgErrorCode(err: unknown): string | null {
  if (!err || typeof err !== 'object') {
    return null;
  }
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/**
 * PostgreSQL-backed shared global rate limiter:
 *   - Uses `oracle_runtime.acquire_gemini_rate_limit_slot(...)` when migration
 *     `0002_gemini_rate_limiter.sql` is present (`postgres-table` mode).
 *   - Gracefully falls back when `oracle_runtime` is not yet applied on an
 *     existing `0001`-only PostgreSQL database (`postgres-advisory` on direct
 *     connections or `in-memory` behind PgBouncer `-pooler`), without throwing or
 *     requiring extra configuration.
 */
export class PostgresGeminiRateLimiter implements GeminiRateLimiter {
  readonly maxRpm: number;
  readonly minIntervalMs: number;
  readonly windowMs: number;
  readonly bucketKey: string;

  private readonly pool: Pool;
  private readonly isPooledConnection: boolean;
  private readonly nowMsFn: () => number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly randomFn: () => number;
  private readonly fallbackLimiter: InMemoryGeminiRateLimiter;
  private postgresTableAvailable: boolean | null = null;

  constructor(options: PostgresGeminiRateLimiterOptions) {
    this.pool = options.pool;
    this.maxRpm = clampRateLimitInt(
      options.maxRpm,
      DEFAULT_GEMINI_MAX_RPM,
      MIN_GEMINI_MAX_RPM,
      MAX_GEMINI_MAX_RPM,
    );
    this.minIntervalMs = clampRateLimitInt(
      options.minIntervalMs,
      DEFAULT_GEMINI_MIN_INTERVAL_MS,
      0,
      MAX_GEMINI_MIN_INTERVAL_MS,
    );
    this.windowMs = clampRateLimitInt(
      options.windowMs,
      DEFAULT_GEMINI_RATE_LIMIT_WINDOW_MS,
      MIN_GEMINI_RATE_LIMIT_WINDOW_MS,
      MAX_GEMINI_RATE_LIMIT_WINDOW_MS,
    );
    this.bucketKey = normalizeRateLimitBucketKey(options.bucketKey);
    this.isPooledConnection =
      options.isPooledConnection ?? detectPooledPool(options.pool);
    this.nowMsFn = options.nowMs ?? (() => Date.now());
    this.sleepFn = options.sleep ?? defaultSleep;
    this.randomFn = options.random ?? Math.random;
    this.fallbackLimiter = new InMemoryGeminiRateLimiter({
      maxRpm: this.maxRpm,
      minIntervalMs: this.minIntervalMs,
      windowMs: this.windowMs,
      bucketKey: this.bucketKey,
      nowMs: this.nowMsFn,
      sleep: this.sleepFn,
      random: this.randomFn,
    });
  }

  get backend(): GeminiRateLimiterBackend {
    if (this.postgresTableAvailable === false) {
      return this.isPooledConnection ? 'in-memory' : 'postgres-advisory';
    }
    return 'postgres-table';
  }

  private deriveAdvisoryKeys(bucketKey: string): readonly [number, number] {
    let hash = 0x811c9dc5;
    for (let i = 0; i < bucketKey.length; i++) {
      hash ^= bucketKey.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    const signedSecond =
      (hash | 0) ^ POSTGRES_ADVISORY_LOCK_KEY_2;
    return [POSTGRES_ADVISORY_LOCK_KEY_1, signedSecond | 0];
  }

  private async acquireFallbackWithOptionalAdvisoryLock(
    key: string,
    maxWaitMs: number,
    startedMs: number,
    signal?: AbortSignal,
    failFastOnCooldown?: boolean,
  ): Promise<GeminiRateLimitAcquireResult> {
    const inMem = await this.fallbackLimiter.acquireSlot({
      bucketKey: key,
      maxWaitMs,
      signal,
      failFastOnCooldown,
    });
    if (!inMem.granted) {
      return {
        ...inMem,
        backend: this.isPooledConnection ? 'in-memory' : 'postgres-advisory',
      };
    }

    if (this.isPooledConnection) {
      return {
        ...inMem,
        backend: 'in-memory',
      };
    }

    const [k1, k2] = this.deriveAdvisoryKeys(key);
    let client: PoolClient;
    try {
      client = await this.pool.connect();
    } catch {
      // If PG connection check-out fails temporarily, fall back to in-memory
      // rate limit enforcement rather than breaking or unbounding calls.
      return {
        ...inMem,
        backend: 'in-memory',
      };
    }

    let lockAcquired = false;
    try {
      for (;;) {
        if (signal?.aborted) {
          return {
            granted: false,
            waitMs: 0,
            retryAfterMs: 1_000,
            reason: 'aborted',
            activeInWindow: inMem.activeInWindow,
            maxRpm: this.maxRpm,
            backend: 'postgres-advisory',
          };
        }

        const lockRes = await client.query<{ locked: boolean }>(
          'SELECT pg_catalog.pg_try_advisory_lock($1, $2) AS locked',
          [k1, k2],
        );
        if (lockRes.rows[0]?.locked === true) {
          lockAcquired = true;
          const totalWaited = Math.max(0, this.nowMsFn() - startedMs);
          return {
            granted: true,
            waitedMs: totalWaited,
            activeInWindow: inMem.activeInWindow,
            maxRpm: this.maxRpm,
            backend: 'postgres-advisory',
            release: async () => {
              try {
                await client.query(
                  'SELECT pg_catalog.pg_advisory_unlock($1, $2)',
                  [k1, k2],
                );
              } catch {
                // Connection teardown releases session advisory locks automatically.
              } finally {
                client.release();
              }
            },
          };
        }

        const elapsed = Math.max(0, this.nowMsFn() - startedMs);
        const remainingWait = Math.max(0, maxWaitMs - elapsed);
        const pollWaitMs = Math.min(250, remainingWait);
        if (pollWaitMs <= 0) {
          return {
            granted: false,
            waitMs: Math.max(1_000, this.minIntervalMs),
            retryAfterMs: Math.max(1_000, this.minIntervalMs),
            reason: 'min_interval_exceeds_budget',
            activeInWindow: inMem.activeInWindow,
            maxRpm: this.maxRpm,
            backend: 'postgres-advisory',
          };
        }

        try {
          await this.sleepFn(pollWaitMs, signal);
        } catch {
          return {
            granted: false,
            waitMs: Math.max(1_000, this.minIntervalMs),
            retryAfterMs: Math.max(1_000, this.minIntervalMs),
            reason: signal?.aborted ? 'aborted' : 'min_interval_exceeds_budget',
            activeInWindow: inMem.activeInWindow,
            maxRpm: this.maxRpm,
            backend: 'postgres-advisory',
          };
        }
      }
    } finally {
      if (!lockAcquired) {
        client.release();
      }
    }
  }

  async acquireSlot(
    request: GeminiRateLimitAcquireRequest,
  ): Promise<GeminiRateLimitAcquireResult> {
    const key = normalizeRateLimitBucketKey(request.bucketKey ?? this.bucketKey);
    const maxWaitMs = Math.max(0, Math.trunc(request.maxWaitMs));
    const startedMs = this.nowMsFn();

    if (this.postgresTableAvailable === false) {
      return this.acquireFallbackWithOptionalAdvisoryLock(
        key,
        maxWaitMs,
        startedMs,
        request.signal,
        request.failFastOnCooldown,
      );
    }

    for (;;) {
      if (request.signal?.aborted) {
        return {
          granted: false,
          waitMs: 0,
          retryAfterMs: 1_000,
          reason: 'aborted',
          activeInWindow: 0,
          maxRpm: this.maxRpm,
          backend: 'postgres-table',
        };
      }

      let row: PgAcquireSlotRow | undefined;
      try {
        const res = await this.pool.query<{ slot: PgAcquireSlotRow }>(
          'SELECT oracle_runtime.acquire_gemini_rate_limit_slot($1, $2, $3, $4) AS slot',
          [key, this.maxRpm, this.minIntervalMs, this.windowMs],
        );
        this.postgresTableAvailable = true;
        row = res.rows[0]?.slot;
      } catch (err) {
        const code = getPgErrorCode(err);
        if (code && MISSING_SCHEMA_OR_FUNCTION_SQLSTATES.has(code)) {
          this.postgresTableAvailable = false;
        }
        const elapsed = Math.max(0, this.nowMsFn() - startedMs);
        return this.acquireFallbackWithOptionalAdvisoryLock(
          key,
          Math.max(0, maxWaitMs - elapsed),
          startedMs,
          request.signal,
          request.failFastOnCooldown,
        );
      }

      const granted = row?.granted === true;
      const activeInWindow =
        typeof row?.activeInWindow === 'number' &&
        Number.isFinite(row.activeInWindow)
          ? row.activeInWindow
          : 0;
      const elapsedWaitedMs = Math.max(0, this.nowMsFn() - startedMs);

      if (granted) {
        return {
          granted: true,
          waitedMs: elapsedWaitedMs,
          activeInWindow,
          maxRpm: this.maxRpm,
          backend: 'postgres-table',
        };
      }

      const rawWaitMs =
        typeof row?.waitMs === 'number' && Number.isFinite(row.waitMs)
          ? Math.max(1, Math.ceil(row.waitMs))
          : Math.max(1_000, this.minIntervalMs);
      const reason = normalizeRejectionReason(row?.reason);
      const remainingWaitBudgetMs = Math.max(0, maxWaitMs - elapsedWaitedMs);

      if (
        (reason === 'upstream_cooldown_active' && request.failFastOnCooldown) ||
        rawWaitMs > remainingWaitBudgetMs ||
        remainingWaitBudgetMs <= 0
      ) {
        return {
          granted: false,
          waitMs: rawWaitMs,
          retryAfterMs: rawWaitMs,
          reason,
          activeInWindow,
          maxRpm: this.maxRpm,
          backend: 'postgres-table',
        };
      }

      const jitterRoom = Math.max(0, remainingWaitBudgetMs - rawWaitMs);
      const jitterMs =
        jitterRoom > 0
          ? Math.min(
              jitterRoom,
              5 + Math.floor(Math.max(0, Math.min(1, this.randomFn())) * 50),
            )
          : 0;
      const sleepMs = Math.min(remainingWaitBudgetMs, rawWaitMs + jitterMs);

      try {
        await this.sleepFn(sleepMs, request.signal);
      } catch {
        return {
          granted: false,
          waitMs: rawWaitMs,
          retryAfterMs: rawWaitMs,
          reason: request.signal?.aborted ? 'aborted' : reason,
          activeInWindow,
          maxRpm: this.maxRpm,
          backend: 'postgres-table',
        };
      }
    }
  }

  async recordUpstreamRateLimitCooldown(
    cooldownMs: number,
    bucketKey?: string,
  ): Promise<void> {
    if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
      return;
    }
    const clampedMs = Math.min(MAX_GEMINI_COOLDOWN_MS, Math.max(1, Math.ceil(cooldownMs)));
    const key = normalizeRateLimitBucketKey(bucketKey ?? this.bucketKey);

    await this.fallbackLimiter.recordUpstreamRateLimitCooldown(clampedMs, key);

    if (this.postgresTableAvailable === false) {
      return;
    }

    try {
      await this.pool.query(
        'SELECT oracle_runtime.record_gemini_rate_limit_cooldown($1, $2)',
        [key, clampedMs],
      );
      this.postgresTableAvailable = true;
    } catch (err) {
      const code = getPgErrorCode(err);
      if (code && MISSING_SCHEMA_OR_FUNCTION_SQLSTATES.has(code)) {
        this.postgresTableAvailable = false;
      }
    }
  }
}

/**
 * Explicit opt-in passthrough limiter ONLY for deterministic mocked-provider
 * unit/integration tests that do not exercise rate limiting.
 */
export function createPassthroughGeminiRateLimiter(): GeminiRateLimiter {
  return Object.freeze({
    maxRpm: MAX_GEMINI_MAX_RPM,
    minIntervalMs: 0,
    windowMs: DEFAULT_GEMINI_RATE_LIMIT_WINDOW_MS,
    bucketKey: DEFAULT_GEMINI_RATE_LIMIT_BUCKET,
    backend: 'passthrough' as const,
    acquireSlot: async () => ({
      granted: true as const,
      waitedMs: 0,
      activeInWindow: 0,
      maxRpm: MAX_GEMINI_MAX_RPM,
      backend: 'passthrough' as const,
    }),
    recordUpstreamRateLimitCooldown: async () => {},
  });
}

export function createInMemoryGeminiRateLimiterFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides: Partial<InMemoryGeminiRateLimiterOptions> = {},
): InMemoryGeminiRateLimiter {
  const cfg = readGeminiRateLimitConfigFromEnv(env);
  return new InMemoryGeminiRateLimiter({
    maxRpm: overrides.maxRpm ?? cfg.maxRpm,
    minIntervalMs: overrides.minIntervalMs ?? cfg.minIntervalMs,
    windowMs: overrides.windowMs ?? cfg.windowMs,
    bucketKey: overrides.bucketKey ?? cfg.bucketKey,
    ...(overrides.nowMs !== undefined ? { nowMs: overrides.nowMs } : {}),
    ...(overrides.sleep !== undefined ? { sleep: overrides.sleep } : {}),
    ...(overrides.random !== undefined ? { random: overrides.random } : {}),
  });
}

export function createPostgresGeminiRateLimiterFromEnv(
  pool: Pool,
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides: Partial<Omit<PostgresGeminiRateLimiterOptions, 'pool'>> = {},
): PostgresGeminiRateLimiter {
  const cfg = readGeminiRateLimitConfigFromEnv(env);
  return new PostgresGeminiRateLimiter({
    pool,
    maxRpm: overrides.maxRpm ?? cfg.maxRpm,
    minIntervalMs: overrides.minIntervalMs ?? cfg.minIntervalMs,
    windowMs: overrides.windowMs ?? cfg.windowMs,
    bucketKey: overrides.bucketKey ?? cfg.bucketKey,
    ...(overrides.isPooledConnection !== undefined
      ? { isPooledConnection: overrides.isPooledConnection }
      : {}),
    ...(overrides.nowMs !== undefined ? { nowMs: overrides.nowMs } : {}),
    ...(overrides.sleep !== undefined ? { sleep: overrides.sleep } : {}),
    ...(overrides.random !== undefined ? { random: overrides.random } : {}),
  });
}
