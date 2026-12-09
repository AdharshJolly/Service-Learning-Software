import { createDb, schema, sql } from '@service-learning/db';
import { hashPassword } from '../../src/auth';

/** Deterministic, test-only fixtures shared by API integration tests and Playwright E2E. */
export const TEST_PASSWORD = 'Test-Password-1!';

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

export const FX = {
  password: TEST_PASSWORD,
  users: {
    admin: { id: id(1), email: 'admin@e2e.test' },
    faculty1: { id: id(2), email: 'faculty1@e2e.test' },
    faculty2: { id: id(3), email: 'faculty2@e2e.test' },
    studentA: { id: id(4), email: 'student-a@e2e.test' },
    studentB: { id: id(5), email: 'student-b@e2e.test' },
    inactive: { id: id(6), email: 'inactive@e2e.test' },
    spare: { id: id(7), email: 'spare@e2e.test' }, // mutated by session/account-state tests
  },
  cycle: id(100),
  teamA: id(101),
  teamB: id(102),
  projectA: id(111),
  projectB: id(112),
  updateA: id(131),
  updateB: id(132),
} as const;

/** Safety net: this truncates every table, so it only ever runs against a *_test database. */
export function assertTestDatabase(url: string): void {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) {
    throw new Error(`Refusing to touch database "${name}": test database names must end with "_test".`);
  }
}

export async function resetAndSeed(databaseUrl: string): Promise<void> {
  assertTestDatabase(databaseUrl);
  const { db, close } = createDb(databaseUrl, { max: 1 });
  try {
    await db.execute(sql`TRUNCATE TABLE team_change_requests, faculty_class_assignments, class_groups, audit_events, account_tokens, app_settings, admin_profiles, sessions, notifications, domain_events, report_jobs, report_artifacts, reports, evidence, field_visits, project_status_history, faculty_reviews, weekly_updates, communities, projects, faculty_assignments, team_members, teams, service_learning_cycles, faculty_profiles, student_profiles, users CASCADE`);
    const passwordHash = await hashPassword(TEST_PASSWORD);

    await db.insert(schema.users).values([
      { id: FX.users.admin.id, email: FX.users.admin.email, passwordHash, role: 'ADMIN' },
      { id: FX.users.faculty1.id, email: FX.users.faculty1.email, passwordHash, role: 'FACULTY' },
      { id: FX.users.faculty2.id, email: FX.users.faculty2.email, passwordHash, role: 'FACULTY' },
      { id: FX.users.studentA.id, email: FX.users.studentA.email, passwordHash, role: 'STUDENT' },
      { id: FX.users.studentB.id, email: FX.users.studentB.email, passwordHash, role: 'STUDENT' },
      { id: FX.users.inactive.id, email: FX.users.inactive.email, passwordHash, role: 'STUDENT', status: 'INACTIVE' },
      { id: FX.users.spare.id, email: FX.users.spare.email, passwordHash, role: 'STUDENT' },
    ]);

    const [f1, f2] = await db.insert(schema.facultyProfiles).values([
      { userId: FX.users.faculty1.id, employeeId: 'T-FAC-1', name: 'Faculty One', department: 'CS' },
      { userId: FX.users.faculty2.id, employeeId: 'T-FAC-2', name: 'Faculty Two', department: 'CS' },
    ]).returning();
    const [sA, sB] = await db.insert(schema.studentProfiles).values([
      { userId: FX.users.studentA.id, rollNumber: 'T-STU-A', name: 'Student A', programme: 'BCA', department: 'CS' },
      { userId: FX.users.studentB.id, rollNumber: 'T-STU-B', name: 'Student B', programme: 'BCA', department: 'CS' },
    ]).returning();
    if (!f1 || !f2 || !sA || !sB) throw new Error('fixture profiles missing');
    await db.insert(schema.studentProfiles).values({
      userId: FX.users.spare.id, rollNumber: 'T-STU-SPARE', name: 'Spare', programme: 'BCA', department: 'CS',
    });

    await db.insert(schema.serviceLearningCycles).values({
      id: FX.cycle, name: 'Test Cycle', academicYear: '2026-2027', department: 'CS',
      startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31'), status: 'ACTIVE',
    });
    await db.insert(schema.teams).values([
      { id: FX.teamA, cycleId: FX.cycle, name: 'Team A' },
      { id: FX.teamB, cycleId: FX.cycle, name: 'Team B' },
    ]);
    await db.insert(schema.teamMembers).values([
      { teamId: FX.teamA, studentId: sA.id },
      { teamId: FX.teamB, studentId: sB.id },
    ]);
    await db.insert(schema.facultyAssignments).values([
      { teamId: FX.teamA, facultyId: f1.id },
      { teamId: FX.teamB, facultyId: f2.id },
    ]);
    await db.insert(schema.projects).values([
      { id: FX.projectA, teamId: FX.teamA, title: 'Project A', description: 'Approved project A', status: 'APPROVED' },
      { id: FX.projectB, teamId: FX.teamB, title: 'Project B', description: 'Approved project B', status: 'APPROVED' },
    ]);
    await db.insert(schema.weeklyUpdates).values([
      { id: FX.updateA, teamId: FX.teamA, weekNumber: 1, submittedById: sA.id, summary: 'A summary', workCompleted: 'A work', nextSteps: 'A next', status: 'SUBMITTED', submittedAt: new Date() },
      { id: FX.updateB, teamId: FX.teamB, weekNumber: 1, submittedById: sB.id, summary: 'B summary', workCompleted: 'B work', nextSteps: 'B next', status: 'SUBMITTED', submittedAt: new Date() },
    ]);
  } finally {
    await close();
  }
}

