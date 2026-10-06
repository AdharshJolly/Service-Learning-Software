import type { Hono, MiddlewareHandler } from 'hono';
import { rateLimitByUser } from './rate-limit/middleware';
import { loadOverviewFacts, loadScopedTeams } from './queries/faculty-overview';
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

    const teams = await loadScopedTeams(user);

    if (teams.length === 0) {
      return c.json({ generatedAt: now, summary: summarizeOverview([]), teams: [], attention: [] });
    }
    const teamIds = teams.map((t) => t.id);
    const cycleIds = [...new Set(teams.map((t) => t.cycleId))];

    const { projects, communities, periods, updates, visits } = await loadOverviewFacts(teamIds, cycleIds);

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
