import { schema, eq, and, inArray, desc } from '@service-learning/db';
import type { WeeklyUpdateInput, FacultyReviewInput } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { assertTeamCycleWritable } from '../cycles/service';
import { requireTeamAccess, isRelatedToTeam, isTeamMember } from '../../access';
import type { UserRow } from '../../sessions';
import { transactionWithEvents, type Tx, type Emit } from '../../notifications/recorder';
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

type WeeklyValues = {
  summary: string; workCompleted: string; challenges?: string; nextSteps: string;
  status: 'DRAFT' | 'SUBMITTED'; submittedAt: Date | null; submittedById: string;
};
type WeeklyRow = typeof schema.weeklyUpdates.$inferSelect;

const WEEKLY_CONFLICT = () => new HttpError(409, 'Weekly update changed; reload and try again', 'WEEKLY_UPDATE_CONFLICT');

/** The week exists only once the project has started; returns the project row or throws. */
async function requireStartedProject(tx: Tx, teamId: string) {
  const [project] = await tx.select().from(schema.projects).where(eq(schema.projects.teamId, teamId)).limit(1).for('share');
  if (!project?.startedAt || (project.status !== 'IN_PROGRESS' && project.status !== 'COMPLETED')) {
    throw new HttpError(409, 'Weekly reports open once the project is in progress', 'PROJECT_NOT_STARTED');
  }
  return { ...project, startedAt: project.startedAt };
}

async function emitSubmitted(tx: Tx, emit: Emit, actorUserId: string, teamId: string, row: WeeklyRow, resubmittedAfter: string | null) {
  await emit({
    type: resubmittedAfter ? 'WEEKLY_UPDATE_RESUBMITTED' : 'WEEKLY_UPDATE_SUBMITTED', actorUserId, teamId,
    entityType: 'weekly_update', entityId: row.id,
    occurrenceKey: resubmittedAfter ? `${row.id}:${resubmittedAfter}` : row.id,
    payload: { weeklyUpdateId: row.id, weekNumber: row.weekNumber },
  });
}

async function updateExistingWeekly(
  tx: Tx, emit: Emit, user: UserRow, teamId: string, body: WeeklyUpdateInput, existing: WeeklyRow, values: WeeklyValues,
) {
  if (existing.status !== 'DRAFT' && existing.status !== 'NEEDS_REVISION') {
    throw new HttpError(409, 'This update was already submitted or reviewed; reload to see its current state', 'WEEKLY_UPDATE_NOT_EDITABLE');
  }
  const keepRevisionState = body.action === 'DRAFT' && existing.status === 'NEEDS_REVISION';
  // Compare-and-set on the status we validated, on top of the row lock.
  const [row] = await tx.update(schema.weeklyUpdates)
    .set({
      ...values,
      ...(keepRevisionState
        ? { status: existing.status, submittedAt: existing.submittedAt, submittedById: existing.submittedById }
        : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(schema.weeklyUpdates.id, existing.id), eq(schema.weeklyUpdates.status, existing.status)))
    .returning();
  if (!row) throw WEEKLY_CONFLICT();
  if (body.action === 'SUBMIT') {
    // A prior review means this is a resubmission after a revision request (a DRAFT re-save in between does not hide that).
    const [lastReview] = await tx.select({ id: schema.facultyReviews.id }).from(schema.facultyReviews)
      .where(eq(schema.facultyReviews.weeklyUpdateId, row.id))
      .orderBy(desc(schema.facultyReviews.createdAt), desc(schema.facultyReviews.id)).limit(1);
    await emitSubmitted(tx, emit, user.id, teamId, row, lastReview?.id ?? null);
  }
  return row;
}

async function insertFirstWeekly(
  tx: Tx, emit: Emit, user: UserRow, teamId: string, body: WeeklyUpdateInput, weekNumber: number, values: WeeklyValues,
) {
  // First save for this team/week: if a concurrent request created it first, this one is stale.
  const [row] = await tx.insert(schema.weeklyUpdates)
    .values({ teamId: body.teamId, weekNumber, ...values })
    .onConflictDoNothing({ target: [schema.weeklyUpdates.teamId, schema.weeklyUpdates.weekNumber] })
    .returning();
  if (!row) throw WEEKLY_CONFLICT();
  if (body.action === 'SUBMIT') await emitSubmitted(tx, emit, user.id, teamId, row, null);
  return row;
}

/** Save a draft or submit (first submission or resubmission after a revision request), per `body.action`. */
export async function saveWeeklyUpdate(user: UserRow, body: WeeklyUpdateInput) {
  const [profile] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id)).limit(1);
  if (!profile) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
  if (!(await isTeamMember(user.id, body.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

  const isSubmit = body.action === 'SUBMIT';
  const values: WeeklyValues = {
    summary: body.summary,
    workCompleted: body.workCompleted,
    challenges: body.challenges,
    nextSteps: body.nextSteps,
    status: isSubmit ? 'SUBMITTED' : 'DRAFT',
    submittedAt: isSubmit ? new Date() : null,
    submittedById: profile.id,
  };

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
    const project = await requireStartedProject(tx, body.teamId);
    const week = weekFor(project.startedAt, project.completedAt, new Date(), body.weekNumber);
    if (!week) throw new HttpError(400, 'That week does not exist yet', 'INVALID_WEEK');
    if (body.expectedWeekStart !== undefined && Date.parse(body.expectedWeekStart) !== week.start.getTime()) throw WEEKLY_CONFLICT();
    weekEnd = week.end;

    const [existing] = await tx.select().from(schema.weeklyUpdates)
      .where(and(eq(schema.weeklyUpdates.teamId, body.teamId), eq(schema.weeklyUpdates.weekNumber, body.weekNumber)))
      .limit(1)
      .for('update');

    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== (existing?.updatedAt.toISOString() ?? null)) {
      if (existing && body.action === 'DRAFT' && (existing.status === 'DRAFT' || existing.status === 'NEEDS_REVISION')
        && existing.summary === values.summary && existing.workCompleted === values.workCompleted
        && (existing.challenges ?? '') === (values.challenges ?? '') && existing.nextSteps === values.nextSteps) return existing;
      throw WEEKLY_CONFLICT();
    }

    return existing
      ? updateExistingWeekly(tx, emit, user, team.id, body, existing, values)
      : insertFirstWeekly(tx, emit, user, team.id, body, week.weekNumber, values);
  });
  logger.info('audit', { event: `weekly-update.${isSubmit ? 'submit' : 'save'}`, user: user.id, team: body.teamId, update: update.id });
  return { ...update, isLate: weekEnd ? isLate({ end: weekEnd }, update.submittedAt) : false };
}
/** Faculty review: REVIEWED or NEEDS_REVISION. */
export async function reviewWeeklyUpdate(user: UserRow, updateId: string, body: FacultyReviewInput) {
  // Relationship first: a faculty member learns nothing (existence, status) about updates of teams they do not oversee.
  const [update] = await db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.id, updateId)).limit(1);
  if (!update || !(await isRelatedToTeam(user, update.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
  const [profile] = await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id)).limit(1);
  if (!profile) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
  await assertTeamCycleWritable(update.teamId);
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
