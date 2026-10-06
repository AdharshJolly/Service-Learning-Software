import type { Hono, MiddlewareHandler } from 'hono';
import { rateLimitByUser } from './rate-limit/middleware';
import { schema, eq, inArray, sql } from '@service-learning/db';
import { db } from './db';
import type { UserRow } from './sessions';
import { byAttention, summarizeOverview, summarizeTeam } from './domain/faculty-overview';
import type { Env } from './shared/env';

/**
 * Faculty-wide overview (Milestone H; docs/faculty-overview.md, ADR 18). ONE read-only endpoint; the dashboard never
 * calls the per-team monitoring endpoint in a loop. Scope comes only from the session: FACULTY get the teams they are
 * assigned to (resolved through their own faculty profile), ADMIN gets every team (same as GET /api/teams); STUDENT is
 * rejected by the role middleware before anything is read. There is no query/body input, so there is no client-supplied
 * id that could widen the scope. Attention rules are NOT here: they live in domain/monitoring and are reused as-is.
 *
 * Query shape: 1 scope query, then 5 independent queries run concurrently, each keyed by the scoped team ids
 * (projects, communities, reporting periods of those teams' cycles, weekly updates WITHOUT their text, last-visit
 * aggregate). Everything else is in-memory aggregation; the number of queries does not grow with the number of teams.
 */
type Deps = { authMiddleware: MiddlewareHandler<Env>; roleMiddleware: (roles: string[]) => MiddlewareHandler<Env> };

export function registerFacultyOverviewRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware }: Deps) {
  app.get('/api/faculty/overview', authMiddleware, roleMiddleware(['FACULTY', 'ADMIN']), rateLimitByUser('expensiveRead'), async (c) => {
    const user = c.get('user') as UserRow;
    const now = new Date();

    const base = db.select({ id: schema.teams.id, name: schema.teams.name, createdAt: schema.teams.createdAt, cycleId: schema.teams.cycleId, cycleName: schema.serviceLearningCycles.name })
      .from(schema.teams).innerJoin(schema.serviceLearningCycles, eq(schema.teams.cycleId, schema.serviceLearningCycles.id));
    const teams = user.role === 'ADMIN'
      ? await base
      : await base
        .innerJoin(schema.facultyAssignments, eq(schema.facultyAssignments.teamId, schema.teams.id))
        .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
        .where(eq(schema.facultyProfiles.userId, user.id));

    if (teams.length === 0) {
      return c.json({ generatedAt: now, summary: summarizeOverview([]), teams: [], attention: [] });
    }
    const teamIds = teams.map((t) => t.id);
    const cycleIds = [...new Set(teams.map((t) => t.cycleId))];

    const [projects, communities, periods, updates, visits] = await Promise.all([
      db.select({ id: schema.projects.id, teamId: schema.projects.teamId, title: schema.projects.title, status: schema.projects.status, updatedAt: schema.projects.updatedAt })
        .from(schema.projects).where(inArray(schema.projects.teamId, teamIds)),
      db.select({ teamId: schema.projects.teamId }).from(schema.communities)
        .innerJoin(schema.projects, eq(schema.communities.projectId, schema.projects.id)).where(inArray(schema.projects.teamId, teamIds)),
      db.select().from(schema.reportingPeriods).where(inArray(schema.reportingPeriods.cycleId, cycleIds)),
      // Deliberately no summary/workCompleted/challenges/nextSteps: the overview never needs weekly update text.
      db.select({ id: schema.weeklyUpdates.id, teamId: schema.weeklyUpdates.teamId, reportingPeriodId: schema.weeklyUpdates.reportingPeriodId, status: schema.weeklyUpdates.status, submittedAt: schema.weeklyUpdates.submittedAt, updatedAt: schema.weeklyUpdates.updatedAt })
        .from(schema.weeklyUpdates).where(inArray(schema.weeklyUpdates.teamId, teamIds)),
      db.select({ teamId: schema.projects.teamId, last: sql<Date | null>`max(${schema.fieldVisits.createdAt})` })
        .from(schema.fieldVisits).innerJoin(schema.projects, eq(schema.fieldVisits.projectId, schema.projects.id))
        .where(inArray(schema.projects.teamId, teamIds)).groupBy(schema.projects.teamId),
    ]);

    const projectByTeam = new Map(projects.map((p) => [p.teamId, p]));
    const communityTeams = new Set(communities.map((x) => x.teamId));
    const lastVisit = new Map(visits.map((v) => [v.teamId, v.last ? new Date(v.last) : null]));
    const periodsByCycle = new Map<string, typeof periods>();
    for (const p of periods) periodsByCycle.set(p.cycleId, [...(periodsByCycle.get(p.cycleId) ?? []), p]);
    const updatesByTeam = new Map<string, typeof updates>();
    for (const u of updates) updatesByTeam.set(u.teamId, [...(updatesByTeam.get(u.teamId) ?? []), u]);

    const overviews = teams.map((t) => {
      const project = projectByTeam.get(t.id) ?? null;
      const teamUpdates = updatesByTeam.get(t.id) ?? [];
      const times = [
        project?.updatedAt, lastVisit.get(t.id),
        ...teamUpdates.filter((u) => u.status !== 'DRAFT').map((u) => u.updatedAt), // a draft's timestamp is private to the team
      ].filter((d): d is Date => !!d).map((d) => d.getTime());
      return summarizeTeam({
        now, teamCreatedAt: t.createdAt, teamId: t.id, name: t.name, cycle: { id: t.cycleId, name: t.cycleName },
        project: project ? { id: project.id, title: project.title, status: project.status } : null,
        hasCommunity: communityTeams.has(t.id),
        periods: (periodsByCycle.get(t.cycleId) ?? []).map((p) => ({ id: p.id, weekNumber: p.weekNumber, startDate: p.startDate, endDate: p.endDate, status: p.status })),
        updates: teamUpdates.map((u) => ({ id: u.id, reportingPeriodId: u.reportingPeriodId, status: u.status, submittedAt: u.submittedAt })),
        lastActivityAt: times.length ? new Date(Math.max(...times)) : null,
      });
    }).sort(byAttention);

    return c.json({
      generatedAt: now,
      summary: summarizeOverview(overviews),
      teams: overviews,
      // Flat action list for the "needs attention" section; each item carries its team so the UI can link to the drill-down.
      attention: overviews.flatMap((t) => t.attention.map((item) => ({ ...item, teamId: t.teamId, teamName: t.name, projectTitle: t.project?.title ?? null }))),
    });
  });
}
