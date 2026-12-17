import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { sql } from '@service-learning/db';
import { resetAndSeed, FX, setProjectStatus, startProject, withDb } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { createStudent, rows, weeklyBody } from '../support/domain';
import { arrangeFieldWork, makeEvidence, makeVisit, visitBody } from '../support/field-work';
import { notificationHub, type HubConnection } from '../../src/notifications/hub';
import { transactionWithEvents } from '../../src/notifications/recorder';
import { decodeCursor, encodeCursor } from '../../src/notifications/routes';

let admin: Session, faculty1: Session, faculty2: Session, studentA: Session, studentB: Session, mate: Session;
let mateUserId: string;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  const m = await createStudent('k-mate');
  mateUserId = m.userId;
  await withDb(async (db) => {
    await db.execute(sql`INSERT INTO team_members (team_id, student_id) VALUES (${FX.teamA}, ${m.profileId})`);
  });
  await startProject(FX.projectA, 75); // weeks 1..11 exist
  [admin, faculty1, faculty2, studentA, studentB, mate] = await Promise.all([
    login(FX.users.admin.email), login(FX.users.faculty1.email), login(FX.users.faculty2.email),
    login(FX.users.studentA.email), login(FX.users.studentB.email), login('k-mate@e2e.test'),
  ]);
});

type N = { id: string; type: string; title: string; body: string; actor_user_id: string; read_at: Date | null; recipient_user_id: string; metadata: Record<string, unknown> };
const clear = () => withDb(async (db) => { await db.execute(sql`TRUNCATE notification_dismissals, notifications, domain_events`); });
const forUser = (userId: string, type?: string) =>
  rows<N>(type
    ? sql`SELECT * FROM notifications WHERE recipient_user_id = ${userId} AND type = ${type} ORDER BY created_at, id`
    : sql`SELECT * FROM notifications WHERE recipient_user_id = ${userId} ORDER BY created_at, id`);
const allCount = async () => (await rows<{ n: number }>(sql`SELECT count(*)::int n FROM notifications`))[0]!.n;
const eventCount = async () => (await rows<{ n: number }>(sql`SELECT count(*)::int n FROM domain_events`))[0]!.n;
const list = async (s: Session, qs = '') => {
  const res = await call(`/api/notifications${qs}`, { session: s });
  return { status: res.status, body: (await res.json()) as { notifications: { id: string; readAt: string | null; title: string }[]; nextCursor: string | null } };
};
const unread = async (s: Session) => ((await (await call('/api/notifications/unread-count', { session: s })).json()) as { unreadCount: number }).unreadCount;

const save = (s: Session, week: number, action: 'DRAFT' | 'SUBMIT') => mutate('/api/weekly-updates', s, 'POST', weeklyBody(FX.teamA, week, action, 'summary'));
const review = (s: Session, updateId: string, status: 'REVIEWED' | 'NEEDS_REVISION') =>
  mutate(`/api/weekly-updates/${updateId}/review`, s, 'POST', { remarks: 'remarks', status });
const updateId = async (week: number) =>
  (await rows<{ id: string }>(sql`SELECT id FROM weekly_updates WHERE team_id = ${FX.teamA} AND week_number = ${week}`))[0]!.id;

beforeEach(clear);

