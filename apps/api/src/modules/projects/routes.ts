import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { createProjectSchema, updateProjectStatusSchema, updateProjectSchema } from '@service-learning/validation';
import type { UserRow } from '../../sessions';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';
import { createProject, transitionProject, editProject } from './service';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

export function registerProjectRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.post('/api/projects', authMiddleware, roleMiddleware(['STUDENT']),
    zValidator('json', createProjectSchema, validationHook),
    async (c) => {
      const body = c.req.valid('json');
      const user = c.get('user') as UserRow;
      const project = await createProject(user, body);
      return c.json({ project });
    });
  // Workflow transition. `status` is never writable through the metadata PATCH below.
  app.patch('/api/projects/:id/status', authMiddleware, zValidator('json', updateProjectStatusSchema, validationHook), async (c) => {
    const projectId = c.req.param('id');
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;
    const updated = await transitionProject(user, projectId, body);
    return c.json({ project: updated });
  });
  // Editable metadata only (title/description). Does not touch status; resubmission is a transition.
  app.patch('/api/projects/:id', authMiddleware, roleMiddleware(['STUDENT']), zValidator('json', updateProjectSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;
    const updatedProject = await editProject(user, c.req.param('id'), body);
    return c.json({ project: updatedProject });
  });
}
