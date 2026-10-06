export interface RateLimitPolicy {
  /** Maximum tokens the bucket holds (also the burst size). */
  capacity: number;
  /** Tokens added per second. Derived from capacity / windowSeconds. */
  refillRate: number;
}

export interface RateLimitInput {
  /** Fully qualified, already namespaced bucket key (see keys.ts). */
  key: string;
  policy: RateLimitPolicy;
  /** Tokens this request costs (default 1). */
  cost?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Whole tokens left after this decision. */
  remaining: number;
  /** Seconds until `cost` tokens are available again; 0 when allowed. Always an integer >= 1 when rejected. */
  retryAfterSeconds: number;
}

/**
 * Stable boundary. Implementations MUST be atomic per key (no over-consume under concurrency), must not
 * consume tokens for rejected requests, and must throw (never guess) when their backing store fails so
 * the caller can apply its explicit fail-open / fail-closed policy.
 */
export interface RateLimiter {
  readonly name: 'redis' | 'memory';
  consume(input: RateLimitInput): Promise<RateLimitResult>;
  /** Forget a bucket (it becomes full again). Used to clear the login failure bucket after a successful login. */
  reset(key: string): Promise<void>;
  ping(): Promise<void>;
  close(): Promise<void>;
}
