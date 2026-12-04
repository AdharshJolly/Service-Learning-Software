import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { login, mutate, call, type Session } from '../support/http';
import { adminCreatePeriod, createStudent, adminCreateTeam, rows, weeklyBody } from '../support/domain';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session, studentB: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA, studentB] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email),
    login(FX.users.studentA.email), login(FX.users.studentB.email),
  ]);
});

const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const save = (s: Session, teamId: string, periodId: string, action: 'DRAFT' | 'SUBMIT', summary = 's') =>
  mutate('/api/weekly-updates', s, 'POST', weeklyBody(teamId, periodId, action, summary));
const review = (s: Session, updateId: string, status: 'REVIEWED' | 'NEEDS_REVISION') =>
  mutate(`/api/weekly-updates/${updateId}/review`, s, 'POST', { remarks: 'remarks', status });
const state = async (teamId: string, periodId: string) =>
  (await rows<{ id: string; status: string; summary: string }>(sql`SELECT id, status, summary FROM weekly_updates WHERE team_id = ${teamId} AND reporting_period_id = ${periodId}`))[0];
const newPeriod = (label: string) => adminCreatePeriod(admin, FX.cycle, label);

describe('ownership', () => {
  it('a student cannot write for another team', async () => {
    const p = await newPeriod('own-1');
    expect((await save(studentB, FX.teamA, p, 'DRAFT')).status).toBe(403);
    expect(await state(FX.teamA, p)).toBeUndefined();
  });
  it('a student cannot write for a team that does not exist (indistinguishable from forbidden)', async () => {
    const p = await newPeriod('own-2');
    expect((await save(studentA, '00000000-0000-4000-8000-0000000fffff', p, 'DRAFT')).status).toBe(403);
  });
});

describe('lifecycle', () => {
  it('draft -> edit draft -> submit; a submitted update is immutable (409 WEEKLY_UPDATE_NOT_EDITABLE)', async () => {
    const p = await newPeriod('life-1');
    expect((await save(studentA, FX.teamA, p, 'DRAFT', 'first')).status).toBe(200);
    expect((await save(studentA, FX.teamA, p, 'DRAFT', 'second')).status).toBe(200);
    expect((await state(FX.teamA, p))!.summary).toBe('second');
    expect((await save(studentA, FX.teamA, p, 'SUBMIT', 'final')).status).toBe(200);
    expect((await state(FX.teamA, p))!.status).toBe('SUBMITTED');

    const stale = await save(studentA, FX.teamA, p, 'DRAFT', 'stale overwrite');
    expect(stale.status).toBe(409);
    expect(await code(stale)).toBe('WEEKLY_UPDATE_NOT_EDITABLE');
    expect((await state(FX.teamA, p))!.summary).toBe('final');
  });

  it('NEEDS_REVISION can be edited and resubmitted; REVIEWED is final', async () => {
    const p = await newPeriod('life-2');
    await save(studentA, FX.teamA, p, 'SUBMIT');
    const id = (await state(FX.teamA, p))!.id;
    expect((await review(faculty1, id, 'NEEDS_REVISION')).status).toBe(200);
    expect((await state(FX.teamA, p))!.status).toBe('NEEDS_REVISION');

    expect((await save(studentA, FX.teamA, p, 'DRAFT', 'revised')).status).toBe(200);
    expect((await state(FX.teamA, p))!.status).toBe('NEEDS_REVISION');
    expect((await review(faculty1, id, 'REVIEWED')).status).toBe(409); // not SUBMITTED any more
    expect((await save(studentA, FX.teamA, p, 'SUBMIT', 'resubmitted')).status).toBe(200);
    expect((await review(faculty1, id, 'REVIEWED')).status).toBe(200);

    const after = await save(studentA, FX.teamA, p, 'DRAFT', 'too late');
    expect(after.status).toBe(409);
    expect(await code(after)).toBe('WEEKLY_UPDATE_NOT_EDITABLE');
  });

  it('a period that closes rejects further writes but keeps what was saved', async () => {
    const p = await newPeriod('life-3');
    await save(studentA, FX.teamA, p, 'DRAFT', 'kept');
    await rows(sql`UPDATE reporting_periods SET status = 'CLOSED' WHERE id = ${p}`);
    const res = await save(studentA, FX.teamA, p, 'SUBMIT', 'late');
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('REPORTING_PERIOD_NOT_OPEN');
    expect(await state(FX.teamA, p)).toMatchObject({ status: 'DRAFT', summary: 'kept' });
  });
});