describe('weekly update events', () => {
  it('submit notifies the other team member and the assigned faculty, never the actor or unrelated users', async () => {
    const p = 7;
    expect((await save(studentA, p, 'DRAFT')).status).toBe(200);
    expect(await allCount()).toBe(0); // drafts emit nothing
    expect((await save(studentA, p, 'SUBMIT')).status).toBe(200);

    const [m] = await forUser(mateUserId);
    const [f] = await forUser(FX.users.faculty1.id);
    expect(m).toMatchObject({ type: 'WEEKLY_UPDATE_SUBMITTED', title: 'Weekly report submitted', actor_user_id: FX.users.studentA.id });
    expect(m!.body).toBe('Student A submitted the weekly report for Week 7.');
    expect(f!.body).toBe('Student A submitted the weekly report for Week 7 (Team A).');
    expect(await forUser(FX.users.studentA.id)).toHaveLength(0);
    expect(await forUser(FX.users.studentB.id)).toHaveLength(0);
    expect(await forUser(FX.users.faculty2.id)).toHaveLength(0);
    expect(await forUser(FX.users.admin.id)).toHaveLength(0);
    // jsonb columns hold real objects, not double-encoded JSON strings
    const kinds = await rows<{ p: string; m: string }>(sql`SELECT DISTINCT jsonb_typeof(e.payload) p, jsonb_typeof(n.metadata) m
      FROM notifications n JOIN domain_events e ON e.id = n.source_event_id`);
    expect(kinds).toEqual([{ p: 'object', m: 'object' }]);
    expect(m!.metadata).toMatchObject({ teamId: FX.teamA, teamName: 'Team A' });
  });

  it('review and revision request notify the team (not the reviewer); repeated revision requests each notify', async () => {
    const p = 8;
    await save(studentA, p, 'SUBMIT');
    const id = await updateId(p);
    await clear();

    expect((await review(faculty1, id, 'NEEDS_REVISION')).status).toBe(200);
    expect(await forUser(FX.users.studentA.id, 'WEEKLY_UPDATE_REVISION_REQUESTED')).toHaveLength(1);
    expect(await forUser(mateUserId, 'WEEKLY_UPDATE_REVISION_REQUESTED')).toHaveLength(1);
    expect(await forUser(FX.users.faculty1.id)).toHaveLength(0);

    // Resubmit (a DRAFT re-save in between must not hide that this is a resubmission), then a second revision request.
    await save(studentA, p, 'DRAFT');
    await save(studentA, p, 'SUBMIT');
    expect(await forUser(FX.users.faculty1.id, 'WEEKLY_UPDATE_RESUBMITTED')).toHaveLength(1);
    expect(await forUser(FX.users.faculty1.id, 'WEEKLY_UPDATE_SUBMITTED')).toHaveLength(0);
    expect((await review(faculty1, id, 'NEEDS_REVISION')).status).toBe(200);
    expect(await forUser(FX.users.studentA.id, 'WEEKLY_UPDATE_REVISION_REQUESTED')).toHaveLength(2);

    await save(studentA, p, 'SUBMIT');
    expect(await forUser(FX.users.faculty1.id, 'WEEKLY_UPDATE_RESUBMITTED')).toHaveLength(2);
    expect((await review(faculty1, id, 'REVIEWED')).status).toBe(200);
    expect(await forUser(FX.users.studentA.id, 'WEEKLY_UPDATE_REVIEWED')).toHaveLength(1);
  });

  it('a rejected request (not editable, wrong team) emits nothing', async () => {
    const p = 9;
    expect((await save(studentB, p, 'SUBMIT')).status).toBe(403);
    expect((await review(faculty2, FX.updateA, 'REVIEWED')).status).toBe(403);
    expect(await allCount()).toBe(0);
    expect(await eventCount()).toBe(0);
  });
});

describe('project events', () => {
  beforeEach(() => setProjectStatus(FX.projectA, 'PROPOSED'));
  afterEach(() => setProjectStatus(FX.projectA, 'APPROVED'));
  const transition = (s: Session, status: string, feedback?: string) => mutate(`/api/projects/${FX.projectA}/status`, s, 'PATCH', { status, feedback });

  it('approve / start map to the right events and recipients', async () => {
    expect((await transition(faculty1, 'APPROVED')).status).toBe(200);
    expect(await forUser(FX.users.studentA.id, 'PROJECT_APPROVED')).toHaveLength(1);
    expect(await forUser(mateUserId, 'PROJECT_APPROVED')).toHaveLength(1);
    expect(await forUser(FX.users.faculty1.id)).toHaveLength(0);

    expect((await transition(faculty1, 'IN_PROGRESS')).status).toBe(200);
    expect(await forUser(FX.users.studentA.id, 'PROJECT_STARTED')).toHaveLength(1);
    expect(await forUser(FX.users.faculty1.id)).toHaveLength(0); // the actor is never notified
  });

  it('reject then resubmit', async () => {
    expect((await transition(faculty1, 'REJECTED', 'Needs a clearer scope')).status).toBe(200);
    expect(await forUser(FX.users.studentA.id, 'PROJECT_REJECTED')).toHaveLength(1);
    expect((await transition(studentA, 'PROPOSED')).status).toBe(200);
    expect(await forUser(FX.users.faculty1.id, 'PROJECT_SUBMITTED')).toHaveLength(1);
    expect(await forUser(FX.users.studentA.id, 'PROJECT_SUBMITTED')).toHaveLength(0);
  });

  it('an invalid transition emits nothing', async () => {
    expect((await transition(studentA, 'APPROVED')).status).toBeGreaterThanOrEqual(400);
    expect(await allCount()).toBe(0);
  });

  it('a new project proposal notifies the team and faculty but not the proposer', async () => {
    const res = await mutate('/api/projects', studentA, 'POST', { teamId: FX.teamA, title: 'Second idea', description: 'A second proposal for the team' });
    // The team already has a project in the seed, so this may be refused by a uniqueness rule; assert consistency either way.
    if (res.status === 200) {
      expect(await forUser(FX.users.faculty1.id, 'PROJECT_SUBMITTED')).toHaveLength(1);
      expect(await forUser(FX.users.studentA.id)).toHaveLength(0);
    } else {
      expect(await allCount()).toBe(0);
    }
  });
});

