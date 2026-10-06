import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { schema, eq, and, inArray, desc } from '@service-learning/db';
import { weeklyUpdateSchema, facultyReviewSchema } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { requireTeamAccess, isRelatedToTeam, isTeamMember } from '../../access';
import type { UserRow } from '../../sessions';
import { transactionWithEvents, periodWeekNumber } from '../../notifications/recorder';
import { logger } from '../../observability/logger';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

export function registerWeeklyUpdateRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.get('/api/teams/:id/weekly-updates', authMiddleware, async (c) => {
    const teamId = c.req.param('id');
    const user = c.get('user') as UserRow;
    await requireTeamAccess(user, teamId);
    const updates = await db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.teamId, teamId));
    const updateIds = updates.map(u => u.id);
    let reviews: (typeof schema.facultyReviews.$inferSelect)[] = [];
    if (updateIds.length > 0) {
      reviews = await db.select().from(schema.facultyReviews).where(inArray(schema.facultyReviews.weeklyUpdateId, updateIds));
    }
    return c.json({ updates, reviews });
  });
  app.post('/api/weekly-updates', authMiddleware, roleMiddleware(['STUDENT']), zValidator('json', weeklyUpdateSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;
    const [profile] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id)).limit(1);
    if (!profile) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
    if (!(await isTeamMember(user.id, body.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

    const targetStatus = body.action === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT';
    const submittedAt = body.action === 'SUBMIT' ? new Date() : null;

    // One transaction. Locks: team (share) pins its cycle against a concurrent cycle change, the period
    // (share) pins it OPEN, and the existing update row (update) serializes writers so a stale request
    // re-reads the committed state instead of overwriting it.
    const update = await transactionWithEvents(async (tx, emit) => {
      const [team] = await tx.select().from(schema.teams).where(eq(schema.teams.id, body.teamId)).for('share');
      if (!team) throw new HttpError(404, 'Team not found', 'NOT_FOUND');

      // The server derives the relationship: the period must belong to the team's own cycle.
      const [period] = await tx.select().from(schema.reportingPeriods).where(eq(schema.reportingPeriods.id, body.reportingPeriodId)).for('share');
      if (!period || period.cycleId !== team.cycleId) throw new HttpError(400, 'Invalid reporting period', 'INVALID_REPORTING_PERIOD');
      if (period.status !== 'OPEN') throw new HttpError(409, 'Reporting period is not open', 'REPORTING_PERIOD_NOT_OPEN');

      const [existing] = await tx.select().from(schema.weeklyUpdates)
        .where(and(eq(schema.weeklyUpdates.teamId, body.teamId), eq(schema.weeklyUpdates.reportingPeriodId, body.reportingPeriodId)))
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
          .set({ ...values, updatedAt: new Date() })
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
            payload: { weeklyUpdateId: row.id, weekNumber: period.weekNumber },
          });
        }
        return row;
      }

      // First save for this team/period: if a concurrent request created it first, this one is stale.
      const [row] = await tx.insert(schema.weeklyUpdates)
        .values({ teamId: body.teamId, reportingPeriodId: body.reportingPeriodId, ...values })
        .onConflictDoNothing({ target: [schema.weeklyUpdates.teamId, schema.weeklyUpdates.reportingPeriodId] })
        .returning();
      if (!row) throw new HttpError(409, 'Weekly update changed; reload and try again', 'WEEKLY_UPDATE_CONFLICT');
      if (body.action === 'SUBMIT') {
        await emit({
          type: 'WEEKLY_UPDATE_SUBMITTED', actorUserId: user.id, teamId: team.id, entityType: 'weekly_update', entityId: row.id,
          occurrenceKey: row.id, payload: { weeklyUpdateId: row.id, weekNumber: period.weekNumber },
        });
      }
      return row;
    });
    logger.info('audit', { event: `weekly-update.${body.action === 'SUBMIT' ? 'submit' : 'save'}`, user: user.id, team: body.teamId, update: update.id });
    return c.json({ update });
  });
  app.post('/api/weekly-updates/:id/review', authMiddleware, roleMiddleware(['FACULTY']), zValidator('json', facultyReviewSchema, validationHook), async (c) => {
    const updateId = c.req.param('id');
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;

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
        payload: { weeklyUpdateId: updateId, weekNumber: await periodWeekNumber(tx, update.reportingPeriodId) },
      });
      return created;
    });
    logger.info('audit', { event: 'weekly-update.review', user: user.id, update: updateId, status: body.status });
    return c.json({ review });
  });
}
