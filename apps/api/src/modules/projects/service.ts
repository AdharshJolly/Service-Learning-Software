import { schema, eq, and } from '@service-learning/db';
import type { CreateProjectInput, UpdateProjectStatusInput, UpdateProjectInput } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { assertTeamCycleWritable } from '../cycles/service';
import { isTeamMember, loadProjectForActor } from '../../access';
import type { UserRow } from '../../sessions';
import { canTransition, canEditProjectMetadata } from '../../domain/project-workflow';
import { transactionWithEvents } from '../../notifications/recorder';
import type { DomainEventType } from '../../notifications/events';
import { logger } from '../../observability/logger';

/**
 * Project use cases. Relocated verbatim from the route handlers (Milestone L4.2): the same checks run in the same order,
 * and the transaction bodies, compare-and-set conditions, lock order and event emission are unchanged.
 */

/** Workflow transitions that notify the team. COMPLETED is deliberately absent: it has no notification in the milestone scope. */
const PROJECT_TRANSITION_EVENTS: Partial<Record<string, DomainEventType>> = {
  PROPOSED: 'PROJECT_SUBMITTED',
  APPROVED: 'PROJECT_APPROVED',
  REJECTED: 'PROJECT_REJECTED',
  IN_PROGRESS: 'PROJECT_STARTED',
};

export async function createProject(user: UserRow, body: CreateProjectInput) {
  // Ownership comes from the session user, never from the request body.
  if (!(await isTeamMember(user.id, body.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

  const project = await transactionWithEvents(async (tx, emit) => {
    // Share-lock the team so a concurrent cycle change cannot interleave with this write.
    await tx.select({ id: schema.teams.id }).from(schema.teams).where(eq(schema.teams.id, body.teamId)).for('share');
    // Authorization is decided again under the team lock: a membership revoked while this request waited is honoured (audit F4).
    if (!(await isTeamMember(user.id, body.teamId, tx))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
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
  return project;
}

/** Workflow transition. `status` is never writable through the metadata edit. */
export async function transitionProject(user: UserRow, projectId: string, body: UpdateProjectStatusInput) {
  const { status: targetStatus, feedback } = body;

  const { project, related } = await loadProjectForActor(user, projectId);
  const decision = canTransition({
    actor: { role: user.role, related },
    project: { status: project.status },
    targetStatus,
    comment: feedback,
  });
  if (user.role === 'FACULTY') await assertTeamCycleWritable(project.teamId);
  if (!decision.ok) {
    logger.warn('audit', { event: 'project.transition.denied', user: user.id, role: user.role, project: project.id, from: project.status, to: targetStatus, code: decision.code });
    throw new HttpError(decision.http, decision.message, decision.code);
  }

  const updated = await transactionWithEvents(async (tx, emit) => {
    // (project.feedback is the reviewers' message to the team; a student's comment lives in history only.)
    // Compare-and-set on the status we validated against: if another request moved the project
    // in the meantime this matches no row and the stale request is refused instead of overwriting.
    const now = new Date();
    const [row] = await tx.update(schema.projects)
      .set({
        status: targetStatus, updatedAt: now,
        // The weekly-report clock: starts when the project goes IN_PROGRESS, stops when it is COMPLETED (domain/weeks.ts).
        ...(targetStatus === 'IN_PROGRESS' ? { startedAt: now, completedAt: null } : {}),
        ...(targetStatus === 'COMPLETED' ? { completedAt: now } : {}),
        ...(feedback && user.role !== 'STUDENT' ? { feedback } : {}),
      })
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
  return updated;
}

/** Editable metadata only (title/description). Does not touch status; resubmission is a transition. */
export async function editProject(user: UserRow, projectId: string, body: UpdateProjectInput) {
  const { title, description } = body;
  const { project, related } = await loadProjectForActor(user, projectId);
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
  return updatedProject;
}
