import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { schema, eq, and } from '@service-learning/db';
import { createProjectSchema, updateProjectStatusSchema, updateProjectSchema } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { isTeamMember, loadProjectForActor } from '../../access';
import type { UserRow } from '../../sessions';
import { canTransition, canEditProjectMetadata } from '../../domain/project-workflow';
import { transactionWithEvents } from '../../notifications/recorder';
import type { DomainEventType } from '../../notifications/events';
import { logger } from '../../observability/logger';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

/** Workflow transitions that notify the team. COMPLETED is deliberately absent: it has no notification in the milestone scope. */
const PROJECT_TRANSITION_EVENTS: Partial<Record<string, DomainEventType>> = {
  PROPOSED: 'PROJECT_SUBMITTED',
  APPROVED: 'PROJECT_APPROVED',
  REJECTED: 'PROJECT_REJECTED',
  IN_PROGRESS: 'PROJECT_STARTED',
};

export function registerProjectRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.post('/api/projects', authMiddleware, roleMiddleware(['STUDENT']),
    zValidator('json', createProjectSchema, validationHook),
    async (c) => {
      const body = c.req.valid('json');
      const user = c.get('user') as UserRow;
      // Ownership comes from the session user, never from the request body.
      if (!(await isTeamMember(user.id, body.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

      const project = await transactionWithEvents(async (tx, emit) => {
        // Share-lock the team so a concurrent cycle change cannot interleave with this write.
        await tx.select({ id: schema.teams.id }).from(schema.teams).where(eq(schema.teams.id, body.teamId)).for('share');
        const [created] = await tx.insert(schema.projects).values({
          teamId: body.teamId,
          title: body.title,
          description: body.description,
          status: 'PROPOSED',
        }).returning();
        if (!created) throw new Error('Project insert returned no row');
        const [history] = await tx.insert(schema.projectStatusHistory).values({
          projectId: created.id, fromStatus: null, toStatus: 'PROPOSED', actorUserId: user.id,
        }).returning({ id: schema.projectStatusHistory.id });
        if (!history) throw new Error('Status history insert returned no row');
        await emit({
          type: 'PROJECT_SUBMITTED', actorUserId: user.id, teamId: created.teamId, entityType: 'project', entityId: created.id,
          occurrenceKey: history.id, payload: { projectId: created.id, projectTitle: created.title },
        });
        return created;
      });
      logger.info('audit', { event: 'project.create', user: user.id, project: project.id, team: project.teamId });
      return c.json({ project });
    })
  // Workflow transition. `status` is never writable through the metadata PATCH below.
  app.patch('/api/projects/:id/status', authMiddleware, zValidator('json', updateProjectStatusSchema, validationHook), async (c) => {
    const projectId = c.req.param('id');
    const { status: targetStatus, feedback } = c.req.valid('json');
    const user = c.get('user') as UserRow;

    const { project, related } = await loadProjectForActor(user, projectId);
    const decision = canTransition({
      actor: { role: user.role, related },
      project: { status: project.status },
      targetStatus,
      comment: feedback,
    });
    if (!decision.ok) {
      logger.warn('audit', { event: 'project.transition.denied', user: user.id, role: user.role, project: project.id, from: project.status, to: targetStatus, code: decision.code });
      throw new HttpError(decision.http, decision.message, decision.code);
    }

    const updated = await transactionWithEvents(async (tx, emit) => {
      // (project.feedback is the reviewers' message to the team; a student's comment lives in history only.)
      // Compare-and-set on the status we validated against: if another request moved the project
      // in the meantime this matches no row and the stale request is refused instead of overwriting.
      const [row] = await tx.update(schema.projects)
        .set({ status: targetStatus, updatedAt: new Date(), ...(feedback && user.role !== 'STUDENT' ? { feedback } : {}) })
        .where(and(eq(schema.projects.id, project.id), eq(schema.projects.status, project.status)))
        .returning();
      if (!row) throw new HttpError(409, 'Project state changed; reload and try again', 'PROJECT_STATE_CONFLICT');
      const [history] = await tx.insert(schema.projectStatusHistory).values({
        projectId: project.id, fromStatus: project.status, toStatus: targetStatus, actorUserId: user.id, comment: feedback || null,
      }).returning({ id: schema.projectStatusHistory.id });
      if (!history) throw new Error('Status history insert returned no row');
      const eventType = PROJECT_TRANSITION_EVENTS[targetStatus];
      if (eventType) {
        await emit({
          type: eventType, actorUserId: user.id, teamId: row.teamId, entityType: 'project', entityId: row.id,
          occurrenceKey: history.id, payload: { projectId: row.id, projectTitle: row.title },
        });
      }
      return row;
    }).catch((err) => {
      if (err instanceof HttpError) logger.warn('audit', { event: 'project.transition.conflict', user: user.id, project: project.id, from: project.status, to: targetStatus });
      throw err;
    });
    logger.info('audit', { event: 'project.transition', user: user.id, role: user.role, project: project.id, from: project.status, to: targetStatus });
    return c.json({ project: updated });
  });
  // Editable metadata only (title/description). Does not touch status; resubmission is a transition.
  app.patch('/api/projects/:id', authMiddleware, roleMiddleware(['STUDENT']), zValidator('json', updateProjectSchema, validationHook), async (c) => {
    const { title, description } = c.req.valid('json');
    const user = c.get('user') as UserRow;

    const { project, related } = await loadProjectForActor(user, c.req.param('id'));
    if (!related) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
    if (!canEditProjectMetadata(project.status)) {
      throw new HttpError(409, 'Only rejected projects can be edited', 'PROJECT_NOT_EDITABLE');
    }

    // Conditional on the status we checked, so an edit cannot land on a project that has since moved.
    const [updatedProject] = await db.update(schema.projects)
      .set({ title: title ?? project.title, description: description ?? project.description, updatedAt: new Date() })
      .where(and(eq(schema.projects.id, project.id), eq(schema.projects.status, project.status)))
      .returning();
    if (!updatedProject) throw new HttpError(409, 'Project state changed; reload and try again', 'PROJECT_STATE_CONFLICT');
    logger.info('audit', { event: 'project.edit', user: user.id, project: project.id });
    return c.json({ project: updatedProject });
  });
}
