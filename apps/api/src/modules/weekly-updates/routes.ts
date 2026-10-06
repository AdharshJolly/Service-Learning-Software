import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { weeklyUpdateSchema, facultyReviewSchema } from '@service-learning/validation';
import type { UserRow } from '../../sessions';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';
import { listTeamWeeklyUpdates, saveWeeklyUpdate, reviewWeeklyUpdate } from './service';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

export function registerWeeklyUpdateRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.get('/api/teams/:id/weekly-updates', authMiddleware, async (c) => {
    const teamId = c.req.param('id');
    const user = c.get('user') as UserRow;
    return c.json(await listTeamWeeklyUpdates(user, teamId));
  });
  app.post('/api/weekly-updates', authMiddleware, roleMiddleware(['STUDENT']), zValidator('json', weeklyUpdateSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;
    const update = await saveWeeklyUpdate(user, body);
    return c.json({ update });
  });
  app.post('/api/weekly-updates/:id/review', authMiddleware, roleMiddleware(['FACULTY']), zValidator('json', facultyReviewSchema, validationHook), async (c) => {
    const updateId = c.req.param('id');
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;
    const review = await reviewWeeklyUpdate(user, updateId, body);
    return c.json({ review });
  });
}
