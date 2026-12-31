import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, startProject, FX } from '../support/fixtures';
import { UNIQUE_VIOLATIONS } from '../../src/app';
import { login, mutate, call, type Session } from '../support/http';
import { createStudent, adminCreateTeam, rows, weeklyBody } from '../support/domain';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session, studentB: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  [admin, faculty1, faculty2, studentA, studentB] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email),
    login(FX.users.studentA.email), login(FX.users.studentB.email),
  ]);
  // Project A has been in progress for 10 weeks and a bit: weeks 1..11 exist (week 1 holds the seeded update).
  await startProject(FX.projectA, 75);
});

const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const save = (s: Session, teamId: string, week: number, action: 'DRAFT' | 'SUBMIT', summary = 's') =>
  mutate('/api/weekly-updates', s, 'POST', weeklyBody(teamId, week, action, summary));
const review = (s: Session, updateId: string, status: 'REVIEWED' | 'NEEDS_REVISION') =>
  mutate(`/api/weekly-updates/${updateId}/review`, s, 'POST', { remarks: 'remarks', status });
const state = async (teamId: string, week: number) =>
  (await rows<{ id: string; status: string; summary: string }>(sql`SELECT id, status, summary FROM weekly_updates WHERE team_id = ${teamId} AND week_number = ${week}`))[0];

describe('ownership', () => {
  it('a student cannot write for another team', async () => {
    expect((await save(studentB, FX.teamA, 2, 'DRAFT')).status).toBe(403);
    expect(await state(FX.teamA, 2)).toBeUndefined();
  });
  it('a student cannot write for a team that does not exist (indistinguishable from forbidden)', async () => {
    expect((await save(studentA, '00000000-0000-4000-8000-0000000fffff', 2, 'DRAFT')).status).toBe(403);
  });
});

describe('weeks', () => {
  it('replays a previously synced draft and rejects a stale overwrite of different work', async () => {
    const w = 10;
    const response = await call(`/api/teams/${FX.teamA}/weekly-updates`, { session: studentA });
    const { weeks } = await response.json() as { weeks: { weekNumber: number; start: string }[] };
    const start = weeks.find(({ weekNumber }) => weekNumber === w)!.start;
    const local = { ...weeklyBody(FX.teamA, w, 'DRAFT', 'Offline draft'), expectedWeekStart: start, expectedUpdatedAt: null };
    const first = await mutate('/api/weekly-updates', studentA, 'POST', local);
    expect(first.status).toBe(200);
    const retry = await mutate('/api/weekly-updates', studentA, 'POST', local);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(await first.json());
    const stale = await mutate('/api/weekly-updates', studentA, 'POST', { ...local, summary: 'Stale update' });
    expect(stale.status).toBe(409);
    expect((await state(FX.teamA, w))?.summary).toBe('Offline draft');
  });
  it('a week that has not started yet is refused (400 INVALID_WEEK) and nothing is written', async () => {
    const res = await save(studentA, FX.teamA, 40, 'DRAFT');
    expect(res.status).toBe(400);
    expect(await code(res)).toBe('INVALID_WEEK');
    expect(await state(FX.teamA, 40)).toBeUndefined();
  });

  it('a past week can still be filed and is reported as late', async () => {
    const res = await save(studentA, FX.teamA, 3, 'SUBMIT', 'catching up');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { update: { isLate: boolean } }).update.isLate).toBe(true);
    expect((await state(FX.teamA, 3))!.status).toBe('SUBMITTED');
  });

  it('the current week is not late', async () => {
    const res = await save(studentA, FX.teamA, 11, 'SUBMIT', 'on time');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { update: { isLate: boolean } }).update.isLate).toBe(false);
  });

  it('a team whose project has not started cannot file anything (409 PROJECT_NOT_STARTED)', async () => {
    const res = await save(studentB, FX.teamB, 1, 'DRAFT');
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('PROJECT_NOT_STARTED');
  });

  it('after the project completes, missed weeks can still be filed (late) but later weeks do not exist', async () => {
    await startProject(FX.projectA, 75, 40); // ran from day 75 to day 40: 5 weeks
    const missed = await save(studentA, FX.teamA, 5, 'SUBMIT', 'after completion');
    expect(missed.status).toBe(200);
    expect(((await missed.json()) as { update: { isLate: boolean } }).update.isLate).toBe(true);
    const beyond = await save(studentA, FX.teamA, 6, 'DRAFT');
    expect(beyond.status).toBe(400);
    expect(await code(beyond)).toBe('INVALID_WEEK');
    await startProject(FX.projectA, 75); // back to in progress for the remaining tests
  });
});

