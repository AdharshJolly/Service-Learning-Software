/**
 * Token-bucket maths shared by the in-memory limiter and mirrored 1:1 by the Lua script in redis.ts:
 *   tokens = min(capacity, tokens + elapsed * refillRate)
 *   allowed = tokens >= cost; if allowed tokens -= cost (rejected requests never consume)
 *   retryAfter = ceil((cost - tokens) / refillRate) when rejected
 */
export interface BucketState { tokens: number; lastMs: number }
export interface BucketStep { allowed: boolean; tokens: number; retryAfterSeconds: number }

export function bucketStep(state: BucketState, nowMs: number, capacity: number, refillRate: number, cost: number): BucketStep {
  const elapsedSec = Math.max(0, nowMs - state.lastMs) / 1000;
  let tokens = Math.min(capacity, state.tokens + elapsedSec * refillRate);
  if (cost > capacity) return { allowed: false, tokens, retryAfterSeconds: Number.MAX_SAFE_INTEGER };
  if (tokens >= cost) {
    tokens -= cost;
    return { allowed: true, tokens, retryAfterSeconds: 0 };
  }
  return { allowed: false, tokens, retryAfterSeconds: Math.max(1, Math.ceil((cost - tokens) / refillRate)) };
}