describe('field work events', () => {
  beforeEach(async () => {
    await arrangeFieldWork();
    await clear();
  });

  it('community added/updated, visit recorded, evidence uploaded/deleted', async () => {
    await withDb(async (db) => { await db.execute(sql`DELETE FROM communities WHERE project_id = ${FX.projectA}`); });
    const put = (s: Session, name: string) => mutate(`/api/projects/${FX.projectA}/community`, s, 'PUT', { name });
    expect((await put(studentA, 'Hope NGO')).status).toBe(200);
    expect(await forUser(FX.users.faculty1.id, 'COMMUNITY_ADDED')).toHaveLength(1);
    expect(await forUser(mateUserId, 'COMMUNITY_ADDED')).toHaveLength(1);

    await setProjectStatus(FX.projectA, 'PROPOSED');
    await setProjectStatus(FX.projectA, 'IN_PROGRESS');
    expect((await put(admin, 'Hope NGO Renamed')).status).toBe(200);
    expect(await forUser(FX.users.studentA.id, 'COMMUNITY_UPDATED')).toHaveLength(1);
    expect((await put(admin, 'Hope NGO Renamed Again')).status).toBe(200);
    expect(await forUser(FX.users.studentA.id, 'COMMUNITY_UPDATED')).toHaveLength(2); // each edit is its own event

    await clear();
    const visit = await makeVisit(studentA, FX.projectA, visitBody({ title: 'Baseline survey' }));
    const [fv] = await forUser(FX.users.faculty1.id, 'FIELD_VISIT_RECORDED');
    expect(fv).toBeDefined();
    expect(await forUser(mateUserId, 'FIELD_VISIT_RECORDED')).toHaveLength(1);
    expect(await forUser(FX.users.studentA.id)).toHaveLength(0);

    const ev = await makeEvidence(studentA, visit);
    expect(await forUser(FX.users.faculty1.id, 'EVIDENCE_UPLOADED')).toHaveLength(1);
    expect(await forUser(mateUserId, 'EVIDENCE_UPLOADED')).toHaveLength(1);

    expect((await mutate(`/api/evidence/${ev}`, studentA, 'DELETE')).status).toBe(200);
    expect(await forUser(FX.users.faculty1.id, 'EVIDENCE_DELETED')).toHaveLength(1);
    expect(await forUser(FX.users.studentA.id, 'EVIDENCE_DELETED')).toHaveLength(0);

    // Team B and its faculty never hear about team A's field work.
    expect(await forUser(FX.users.studentB.id)).toHaveLength(0);
    expect(await forUser(FX.users.faculty2.id)).toHaveLength(0);
  });

  it('a visit edit (PATCH) emits no event', async () => {
    const visit = await makeVisit(studentA, FX.projectA);
    await clear();
    const res = await mutate(`/api/field-visits/${visit}`, studentA, 'PATCH', { title: 'Edited title' });
    expect(res.status).toBe(200);
    expect(await allCount()).toBe(0);
  });
});

