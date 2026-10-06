import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { createCycleSchema, createTeamSchema, updateTeamSchema, createReportingPeriodSchema } from '@service-learning/validation';
import type { UserRow } from '../../sessions';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';
import {
  listCycles, createCycle, listTeams, createTeam, updateTeam, getTeamDetail, listStudents, listFaculty,
  listReportingPeriods, createReportingPeriod,
} from './service';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

export function registerTeamRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.get('/api/cycles', authMiddleware, async (c) => {
    return c.json(await listCycles(c.get('user') as UserRow));
  });
  app.post('/api/cycles', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createCycleSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    return c.json(await createCycle(body));
  });
  app.get('/api/teams', authMiddleware, async (c) => {
    const user = c.get('user') as UserRow;
    return c.json(await listTeams(user));
  });
  app.post('/api/teams', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createTeamSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    return c.json(await createTeam(body));
  });
  app.patch('/api/teams/:id', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', updateTeamSchema, validationHook), async (c) => {
    const teamId = c.req.param('id');
    const body = c.req.valid('json');
    return c.json(await updateTeam(teamId, body));
  });
  app.get('/api/teams/:id', authMiddleware, async (c) => {
    const teamId = c.req.param('id');
    const user = c.get('user') as UserRow;
    const detail = await getTeamDetail(user, teamId);
    if (!detail) return c.json({ error: 'Not found', code: 'NOT_FOUND' }, 404);
    return c.json(detail);
  });
  app.get('/api/students', authMiddleware, roleMiddleware(['ADMIN']), async (c) => {
    return c.json(await listStudents());
  });
  app.get('/api/faculty', authMiddleware, roleMiddleware(['ADMIN']), async (c) => {
    return c.json(await listFaculty());
  });
  app.get('/api/reporting-periods', authMiddleware, async (c) => {
    return c.json(await listReportingPeriods(c.get('user') as UserRow));
  });
  app.post('/api/reporting-periods', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createReportingPeriodSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    return c.json(await createReportingPeriod(body));
  });
}
