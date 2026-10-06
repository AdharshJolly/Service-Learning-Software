import { createHash } from 'node:crypto';
import { getConfig, type RateLimitPolicyName } from '../config';
import { HttpError } from '../errors';
import { logger } from '../observability/logger';
import { emitSecurityEvent } from '../observability/security-events';
import { InMemoryRateLimiter } from './memory';
import { RedisTokenBucketRateLimiter } from './redis';
import type { RateLimiter, RateLimitPolicy, RateLimitResult } from './types';

export type { RateLimiter, RateLimitResult, RateLimitPolicy } from './types';
export { InMemoryRateLimiter } from './memory';
export { RedisTokenBucketRateLimiter } from './redis';

/**
 * What happens when the limiter backend (Redis) is unreachable:
 *  - closed: reject with 503. Used where an unthrottled request is itself the attack (credential
 *    guessing) or where one request costs real resources (uploads + malware scan, report generation).
 *  - open: allow and log. Used for ordinary authenticated mutations/reads, which already require a
 *    valid session + CSRF; an outage of Redis should not take the whole product down with it.
 */
export const FAIL_MODE: Record<RateLimitPolicyName, 'open' | 'closed'> = {
  loginIp: 'closed',
  loginAccount: 'closed',
  upload: 'closed',
  report: 'closed',
  mutation: 'open',
  expensiveRead: 'open',
};

/** Config says "capacity per windowSeconds": that is the burst size and the steady refill rate. */
export function toPolicy(name: RateLimitPolicyName): RateLimitPolicy {
  const p = getConfig().rateLimit.policies[name];
  return { capacity: p.capacity, refillRate: p.capacity / p.windowSeconds };
}

/** Key layout: rl:<policy>:<subject>. Subjects are IP, user id, or a hash of the normalised login (no raw email in Redis). */
export function rateLimitKey(policy: RateLimitPolicyName, subject: string): string {
  return `rl:${policy}:${subject}`;
}
export const ipSubject = (ip: string) => `ip:${ip}`;
export const userSubject = (userId: string) => `user:${userId}`;
export const accountSubject = (email: string) => `acct:${createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32)}`;

let limiter: RateLimiter | undefined;

export function getRateLimiter(): RateLimiter {
  if (!limiter) {
    const { rateLimit, redis } = getConfig();
    // Config validation guarantees REDIS_URL exists when provider=redis.
    limiter = rateLimit.provider === 'redis' ? new RedisTokenBucketRateLimiter(redis.url!) : new InMemoryRateLimiter();
  }
  return limiter;
}

export function setRateLimiterForTests(next: RateLimiter | undefined): void {
  limiter = next;
}

export interface RateLimitContext {
  requestId?: string;
  userId?: string;
  ip?: string;
  /** Used for the security event type: login buckets raise LOGIN_RATE_LIMITED. */
  login?: boolean;
}

/**
 * Clear a bucket after the event it guards against has been disproved (a correct password clears the login failure bucket).
 * Best effort: failing to reset only leaves a stricter bucket, so it never blocks the caller (the IP bucket, which is
 * fail-closed, has already run on that path).
 */
export async function resetRateLimit(policy: RateLimitPolicyName, subject: string, ctx: RateLimitContext = {}): Promise<void> {
  try {
    await getRateLimiter().reset(rateLimitKey(policy, subject));
  } catch (err) {
    logger.error('rate_limit_reset_failed', { policy, requestId: ctx.requestId, error: err });
  }
}

/**
 * Consume one token for `subject` under `policy`. Throws HttpError(429, Retry-After) when exhausted and
 * HttpError(503) only for fail-closed policies when the backend is down. Never leaks which bucket tripped
 * (login enforces IP and account buckets but returns the identical 429 either way).
 */
export async function enforceRateLimit(policy: RateLimitPolicyName, subject: string, ctx: RateLimitContext = {}, cost = 1): Promise<RateLimitResult | null> {
  let result: RateLimitResult;
  try {
    result = await getRateLimiter().consume({ key: rateLimitKey(policy, subject), policy: toPolicy(policy), cost });
  } catch (err) {
    logger.error('rate_limiter_unavailable', { policy, failMode: FAIL_MODE[policy], requestId: ctx.requestId, error: err });
    if (FAIL_MODE[policy] === 'closed') {
      throw new HttpError(503, 'This action is temporarily unavailable. Try again shortly.', 'RATE_LIMIT_UNAVAILABLE', { 'Retry-After': '5' });
    }
    return null;
  }
  if (!result.allowed) {
    emitSecurityEvent({
      type: ctx.login ? 'LOGIN_RATE_LIMITED' : 'RATE_LIMITED',
      requestId: ctx.requestId,
      userId: ctx.userId,
      ip: ctx.ip,
      detail: { policy, retryAfterSeconds: result.retryAfterSeconds },
    });
    throw new HttpError(429, 'Too many requests. Try again later.', 'RATE_LIMITED', { 'Retry-After': String(result.retryAfterSeconds) });
  }
  return result;
}