/** Targeted state helpers for workflow tests (test database only; keeps sessions intact). */
export async function withDb<T>(fn: (db: ReturnType<typeof createDb>['db']) => Promise<T>): Promise<T> {
  const url = process.env.TEST_DATABASE_URL!;
  assertTestDatabase(url);
  const { db, close } = createDb(url, { max: 1 });
  try {
    return await fn(db);
  } catch (e) {
    // drizzle >= 0.44 wraps driver errors (DrizzleQueryError); tests assert on the Postgres error itself (code, constraint_name).
    const cause = (e as { cause?: unknown } | null)?.cause;
    throw cause && typeof (cause as { code?: unknown }).code === 'string' ? cause : e;
  } finally { await close(); }
}

export const setProjectStatus = (projectId: string, status: 'PROPOSED' | 'APPROVED' | 'IN_PROGRESS' | 'COMPLETED' | 'REJECTED') =>
  withDb(async (db) => {
    await db.execute(sql`DELETE FROM project_status_history WHERE project_id = ${projectId}`);
    await db.execute(sql`UPDATE projects SET status = ${status}, feedback = NULL, title = CASE WHEN id = ${FX.projectA} THEN 'Project A' ELSE 'Project B' END WHERE id = ${projectId}`);
  });

/** Puts a project in progress with its first week started `daysAgo` days back (and optionally already completed). */
export const startProject = (projectId: string, daysAgo = 20, completedDaysAgo?: number) =>
  withDb(async (db) => {
    await db.execute(sql`DELETE FROM project_status_history WHERE project_id = ${projectId}`);
    const done = completedDaysAgo === undefined;
    await db.execute(sql`UPDATE projects SET status = ${done ? 'IN_PROGRESS' : 'COMPLETED'}, feedback = NULL,
      title = CASE WHEN id = ${FX.projectA} THEN 'Project A' ELSE 'Project B' END,
      started_at = now() - make_interval(days => ${daysAgo}),
      completed_at = ${done ? null : sql`now() - make_interval(days => ${completedDaysAgo})`}
      WHERE id = ${projectId}`);
  });

export const getProject = (projectId: string) =>
  withDb(async (db) => {
    const rows = await db.execute(sql`SELECT * FROM projects WHERE id = ${projectId}`);
    return rows[0] as { status: string; title: string; description: string; feedback: string | null; updated_at: Date; created_at: Date };
  });

export const getHistory = (projectId: string) =>
  withDb(async (db) => (await db.execute(sql`SELECT from_status, to_status, actor_user_id, comment FROM project_status_history WHERE project_id = ${projectId} ORDER BY created_at, id`)) as unknown as
    { from_status: string | null; to_status: string; actor_user_id: string; comment: string | null }[]);

export const removeProject = (projectId: string) =>
  withDb(async (db) => {
    await db.execute(sql`DELETE FROM project_status_history WHERE project_id = ${projectId}`);
    await db.execute(sql`DELETE FROM projects WHERE id = ${projectId}`);
  });
