import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { uuidParamSchema, editAccessQuerySchema, createEditAccessRequestSchema, decideEditAccessSchema } from '@service-learning/validation';
import type { UserRow } from '../../sessions';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';
import {
  activateCycle, getStudentCycleState, requestEditAccess, cancelEditAccess, listEditAccessRequests, approveEditAccess, rejectEditAccess,
} from './service';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

/** Current-cycle switch and the student edit-window requests (docs/cycles.md). */
export function registerCycleRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.post('/api/cycles/:id/activate', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json(await activateCycle((c.get('user') as UserRow).id, c.req.valid('param').id));
  });

  app.get('/api/me/cycle-access', authMiddleware, roleMiddleware(['STUDENT']), async (c) => {
    return c.json(await getStudentCycleState((c.get('user') as UserRow).id));
  });
  app.post('/api/edit-access-requests', authMiddleware, roleMiddleware(['STUDENT']), zValidator('json', createEditAccessRequestSchema, validationHook), async (c) => {
    return c.json(await requestEditAccess(c.get('user') as UserRow, c.req.valid('json').reason), 201);
  });
  app.post('/api/edit-access-requests/:id/cancel', authMiddleware, roleMiddleware(['STUDENT']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json(await cancelEditAccess((c.get('user') as UserRow).id, c.req.valid('param').id));
  });

  app.get('/api/admin/edit-access-requests', authMiddleware, roleMiddleware(['ADMIN']), zValidator('query', editAccessQuerySchema, validationHook), async (c) => {
    return c.json(await listEditAccessRequests(c.req.valid('query').status, c.req.valid('query').before));
  });
  app.post('/api/admin/edit-access-requests/:id/approve', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), zValidator('json', decideEditAccessSchema, validationHook), async (c) => {
    return c.json(await approveEditAccess((c.get('user') as UserRow).id, c.req.valid('param').id, c.req.valid('json').durationMinutes));
  });
  app.post('/api/admin/edit-access-requests/:id/reject', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json(await rejectEditAccess((c.get('user') as UserRow).id, c.req.valid('param').id));
  });
}
