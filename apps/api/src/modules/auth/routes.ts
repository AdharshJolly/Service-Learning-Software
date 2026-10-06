import type { Hono, MiddlewareHandler } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { zValidator } from '@hono/zod-validator';
import { loginSchema } from '@service-learning/validation';
import { getConfig } from '../../config';
import type { AppContext } from '../../shared/app-context';
import { rateLimitByIp, rateLimitContext } from '../../rate-limit/middleware';
import { clientIp } from '../../observability/request-context';
import type { Env } from '../../shared/env';
import { SESSION_COOKIE } from '../../shared/session-cookie';
import type { ValidationHook } from '../../shared/validation-hook';
import { login, logout, getMe } from './service';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
  ctx: AppContext;
};

export function registerAuthRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook, ctx }: Deps) {
  const { config } = ctx;
  app.post('/api/auth/login', rateLimitByIp('loginIp', true), zValidator('json', loginSchema, validationHook), async (c) => {
    const input = c.req.valid('json');
    const result = await login(input, {
      requestId: c.get('requestId'),
      ip: clientIp(c, config.proxy.trustProxy),
      rateLimit: rateLimitContext(c as never, true),
    }, ctx);
    if (!result.ok) return c.json({ error: 'Invalid credentials' }, 401);
    setCookie(c, SESSION_COOKIE, result.token, {
      prefix: 'host', // forces Secure, Path=/, no Domain
      httpOnly: true,
      sameSite: 'Lax',
      expires: result.expiresAt,
    });
    return c.json(result.body);
  });
  app.post('/api/auth/logout', async (c) => {
    await logout(c.get('session'), { requestId: c.get('requestId'), ip: clientIp(c, config.proxy.trustProxy) }, ctx);
    deleteCookie(c, SESSION_COOKIE, { prefix: 'host', secure: true, path: '/' });
    return c.json({ success: true });
  });
  app.get('/api/me', authMiddleware, async (c) => {
    return c.json(await getMe(c.get('user'), c.get('sessionToken'), ctx));
  });
}
