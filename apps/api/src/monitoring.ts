import type { Hono, MiddlewareHandler } from 'hono';
import { rateLimitByUser } from './rate-limit/middleware';
import { zValidator } from '@hono/zod-validator';
import { uuidParamSchema } from '@service-learning/validation';
import { HttpError } from './errors';
import { isRelatedToTeam } from './access';
import type { UserRow } from './sessions';
import { RECENT_ACTIVITY, findTeam, loadProjectFacts, loadReviews, loadTeamFacts } from './queries/team-monitoring';
import { availableTransitions } from './domain/project-workflow';
import { deriveAttention, summarizeWeekly, weeklyRows } from './domain/monitoring';
import { weeksFor } from './domain/weeks';
import type { Env } from './shared/env';
import type { ValidationHook } from './shared/validation-hook';

/** Sentence-case label for a project status enum in activity text, e.g. IN_PROGRESS -> "In progress". */
const projectStatusLabel = (s: string): string => {
  const words = s.toLowerCase().replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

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
  validationHook: ValidationHook;
};

export function registerMonitoringRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.get('/api/teams/:id/monitoring', authMiddleware, roleMiddleware(['FACULTY', 'ADMIN']), rateLimitByUser('expensiveRead'),
    zValidator('param', uuidParamSchema, validationHook), async (c) => {
      const { id: teamId } = c.req.valid('param');
      const user = c.get('user') as UserRow;
      const team = await findTeam(teamId);
      // Same existence policy as the rest of the API: a missing team and an unassigned team look identical to faculty.
      if (!team) throw user.role === 'ADMIN' ? new HttpError(404, 'Team not found', 'NOT_FOUND') : new HttpError(403, 'Forbidden', 'FORBIDDEN');
      if (!(await isRelatedToTeam(user, team.id))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

      const now = new Date();
      const { cycle, members, faculty, project, updates } = await loadTeamFacts(team);
      const reviews = await loadReviews(updates.map((u) => u.id));
      const { community, history, visitCount, evidenceCount, lastVisitAt, recentVisits, evidenceEvents } = project
        ? await loadProjectFacts(project.id)
        : { community: null, history: [], visitCount: 0, evidenceCount: 0, lastVisitAt: null, recentVisits: [], evidenceEvents: [] };

      // ---- Weekly progress: one row per week since the project started, newest first ----
      const weekList = weeksFor(project?.startedAt ?? null, project?.completedAt ?? null, now);
      const updateByWeek = new Map(updates.map((u) => [u.weekNumber, u]));
      const latestReview = new Map<string, (typeof reviews)[number]>();
      for (const r of reviews) if (!latestReview.has(r.weeklyUpdateId)) latestReview.set(r.weeklyUpdateId, r); // reviews are newest-first
      const updateFacts = updates.map((u) => ({ id: u.id, weekNumber: u.weekNumber, status: u.status, submittedAt: u.submittedAt }));
      const rows = weeklyRows(weekList, updateFacts, now).reverse();
      const weekly = rows.map(({ week, progress, late }) => {
        const u = updateByWeek.get(week.weekNumber);
        const r = u ? latestReview.get(u.id) : undefined;
        return {
          week: { weekNumber: week.weekNumber, start: week.start, end: week.end },
          progress,
          late,
          // A draft is the team's private working copy: faculty see that it exists, never its content.
          update: u ? {
            id: u.id, status: u.status, submittedAt: u.submittedAt, updatedAt: u.updatedAt,
            ...(u.status === 'DRAFT' ? {} : { summary: u.summary, workCompleted: u.workCompleted, challenges: u.challenges, nextSteps: u.nextSteps }),
          } : null,
          review: r ? { remarks: r.remarks, reviewedAt: r.reviewedAt, reviewerName: r.reviewerName } : null,
        };
      });
      const weeklySummary = summarizeWeekly(rows);

      const attention = deriveAttention({
        now, project: project ?? null, hasCommunity: !!community,
        weeks: weekList, updates: updateFacts,
      });

      // ---- Recent activity: derived from existing timestamps; nothing is stored for it ----
      const activity: { type: string; at: Date; label: string }[] = [
        ...updates.filter((u) => u.submittedAt && u.status !== 'DRAFT').map((u) => ({ type: 'WEEKLY_UPDATE_SUBMITTED', at: u.submittedAt!, label: `Weekly update submitted (Week ${u.weekNumber})` })),
        ...reviews.map((r) => ({ type: 'WEEKLY_UPDATE_REVIEWED', at: r.reviewedAt, label: `Weekly update reviewed by ${r.reviewerName}` })),
        ...history.map((h) => ({ type: 'PROJECT_STATUS_CHANGED', at: h.createdAt, label: h.fromStatus ? `Project moved from ${projectStatusLabel(h.fromStatus)} to ${projectStatusLabel(h.toStatus)}` : `Project created as ${projectStatusLabel(h.toStatus)}` })),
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
        weekly: { summary: weeklySummary, weeks: weekly },
        fieldWork: { visitCount, evidenceCount, lastVisitAt, recentVisits },
        attention,
        recentActivity: activity,
      });
    });
}
