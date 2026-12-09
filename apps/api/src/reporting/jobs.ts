import { randomUUID } from 'node:crypto';
import { schema, eq, and, or, isNull, inArray, lt, sql, toJsonb } from '@service-learning/db';
import { db } from '../db';
import { HttpError } from '../errors';
import type { UserRow } from '../sessions';
import { logger } from '../observability/logger';
import { createReport, resolveScope, type CreateReportRequest } from './service';

/**
 * Asynchronous report generation. POST creates a QUEUED job after authorizing the scope; a bounded in-process worker pool
 * runs createReport with the idempotency key `job:<id>`, so a retry after a crash can never produce a second report.
 * Jobs are operational state only; the report is the same immutable row as in the synchronous path.
 */
const MAX_CONCURRENCY = Number(process.env.REPORT_JOB_CONCURRENCY) > 0 ? Number(process.env.REPORT_JOB_CONCURRENCY) : 2;
const MAX_ATTEMPTS = 3;
const MAX_ACTIVE_PER_USER = 5;
const LEASE_MS = 60_000;
const HEARTBEAT_MS = 15_000;
const POLL_MS = 2_000;
/** Identifies this process in `locked_by`. Several API instances can share one database: each claims jobs with SKIP LOCKED. */
const INSTANCE = `${process.pid}-${randomUUID().slice(0, 8)}`;

let running = 0;
let pollTimer: ReturnType<typeof setInterval> | undefined;

export interface ReportJobDto {
  id: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  reportId: string | null;
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
}

const toDto = (j: typeof schema.reportJobs.$inferSelect): ReportJobDto => ({
  id: j.id, status: j.status, reportId: j.reportId, errorCode: j.errorCode,
  createdAt: j.createdAt.toISOString(), finishedAt: j.finishedAt?.toISOString() ?? null,
});

