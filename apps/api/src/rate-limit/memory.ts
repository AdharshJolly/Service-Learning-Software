import type { RateLimitInput, RateLimitResult, RateLimiter } from './types';
import { bucketStep } from './bucket';

/**
 * Per-process limiter for local dev and tests only (config forbids it in production). Same bucket
 * maths as the Redis implementation. `now` is injectable so tests can drive time deterministically.
 */
export class InMemoryRateLimiter implements RateLimiter {
  readonly name = 'memory' as const;
  private readonly buckets = new Map<string, { tokens: number; lastMs: number; expiresMs: number }>();
  /** When set, every call throws: lets tests exercise the failure policy without Redis. */
  failing = false;

  constructor(private readonly now: () => number = () => Date.now()) {}

  async consume(input: RateLimitInput): Promise<RateLimitResult> {
    if (this.failing) throw new Error('in-memory limiter forced failure');
    const nowMs = this.now();
    this.sweep(nowMs);
    const { capacity, refillRate } = input.policy;
    const cost = input.cost ?? 1;
    const existing = this.buckets.get(input.key);
    const step = bucketStep({ tokens: existing?.tokens ?? capacity, lastMs: existing?.lastMs ?? nowMs }, nowMs, capacity, refillRate, cost);
    // Same rule as Redis: an inactive bucket is indistinguishable from a full one, so it may expire after a full refill.
    const ttlMs = Math.ceil((capacity / refillRate) * 1000) + 1000;
    this.buckets.set(input.key, { tokens: step.tokens, lastMs: nowMs, expiresMs: nowMs + ttlMs });
    return { allowed: step.allowed, remaining: Math.floor(step.tokens), retryAfterSeconds: step.retryAfterSeconds };
  }

  async reset(key: string): Promise<void> {
    if (this.failing) throw new Error('in-memory limiter forced failure');
    this.buckets.delete(key);
  }

  size(): number {
    return this.buckets.size;
  }

  async ping(): Promise<void> {
    if (this.failing) throw new Error('in-memory limiter forced failure');
  }

  async close(): Promise<void> {
    this.buckets.clear();
  }

  private sweep(nowMs: number): void {
    if (this.buckets.size < 1000) return;
    for (const [k, v] of this.buckets) if (v.expiresMs <= nowMs) this.buckets.delete(k);
  }
}
