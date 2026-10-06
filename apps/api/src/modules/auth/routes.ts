import type { Hono, MiddlewareHandler } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { zValidator } from '@hono/zod-validator';
import { schema, eq } from '@service-learning/db';
import { loginSchema } from '@service-learning/validation';
import { getConfig } from '../../config';
import { db } from '../../db';
import { verifyPassword, verifyAgainstDummy } from '../../auth';
import { createSession, revokeSession } from '../../sessions';
import { deriveCsrfToken } from '../../security/tokens';
import { emitSecurityEvent } from '../../observability/security-events';
import { rateLimitByIp, rateLimitContext } from '../../rate-limit/middleware';
import { enforceRateLimit, resetRateLimit, accountSubject } from '../../rate-limit';
import { clientIp } from '../../observability/request-context';
import { notificationHub } from '../../notifications/hub';
import type { Env } from '../../shared/env';
import { SESSION_COOKIE } from '../../shared/session-cookie';
import type { ValidationHook } from '../../shared/validation-hook';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

const config = getConfig();

export function registerAuthRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.post('/api/auth/login', rateLimitByIp('loginIp', true), zValidator('json', loginSchema, validationHook), async (c) => {
    const { email, password } = c.req.valid('json');
    // The account bucket is keyed by the submitted login (hashed), whether or not the account exists, and is consumed only
    // by FAILED attempts: a correct password always succeeds (spamming a victim's address cannot lock them out) and
    // success clears the bucket. The per-IP bucket above still throttles every attempt, fail-closed.
    const accountKey = accountSubject(email);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);

    // One generic failure for unknown email, bad password and inactive account.
    const loginFailed = async (reason: 'unknown_user' | 'bad_password' | 'inactive', userId?: string) => {
      emitSecurityEvent({ type: 'LOGIN_FAILURE', requestId: c.get('requestId'), userId, ip: clientIp(c, config.proxy.trustProxy), detail: { reason } });
      // Identical for unknown, wrong-password and inactive: the same bucket and the same 429 once it is spent.
      await enforceRateLimit('loginAccount', accountKey, rateLimitContext(c as never, true));
      return c.json({ error: 'Invalid credentials' }, 401);
    };
    if (!user) {
      await verifyAgainstDummy(password);
      return await loginFailed('unknown_user');
    }
    const isValid = await verifyPassword(user.passwordHash, password);
    if (!isValid) return await loginFailed('bad_password', user.id);
    if (user.status !== 'ACTIVE') return await loginFailed('inactive', user.id);
    await resetRateLimit('loginAccount', accountKey, rateLimitContext(c as never, true));

    const { token, session } = await createSession(user.id, config.sessionTtlMs);
    setCookie(c, SESSION_COOKIE, token, {
      prefix: 'host', // forces Secure, Path=/, no Domain
      httpOnly: true,
      sameSite: 'Lax',
      expires: session.expiresAt,
    });
    emitSecurityEvent({ type: 'LOGIN_SUCCESS', requestId: c.get('requestId'), userId: user.id, ip: clientIp(c, config.proxy.trustProxy) });
    return c.json({
      user: { id: user.id, email: user.email, role: user.role },
      csrfToken: deriveCsrfToken(token, config.sessionSecret),
    });
  });
  app.post('/api/auth/logout', async (c) => {
    const session = c.get('session');
    if (session) {
      await revokeSession(session.id);
      notificationHub.disconnectSession(session.id, 'logout');
      emitSecurityEvent({ type: 'LOGOUT', requestId: c.get('requestId'), userId: session.userId, ip: clientIp(c, config.proxy.trustProxy) });
      emitSecurityEvent({ type: 'SESSION_REVOKED', requestId: c.get('requestId'), userId: session.userId, detail: { reason: 'logout' } });
    }
    deleteCookie(c, SESSION_COOKIE, { prefix: 'host', secure: true, path: '/' });
    return c.json({ success: true });
  });
  app.get('/api/me', authMiddleware, async (c) => {
    const user = c.get('user');
    let profile = null;
    if (user.role === 'STUDENT') {
      const [p] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id));
      profile = p ?? null;
    } else if (user.role === 'FACULTY') {
      const [p] = await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id));
      profile = p ?? null;
    }
    return c.json({
      user: { id: user.id, email: user.email, role: user.role, profile },
      csrfToken: deriveCsrfToken(c.get('sessionToken'), config.sessionSecret),
    });
  });
}
