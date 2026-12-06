import { schema, eq, and, inArray, desc } from '@service-learning/db';
import type { WeeklyUpdateInput, FacultyReviewInput } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { requireTeamAccess, isRelatedToTeam, isTeamMember } from '../../access';
import type { UserRow } from '../../sessions';
import { transactionWithEvents } from '../../notifications/recorder';
import { weekFor, weeksFor, isLate } from '../../domain/weeks';
import { logger } from '../../observability/logger';

/**
 * Weekly-update use cases. Relocated verbatim from the route handlers (Milestone L4.1): the same checks run in the same
 * order, and the transaction bodies, lock order and event emission are unchanged.
 */

export async function listTeamWeeklyUpdates(user: UserRow, teamId: string) {
  await requireTeamAccess(user, teamId);
  const [project] = await db.select({ startedAt: schema.projects.startedAt, completedAt: schema.projects.completedAt })
    .from(schema.projects).where(eq(schema.projects.teamId, teamId)).limit(1);
  const rawUpdates = await db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.teamId, teamId));
  const weeks = weeksFor(project?.startedAt ?? null, project?.completedAt ?? null, new Date());
  const weekByNumber = new Map(weeks.map((w) => [w.weekNumber, w]));
  // `isLate` is computed from the week's end and the submission time; it is never stored.
  const updates = rawUpdates.map((u) => {
    const week = weekByNumber.get(u.weekNumber);
    return { ...u, isLate: week ? isLate(week, u.submittedAt) : false };
  });
  const updateIds = updates.map(u => u.id);
  let reviews: (typeof schema.facultyReviews.$inferSelect)[] = [];
  if (updateIds.length > 0) {
    reviews = await db.select().from(schema.facultyReviews).where(inArray(schema.facultyReviews.weeklyUpdateId, updateIds))
      .orderBy(desc(schema.facultyReviews.createdAt), desc(schema.facultyReviews.id));
  }
  return { updates, reviews, weeks };
}

