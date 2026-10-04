import { schema, sql } from '@service-learning/db';
import { hashPassword } from '../../src/auth';
import { FX, TEST_PASSWORD, withDb } from './fixtures';
import { mutate, type Session } from './http';

/** Extra accounts/records for Milestone E tests (test database only; see fixtures.assertTestDatabase). */
export async function createStudent(key: string) {
  return withDb(async (db) => {
    const passwordHash = await hashPassword(TEST_PASSWORD);
    const [user] = await db.insert(schema.users).values({ email: `${key}@e2e.test`, passwordHash, role: 'STUDENT' }).returning();
    const [profile] = await db.insert(schema.studentProfiles).values({
      userId: user!.id, rollNumber: `T-${key}`, name: `Student ${key}`, programme: 'BCA', department: 'CS',
    }).returning();
    return { userId: user!.id, profileId: profile!.id, email: user!.email, rollNumber: profile!.rollNumber };
  });
}

export async function createAdminUser(key: string) {
  return withDb(async (db) => {
    const passwordHash = await hashPassword(TEST_PASSWORD);
    const [user] = await db.insert(schema.users).values({ email: `${key}@e2e.test`, passwordHash, role: 'ADMIN' }).returning();
    return { userId: user!.id, email: user!.email };
  });
}

export const rows = <T>(query: ReturnType<typeof sql>) =>
  withDb(async (db) => (await db.execute(query)) as unknown as T[]);

export async function adminCreateCycle(admin: Session, name: string, extra: Record<string, unknown> = {}) {
  const res = await mutate('/api/cycles', admin, 'POST', {
    name, academicYear: '2027-2028', department: 'CS', startDate: '2027-01-01', endDate: '2027-12-31', ...extra,
  });
  if (res.status !== 200) throw new Error(`createCycle failed: ${res.status}`);
  return ((await res.json()) as { cycle: { id: string } }).cycle.id;
}

export async function adminCreatePeriod(admin: Session, cycleId: string, weekNumber: string) {
  const res = await mutate('/api/reporting-periods', admin, 'POST', {
    cycleId, weekNumber, startDate: '2027-01-01', endDate: '2027-01-07',
  });
  if (res.status !== 200) throw new Error(`createPeriod failed: ${res.status}`);
  return ((await res.json()) as { period: { id: string } }).period.id;
}

export async function adminCreateTeam(admin: Session, name: string, cycleId: string, studentRollNumbers?: string[]) {
  const res = await mutate('/api/teams', admin, 'POST', { name, cycleId, studentRollNumbers });
  if (res.status !== 200) throw new Error(`createTeam failed: ${res.status}`);
  return ((await res.json()) as { team: { id: string } }).team.id;
}

export const weeklyBody = (teamId: string, reportingPeriodId: string, action: 'DRAFT' | 'SUBMIT', summary = 's') => ({
  teamId, reportingPeriodId, summary, workCompleted: 'w', nextSteps: 'n', action,
});

export { FX };
