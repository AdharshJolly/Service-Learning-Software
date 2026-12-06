import { describe, it, expect, beforeAll } from 'vitest';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, type Session } from '../support/http';
import { adminCreateCycle } from '../support/domain';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session, spare: Session;
let otherCycle: string;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA, spare] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email),
    login(FX.users.studentA.email), login(FX.users.spare.email),
  ]);
  otherCycle = await adminCreateCycle(admin, 'Unrelated Cycle');
});

const ids = async (path: string, key: 'cycles', s: Session) => {
  const res = await call(path, { session: s });
  expect(res.status).toBe(200);
  return ((await res.json()) as Record<string, { id: string }[]>)[key]!.map((r) => r.id).sort();
};

describe('GET /api/cycles', () => {
  it('admin sees every cycle', async () => {
    expect(await ids('/api/cycles', 'cycles', admin)).toEqual([FX.cycle, otherCycle].sort());
  });
  it('a student sees only the cycle of their own team', async () => {
    expect(await ids('/api/cycles', 'cycles', studentA)).toEqual([FX.cycle]);
  });
  it('faculty see only the cycles of teams they are assigned to', async () => {
    expect(await ids('/api/cycles', 'cycles', faculty1)).toEqual([FX.cycle]);
    expect(await ids('/api/cycles', 'cycles', faculty2)).toEqual([FX.cycle]);
  });
  it('a student without a team sees nothing (no enumeration of institutional data)', async () => {
    expect(await ids('/api/cycles', 'cycles', spare)).toEqual([]);
  });
});