/** Save a draft or submit (first submission or resubmission after a revision request), per `body.action`. */
export async function saveWeeklyUpdate(user: UserRow, body: WeeklyUpdateInput) {
  const [profile] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id)).limit(1);
  if (!profile) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
  if (!(await isTeamMember(user.id, body.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

  const targetStatus = body.action === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT';
  const submittedAt = body.action === 'SUBMIT' ? new Date() : null;

  // One transaction. Locks: team (share) pins its membership, the project (share) pins its start/completion so the
  // week calendar cannot shift mid-write, and the existing update row (update) serializes writers so a stale
  // request re-reads the committed state instead of overwriting it.
  let weekEnd: Date | null = null;
  const update = await transactionWithEvents(async (tx, emit) => {
    const [team] = await tx.select().from(schema.teams).where(eq(schema.teams.id, body.teamId)).for('share');
    if (!team) throw new HttpError(404, 'Team not found', 'NOT_FOUND');
    // Authorization is decided again under the team lock: a membership revoked while this request waited is honoured (audit F4).
    if (!(await isTeamMember(user.id, body.teamId, tx))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

    // The server derives the week: it exists only once the project has started, and never in the future.
    const [project] = await tx.select().from(schema.projects).where(eq(schema.projects.teamId, body.teamId)).limit(1).for('share');
    if (!project || !project.startedAt || (project.status !== 'IN_PROGRESS' && project.status !== 'COMPLETED')) {
      throw new HttpError(409, 'Weekly reports open once the project is in progress', 'PROJECT_NOT_STARTED');
    }
    const submittedNow = new Date();
    const week = weekFor(project.startedAt, project.completedAt, submittedNow, body.weekNumber);
    if (!week) throw new HttpError(400, 'That week does not exist yet', 'INVALID_WEEK');
    weekEnd = week.end;

    const [existing] = await tx.select().from(schema.weeklyUpdates)
      .where(and(eq(schema.weeklyUpdates.teamId, body.teamId), eq(schema.weeklyUpdates.weekNumber, body.weekNumber)))
      .limit(1)
      .for('update');

    const values = {
      summary: body.summary,
      workCompleted: body.workCompleted,
      challenges: body.challenges,
      nextSteps: body.nextSteps,
      status: targetStatus as 'DRAFT' | 'SUBMITTED',
      submittedAt,
      submittedById: profile.id,
    };

    if (existing) {
      if (existing.status !== 'DRAFT' && existing.status !== 'NEEDS_REVISION') {
        throw new HttpError(409, 'This update was already submitted or reviewed; reload to see its current state', 'WEEKLY_UPDATE_NOT_EDITABLE');
      }
      // Compare-and-set on the status we validated, on top of the row lock.
      const [row] = await tx.update(schema.weeklyUpdates)
        .set({
          ...values,
          ...(body.action === 'DRAFT' && existing.status === 'NEEDS_REVISION'
            ? { status: existing.status, submittedAt: existing.submittedAt, submittedById: existing.submittedById }
            : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(schema.weeklyUpdates.id, existing.id), eq(schema.weeklyUpdates.status, existing.status)))
        .returning();
      if (!row) throw new HttpError(409, 'Weekly update changed; reload and try again', 'WEEKLY_UPDATE_CONFLICT');
      if (body.action === 'SUBMIT') {
        // A prior review means this is a resubmission after a revision request (a DRAFT re-save in between does not hide that).
        const [lastReview] = await tx.select({ id: schema.facultyReviews.id }).from(schema.facultyReviews)
          .where(eq(schema.facultyReviews.weeklyUpdateId, row.id))
          .orderBy(desc(schema.facultyReviews.createdAt), desc(schema.facultyReviews.id)).limit(1);
        await emit({
          type: lastReview ? 'WEEKLY_UPDATE_RESUBMITTED' : 'WEEKLY_UPDATE_SUBMITTED', actorUserId: user.id, teamId: team.id,
          entityType: 'weekly_update', entityId: row.id,
          occurrenceKey: lastReview ? `${row.id}:${lastReview.id}` : row.id,
          payload: { weeklyUpdateId: row.id, weekNumber: row.weekNumber },
        });
      }
      return row;
    }

    // First save for this team/week: if a concurrent request created it first, this one is stale.
    const [row] = await tx.insert(schema.weeklyUpdates)
      .values({ teamId: body.teamId, weekNumber: week.weekNumber, ...values })
      .onConflictDoNothing({ target: [schema.weeklyUpdates.teamId, schema.weeklyUpdates.weekNumber] })
      .returning();
    if (!row) throw new HttpError(409, 'Weekly update changed; reload and try again', 'WEEKLY_UPDATE_CONFLICT');
    if (body.action === 'SUBMIT') {
      await emit({
        type: 'WEEKLY_UPDATE_SUBMITTED', actorUserId: user.id, teamId: team.id, entityType: 'weekly_update', entityId: row.id,
        occurrenceKey: row.id, payload: { weeklyUpdateId: row.id, weekNumber: row.weekNumber },
      });
    }
    return row;
  });
  logger.info('audit', { event: `weekly-update.${body.action === 'SUBMIT' ? 'submit' : 'save'}`, user: user.id, team: body.teamId, update: update.id });
  return { ...update, isLate: weekEnd ? isLate({ end: weekEnd }, update.submittedAt) : false };
}

/** Faculty review: REVIEWED or NEEDS_REVISION. */
export async function reviewWeeklyUpdate(user: UserRow, updateId: string, body: FacultyReviewInput) {
  // Relationship first: a faculty member learns nothing (existence, status) about updates of teams they do not oversee.
  const [update] = await db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.id, updateId)).limit(1);
  if (!update || !(await isRelatedToTeam(user, update.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
  const [profile] = await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id)).limit(1);
  if (!profile) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
  if (update.status !== 'SUBMITTED') throw new HttpError(409, 'Only SUBMITTED updates can be reviewed', 'INVALID_STATE');

  const review = await transactionWithEvents(async (tx, emit) => {
    // Only a still-SUBMITTED update can be reviewed: two concurrent reviews cannot both succeed.
    const [moved] = await tx.update(schema.weeklyUpdates)
      .set({ status: body.status as 'REVIEWED' | 'NEEDS_REVISION', updatedAt: new Date() })
      .where(and(eq(schema.weeklyUpdates.id, updateId), eq(schema.weeklyUpdates.status, 'SUBMITTED')))
      .returning({ id: schema.weeklyUpdates.id });
    if (!moved) throw new HttpError(409, 'Only SUBMITTED updates can be reviewed', 'INVALID_STATE');
    const [created] = await tx.insert(schema.facultyReviews).values({
      weeklyUpdateId: updateId, facultyId: profile.id, remarks: body.remarks,
    }).returning();
    if (!created) throw new Error('Review insert returned no row');
    // One notification per review: a second revision request is a new review id, so it is never deduplicated away.
    await emit({
      type: body.status === 'NEEDS_REVISION' ? 'WEEKLY_UPDATE_REVISION_REQUESTED' : 'WEEKLY_UPDATE_REVIEWED',
      actorUserId: user.id, teamId: update.teamId, entityType: 'weekly_update', entityId: updateId, occurrenceKey: created.id,
      payload: { weeklyUpdateId: updateId, weekNumber: update.weekNumber },
    });
    return created;
  });
  logger.info('audit', { event: 'weekly-update.review', user: user.id, update: updateId, status: body.status });
  return review;
}
