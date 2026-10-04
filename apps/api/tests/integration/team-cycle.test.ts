import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { login, mutate, type Session } from '../support/http';
import { adminCreateCycle, adminCreateTeam, rows, weeklyBody } from '../support/domain';

let admin: Session;
let cycle2: string;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
  cycle2 = await adminCreateCycle(admin, 'Cycle 2');
});

const patch = (teamId: string, name: string, cycleId: string) => mutate(`/api/teams/${teamId}`, admin, 'PATCH', { name, cycleId });
const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const teamCycle = async (id: string) => (await rows<{ cycle_id: string }>(sql`SELECT cycle_id FROM teams WHERE id = ${id}`))[0]!.cycle_id;

describe('PATCH /api/teams/:id cycle changes', () => {
  it('allows a rename that keeps the cycle even when the team has history', async () => {
    expect((await patch(FX.teamA, 'Team A renamed', FX.cycle)).status).toBe(200);
  });

  it('rejects moving a team that has a project (409 TEAM_CYCLE_LOCKED) and preserves its records', async () => {
    const res = await patch(FX.teamA, 'Team A', cycle2);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('TEAM_CYCLE_LOCKED');
    expect(await teamCycle(FX.teamA)).toBe(FX.cycle);
    const counts = await rows<{ p: number; w: number; m: number; f: number }>(sql`SELECT
      (SELECT count(*)::int FROM projects WHERE team_id = ${FX.teamA}) p,
      (SELECT count(*)::int FROM weekly_updates WHERE team_id = ${FX.teamA}) w,
      (SELECT count(*)::int FROM team_members WHERE team_id = ${FX.teamA}) m,
      (SELECT count(*)::int FROM faculty_assignments WHERE team_id = ${FX.teamA}) f`);
    expect(counts[0]).toEqual({ p: 1, w: 1, m: 1, f: 1 });
  });

  it('rejects moving a team that only has weekly updates', async () => {
    const t = await adminCreateTeam(admin, 'Updates only', FX.cycle);
    await rows(sql`INSERT INTO weekly_updates (team_id, reporting_period_id, summary, work_completed, next_steps)
      VALUES (${t}, ${FX.period}, 's', 'w', 'n')`);
    const res = await patch(t, 'Updates only', cycle2);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('TEAM_CYCLE_LOCKED');
    expect(await teamCycle(t)).toBe(FX.cycle);
  });

  it('allows moving a team with no academic records (members and faculty are not cycle-bound)', async () => {
    const t = await adminCreateTeam(admin, 'Fresh', FX.cycle);
    const res = await patch(t, 'Fresh', cycle2);
    expect(res.status).toBe(200);
    expect(await teamCycle(t)).toBe(cycle2);
  });

  it('rejects a cycle that does not exist', async () => {
    const t = await adminCreateTeam(admin, 'Ghost cycle', FX.cycle);
    expect((await patch(t, 'Ghost cycle', '00000000-0000-4000-8000-0000000fffff')).status).toBe(400);
  });

  it('a concurrent weekly-update save and cycle change cannot both win', async () => {
    const t = await adminCreateTeam(admin, 'Racer', FX.cycle, ['T-STU-SPARE']);
    const spare = await login(FX.users.spare.email);
    // Either the move commits first (the save then targets a period of the wrong cycle -> 400) or the save
    // commits first (the team now has history -> move 409). Never both, never an orphaned cross-cycle update.
    const [move, save] = await Promise.all([
      patch(t, 'Racer', cycle2),
      mutate('/api/weekly-updates', spare, 'POST', weeklyBody(t, FX.period, 'DRAFT')),
    ]);
    const saved = (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM weekly_updates WHERE team_id = ${t}`))[0]!.n;
    if ((await teamCycle(t)) === cycle2) {
      expect([move.status, save.status, saved]).toEqual([200, 400, 0]);
    } else {
      expect([move.status, save.status, saved]).toEqual([409, 200, 1]);
    }
  });
});
