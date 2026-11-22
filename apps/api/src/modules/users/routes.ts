import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { listUsersQuerySchema, updateUserStatusSchema, uuidParamSchema } from '@service-learning/validation';
import type { UserRow } from '../../sessions';
import type { Env } from '../../shared/env';
import type { AppContext } from '../../shared/app-context';
import type { ValidationHook } from '../../shared/validation-hook';
import { listUsers, updateUserStatus } from './service';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
  ctx: AppContext;
};

export function registerUserRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook, ctx }: Deps) {
  app.get('/api/users', authMiddleware, roleMiddleware(['ADMIN']), zValidator('query', listUsersQuerySchema, validationHook), async (c) => {
    return c.json(await listUsers(c.req.valid('query')));
  });
  // Account lifecycle: ACTIVE <-> INACTIVE only; users are never deleted so history stays attributable.
  app.patch('/api/users/:id/status', authMiddleware, roleMiddleware(['ADMIN']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', updateUserStatusSchema, validationHook),
    async (c) => {
      const { id: targetId } = c.req.valid('param');
      const body = c.req.valid('json');
      const actor = c.get('user') as UserRow;
      const result = await updateUserStatus(actor, targetId, body, c.get('requestId'), ctx.sessionEvents);
      return c.json(result);
    });
}