describe('concurrency', () => {
  it('DRAFT -> SUBMITTED cannot succeed twice', async () => {
    const p = await newPeriod('race-1');
    await save(studentA, FX.teamA, p, 'DRAFT');
    const results = await Promise.all([1, 2, 3, 4, 5].map((n) => save(studentA, FX.teamA, p, 'SUBMIT', `submit ${n}`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(await code(r)).toBe('WEEKLY_UPDATE_NOT_EDITABLE');
    expect((await state(FX.teamA, p))!.status).toBe('SUBMITTED');
  });

  it('simultaneous first saves create exactly one update; the stale ones get 409 WEEKLY_UPDATE_CONFLICT', async () => {
    const p = await newPeriod('race-2');
    const results = await Promise.all([1, 2, 3, 4].map((n) => save(studentA, FX.teamA, p, 'SUBMIT', `first ${n}`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    const codes = await Promise.all(results.filter((x) => x.status === 409).map(code));
    for (const c of codes) expect(['WEEKLY_UPDATE_CONFLICT', 'WEEKLY_UPDATE_NOT_EDITABLE']).toContain(c);
    expect((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM weekly_updates WHERE team_id = ${FX.teamA} AND reporting_period_id = ${p}`))[0]!.n).toBe(1);
  });

  it('a stale draft save racing a submit cannot overwrite the submitted state', async () => {
    const p = await newPeriod('race-3');
    await save(studentA, FX.teamA, p, 'DRAFT', 'base');
    const [submit, draft] = await Promise.all([
      save(studentA, FX.teamA, p, 'SUBMIT', 'submitted'),
      save(studentA, FX.teamA, p, 'DRAFT', 'late draft'),
    ]);
    expect(submit.status).toBe(200);
    const final = (await state(FX.teamA, p))!;
    // The draft either ran first (then was superseded by the submit) or lost (409): the update ends SUBMITTED.
    expect(final.status).toBe('SUBMITTED');
    if (draft.status === 409) expect(final.summary).toBe('submitted');
    else expect(draft.status).toBe(200);
  });

  it('two simultaneous reviews cannot both succeed and leave exactly one review row', async () => {
    const p = await newPeriod('race-4');
    await save(studentA, FX.teamA, p, 'SUBMIT');
    const id = (await state(FX.teamA, p))!.id;
    const results = await Promise.all([review(faculty1, id, 'REVIEWED'), review(faculty1, id, 'NEEDS_REVISION'), review(faculty1, id, 'REVIEWED')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM faculty_reviews WHERE weekly_update_id = ${id}`))[0]!.n).toBe(1);
  });

  it('a review racing a student edit of a NEEDS_REVISION update ends in a consistent state', async () => {
    const p = await newPeriod('race-5');
    await save(studentA, FX.teamA, p, 'SUBMIT');
    const id = (await state(FX.teamA, p))!.id;
    await review(faculty1, id, 'NEEDS_REVISION');
    await save(studentA, FX.teamA, p, 'SUBMIT', 'resubmitted');
    const [rev, edit] = await Promise.all([review(faculty1, id, 'REVIEWED'), save(studentA, FX.teamA, p, 'DRAFT', 'sneaky')]);
    const final = (await state(FX.teamA, p))!;
    if (rev.status === 200) {
      expect(edit.status).toBe(409);
      expect(final.status).toBe('REVIEWED');
      expect(final.summary).toBe('resubmitted');
    } else {
      expect([rev.status, edit.status]).toEqual([409, 200]);
      expect(final.status).toBe('DRAFT');
    }
  });
});

describe('faculty review scope', () => {
  it('only the assigned faculty can review, and unassigned faculty learn nothing', async () => {
    const p = await newPeriod('rev-1');
    await save(studentA, FX.teamA, p, 'SUBMIT');
    const id = (await state(FX.teamA, p))!.id;
    expect((await review(faculty2, id, 'REVIEWED')).status).toBe(403);
    expect((await review(faculty2, '00000000-0000-4000-8000-0000000fffff', 'REVIEWED')).status).toBe(403);
    expect((await review(faculty1, id, 'REVIEWED')).status).toBe(200);
  });

  it('a team in the cycle with no assigned faculty cannot be reviewed by anyone but nobody sees it either', async () => {
    const s = await createStudent('wu-nofac');
    const t = await adminCreateTeam(admin, 'No faculty', FX.cycle, [s.rollNumber]);
    const p = await newPeriod('rev-2');
    const sess = await login(s.email);
    await save(sess, t, p, 'SUBMIT');
    const id = (await state(t, p))!.id;
    expect((await review(faculty1, id, 'REVIEWED')).status).toBe(403);
    expect((await call(`/api/teams/${t}/weekly-updates`, { session: faculty1 })).status).toBe(403);
  });
});
