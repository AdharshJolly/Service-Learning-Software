import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { NOTIFICATION_STREAM_PATH } from '../../src/notifications/ws';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';

/**
 * Pins the HTTP surface. The discovered set comes from the real Hono registration (`app.routes`); the expectation below is the
 * only hand-kept list and lives in tests. Any added, removed, method-changed or path-changed route fails the inventory test,
 * and any change to which roles pass a route's gate fails the access test.
 *
 * Access is observed, not declared: each route is called with a malformed id and an empty body (never a valid mutation).
 * Role middleware runs before validation, so 403 = role refused; anything else (400/404/200) = the gate was passed.
 */
type Role = 'ADMIN' | 'FACULTY' | 'STUDENT';
const ALL: Role[] = ['ADMIN', 'FACULTY', 'STUDENT'];
const A: Role[] = ['ADMIN'];
const S: Role[] = ['STUDENT'];
const F: Role[] = ['FACULTY'];
const SA: Role[] = ['ADMIN', 'STUDENT'];
const FA: Role[] = ['ADMIN', 'FACULTY'];
const SF: Role[] = ['FACULTY', 'STUDENT'];

/** Routes with no session requirement or special session handling; pinned separately from the role table. */
const PUBLIC_ROUTES = [
  'GET /health',
  'GET /health/live',
  'GET /health/ready',
  'POST /api/auth/login',
  'POST /api/auth/accept-invite',
  'POST /api/auth/reset-password',
  'POST /api/auth/logout',
];

/** Authenticated routes: key -> roles that pass the gate. Anonymous callers must get 401 on every one. */
const PROTECTED: Record<string, Role[]> = {
  'GET /api/me': ALL,
  'GET /api/cycles': ALL,
  'POST /api/cycles': A,
  'POST /api/cycles/:id/activate': A,
  'GET /api/me/cycle-access': S,
  'POST /api/edit-access-requests': S,
  'POST /api/edit-access-requests/:id/cancel': S,
  'GET /api/admin/edit-access-requests': A,
  'POST /api/admin/edit-access-requests/:id/approve': A,
  'POST /api/admin/edit-access-requests/:id/reject': A,
  'GET /api/teams': ALL,
  'POST /api/teams': A,
  'GET /api/teams/:id': ALL,
  'PATCH /api/teams/:id': A,
  'GET /api/teams/:id/weekly-updates': ALL,
  'GET /api/teams/:id/monitoring': FA,
  'GET /api/students': A,
  'GET /api/faculty': A,
  'GET /api/faculty/overview': FA,
  'GET /api/users': A,
  'POST /api/users': A,
  'POST /api/users/:id/invite': A,
  'POST /api/users/:id/reset-password': A,
  'POST /api/admin/teams/bulk': A,
  'GET /api/admin/teams': A,
  'GET /api/admin/settings': A,
  'PATCH /api/admin/settings': A,
  'GET /api/admin/classes': A,
  'POST /api/admin/class-groups': A,
  'PATCH /api/admin/class-groups/:id': A,
  'DELETE /api/admin/class-groups/:id': A,
  'PUT /api/admin/students/:id/group': A,
  'PUT /api/admin/faculty-class-assignments': A,
  'GET /api/admin/teams/:id/suggested-faculty': A,
  'POST /api/faculty/team-change-requests': F,
  'GET /api/faculty/team-change-requests': F,
  'GET /api/faculty/teams/:id/change-targets': F,
  'DELETE /api/faculty/team-change-requests/:id': F,
  'GET /api/admin/team-change-requests': A,
  'POST /api/admin/team-change-requests/:id/approve': A,
  'POST /api/admin/team-change-requests/:id/reject': A,
  'POST /api/teams/:id/members': A,
  'DELETE /api/teams/:id/members/:studentId': A,
  'POST /api/teams/:id/members/:studentId/move': A,
  'PATCH /api/users/:id/status': A,
  'DELETE /api/users/:id': A,
  'DELETE /api/teams/:id': A,
  'POST /api/teams/:id/archive': A,
  'POST /api/teams/:id/restore': A,
  'POST /api/projects': S,
  'PATCH /api/projects/:id': S,
  'PATCH /api/projects/:id/status': ALL,
  'PUT /api/projects/:id/community': SA,
  'POST /api/weekly-updates': S,
  'POST /api/weekly-updates/:id/review': F,
  'GET /api/projects/:id/field-visits': ALL,
  'POST /api/projects/:id/field-visits': S,
  'GET /api/field-visits/:id': ALL,
  'PATCH /api/field-visits/:id': S,
  'POST /api/field-visits/:id/evidence': S,
  'GET /api/evidence/:id/file': ALL,
  'DELETE /api/evidence/:id': SA,
  'POST /api/reports/jobs': S,
  'GET /api/reports/jobs/:id': S,
  'GET /api/reports': SF,
  'GET /api/reports/:id': SF,
  'GET /api/reports/:id/file': SF,
  'GET /api/notifications': ALL,
  'GET /api/notifications/unread-count': ALL,
  'POST /api/notifications/bulk': ALL,
  'POST /api/notifications/read-all': ALL,
  'POST /api/notifications/:id/read': ALL,
};

const BAD_ID = 'not-a-uuid';

function discovered(): string[] {
  const keys = new Set<string>();
  for (const r of app.routes) {
    if (r.method === 'ALL') continue; // middleware, not an endpoint
    keys.add(`${r.method} ${r.path}`);
  }
  return [...keys].sort();
}

describe('HTTP route inventory', () => {
  it('registered endpoints match the expected inventory exactly', () => {
    const expected = [...PUBLIC_ROUTES, ...Object.keys(PROTECTED)].sort();
    expect(discovered()).toEqual(expected);
  });

  it('the notification stream is not a Hono route (it is handled before Hono, in index.ts)', () => {
    expect(NOTIFICATION_STREAM_PATH).toBe('/api/notifications/stream');
    expect(discovered().filter((k) => k.endsWith(NOTIFICATION_STREAM_PATH))).toEqual([]);
  });
});

describe('HTTP route access classification', () => {
  const sessions = {} as Record<Role, Session>;

  beforeAll(async () => {
    await resetAndSeed(process.env.TEST_DATABASE_URL!);
    sessions.ADMIN = await login(FX.users.admin.email);
    sessions.FACULTY = await login(FX.users.faculty1.email);
    sessions.STUDENT = await login(FX.users.studentA.email);
  });

  afterAll(async () => {
    await resetAndSeed(process.env.TEST_DATABASE_URL!);
  });

  const send = (key: string, s: Session | null) => {
    const [method, pattern] = key.split(' ') as [string, string];
    const path = pattern.replace(/:[A-Za-z]+/g, BAD_ID);
    if (!s) return call(path, { method, body: method === 'GET' ? undefined : {} });
    return method === 'GET' ? call(path, { method, session: s }) : mutate(path, s, method, {});
  };

  for (const [key, roles] of Object.entries(PROTECTED)) {
    it(`${key} -> ${roles.join(', ')}`, async () => {
      expect((await send(key, null)).status, 'anonymous').toBe(401);
      for (const role of ALL) {
        const status = (await send(key, sessions[role])).status;
        if (roles.includes(role)) expect(status, `${role} should pass the gate`).not.toBe(403);
        else expect(status, `${role} should be refused`).toBe(403);
        expect(status, `${role} must be authenticated`).not.toBe(401);
      }
    });
  }

  it('health endpoints are public', async () => {
    expect((await call('/health/live')).status).toBe(200);
    expect((await call('/health')).status).toBe(200);
  });
});
