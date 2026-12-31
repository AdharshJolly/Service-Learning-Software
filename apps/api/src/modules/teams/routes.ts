import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { createCycleSchema, createTeamSchema, updateTeamSchema, teamMemberParamSchema, addTeamMemberSchema, moveTeamMemberSchema, uuidParamSchema, bulkSetupSchema, bulkQuerySchema, teamOverviewQuerySchema, createTeamChangeRequestSchema, teamChangeRequestQuerySchema, approveTeamChangeSchema, rejectTeamChangeSchema } from '@service-learning/validation';
import { createRequest, listChangeTargets, listFacultyRequests, cancelRequest, listAdminRequests, approveRequest, rejectRequest } from './change-requests';
import type { UserRow } from '../../sessions';
import type { Env } from '../../shared/env';
import type { AppContext } from '../../shared/app-context';
import type { ValidationHook } from '../../shared/validation-hook';
import { bulkSetup } from '../accounts/bulk';
import {
  listCycles, createCycle, listTeams, createTeam, updateTeam, getTeamDetail, listStudents, listFaculty,
} from './service';
import { listTeamOverview } from './overview';
import { addTeamMember, removeTeamMember, moveTeamMember } from './members';
import { archiveTeam, restoreTeam, deleteTeam } from './lifecycle';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
  ctx: AppContext;
};

export function registerTeamRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook, ctx }: Deps) {
  // Bulk setup: creates missing students/faculty, places them in teams (per-team transaction). dryRun=true saves nothing.
  app.post('/api/admin/teams/bulk', authMiddleware, roleMiddleware(['ADMIN']),
    zValidator('query', bulkQuerySchema, validationHook), zValidator('json', bulkSetupSchema, validationHook),
    async (c) => {
      const actor = c.get('user') as UserRow;
      return c.json(await bulkSetup(actor.id, c.req.valid('json'), c.req.valid('query').dryRun, ctx));
    });
  app.get('/api/admin/teams', authMiddleware, roleMiddleware(['ADMIN']), zValidator('query', teamOverviewQuerySchema, validationHook), async (c) => {
    return c.json(await listTeamOverview(c.req.valid('query')));
  });
  // Team-change requests: faculty ask, admin decides.
  app.post('/api/faculty/team-change-requests', authMiddleware, roleMiddleware(['FACULTY']), zValidator('json', createTeamChangeRequestSchema, validationHook), async (c) => {
    return c.json(await createRequest((c.get('user') as UserRow).id, c.req.valid('json')), 201);
  });
  app.get('/api/faculty/team-change-requests', authMiddleware, roleMiddleware(['FACULTY']), async (c) => {
    return c.json(await listFacultyRequests((c.get('user') as UserRow).id));
  });
  app.get('/api/faculty/teams/:id/change-targets', authMiddleware, roleMiddleware(['FACULTY']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json(await listChangeTargets((c.get('user') as UserRow).id, c.req.valid('param').id));
  });
  app.delete('/api/faculty/team-change-requests/:id', authMiddleware, roleMiddleware(['FACULTY']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json(await cancelRequest((c.get('user') as UserRow).id, c.req.valid('param').id));
  });
  app.get('/api/admin/team-change-requests', authMiddleware, roleMiddleware(['ADMIN']), zValidator('query', teamChangeRequestQuerySchema, validationHook), async (c) => {
    return c.json(await listAdminRequests(c.req.valid('query').status));
  });
  app.post('/api/admin/team-change-requests/:id/approve', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = approveTeamChangeSchema.safeParse(raw ?? {});
    if (!parsed.success) return c.json({ error: 'Invalid note', code: 'VALIDATION_FAILED' }, 400);
    return c.json(await approveRequest((c.get('user') as UserRow).id, c.req.valid('param').id, parsed.data.note));
  });
  app.post('/api/admin/team-change-requests/:id/reject', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), zValidator('json', rejectTeamChangeSchema, validationHook), async (c) => {
    return c.json(await rejectRequest((c.get('user') as UserRow).id, c.req.valid('param').id, c.req.valid('json').note));
  });
  app.get('/api/cycles', authMiddleware, async (c) => {
    return c.json(await listCycles(c.get('user') as UserRow));
  });
  app.post('/api/cycles', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createCycleSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    return c.json(await createCycle(body, (c.get('user') as UserRow).id));
  });
  app.get('/api/teams', authMiddleware, async (c) => {
    const user = c.get('user') as UserRow;
    return c.json(await listTeams(user, c.req.query('scope') === 'past' ? 'past' : 'current'));
  });
  app.post('/api/teams', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createTeamSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    return c.json(await createTeam(body, (c.get('user') as UserRow).id));
  });
  app.patch('/api/teams/:id', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', updateTeamSchema, validationHook), async (c) => {
    const teamId = c.req.param('id');
    const body = c.req.valid('json');
    return c.json(await updateTeam(teamId, body, (c.get('user') as UserRow).id));
  });
  app.post('/api/teams/:id/archive', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json(await archiveTeam((c.get('user') as UserRow).id, c.req.valid('param').id));
  });
  app.post('/api/teams/:id/restore', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json(await restoreTeam((c.get('user') as UserRow).id, c.req.valid('param').id));
  });
  app.delete('/api/teams/:id', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json(await deleteTeam((c.get('user') as UserRow).id, c.req.valid('param').id));
  });
  app.post('/api/teams/:id/members',authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', uuidParamSchema, validationHook), zValidator('json', addTeamMemberSchema, validationHook), async (c) => {
    return c.json(await addTeamMember((c.get('user') as UserRow).id, c.req.valid('param').id, c.req.valid('json').studentId), 201);
  });
  app.delete('/api/teams/:id/members/:studentId', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', teamMemberParamSchema, validationHook), async (c) => {
    const { id, studentId } = c.req.valid('param');
    return c.json(await removeTeamMember((c.get('user') as UserRow).id, id, studentId));
  });
  app.post('/api/teams/:id/members/:studentId/move', authMiddleware, roleMiddleware(['ADMIN']), zValidator('param', teamMemberParamSchema, validationHook), zValidator('json', moveTeamMemberSchema, validationHook), async (c) => {
    const { id, studentId } = c.req.valid('param');
    return c.json(await moveTeamMember((c.get('user') as UserRow).id, id, studentId, c.req.valid('json').toTeamId));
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
}
