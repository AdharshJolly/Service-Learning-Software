import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql, schema, eq } from '@service-learning/db';
import { resetAndSeed, withDb, FX } from '../support/fixtures';
import { login, mutate, type Session } from '../support/http';

/**
 * Audit F4: access.ts decides "is this user related to the team" on the shared `db` pool, OUTSIDE the transaction that later
 * writes. This file pins the observable contract around that gap using two real PostgreSQL connections and an explicit lock
 * barrier (no sleeps): a second connection plays the admin team edit, holding the team row lock (`FOR UPDATE`, as PATCH
 * /api/teams/:id does) while the student's weekly-update submit is in flight.
 *
 *  - Sequential revocation: the guarantee holds today and is asserted normally.
 *  - Concurrent revocation: the guarantee does NOT hold today (the submit passed the pre-transaction membership check, waits
 *    on the team lock, then commits after the revocation). It is recorded with `it.fails`, so it stays green while the race
 *    exists and turns red the moment the gap is closed, prompting removal of `.fails`. Production code is not touched.
 */
const timeout = (ms: number, what: string) =>
  new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms).unref());

/** Resolves once at least one backend is blocked on a lock (the in-flight submit waiting behind the held team row). */
async function waitForBlockedBackend(): Promise<void> {
  await withDb(async (db) => {
    const poll = async () => {
      for (;;) {
        const rows = await db.execute(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        if (((rows[0] as { n: number }).n) > 0) return;
        await new Promise((r) => setImmediate(r));
      }
    };
    await Promise.race([poll(), timeout(10_000, 'a blocked backend')]);
  });
}

const submitBody = () => ({
  teamId: FX.teamA,
  reportingPeriodId: FX.period,
  summary: 'late edit',
  workCompleted: 'work',
  nextSteps: 'next',
  action: 'SUBMIT',
});

const revokeStudentA = (db: Parameters<Parameters<typeof withDb>[0]>[0]) =>
  db.execute(sql`DELETE FROM team_members WHERE team_id = ${FX.teamA} AND student_id IN (SELECT id FROM student_profiles WHERE user_id = ${FX.users.studentA.id})`);

const updateAStatus = () =>
  withDb(async (db) => {
    const [row] = await db.select({ status: schema.weeklyUpdates.status }).from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.id, FX.updateA));
    return row?.status;
  });

let student: Session;

beforeEach(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  // Make the seeded update editable so an un-revoked submit would genuinely write.
  await withDb((db) => db.execute(sql`UPDATE weekly_updates SET status = 'DRAFT', submitted_at = NULL WHERE id = ${FX.updateA}`));
  student = await login(FX.users.studentA.email);
});

afterEach(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
});

describe('stale authorization after team membership is revoked', () => {
  it('control: before revocation the member can submit (the DRAFT really is writable)', async () => {
    const res = await mutate('/api/weekly-updates', student, 'POST', submitBody());
    expect(res.status).toBe(200);
    expect(await updateAStatus()).toBe('SUBMITTED');
  });

  it('sequential: after revocation commits, the student is refused and nothing is written', async () => {
    await withDb(revokeStudentA);
    const res = await mutate('/api/weekly-updates', student, 'POST', submitBody());
    expect(res.status).toBe(403);
    expect(await updateAStatus()).toBe('DRAFT');
  });

  // KNOWN FAILURE (audit F4): the in-flight submit already passed isTeamMember() on the pool; it then blocks on the team row
  // lock held by the admin edit and, once the revocation commits, writes anyway. Desired contract: 403 and no write.
  it.fails('concurrent: a submit in flight while membership is revoked must not succeed', async () => {
    let signalLocked!: () => void;
    const locked = new Promise<void>((r) => { signalLocked = r; });
    let release!: () => void;
    const released = new Promise<void>((r) => { release = r; });

    // "Admin team edit": lock the team row, wait for the barrier, revoke, commit.
    const adminEdit = withDb((db) =>
      db.transaction(async (tx) => {
        await tx.select().from(schema.teams).where(eq(schema.teams.id, FX.teamA)).for('update');
        signalLocked();
        await released;
        await revokeStudentA(tx as unknown as Parameters<typeof revokeStudentA>[0]);
      }),
    );

    await Promise.race([locked, timeout(10_000, 'team lock')]);
    // Membership is still committed, so the submit passes access.ts, then parks on the team row lock inside its transaction.
    const submit = mutate('/api/weekly-updates', student, 'POST', submitBody());
    await waitForBlockedBackend();
    release();
    await adminEdit;
    const res = await submit;

    expect(res.status).toBe(403);
    expect(await updateAStatus()).toBe('DRAFT');
  });
});