export async function enqueueReportJob(user: UserRow, req: CreateReportRequest): Promise<ReportJobDto> {
  await resolveScope(user, req); // authorization fails here, synchronously, exactly like POST /api/reports
  // The count and the insert share one transaction behind a per-user advisory lock, so parallel requests cannot all pass the cap check.
  const job = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'report-jobs:' + user.id}))`);
    const [active] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.reportJobs)
      .where(and(eq(schema.reportJobs.userId, user.id), inArray(schema.reportJobs.status, ['QUEUED', 'RUNNING'])));
    if ((active?.n ?? 0) >= MAX_ACTIVE_PER_USER) throw new HttpError(429, 'Too many reports are already being generated', 'REPORT_JOBS_BUSY');
    const [created] = await tx.insert(schema.reportJobs).values({ userId: user.id, request: toJsonb(req) }).returning();
    return created;
  });
  if (!job) throw new HttpError(500, 'The report could not be queued', 'REPORT_GENERATION_FAILED');
  schedule();
  return toDto(job);
}

export async function getReportJob(user: UserRow, id: string): Promise<ReportJobDto> {
  const [job] = await db.select().from(schema.reportJobs)
    .where(and(eq(schema.reportJobs.id, id), eq(schema.reportJobs.userId, user.id))).limit(1);
  if (!job) throw new HttpError(404, 'Report job not found', 'NOT_FOUND');
  return toDto(job);
}

/** Wakes this instance to look for work now; other instances find it on their next poll. */
function schedule() {
  pump();
}

function pump() {
  while (running < MAX_CONCURRENCY) {
    running++;
    void claimNext()
      .then(async (job) => {
        if (!job) return false;
        await runJob(job);
        return true;
      })
      .catch((error) => { logger.error('report_job_crashed', { error }); return false; })
      .then((didWork) => { running--; if (didWork) pump(); });
  }
}

/**
 * Atomically claims one job: a QUEUED one, or a RUNNING one whose lease lapsed (its owner crashed or stalled).
 * FOR UPDATE SKIP LOCKED means concurrent instances never claim the same row and never block each other.
 */
async function claimNext(): Promise<typeof schema.reportJobs.$inferSelect | null> {
  return db.transaction(async (tx) => {
    const [next] = await tx.select({ id: schema.reportJobs.id }).from(schema.reportJobs)
      .where(or(
        eq(schema.reportJobs.status, 'QUEUED'),
        and(
          eq(schema.reportJobs.status, 'RUNNING'),
          or(isNull(schema.reportJobs.leaseExpiresAt), lt(schema.reportJobs.leaseExpiresAt, sql`now()`)),
          sql`${schema.reportJobs.attempts} < ${MAX_ATTEMPTS}`, // exhausted jobs are failed by failExhaustedJobs, never re-claimed
        ),
      ))
      .orderBy(schema.reportJobs.createdAt).limit(1).for('update', { skipLocked: true });
    if (!next) return null;
    const [job] = await tx.update(schema.reportJobs).set({
      status: 'RUNNING', startedAt: new Date(), attempts: sql`${schema.reportJobs.attempts} + 1`,
      lockedBy: INSTANCE, leaseExpiresAt: sql`now() + ${LEASE_MS / 1000} * interval '1 second'`,
    }).where(eq(schema.reportJobs.id, next.id)).returning();
    return job ?? null;
  });
}

async function runJob(job: typeof schema.reportJobs.$inferSelect): Promise<void> {
  const id = job.id;
  const mine = and(eq(schema.reportJobs.id, id), eq(schema.reportJobs.lockedBy, INSTANCE));
  // The lease is renewed while rendering; if this instance dies, the lease lapses and another instance takes the job over.
  const heartbeat = setInterval(() => {
    void db.update(schema.reportJobs).set({ leaseExpiresAt: sql`now() + ${LEASE_MS / 1000} * interval '1 second'` }).where(mine).catch(() => undefined);
  }, HEARTBEAT_MS);
  try {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, job.userId)).limit(1);
    if (user?.status !== 'ACTIVE') throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
    const req = { ...(job.request as CreateReportRequest), idempotencyKey: `job:${job.id}` };
    const { report } = await createReport(user as UserRow, req);
    await db.update(schema.reportJobs).set({ status: 'SUCCEEDED', reportId: report.id, finishedAt: new Date(), leaseExpiresAt: null }).where(mine);
  } catch (err) {
    const errorCode = err instanceof HttpError && err.code ? err.code : 'REPORT_GENERATION_FAILED';
    await db.update(schema.reportJobs).set({ status: 'FAILED', errorCode, finishedAt: new Date(), leaseExpiresAt: null }).where(mine);
    logger.warn('report_job_failed', { job: id, errorCode });
  } finally {
    clearInterval(heartbeat);
  }
}

/** Jobs abandoned too many times (repeated crashes) are failed instead of being retried forever. */
async function failExhaustedJobs(): Promise<void> {
  await db.update(schema.reportJobs).set({ status: 'FAILED', errorCode: 'REPORT_GENERATION_FAILED', finishedAt: new Date(), leaseExpiresAt: null })
    .where(and(
      eq(schema.reportJobs.status, 'RUNNING'),
      or(isNull(schema.reportJobs.leaseExpiresAt), lt(schema.reportJobs.leaseExpiresAt, sql`now()`)),
      sql`${schema.reportJobs.attempts} >= ${MAX_ATTEMPTS}`,
    ));
}

/** One sweep: fail exhausted abandoned jobs, then start work. Safe to call from any instance at any time. */
export async function recoverReportJobs(): Promise<void> {
  await failExhaustedJobs();
  schedule();
}

/** Starts the background poller (call once at process start). It is what makes jobs queued by, or abandoned on, other instances run. */
export function startReportWorker(): () => void {
  void recoverReportJobs().catch((error) => logger.error('report_job_recovery_failed', { error }));
  pollTimer = setInterval(() => { void recoverReportJobs().catch((error) => logger.error('report_job_poll_failed', { error })); }, POLL_MS);
  pollTimer.unref?.();
  return () => { if (pollTimer) clearInterval(pollTimer); pollTimer = undefined; };
}

/** Retention: finished jobs are operational noise; the reports they produced are untouched. */
export async function purgeFinishedJobs(olderThanDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanDays * 86_400_000);
  const rows = await db.delete(schema.reportJobs)
    .where(and(inArray(schema.reportJobs.status, ['SUCCEEDED', 'FAILED']), lt(schema.reportJobs.finishedAt, cutoff)))
    .returning({ id: schema.reportJobs.id });
  return rows.length;
}
