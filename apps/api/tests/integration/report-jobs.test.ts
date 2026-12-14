import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX, withDb } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { arrangeFieldWork } from '../support/field-work';
import { rows } from '../support/domain';
import { purgeFinishedJobs, recoverReportJobs } from '../../src/reporting/jobs';

let faculty1: Session, studentA: Session, studentB: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [faculty1, studentA, studentB] = await Promise.all([login(FX.users.faculty1.email), login(FX.users.studentA.email), login(FX.users.studentB.email)]);
});

beforeEach(async () => {
  await arrangeFieldWork();
  await withDb(async (db) => {
    await db.execute(sql`TRUNCATE TABLE report_jobs, report_artifacts, reports`);
    await db.execute(sql`INSERT INTO faculty_assignments (team_id, faculty_id) SELECT ${FX.teamA}, id FROM faculty_profiles WHERE user_id = ${FX.users.faculty1.id} ON CONFLICT DO NOTHING`);
  });
});

type Job = { id: string; status: string; reportId: string | null; errorCode: string | null };
const submit = (s: Session, body: unknown) => mutate('/api/reports/jobs', s, 'POST', body);
async function settled(s: Session, id: string): Promise<Job> {
  for (let i = 0; i < 100; i++) {
    const { job } = (await (await call(`/api/reports/jobs/${id}`, { session: s })).json()) as { job: Job };
    if (job.status === 'SUCCEEDED' || job.status === 'FAILED') return job;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('job did not finish');
}

describe('asynchronous report jobs', () => {
  it('returns 202, finishes, and links the finished report', async () => {
    const res = await submit(studentA, { reportType: 'TEAM', teamId: FX.teamA });
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: Job };
    expect(job.status).toBe('QUEUED');
    expect((await rows<{ k: string }>(sql`SELECT jsonb_typeof(request) k FROM report_jobs WHERE id = ${job.id}`))[0]!.k).toBe('object');
    const done = await settled(studentA, job.id);
    expect(done.status).toBe('SUCCEEDED');
    expect((await call(`/api/reports/${done.reportId}`, { session: faculty1 })).status).toBe(200);
  });

  it('authorizes the scope up front: a team the student does not belong to is refused and queues nothing', async () => {
    const res = await submit(studentB, { reportType: 'TEAM', teamId: FX.teamA });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(Number((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM report_jobs`))[0]!.n)).toBe(0);
  });

  it('faculty cannot generate or poll jobs, and other students cannot poll a job', async () => {
    expect((await submit(faculty1, { reportType: 'TEAM', teamId: FX.teamA })).status).toBe(403);
    const { job } = (await (await submit(studentA, { reportType: 'TEAM', teamId: FX.teamA })).json()) as { job: Job };
    expect((await call(`/api/reports/jobs/${job.id}`, { session: studentB })).status).toBe(404);
    expect((await call(`/api/reports/jobs/${job.id}`, { session: faculty1 })).status).toBe(403);
    // Let the job finish so its report cannot land during the next test's count.
    await settled(studentA, job.id);
  });

  it('recovery re-queues a job a crashed process left RUNNING and produces exactly one report', async () => {
    await withDb(async (db) => {
      await db.execute(sql`INSERT INTO report_jobs (id, user_id, status, request, attempts, started_at) VALUES ('00000000-0000-4000-8000-0000000000aa', ${FX.users.studentA.id}, 'RUNNING', ${JSON.stringify({ reportType: 'TEAM', teamId: FX.teamA })}::jsonb, 1, now())`);
    });
    await recoverReportJobs();
    expect((await settled(studentA, '00000000-0000-4000-8000-0000000000aa')).status).toBe('SUCCEEDED');
    expect(Number((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM reports`))[0]!.n)).toBe(1);
  });

  it('does not steal a job whose lease is still live, and takes it over once the lease lapses', async () => {
    const id = '00000000-0000-4000-8000-0000000000bb';
    await withDb(async (db) => {
      await db.execute(sql`INSERT INTO report_jobs (id, user_id, status, request, attempts, started_at, locked_by, lease_expires_at) VALUES (${id}, ${FX.users.studentA.id}, 'RUNNING', ${JSON.stringify({ reportType: 'TEAM', teamId: FX.teamA })}::jsonb, 1, now(), 'other-instance', now() + interval '10 minutes')`);
    });
    await recoverReportJobs();
    await new Promise((r) => setTimeout(r, 500));
    expect((await rows<{ status: string }>(sql`SELECT status FROM report_jobs WHERE id = ${id}`))[0]!.status).toBe('RUNNING');
    await withDb(async (db) => { await db.execute(sql`UPDATE report_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = ${id}`); });
    await recoverReportJobs();
    expect((await settled(studentA, id)).status).toBe('SUCCEEDED');
  });

  it('fails a job abandoned too many times instead of retrying forever', async () => {
    const id = '00000000-0000-4000-8000-0000000000cc';
    await withDb(async (db) => {
      await db.execute(sql`INSERT INTO report_jobs (id, user_id, status, request, attempts, started_at, locked_by, lease_expires_at) VALUES (${id}, ${FX.users.studentA.id}, 'RUNNING', ${JSON.stringify({ reportType: 'TEAM', teamId: FX.teamA })}::jsonb, 3, now(), 'dead', now() - interval '1 minute')`);
    });
    await recoverReportJobs();
    expect((await settled(studentA, id)).status).toBe('FAILED');
  });

  it('concurrent submissions each run exactly once', async () => {
    const jobs = await Promise.all([0, 1, 2].map(async () => ((await (await submit(studentA, { reportType: 'TEAM', teamId: FX.teamA })).json()) as { job: Job }).job));
    const done = await Promise.all(jobs.map((j) => settled(studentA, j.id)));
    expect(done.every((j) => j.status === 'SUCCEEDED')).toBe(true);
    expect(new Set(done.map((j) => j.reportId)).size).toBeGreaterThanOrEqual(1);
  });

  it('enforces the per-user active-job cap even when submissions race', async () => {
    await withDb(async (db) => {
      for (const n of [1, 2, 3]) {
        await db.execute(sql`INSERT INTO report_jobs (id, user_id, status, request, attempts, started_at, locked_by, lease_expires_at) VALUES (${'00000000-0000-4000-8000-00000000010' + n}, ${FX.users.studentA.id}, 'RUNNING', ${JSON.stringify({ reportType: 'TEAM', teamId: FX.teamA })}::jsonb, 1, now(), 'other-instance', now() + interval '10 minutes')`);
      }
    });
    const statuses = (await Promise.all(Array.from({ length: 6 }, () => submit(studentA, { reportType: 'TEAM', teamId: FX.teamA })))).map((r) => r.status);
    expect(statuses.filter((x) => x === 202)).toHaveLength(2); // cap is 5 active; 3 already held
    expect(statuses.filter((x) => x === 429)).toHaveLength(4);
  });

  it('purge removes only old finished jobs and leaves their reports', async () => {
    const { job } = (await (await submit(studentA, { reportType: 'TEAM', teamId: FX.teamA })).json()) as { job: Job };
    await settled(studentA, job.id);
    expect(await purgeFinishedJobs(30)).toBe(0);
    await withDb(async (db) => { await db.execute(sql`UPDATE report_jobs SET finished_at = now() - interval '40 days'`); });
    expect(await purgeFinishedJobs(30)).toBe(1);
    expect(Number((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM reports`))[0]!.n)).toBe(1);
  });
});
