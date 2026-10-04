import type { Context, Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { schema, eq, and, inArray, isNull, desc, sql } from '@service-learning/db';
import { uuidParamSchema } from '@service-learning/validation';
import { db } from './db';
import { HttpError } from './errors';
import { isRelatedToTeam } from './access';
import type { UserRow } from './sessions';
import { visitsWithEvidence } from './field-work';
import { availableTransitions } from './domain/project-workflow';
import { deriveAttention, isExpectedPeriod, weeklyProgress } from './domain/monitoring';
import type { Env } from './app';

/**
 * Faculty monitoring read model (Milestone G; docs/faculty-monitoring.md, ADR 17).
 * ONE read-only endpoint that composes what faculty need about one team. Authorization is the same as everywhere:
 * role FACULTY/ADMIN, then the team relationship (assigned faculty / admin) in the database. Everything below is
 * keyed by the *verified* team id; no other identifier from the client is used. Not a write path: it creates no
 * capability that the individual routes do not already grant (faculty stay read-only for field work).
 */
type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, c: Context) => Response | undefined;
};

const RECENT_VISITS = 10;
const RECENT_ACTIVITY = 15;

export function registerMonitoringRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.get('/api/teams/:id/monitoring', authMiddleware, roleMiddleware(['FACULTY', 'ADMIN']),
    zValidator('param', uuidParamSchema, validationHook), async (c) => {
      const { id: teamId } = c.req.valid('param');
      const user = c.get('user') as UserRow;
      const [team] = await db.select().from(schema.teams).where(eq(schema.teams.id, teamId)).limit(1);
      // Same existence policy as the rest of the API: a missing team and an unassigned team look identical to faculty.
      if (!team) throw user.role === 'ADMIN' ? new HttpError(404, 'Team not found', 'NOT_FOUND') : new HttpError(403, 'Forbidden', 'FORBIDDEN');
      if (!(await isRelatedToTeam(user, team.id))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

      const now = new Date();
      const [[cycle], members, faculty, [project], periods, updates] = await Promise.all([
        db.select({ id: schema.serviceLearningCycles.id, name: schema.serviceLearningCycles.name, academicYear: schema.serviceLearningCycles.academicYear })
          .from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, team.cycleId)).limit(1),
        db.select({ id: schema.studentProfiles.id, name: schema.studentProfiles.name, rollNumber: schema.studentProfiles.rollNumber, programme: schema.studentProfiles.programme })
          .from(schema.teamMembers).innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
          .where(eq(schema.teamMembers.teamId, team.id)).orderBy(schema.studentProfiles.name),
        db.select({ id: schema.facultyProfiles.id, name: schema.facultyProfiles.name, department: schema.facultyProfiles.department })
          .from(schema.facultyAssignments).innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
          .where(eq(schema.facultyAssignments.teamId, team.id)).orderBy(schema.facultyProfiles.name),
        db.select().from(schema.projects).where(eq(schema.projects.teamId, team.id)).limit(1),
        db.select().from(schema.reportingPeriods).where(eq(schema.reportingPeriods.cycleId, team.cycleId)).orderBy(desc(schema.reportingPeriods.startDate)),
        db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.teamId, team.id)),
      ]);

      const updateIds = updates.map((u) => u.id);
      const reviews = updateIds.length === 0 ? [] : await db.select({
        id: schema.facultyReviews.id, weeklyUpdateId: schema.facultyReviews.weeklyUpdateId, remarks: schema.facultyReviews.remarks,
        reviewedAt: schema.facultyReviews.reviewedAt, reviewerName: schema.facultyProfiles.name,
      }).from(schema.facultyReviews).innerJoin(schema.facultyProfiles, eq(schema.facultyReviews.facultyId, schema.facultyProfiles.id))
        .where(inArray(schema.facultyReviews.weeklyUpdateId, updateIds)).orderBy(desc(schema.facultyReviews.reviewedAt));

      let community: typeof schema.communities.$inferSelect | null = null;
      let history: { fromStatus: string | null; toStatus: string; comment: string | null; createdAt: Date }[] = [];
      let visitCount = 0, evidenceCount = 0;
      let lastVisitAt: Date | null = null;
      let recentVisits: Awaited<ReturnType<typeof visitsWithEvidence>> = [];
      let evidenceEvents: { id: string; fileName: string; visitId: string; visitTitle: string; createdAt: Date }[] = [];
      if (project) {
        const projectId = project.id;
        const [[comm], hist, [counts], visits, evEvents] = await Promise.all([
          db.select().from(schema.communities).where(eq(schema.communities.projectId, projectId)).limit(1),
          db.select({ fromStatus: schema.projectStatusHistory.fromStatus, toStatus: schema.projectStatusHistory.toStatus, comment: schema.projectStatusHistory.comment, createdAt: schema.projectStatusHistory.createdAt })
            .from(schema.projectStatusHistory).where(eq(schema.projectStatusHistory.projectId, projectId)).orderBy(desc(schema.projectStatusHistory.createdAt)),
          db.select({
            visits: sql<number>`count(distinct ${schema.fieldVisits.id})::int`,
            evidence: sql<number>`count(${schema.evidence.id})::int`,
            last: sql<Date | null>`max(${schema.fieldVisits.visitedAt})`,
          }).from(schema.fieldVisits)
            .leftJoin(schema.evidence, and(eq(schema.evidence.visitId, schema.fieldVisits.id), isNull(schema.evidence.deletedAt)))
            .where(eq(schema.fieldVisits.projectId, projectId)),
          db.select().from(schema.fieldVisits).where(eq(schema.fieldVisits.projectId, projectId))
            .orderBy(desc(schema.fieldVisits.visitedAt), desc(schema.fieldVisits.createdAt)).limit(RECENT_VISITS),
          db.select({ id: schema.evidence.id, fileName: schema.evidence.fileName, visitId: schema.evidence.visitId, visitTitle: schema.fieldVisits.title, createdAt: schema.evidence.createdAt })
            .from(schema.evidence).innerJoin(schema.fieldVisits, eq(schema.evidence.visitId, schema.fieldVisits.id))
            .where(and(eq(schema.fieldVisits.projectId, projectId), isNull(schema.evidence.deletedAt)))
            .orderBy(desc(schema.evidence.createdAt)).limit(RECENT_ACTIVITY),
        ]);
        community = comm ?? null;
        history = hist;
        visitCount = counts?.visits ?? 0;
        evidenceCount = counts?.evidence ?? 0;
        lastVisitAt = counts?.last ? new Date(counts.last) : null;
        recentVisits = await visitsWithEvidence(visits);
        evidenceEvents = evEvents;
      }

      // ---- Weekly progress: one row per expected reporting period, newest first ----
      const updateByPeriod = new Map(updates.map((u) => [u.reportingPeriodId, u]));
      const latestReview = new Map<string, (typeof reviews)[number]>();
      for (const r of reviews) if (!latestReview.has(r.weeklyUpdateId)) latestReview.set(r.weeklyUpdateId, r); // reviews are newest-first
      const periodFacts = periods.map((p) => ({ id: p.id, weekNumber: p.weekNumber, startDate: p.startDate, endDate: p.endDate, status: p.status }));
      const weekly = periodFacts
        .filter((p) => isExpectedPeriod(p, team.createdAt, updateByPeriod.has(p.id)))
        .map((p) => {
          const u = updateByPeriod.get(p.id);
          const r = u ? latestReview.get(u.id) : undefined;
          const progress = weeklyProgress(p, u && { id: u.id, reportingPeriodId: u.reportingPeriodId, status: u.status, submittedAt: u.submittedAt }, now);
          return {
            period: p,
            progress,
            // A draft is the team's private working copy: faculty see that it exists, never its content.
            update: u ? {
              id: u.id, status: u.status, submittedAt: u.submittedAt, updatedAt: u.updatedAt,
              ...(u.status === 'DRAFT' ? {} : { summary: u.summary, workCompleted: u.workCompleted, challenges: u.challenges, nextSteps: u.nextSteps }),
            } : null,
            review: r ? { remarks: r.remarks, reviewedAt: r.reviewedAt, reviewerName: r.reviewerName } : null,
          };
        });
      const count = (k: string) => weekly.filter((w) => w.progress === k).length;
      const weeklySummary = {
        expected: weekly.length, submitted: count('SUBMITTED'), reviewed: count('REVIEWED'),
        needsRevision: count('NEEDS_REVISION'), missing: count('MISSING'), draft: count('DRAFT'), notStarted: count('NOT_STARTED'),
      };

      const attention = deriveAttention({
        now, teamCreatedAt: team.createdAt, project: project ?? null, hasCommunity: !!community,
        periods: periodFacts, updates: updates.map((u) => ({ id: u.id, reportingPeriodId: u.reportingPeriodId, status: u.status, submittedAt: u.submittedAt })),
      });

      // ---- Recent activity: derived from existing timestamps; nothing is stored for it ----
      const weekOf = new Map(periods.map((p) => [p.id, p.weekNumber]));
      const activity: { type: string; at: Date; label: string }[] = [
        ...updates.filter((u) => u.submittedAt && u.status !== 'DRAFT').map((u) => ({ type: 'WEEKLY_UPDATE_SUBMITTED', at: u.submittedAt!, label: `Weekly update submitted (${weekOf.get(u.reportingPeriodId) ?? 'unknown week'})` })),
        ...reviews.map((r) => ({ type: 'WEEKLY_UPDATE_REVIEWED', at: r.reviewedAt, label: `Weekly update reviewed by ${r.reviewerName}` })),
        ...history.map((h) => ({ type: 'PROJECT_STATUS_CHANGED', at: h.createdAt, label: h.fromStatus ? `Project moved from ${h.fromStatus} to ${h.toStatus}` : `Project created as ${h.toStatus}` })),
        ...recentVisits.map((v) => ({ type: 'FIELD_VISIT_RECORDED', at: v.createdAt, label: `Field visit recorded: ${v.title}` })),
        ...evidenceEvents.map((e) => ({ type: 'EVIDENCE_UPLOADED', at: e.createdAt, label: `Evidence uploaded to "${e.visitTitle}": ${e.fileName}` })),
      ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, RECENT_ACTIVITY);

      return c.json({
        generatedAt: now,
        team: { id: team.id, name: team.name, leaderId: team.leaderId, createdAt: team.createdAt, cycle: cycle ?? null },
        members: members.map((m) => ({ ...m, isLeader: m.id === team.leaderId })),
        faculty,
        project: project ? { id: project.id, title: project.title, description: project.description, status: project.status, feedback: project.feedback, createdAt: project.createdAt, updatedAt: project.updatedAt, history } : null,
        community,
        // Workflow actions the server will currently accept from this faculty member/admin (UI hint; the status route enforces them).
        availableTransitions: project ? availableTransitions({ role: user.role, related: true }, project.status) : [],
        weekly: { summary: weeklySummary, periods: weekly },
        fieldWork: { visitCount, evidenceCount, lastVisitAt, recentVisits },
        attention,
        recentActivity: activity,
      });
    });
}
