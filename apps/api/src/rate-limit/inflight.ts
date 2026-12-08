import type { MiddlewareHandler } from 'hono';
import type { Env } from '../shared/env';

/**
 * A process-wide budget for request bodies being buffered at the same time. Uploads are held in memory
 * while they are parsed, scanned and stored, so a burst of large uploads could exceed the container's
 * memory limit. Each request reserves its share before its body is read (from Content-Length, or the
 * largest allowed body when the length is not sent) and releases it when the response is done. A request
 * that does not fit gets 503 with Retry-After, without reading its body.
 */
export type InflightBudgetOptions = {
  /** Total bytes all in-flight requests may reserve together. */
  budgetBytes: number;
  /** The largest body one request may send; also the reservation when Content-Length is missing. */
  maxRequestBytes: number;
  /** Bytes held per body byte while handling it (the raw body plus its decoded copy). Default 2. */
  copies?: number;
  retryAfterSeconds?: number;
  /**
   * Bytes one signed-in user may hold at once, so one slow client cannot take the whole budget.
   * A user's first upload is always let through (subject to the global budget). Default: half the budget.
   */
  perUserBytes?: number;
};

export function inflightByteBudget(opts: InflightBudgetOptions): MiddlewareHandler<Env> & { inUse(): number } {
  const copies = opts.copies ?? 2;
  const perUserBytes = opts.perUserBytes ?? Math.floor(opts.budgetBytes / 2);
  const perUser = new Map<string, number>();
  let inUse = 0;
  const middleware: MiddlewareHandler<Env> = async (c, next) => {
    const declared = Number(c.req.header('content-length'));
    const bodyBytes = Number.isFinite(declared) && declared > 0 ? Math.min(declared, opts.maxRequestBytes) : opts.maxRequestBytes;
    // At least one request always fits, so a single large upload can never be refused forever.
    const reserve = Math.min(bodyBytes * copies, opts.budgetBytes);
    const userId = c.get('user')?.id;
    const userHeld = userId ? perUser.get(userId) ?? 0 : 0;
    if (userHeld > 0 && userHeld + reserve > perUserBytes) {
      c.header('Retry-After', String(opts.retryAfterSeconds ?? 10));
      return c.json({ error: 'Your other uploads are still in progress. Wait for them to finish, then try again.', code: 'UPLOAD_IN_PROGRESS' }, 429);
    }
    if (inUse + reserve > opts.budgetBytes) {
      c.header('Retry-After', String(opts.retryAfterSeconds ?? 10));
      return c.json({ error: 'The server is busy receiving other uploads. Try again in a few seconds.', code: 'UPLOADS_BUSY' }, 503);
    }
    inUse += reserve;
    if (userId) perUser.set(userId, userHeld + reserve);
    try {
      await next();
    } finally {
      inUse -= reserve;
      if (userId) {
        const left = (perUser.get(userId) ?? reserve) - reserve;
        if (left > 0) perUser.set(userId, left);
        else perUser.delete(userId);
      }
    }
  };
  return Object.assign(middleware, { inUse: () => inUse });
}