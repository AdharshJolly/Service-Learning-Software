import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import {
  teamSizeSettingsSchema, classesQuerySchema, createClassGroupSchema, renameClassGroupSchema, setStudentGroupSchema,
  facultyClassAssignmentsSchema, uuidParamSchema,
} from '@service-learning/validation';
import type { UserRow } from '../../sessions';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';
import {
  getSettings, updateSettings, listClasses, createGroup, renameGroup, deleteGroup, setStudentGroup, setFacultyClassAssignments, facultyCoveringTeam,
} from './classes';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

/** Admin-only: team size settings, classes and groups, and faculty-to-class allotment. */
export function registerClassAdminRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  const admin = [authMiddleware, roleMiddleware(['ADMIN'])] as const;
  const actor = (c: { get: (k: 'user') => unknown }) => (c.get('user') as UserRow).id;

  app.get('/api/admin/settings', ...admin, async (c) => c.json(await getSettings()));
  app.patch('/api/admin/settings', ...admin, zValidator('json', teamSizeSettingsSchema, validationHook), async (c) => {
    return c.json(await updateSettings(actor(c), c.req.valid('json')));
  });

  app.get('/api/admin/classes', ...admin, zValidator('query', classesQuerySchema, validationHook), async (c) => {
    return c.json(await listClasses(c.req.valid('query').cycleId));
  });
  app.post('/api/admin/class-groups', ...admin, zValidator('json', createClassGroupSchema, validationHook), async (c) => {
    return c.json(await createGroup(actor(c), c.req.valid('json')), 201);
  });
  app.patch('/api/admin/class-groups/:id', ...admin, zValidator('param', uuidParamSchema, validationHook), zValidator('json', renameClassGroupSchema, validationHook), async (c) => {
    return c.json(await renameGroup(actor(c), c.req.valid('param').id, c.req.valid('json').name));
  });
  app.delete('/api/admin/class-groups/:id', ...admin, zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json(await deleteGroup(actor(c), c.req.valid('param').id));
  });
  app.put('/api/admin/students/:id/group', ...admin, zValidator('param', uuidParamSchema, validationHook), zValidator('json', setStudentGroupSchema, validationHook), async (c) => {
    return c.json(await setStudentGroup(actor(c), c.req.valid('param').id, c.req.valid('json').groupId));
  });
  app.put('/api/admin/faculty-class-assignments', ...admin, zValidator('json', facultyClassAssignmentsSchema, validationHook), async (c) => {
    return c.json(await setFacultyClassAssignments(actor(c), c.req.valid('json')));
  });
  // Faculty whose class allotment covers this team's students; the team page lists them first.
  app.get('/api/admin/teams/:id/suggested-faculty', ...admin, zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json({ facultyIds: await facultyCoveringTeam(c.req.valid('param').id) });
  });
}
