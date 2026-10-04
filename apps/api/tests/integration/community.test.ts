import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX, setProjectStatus, withDb } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { rows } from '../support/domain';
import { code } from '../support/field-work';

let admin: Session, faculty1: Session, studentA: Session, studentB: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, studentA, studentB] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.studentA.email), login(FX.users.studentB.email),
  ]);
});

beforeEach(async () => {
  await withDb(async (db) => {
    await db.execute(sql`DELETE FROM evidence`);
    await db.execute(sql`DELETE FROM field_visits`);
    await db.execute(sql`DELETE FROM communities`);
  });
  await setProjectStatus(FX.projectA, 'PROPOSED');
  await setProjectStatus(FX.projectB, 'PROPOSED');
});

const put = (s: Session, projectId: string, body: unknown) => mutate(`/api/projects/${projectId}/community`, s, 'PUT', body);
const community = async (projectId: string) =>
  rows<{ id: string; name: string; contact_info: string | null; location: string | null }>(sql`SELECT * FROM communities WHERE project_id = ${projectId}`);

describe('community (partner) details', () => {
  it('a team member creates then edits while the project is PROPOSED; contact/location are optional', async () => {
    const first = await put(studentA, FX.projectA, { name: '  Hope NGO ' });
    expect(first.status).toBe(200);
    expect(((await first.json()) as { community: { name: string; contactInfo: null } }).community).toMatchObject({ name: 'Hope NGO', contactInfo: null });
    expect((await put(studentA, FX.projectA, { name: 'Hope NGO', contactInfo: 'a@b.org', location: 'Ward 4' })).status).toBe(200);
    const rowsNow = await community(FX.projectA);
    expect(rowsNow).toHaveLength(1);
    expect(rowsNow[0]).toMatchObject({ contact_info: 'a@b.org', location: 'Ward 4' });
  });

  it('REJECTED projects stay editable by the team', async () => {
    await put(studentA, FX.projectA, { name: 'Old' });
    await setProjectStatus(FX.projectA, 'REJECTED');
    expect((await put(studentA, FX.projectA, { name: 'New' })).status).toBe(200);
    expect((await community(FX.projectA))[0]!.name).toBe('New');
  });

  it.each(['APPROVED', 'IN_PROGRESS'] as const)('%s: students may only supply a missing community, never change an existing one', async (status) => {
    await setProjectStatus(FX.projectA, status);
    expect((await put(studentA, FX.projectA, { name: 'Late registration' })).status).toBe(200);
    const res = await put(studentA, FX.projectA, { name: 'Swapped partner' });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('COMMUNITY_NOT_EDITABLE');
    expect((await community(FX.projectA))[0]!.name).toBe('Late registration');
  });

  it('COMPLETED is frozen for students (even to create), but an admin may correct it', async () => {
    await setProjectStatus(FX.projectA, 'COMPLETED');
    expect(await code(await put(studentA, FX.projectA, { name: 'x' }))).toBe('COMMUNITY_NOT_EDITABLE');
    expect((await put(admin, FX.projectA, { name: 'Admin set' })).status).toBe(200);
    expect((await put(admin, FX.projectA, { name: 'Admin fixed typo', location: 'L' })).status).toBe(200);
    const [c] = await community(FX.projectA);
    expect(c).toMatchObject({ name: 'Admin fixed typo', location: 'L' });
  });

  it('Student A + Project B / Team B student + Project A: refused, nothing written', async () => {
    expect((await put(studentA, FX.projectB, { name: 'Hijack' })).status).toBe(403);
    expect((await put(studentB, FX.projectA, { name: 'Hijack' })).status).toBe(403);
    expect(await community(FX.projectA)).toHaveLength(0);
    expect(await community(FX.projectB)).toHaveLength(0);
  });

  it('faculty (even assigned) cannot write; unauthenticated is 401', async () => {
    expect((await put(faculty1, FX.projectA, { name: 'x' })).status).toBe(403);
    expect((await call(`/api/projects/${FX.projectA}/community`, { method: 'PUT', body: { name: 'x' } })).status).toBe(401);
  });

  it('a missing project is indistinguishable from an unrelated one for students; admins get 404; bad ids are 400', async () => {
    const missing = '00000000-0000-4000-8000-0000000fffff';
    expect((await put(studentA, missing, { name: 'x' })).status).toBe(403);
    expect((await put(admin, missing, { name: 'x' })).status).toBe(404);
    expect((await put(studentA, 'not-a-uuid', { name: 'x' })).status).toBe(400);
  });

  it('rejects malformed bodies and any client-supplied relationship fields (no Community B / Project B smuggling)', async () => {
    for (const body of [
      {}, { name: '' }, { name: '   ' }, { name: 'x'.repeat(256) }, { name: 'ok', contactInfo: 'x'.repeat(2001) }, { name: 'ok', location: 'x'.repeat(501) },
      { name: 'ok', projectId: FX.projectB }, { name: 'ok', id: FX.projectB }, { name: 'ok', teamId: FX.teamB }, { name: 5 },
    ]) {
      const res = await put(studentA, FX.projectA, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await code(res)).toBe('VALIDATION_FAILED');
    }
    expect(await community(FX.projectA)).toHaveLength(0);
  });

  it('concurrent first registrations on an APPROVED project: exactly one wins, one row exists', async () => {
    await setProjectStatus(FX.projectA, 'APPROVED');
    const results = await Promise.all([1, 2, 3, 4].map((n) => put(studentA, FX.projectA, { name: `Racer ${n}` })));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(3);
    for (const r of results.filter((r) => r.status === 409)) expect(['COMMUNITY_CONFLICT', 'COMMUNITY_NOT_EDITABLE']).toContain(await code(r));
    expect(await community(FX.projectA)).toHaveLength(1);
  });

  it('is exposed (read-only for faculty) with UI capability flags on the team detail', async () => {
    await put(studentA, FX.projectA, { name: 'Visible NGO' });
    const asStudent = (await (await call(`/api/teams/${FX.teamA}`, { session: studentA })).json()) as { community: { name: string }; fieldWork: { canEditCommunity: boolean; canRecordVisits: boolean } };
    expect(asStudent.community.name).toBe('Visible NGO');
    expect(asStudent.fieldWork).toEqual({ canEditCommunity: true, canRecordVisits: false });
    const asFaculty = (await (await call(`/api/teams/${FX.teamA}`, { session: faculty1 })).json()) as { community: { name: string }; fieldWork: { canEditCommunity: boolean } };
    expect(asFaculty.community.name).toBe('Visible NGO');
    expect(asFaculty.fieldWork.canEditCommunity).toBe(false);
    expect((await call(`/api/teams/${FX.teamA}`, { session: studentB })).status).toBe(403);
  });

  it('there is no delete endpoint: records are preserved', async () => {
    await put(studentA, FX.projectA, { name: 'Keep me' });
    expect((await mutate(`/api/projects/${FX.projectA}/community`, admin, 'DELETE')).status).toBe(404);
    expect(await community(FX.projectA)).toHaveLength(1);
  });
});
