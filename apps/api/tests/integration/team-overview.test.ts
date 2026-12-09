import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { rows } from '../support/domain';
import { login, call, mutate, type Session } from '../support/http';

let admin: Session;
let faculty: Session;
type Overview = {
  total: number; page: number;
  settings: { minTeamSize: number; maxTeamSize: number };
  teams: { id: string; name: string; cycleId: string; members: { registerNumber: string; className: string | null }[]; faculty: unknown[]; fill: { size: number; max: number }; pendingRequest: boolean }[];
};
const get = async (qs = '', s = admin) => {
  const res = await call(`/api/admin/teams${qs}`, { session: s });
  return { status: res.status, body: (await res.json()) as Overview };
};

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
  faculty = await login(FX.users.faculty1.email);
});
afterAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
});

describe('GET /api/admin/teams', () => {
  it('lists teams with members, faculty and size against the limits', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.total).toBeGreaterThanOrEqual(2);
    const a = body.teams.find((t) => t.id === FX.teamA)!;
    expect(a.members).toHaveLength(a.fill.size);
    expect(a.members[0]!.registerNumber).toBeTruthy();
    expect(a.faculty.length).toBeGreaterThan(0);
    expect(body.settings.maxTeamSize).toBe(a.fill.max);
    expect(a.pendingRequest).toBe(false);
  });

  it('filters by cycle and searches by team name or register number', async () => {
    const byCycle = await get(`?cycleId=${FX.cycle}`);
    expect(byCycle.body.teams.every((t) => t.cycleId === FX.cycle)).toBe(true);
    const none = await get('?cycleId=00000000-0000-4000-8000-000000000999');
    expect(none.body.total).toBe(0);
    const byName = await get('?q=Team A');
    expect(byName.body.teams.map((t) => t.id)).toContain(FX.teamA);
    const byReg = await get('?q=T-STU-A');
    expect(byReg.body.teams.map((t) => t.id)).toContain(FX.teamA);
    expect((await get('?q=%25')).body.total).toBe(0); // wildcard is escaped
    expect((await get('?q=_')).body.total).toBe(0);
    expect((await get('?q=%5C')).body.total).toBe(0); // backslash is escaped too
  });

  it('paginates and validates the query', async () => {
    const p = await get('?pageSize=1&page=2');
    expect(p.body.teams).toHaveLength(1);
    expect(p.body.page).toBe(2);
    expect((await get('?page=0')).status).toBe(400);
  });

  it('is admin-only', async () => {
    expect((await get('', faculty)).status).toBe(403);
  });
});

describe('PATCH /api/teams/:id leaderId', () => {
  it('sets a member as leader, rejects a non-member and clears with null', async () => {
    const detail = (await (await call(`/api/teams/${FX.teamA}`, { session: admin })).json()) as { team: { name: string; cycleId: string }; members: { id: string }[] };
    const base = { name: detail.team.name, cycleId: detail.team.cycleId };
    const ok = await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { ...base, leaderId: detail.members[0]!.id });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { team: { leaderId: string } }).team.leaderId).toBe(detail.members[0]!.id);
    const bad = await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { ...base, leaderId: '00000000-0000-4000-8000-000000000999' });
    expect(bad.status).toBe(400);
    const cleared = await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { ...base, leaderId: null });
    expect(((await cleared.json()) as { team: { leaderId: string | null } }).team.leaderId).toBeNull();
  });

  it('writes one audit row per real leader change, none for a no-op', async () => {
    const detail = (await (await call(`/api/teams/${FX.teamA}`, { session: admin })).json()) as { team: { name: string; cycleId: string }; members: { id: string }[] };
    const base = { name: detail.team.name, cycleId: detail.team.cycleId };
    const leader = detail.members[0]!.id;
    const audits = () => rows<{ actor_user_id: string; from_id: string | null; to_id: string | null }>(
      sql`SELECT actor_user_id, metadata->>'fromLeaderId' AS from_id, metadata->>'toLeaderId' AS to_id
          FROM audit_events WHERE action = 'TEAM_LEADER_CHANGED' AND team_id = ${FX.teamA} ORDER BY created_at`);
    const before = (await audits()).length;
    const statuses = [
      (await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { ...base, leaderId: leader })).status,
      (await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { ...base, leaderId: leader })).status, // unchanged
      (await mutate(`/api/teams/${FX.teamA}`, admin, 'PATCH', { ...base, leaderId: null })).status,
    ];
    expect(statuses).toEqual([200, 200, 200]);
    const after = (await audits()).slice(before);
    expect(after).toHaveLength(2);
    expect(after[0]!.actor_user_id).toBe(FX.users.admin.id);
    expect(after[0]!.to_id).toBe(leader);
    expect(after[1]).toMatchObject({ from_id: leader, to_id: null });
    // metadata must be a JSON object, not a double-encoded JSON string
    const kinds = await rows<{ k: string }>(sql`SELECT DISTINCT jsonb_typeof(metadata) k FROM audit_events`);
    expect(kinds.map((r) => r.k)).toEqual(['object']);
  });
});
