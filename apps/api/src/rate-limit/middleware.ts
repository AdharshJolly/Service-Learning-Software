import type { Context, MiddlewareHandler } from 'hono';
import type { RateLimitPolicyName } from '../config';
import { getConfig } from '../config';
import { clientIp } from '../observability/request-context';
import { enforceRateLimit, ipSubject, userSubject } from './index';

type Ctx = Context<{ Variables: { requestId: string; user?: { id: string } } }>;

function context(c: Ctx, login = false) {
  return { requestId: c.get('requestId'), userId: c.get('user')?.id, ip: clientIp(c, getConfig().proxy.trustProxy), login };
}

/** Per authenticated user (falls back to client IP). For mutations, uploads, report generation, expensive reads. */
export const rateLimitByUser = (policy: RateLimitPolicyName): MiddlewareHandler => async (c, next) => {
  const ctx = c as unknown as Ctx;
  const user = ctx.get('user');
  await enforceRateLimit(policy, user ? userSubject(user.id) : ipSubject(clientIp(ctx, getConfig().proxy.trustProxy)), context(ctx));
  await next();
};

/** Per client IP, before the body is parsed so malformed payloads cannot be used to dodge the limit. */
export const rateLimitByIp = (policy: RateLimitPolicyName, login = false): MiddlewareHandler => async (c, next) => {
  const ctx = c as unknown as Ctx;
  await enforceRateLimit(policy, ipSubject(clientIp(ctx, getConfig().proxy.trustProxy)), context(ctx, login));
  await next();
};

export { context as rateLimitContext };
