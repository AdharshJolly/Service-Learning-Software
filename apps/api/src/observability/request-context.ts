import type { Context, MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';
import { randomUUID } from 'node:crypto';
import { logger } from './logger';

export const REQUEST_ID_HEADER = 'X-Request-ID';
/** Accept a caller/proxy supplied ID only if it is short and boring; otherwise generate our own (log-injection safe). */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

type CtxVars = { requestId: string; user?: { id: string } };

/**
 * Assigns a correlation ID (echoed in the response header and available to handlers/events) and writes one
 * structured access-log line per request: method, matched route pattern (never raw URL/query), status,
 * duration, user id. Headers, cookies, bodies and query strings are never logged.
 */
export const requestContext = (): MiddlewareHandler<{ Variables: CtxVars }> => async (c, next) => {
  const incoming = c.req.header(REQUEST_ID_HEADER);
  const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  c.set('requestId', requestId);
  c.header(REQUEST_ID_HEADER, requestId);
  const started = performance.now();
  try {
    await next();
  } finally {
    logger.info('request', {
      requestId,
      method: c.req.method,
      route: routePath(c),
      status: c.res.status,
      durationMs: Math.round((performance.now() - started) * 10) / 10,
      userId: c.get('user')?.id,
    });
  }
};

/**
 * Client IP for rate limiting and security events. Behind our reverse proxy (TRUST_PROXY=true) the
 * proxy appends the peer it saw to X-Forwarded-For, so the LAST entry is the one we can trust; earlier
 * entries are client-controlled. Without a trusted proxy, forwarding headers are ignored entirely.
 */
export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = c.req.header('X-Forwarded-For');
    const last = xff?.split(',').pop()?.trim();
    if (last && /^[0-9a-fA-F:.]{3,45}$/.test(last)) return last;
  }
  const server = c.env as { requestIP?: (req: Request) => { address?: string } | null } | undefined;
  const addr = server?.requestIP?.(c.req.raw)?.address;
  return addr ?? 'unknown';
}