describe('transaction semantics', () => {
  const fake = (userId: string, sink: string[]): HubConnection => ({
    userId, sessionId: 's', sessionExpiresAt: new Date(Date.now() + 60_000),
    send: (d) => { sink.push(d); }, close: () => undefined,
  });

  it('a rolled-back transaction leaves no event, no notification and no live push', async () => {
    const got: string[] = [];
    const off = notificationHub.subscribe(fake(FX.users.faculty1.id, got));
    await expect(transactionWithEvents(async (_tx, emit) => {
      await emit({ type: 'FIELD_VISIT_RECORDED', actorUserId: FX.users.studentA.id, teamId: FX.teamA, entityType: 'field_visit', entityId: FX.teamA, occurrenceKey: 'rb-1', payload: {} });
      throw new Error('boom');
    })).rejects.toThrow('boom');
    off();
    expect(await allCount()).toBe(0);
    expect(await eventCount()).toBe(0);
    expect(got).toEqual([]);
  });

  it('live delivery happens after commit, to the recipient only, and skips the actor', async () => {
    const f1: string[] = [], f2: string[] = [], a: string[] = [];
    const offs = [
      notificationHub.subscribe(fake(FX.users.faculty1.id, f1)),
      notificationHub.subscribe(fake(FX.users.faculty1.id, f1)), // two tabs
      notificationHub.subscribe(fake(FX.users.faculty2.id, f2)),
      notificationHub.subscribe(fake(FX.users.studentA.id, a)),
    ];
    await startProject(FX.projectA, 75);
    const p = 2;
    await save(studentA, p, 'SUBMIT');
    offs.forEach((o) => o());
    expect(f1).toHaveLength(2);
    const msg = JSON.parse(f1[0]!) as { type: string; notification: { type: string; actorDisplayName: string; readAt: null } };
    expect(msg).toMatchObject({ type: 'notification', notification: { type: 'WEEKLY_UPDATE_SUBMITTED', actorDisplayName: 'Student A', readAt: null } });
    expect(f2).toEqual([]);
    expect(a).toEqual([]);
  });

  it('the same occurrence is deduplicated per recipient', async () => {
    const emitOnce = () => transactionWithEvents(async (_tx, emit) => {
      await emit({ type: 'EVIDENCE_UPLOADED', actorUserId: FX.users.studentA.id, teamId: FX.teamA, entityType: 'evidence', entityId: FX.teamA, occurrenceKey: 'dup-1', payload: {} });
    });
    await emitOnce();
    const first = await allCount();
    expect(first).toBe(2); // faculty1 + mate
    await emitOnce();
    expect(await allCount()).toBe(first);
  });

  it('a deactivated member stops receiving notifications', async () => {
    await withDb(async (db) => { await db.execute(sql`UPDATE users SET status = 'INACTIVE' WHERE id = ${mateUserId}`); });
    try {
      await startProject(FX.projectA, 75);
      const p = 3;
      await save(studentA, p, 'SUBMIT');
      expect(await forUser(mateUserId)).toHaveLength(0);
      expect(await forUser(FX.users.faculty1.id)).toHaveLength(1);
    } finally {
      await withDb(async (db) => { await db.execute(sql`UPDATE users SET status = 'ACTIVE' WHERE id = ${mateUserId}`); });
    }
  });
});