describe('lifecycle', () => {
  it('draft -> edit draft -> submit; a submitted update is immutable (409 WEEKLY_UPDATE_NOT_EDITABLE)', async () => {
    const w = 4;
    expect((await save(studentA, FX.teamA, w, 'DRAFT', 'first')).status).toBe(200);
    expect((await save(studentA, FX.teamA, w, 'DRAFT', 'second')).status).toBe(200);
    expect((await state(FX.teamA, w))!.summary).toBe('second');
    expect((await save(studentA, FX.teamA, w, 'SUBMIT', 'final')).status).toBe(200);
    expect((await state(FX.teamA, w))!.status).toBe('SUBMITTED');

    const stale = await save(studentA, FX.teamA, w, 'DRAFT', 'stale overwrite');
    expect(stale.status).toBe(409);
    expect(await code(stale)).toBe('WEEKLY_UPDATE_NOT_EDITABLE');
    expect((await state(FX.teamA, w))!.summary).toBe('final');
  });

  it('NEEDS_REVISION can be edited and resubmitted; REVIEWED is final', async () => {
    const w = 6;
    await save(studentA, FX.teamA, w, 'SUBMIT');
    const id = (await state(FX.teamA, w))!.id;
    expect((await review(faculty1, id, 'NEEDS_REVISION')).status).toBe(200);
    expect((await state(FX.teamA, w))!.status).toBe('NEEDS_REVISION');

    expect((await save(studentA, FX.teamA, w, 'DRAFT', 'revised')).status).toBe(200);
    expect((await state(FX.teamA, w))!.status).toBe('NEEDS_REVISION');
    expect((await review(faculty1, id, 'REVIEWED')).status).toBe(409); // not SUBMITTED any more
    expect((await save(studentA, FX.teamA, w, 'SUBMIT', 'resubmitted')).status).toBe(200);
    expect((await review(faculty1, id, 'REVIEWED')).status).toBe(200);

    const after = await save(studentA, FX.teamA, w, 'DRAFT', 'too late');
    expect(after.status).toBe(409);
    expect(await code(after)).toBe('WEEKLY_UPDATE_NOT_EDITABLE');
  });
});

