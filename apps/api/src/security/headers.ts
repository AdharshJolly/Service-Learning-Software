import type { MiddlewareHandler } from 'hono';

/** Baseline response headers for a JSON API. */
export const securityHeaders = (opts: { hsts: boolean }): MiddlewareHandler => async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  // Authenticated, per-user JSON must never be stored by shared caches or the back/forward cache.
  c.header('Cache-Control', 'no-store');
  c.header('Vary', 'Origin', { append: true });
  if (opts.hsts) c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
};