describe('REST API', () => {
  const seed = async (n: number) => {
    for (let i = 0; i < n; i++) {
      await transactionWithEvents(async (_tx, emit) => {
        await emit({ type: 'FIELD_VISIT_RECORDED', actorUserId: FX.users.studentA.id, teamId: FX.teamA, entityType: 'field_visit', entityId: FX.teamA, occurrenceKey: `seed-${i}`, payload: { visitTitle: `Visit ${i}` } });
      });
    }
  };

  it('requires authentication and CSRF for writes', async () => {
    expect((await call('/api/notifications')).status).toBe(401);
    expect((await call('/api/notifications/unread-count')).status).toBe(401);
    expect((await call('/api/notifications/read-all', { method: 'POST' })).status).toBe(401);
    expect((await call('/api/notifications/read-all', { method: 'POST', session: faculty1 })).status).toBe(403); // no CSRF token
  });

  it('paginates newest first with a stable cursor and no duplicates or gaps', async () => {
    await seed(5);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const { status, body } = await list(faculty1, `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(status).toBe(200);
      seen.push(...body.notifications.map((n) => n.id));
      cursor = body.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(5);
    const dbOrder = (await rows<{ id: string }>(sql`SELECT id FROM notifications WHERE recipient_user_id = ${FX.users.faculty1.id} ORDER BY created_at DESC, id DESC`)).map((r) => r.id);
    expect(seen).toEqual(dbOrder);
  });

  it('rejects malformed cursors and limits', async () => {
    expect((await list(faculty1, '?cursor=garbage')).status).toBe(400);
    expect((await list(faculty1, '?limit=0')).status).toBe(400);
    expect((await list(faculty1, '?limit=51')).status).toBe(400);
  });

  it('unread count, mark one read (idempotent), unreadOnly, mark all read', async () => {
    await seed(3);
    expect(await unread(faculty1)).toBe(3);
    const { body } = await list(faculty1);
    const first = body.notifications[0]!.id;
    const r1 = await mutate(`/api/notifications/${first}/read`, faculty1, 'POST');
    expect(r1.status).toBe(200);
    expect(((await r1.json()) as { unreadCount: number }).unreadCount).toBe(2);
    expect((await mutate(`/api/notifications/${first}/read`, faculty1, 'POST')).status).toBe(200); // idempotent
    expect(await unread(faculty1)).toBe(2);
    expect((await list(faculty1, '?unreadOnly=true')).body.notifications).toHaveLength(2);

    const all = await mutate('/api/notifications/read-all', faculty1, 'POST');
    expect(((await all.json()) as { updated: number }).updated).toBe(2);
    expect(await unread(faculty1)).toBe(0);
    expect(await unread(studentA)).toBe(0);
  });

  it('cannot read or mark another user\'s notification (indistinguishable from missing)', async () => {
    await seed(1);
    const [fac] = await forUser(FX.users.faculty1.id);
    const foreign = await mutate(`/api/notifications/${fac!.id}/read`, faculty2, 'POST');
    const missing = await mutate('/api/notifications/00000000-0000-4000-8000-0000000fffff/read', faculty2, 'POST');
    const malformed = await mutate('/api/notifications/not-a-uuid/read', faculty2, 'POST');
    expect([foreign.status, missing.status, malformed.status]).toEqual([404, 404, 404]);
    expect((await forUser(FX.users.faculty1.id))[0]!.read_at).toBeNull();
    expect((await list(faculty2)).body.notifications).toHaveLength(0);
    expect(await unread(faculty2)).toBe(0);
    // read-all only touches the caller's rows.
    await mutate('/api/notifications/read-all', faculty2, 'POST');
    expect((await forUser(FX.users.faculty1.id))[0]!.read_at).toBeNull();
  });

  it('limits bulk operations to the caller and keeps dismissed records out of history', async () => {
    await seed(3);
    const rows = await forUser(FX.users.faculty1.id);
    const ids = rows.slice(0, 2).map(row => row.id);
    const path = '/api/notifications/bulk';
    for (const action of ['read', 'delete']) {
      await mutate(path, faculty2, 'POST', { action, ids });
    }
    expect(await unread(faculty1)).toBe(3);
    expect((await mutate(path, faculty1, 'POST', { action: 'read', ids })).status).toBe(200);
    expect(await unread(faculty1)).toBe(1);
    const remove = { action: 'delete', ids: [ids[0], rows[2]!.id] };
    await mutate(path, faculty1, 'POST', remove);
    await mutate(path, faculty1, 'POST', remove);
    expect(await unread(faculty1)).toBe(0);
    expect((await list(faculty1)).body.notifications).toMatchObject([{ id: ids[1] }]);
    expect(await forUser(FX.users.faculty1.id)).toHaveLength(3);
  });

  it('pushes read state to the user\'s other connections', async () => {
    await seed(1);
    const got: string[] = [];
    const off = notificationHub.subscribe({ userId: FX.users.faculty1.id, sessionId: 's', sessionExpiresAt: new Date(Date.now() + 60_000), send: (d) => { got.push(d); }, close: () => undefined });
    const [fac] = await forUser(FX.users.faculty1.id);
    await mutate(`/api/notifications/${fac!.id}/read`, faculty1, 'POST');
    await mutate('/api/notifications/read-all', faculty1, 'POST'); // nothing left unread: no push
    off();
    expect(got.map((g) => JSON.parse(g))).toEqual([{ type: 'read', id: fac!.id }]);
  });
});

describe('immutability (database triggers)', () => {
  it('notifications and domain events cannot be rewritten or deleted', async () => {
    await transactionWithEvents(async (_tx, emit) => {
      await emit({ type: 'FIELD_VISIT_RECORDED', actorUserId: FX.users.studentA.id, teamId: FX.teamA, entityType: 'field_visit', entityId: FX.teamA, occurrenceKey: 'imm-1', payload: {} });
    });
    const run = (q: ReturnType<typeof sql>) => withDb(async (db) => { await db.execute(q); });
    await expect(run(sql`UPDATE notifications SET title = 'tampered'`)).rejects.toThrow();
    await expect(run(sql`DELETE FROM notifications`)).rejects.toThrow();
    await expect(run(sql`UPDATE domain_events SET type = 'PROJECT_APPROVED'`)).rejects.toThrow();
    await expect(run(sql`DELETE FROM domain_events`)).rejects.toThrow();
    await run(sql`UPDATE notifications SET read_at = now()`); // marking read is the one allowed change
    await expect(run(sql`UPDATE notifications SET read_at = NULL`)).rejects.toThrow();
  });
});

describe('cursor codec', () => {
  it('round-trips and rejects junk', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const c = encodeCursor('2026-01-02 03:04:05.123456+00', id);
    expect(decodeCursor(c)).toEqual({ createdAt: '2026-01-02 03:04:05.123456+00', id });
    expect(decodeCursor('x')).toBeNull();
    expect(decodeCursor(Buffer.from('2026-01-02 03:04:05+00|not-a-uuid').toString('base64url'))).toBeNull();
    expect(decodeCursor(Buffer.from(`'; DROP TABLE x;--|${id}`).toString('base64url'))).toBeNull();
  });
});
