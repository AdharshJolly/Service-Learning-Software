import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { login, mutate, type Session } from '../support/http';
import { adminCreateCycle, adminCreatePeriod, rows, weeklyBody } from '../support/domain';

let admin: Session, studentA: Session;
let cycle2: string, period2: string;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, studentA] = await Promise.all([login(FX.users.admin.email), login(FX.users.studentA.email)]);
  cycle2 = await adminCreateCycle(admin, 'Cycle 2');
  period2 = await adminCreatePeriod(admin, cycle2, 'Week 1');
});

const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const period = (over: Record<string, unknown> = {}) => ({ cycleId: FX.cycle, weekNumber: 'Week 9', startDate: '2026-03-01', endDate: '2026-03-07', ...over });

describe('POST /api/reporting-periods', () => {
  it('creates an OPEN period bound to the given cycle', async () => {
    const res = await mutate('/api/reporting-periods', admin, 'POST', period());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { period: { cycleId: string; status: string } };
    expect(body.period).toMatchObject({ cycleId: FX.cycle, status: 'OPEN' });
  });

  it('rejects an unknown cycle with 404 CYCLE_NOT_FOUND', async () => {
    const res = await mutate('/api/reporting-periods', admin, 'POST', period({ cycleId: '00000000-0000-4000-8000-0000000fffff' }));
    expect(res.status).toBe(404);
    expect(await code(res)).toBe('CYCLE_NOT_FOUND');
  });

  it('rejects a completed cycle with 409 CYCLE_COMPLETED', async () => {
    await rows(sql`UPDATE service_learning_cycles SET status = 'COMPLETED' WHERE id = ${cycle2}`);
    const res = await mutate('/api/reporting-periods', admin, 'POST', period({ cycleId: cycle2, weekNumber: 'Week 2' }));
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('CYCLE_COMPLETED');
  });

  it('rejects invalid dates and a blank week number', async () => {
    expect((await mutate('/api/reporting-periods', admin, 'POST', period({ startDate: 'nope' }))).status).toBe(400);
    expect((await mutate('/api/reporting-periods', admin, 'POST', period({ startDate: '2026-03-08', endDate: '2026-03-01' }))).status).toBe(400);
    expect((await mutate('/api/reporting-periods', admin, 'POST', period({ weekNumber: '   ' }))).status).toBe(400);
  });

  it('rejects a non-UUID cycle id', async () => {
    expect((await mutate('/api/reporting-periods', admin, 'POST', period({ cycleId: 'x' }))).status).toBe(400);
  });
});

describe('weekly updates and the period/cycle relationship', () => {
  it('rejects a period that belongs to a different cycle than the team (Team A + Period of Cycle B)', async () => {
    const res = await mutate('/api/weekly-updates', studentA, 'POST', weeklyBody(FX.teamA, period2, 'DRAFT'));
    expect(res.status).toBe(400);
    expect(await code(res)).toBe('INVALID_REPORTING_PERIOD');
    expect((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM weekly_updates WHERE reporting_period_id = ${period2}`))[0]!.n).toBe(0);
  });

  it('rejects an unknown period with the same error (no probing)', async () => {
    const res = await mutate('/api/weekly-updates', studentA, 'POST', weeklyBody(FX.teamA, '00000000-0000-4000-8000-0000000fffff', 'DRAFT'));
    expect(res.status).toBe(400);
    expect(await code(res)).toBe('INVALID_REPORTING_PERIOD');
  });

  it('rejects a DRAFT or CLOSED period of the right cycle with 409 REPORTING_PERIOD_NOT_OPEN', async () => {
    const p = await adminCreatePeriod(admin, FX.cycle, 'Week 5');
    for (const status of ['CLOSED', 'DRAFT']) {
      await rows(sql`UPDATE reporting_periods SET status = ${status}::reporting_period_status WHERE id = ${p}`);
      const res = await mutate('/api/weekly-updates', studentA, 'POST', weeklyBody(FX.teamA, p, 'DRAFT'));
      expect(res.status).toBe(409);
      expect(await code(res)).toBe('REPORTING_PERIOD_NOT_OPEN');
    }
  });
});
