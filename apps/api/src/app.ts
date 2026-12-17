import { Hono, type MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { pgError } from './db-errors';
import { cors } from 'hono/cors';
import { getCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import { routePath } from 'hono/route';
import { getConfig } from './config';
import { resolveSession } from './sessions';
import { verifyCsrfToken } from './security/tokens';
import { checkOrigin, MUTATING_METHODS } from './security/origin';
import { securityHeaders } from './security/headers';
import { HttpError } from './errors';
import { emitSecurityEvent } from './observability/security-events';
import { rateLimitContext } from './rate-limit/middleware';
import { enforceRateLimit } from './rate-limit';
import { requestContext, clientIp, REQUEST_ID_HEADER } from './observability/request-context';
import { logger } from './observability/logger';
import { registerAuthRoutes } from './modules/auth/routes';
import { registerTeamRoutes } from './modules/teams/routes';
import { registerProjectRoutes } from './modules/projects/routes';
import { registerWeeklyUpdateRoutes } from './modules/weekly-updates/routes';
import { registerUserRoutes } from './modules/users/routes';
import { registerHealthRoutes } from './modules/health/routes';
import { registerFieldWorkRoutes } from './modules/field-work/routes';
import { registerMonitoringRoutes } from './monitoring';
import { registerFacultyOverviewRoutes } from './faculty-overview';
import { registerReportRoutes } from './reports';
import { registerNotificationRoutes } from './notifications/routes';
import { registerCycleRoutes } from './modules/cycles/routes';
import { assertStudentCanWrite } from './modules/cycles/service';
import { registerClassAdminRoutes } from './modules/accounts/routes';
import type { Env } from './shared/env';
import { SESSION_COOKIE } from './shared/session-cookie';
import { validationHook } from './shared/validation-hook';
import type { AppContext } from './shared/app-context';
import { securitySessionEvents } from './shared/session-events';
import { createMailer } from './mail/mailer';

/** Composition root: the one place concrete dependencies are chosen. Everything below receives them through `ctx`. */
export function createAppContext(): AppContext {
  const config = getConfig();
  return { config, sessionEvents: securitySessionEvents, mailer: createMailer(config.mail, config.isProduction) };
}

/** Builds the Hono app (middleware order, error mapping, route registration) from an explicit context. */
type DbErrorBody = { error: string; code: string };

// Deterministic codes for the invariants the database itself enforces (they win races the app-level checks cannot).
const UNIQUE_VIOLATIONS = new Map<string, DbErrorBody>([
  ['team_members_student_id_unique', { error: 'A student is already assigned to a team', code: 'STUDENT_ALREADY_ASSIGNED' }],
  ['weekly_updates_team_period_idx', { error: 'Weekly update changed; reload and try again', code: 'WEEKLY_UPDATE_CONFLICT' }],
  ['evidence_visit_content_unique', { error: 'This file is already attached to the visit', code: 'EVIDENCE_DUPLICATE' }],
  ['edit_access_requests_one_pending_unique', { error: 'You already have a pending request', code: 'EDIT_REQUEST_PENDING' }],
  ['service_learning_cycles_one_active_unique', { error: 'Another cycle was made current at the same time; reload and try again', code: 'CYCLE_CONFLICT' }],
  ['communities_project_id_unique', { error: 'Community changed; reload and try again', code: 'COMMUNITY_CONFLICT' }],
]);

/** Postgres constraint violations from postgres-js: map to stable, non-leaky client errors. */
function mapDbError(err: unknown): { status: 400 | 409; body: DbErrorBody } | null {
  const { code: pgCode, constraint_name: constraint } = pgError(err);
  if (pgCode === '23505') return { status: 409, body: (constraint && UNIQUE_VIOLATIONS.get(constraint)) || { error: 'Resource already exists', code: 'CONFLICT' } };
  if (pgCode === '23503') return { status: 400, body: { error: 'Referenced resource does not exist', code: 'REFERENCE_NOT_FOUND' } };
  if (pgCode === '22P02') return { status: 400, body: { error: 'Invalid identifier', code: 'VALIDATION_FAILED' } };
  return null;
}
export function createApp(ctx: AppContext): Hono<Env> {
  const { config } = ctx;
  const app = new Hono<Env>();

  app.use('*', requestContext());
  app.use('*', securityHeaders({ hsts: config.isProduction }));

  // Origin allowlist (defence layer independent of CORS, which only governs what browsers may *read*).
  app.use('*', async (c, next) => {
    const decision = checkOrigin(c.req.method, c.req.header('Origin'), config.allowedOrigins);
    if (!decision.ok) {
      emitSecurityEvent({ type: 'INVALID_ORIGIN', requestId: c.get('requestId'), ip: clientIp(c, config.proxy.trustProxy), detail: { reason: decision.reason, method: c.req.method, route: c.req.path, origin: c.req.header('Origin') ?? null } });
      return c.json({ error: 'Forbidden', code: decision.reason }, 403);
    }
    await next();
  });

  // CORS: explicit allowlist from configuration; credentials only ever paired with explicit origins.
  app.use('*', cors({
    origin: (origin) => (config.allowedOrigins.includes(origin) ? origin : null),
    credentials: true,
    allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'X-CSRF-Token', REQUEST_ID_HEADER],
    exposeHeaders: [REQUEST_ID_HEADER, 'Retry-After'],
    maxAge: 600,
  }));

  // Resolve the server-side session (if any) from the cookie. Never trusts client-provided identity.
  app.use('*', async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE, 'host');
    if (token) {
      const resolved = await resolveSession(token);
      if (resolved) {
        c.set('sessionToken', token);
        c.set('session', resolved.session);
        c.set('user', resolved.user);
      }
    }
    await next();
  });

  // CSRF: every state-changing request that carries a valid session must present that session's token.
  // (Login has no session yet and is protected by the Origin check; unauthenticated mutations are
  // rejected with 401 by authMiddleware, and logout without a session is a harmless idempotent clear.)
  // Exception: the token-gated activation routes. They are public, gated by a single-use secret, and are
  // opened from an emailed link, often in a browser that still holds another user's session.
  const CSRF_EXEMPT_PATHS = new Set(['/api/auth/accept-invite', '/api/auth/reset-password']);
  app.use('*', async (c, next) => {
    if (MUTATING_METHODS.has(c.req.method) && c.get('session') && !CSRF_EXEMPT_PATHS.has(c.req.path)) {
      const provided = c.req.header('X-CSRF-Token');
      if (!verifyCsrfToken(provided, c.get('sessionToken'), config.sessionSecret)) {
        emitSecurityEvent({ type: 'CSRF_FAILURE', requestId: c.get('requestId'), userId: c.get('user').id, ip: clientIp(c, config.proxy.trustProxy), detail: { method: c.req.method, route: c.req.path } });
        return c.json({ error: 'Forbidden', code: 'CSRF_INVALID' }, 403);
      }
    }
    await next();
  });

  // Body-size cap for JSON endpoints (uploads are multipart and enforce their own, larger cap).
  const jsonBodyLimit = bodyLimit({ maxSize: config.limits.maxJsonBodyBytes, onError: (c) => c.json({ error: 'Request body is too large', code: 'BODY_TOO_LARGE' }, 413) });
  app.use('*', async (c, next) => {
    if (MUTATING_METHODS.has(c.req.method) && !(c.req.header('Content-Type') ?? '').toLowerCase().startsWith('multipart/')) return jsonBodyLimit(c, next);
    await next();
  });

  // General abuse ceiling for authenticated state changes (per user). Fails open if the limiter backend is down.
  app.use('*', async (c, next) => {
    if (MUTATING_METHODS.has(c.req.method) && c.get('user')) await enforceRateLimit('mutation', `user:${c.get('user').id}`, rateLimitContext(c as never));
    await next();
  });

  // Read-only cycles (docs/cycles.md): a student whose team is outside the current cycle may not change anything unless an admin
  // granted a live edit window. Allowlist (fail closed): everything mutating is blocked except the paths below.
  const CYCLE_GUARD_EXEMPT = ['/api/auth/', '/api/notifications', '/api/reports', '/api/edit-access-requests', '/api/me/'];
  app.use('/api/*', async (c, next) => {
    const user = c.get('user');
    if (MUTATING_METHODS.has(c.req.method) && user?.role === 'STUDENT' && !CYCLE_GUARD_EXEMPT.some((p) => c.req.path.startsWith(p))) {
      await assertStudentCanWrite(user.id);
    }
    await next();
  });

  const authMiddleware: MiddlewareHandler<Env> = async (c, next) => {
    if (!c.get('user')) return c.json({ error: 'Unauthorized', code: 'UNAUTHENTICATED' }, 401);
    await next();
  };

  const roleMiddleware = (allowedRoles: string[]): MiddlewareHandler<Env> => async (c, next) => {
    const user = c.get('user');
    if (!user || !allowedRoles.includes(user.role)) {
      emitSecurityEvent({ type: 'FORBIDDEN_ACCESS', requestId: c.get('requestId'), userId: user?.id, ip: clientIp(c, config.proxy.trustProxy), detail: { route: c.req.path, reason: 'role' } });
      return c.json({ error: 'Forbidden', code: 'FORBIDDEN' }, 403);
    }
    await next();
  };

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      if (err.status === 403) {
        emitSecurityEvent({ type: 'FORBIDDEN_ACCESS', requestId: c.get('requestId'), userId: c.get('user')?.id, ip: clientIp(c, config.proxy.trustProxy), detail: { route: c.req.path, code: err.code } });
      }
      for (const [k, v] of Object.entries(err.headers ?? {})) c.header(k, v);
      return c.json({ error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
    }
    // A body the JSON parser rejects is the client's mistake, not a server fault.
    if (err instanceof HTTPException && err.status === 400) return c.json({ error: 'Malformed request body', code: 'VALIDATION_FAILED' }, 400);
    const mapped = mapDbError(err);
    if (mapped) return c.json(mapped.body, mapped.status);
    logger.error('unhandled_error', { requestId: c.get('requestId'), method: c.req.method, route: routePath(c), error: err });
    return c.json({ error: 'Internal server error', code: 'INTERNAL', requestId: c.get('requestId') }, 500);
  });

  registerAuthRoutes(app, { authMiddleware, roleMiddleware, validationHook, ctx });
  registerTeamRoutes(app, { authMiddleware, roleMiddleware, validationHook, ctx });
  registerProjectRoutes(app, { authMiddleware, roleMiddleware, validationHook });
  registerWeeklyUpdateRoutes(app, { authMiddleware, roleMiddleware, validationHook });
  registerUserRoutes(app, { authMiddleware, roleMiddleware, validationHook, ctx });
  registerHealthRoutes(app);
  registerFieldWorkRoutes(app, { authMiddleware, roleMiddleware, validationHook, ctx });
  registerMonitoringRoutes(app, { authMiddleware, roleMiddleware, validationHook });
  registerFacultyOverviewRoutes(app, { authMiddleware, roleMiddleware });
  registerReportRoutes(app, { authMiddleware, roleMiddleware, validationHook });
  registerNotificationRoutes(app, { authMiddleware, roleMiddleware, validationHook });
  registerCycleRoutes(app, { authMiddleware, roleMiddleware, validationHook });
  registerClassAdminRoutes(app, { authMiddleware, roleMiddleware, validationHook });

  return app;
}

export const app = createApp(createAppContext());