describe('concurrency', () => {
  it('DRAFT -> SUBMITTED cannot succeed twice', async () => {
    const w = 7;
    await save(studentA, FX.teamA, w, 'DRAFT');
    const results = await Promise.all([1, 2, 3, 4, 5].map((n) => save(studentA, FX.teamA, w, 'SUBMIT', `submit ${n}`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(await code(r)).toBe('WEEKLY_UPDATE_NOT_EDITABLE');
    expect((await state(FX.teamA, w))!.status).toBe('SUBMITTED');
  });

  it('simultaneous first saves create exactly one update; the stale ones get 409 WEEKLY_UPDATE_CONFLICT', async () => {
    const w = 8;
    const results = await Promise.all([1, 2, 3, 4].map((n) => save(studentA, FX.teamA, w, 'SUBMIT', `first ${n}`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    const codes = await Promise.all(results.filter((x) => x.status === 409).map(code));
    for (const c of codes) expect(['WEEKLY_UPDATE_CONFLICT', 'WEEKLY_UPDATE_NOT_EDITABLE']).toContain(c);
    expect((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM weekly_updates WHERE team_id = ${FX.teamA} AND week_number = ${w}`))[0]!.n).toBe(1);
  });

  it('a stale draft save racing a submit cannot overwrite the submitted state', async () => {
    const w = 9;
    await save(studentA, FX.teamA, w, 'DRAFT', 'base');
    const [submit, draft] = await Promise.all([
      save(studentA, FX.teamA, w, 'SUBMIT', 'submitted'),
      save(studentA, FX.teamA, w, 'DRAFT', 'late draft'),
    ]);
    expect(submit.status).toBe(200);
    const final = (await state(FX.teamA, w))!;
    // The draft either ran first (then was superseded by the submit) or lost (409): the update ends SUBMITTED.
    expect(final.status).toBe('SUBMITTED');
    if (draft.status === 409) expect(final.summary).toBe('submitted');
    else expect(draft.status).toBe(200);
  });

  it('two simultaneous reviews cannot both succeed and leave exactly one review row', async () => {
    const w = 10;
    await save(studentA, FX.teamA, w, 'SUBMIT');
    const id = (await state(FX.teamA, w))!.id;
    const results = await Promise.all([review(faculty1, id, 'REVIEWED'), review(faculty1, id, 'NEEDS_REVISION'), review(faculty1, id, 'REVIEWED')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await rows<{ n: number }>(sql`SELECT count(*)::int n FROM faculty_reviews WHERE weekly_update_id = ${id}`))[0]!.n).toBe(1);
  });

  it('a review racing a student edit of a NEEDS_REVISION update ends in a consistent state', async () => {
    const w = 2;
    await save(studentA, FX.teamA, w, 'SUBMIT');
    const id = (await state(FX.teamA, w))!.id;
    await review(faculty1, id, 'NEEDS_REVISION');
    await save(studentA, FX.teamA, w, 'SUBMIT', 'resubmitted');
    const [rev, edit] = await Promise.all([review(faculty1, id, 'REVIEWED'), save(studentA, FX.teamA, w, 'DRAFT', 'sneaky')]);
    const final = (await state(FX.teamA, w))!;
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
    // Week 5 was submitted by the "after completion" test and is still SUBMITTED.
    const id = (await state(FX.teamA, 5))!.id;
    expect((await review(faculty2, id, 'REVIEWED')).status).toBe(403);
    expect((await review(faculty2, '00000000-0000-4000-8000-0000000fffff', 'REVIEWED')).status).toBe(403);
    expect((await review(faculty1, id, 'REVIEWED')).status).toBe(200);
  });

  it('a team in the cycle with no assigned faculty cannot be reviewed by anyone but nobody sees it either', async () => {
    const s = await createStudent('wu-nofac');
    const t = await adminCreateTeam(admin, 'No faculty', FX.cycle, [s.rollNumber]);
    await rows(sql`INSERT INTO projects (team_id, title, description, status, started_at)
      VALUES (${t}, 'Orphan', 'No faculty project', 'IN_PROGRESS', now() - interval '3 days')`);
    const sess = await login(s.email);
    expect((await save(sess, t, 1, 'SUBMIT')).status).toBe(200);
    const id = (await state(t, 1))!.id;
    expect((await review(faculty1, id, 'REVIEWED')).status).toBe(403);
    expect((await call(`/api/teams/${t}/weekly-updates`, { session: faculty1 })).status).toBe(403);
  });
});

describe('database conflict mapping', () => {
  it('names only indexes and constraints that exist', async () => {
    const found = await rows<{ name: string }>(sql`SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public' UNION SELECT conname FROM pg_constraint`);
    const names = new Set(found.map((r) => r.name));
    expect([...UNIQUE_VIOLATIONS.keys()].filter((k) => !names.has(k))).toEqual([]);
  });
});
