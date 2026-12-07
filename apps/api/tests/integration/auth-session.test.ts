import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { schema, eq } from '@service-learning/db';
import { db } from '../../src/db';
import { hashSessionToken } from '../../src/security/tokens';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, COOKIE_NAME } from '../support/http';

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
});
// Keep the shared "spare" account pristine between tests.
beforeEach(async () => {
  await db.update(schema.users).set({ status: 'ACTIVE', role: 'STUDENT' }).where(eq(schema.users.id, FX.users.spare.id));
  await db.delete(schema.sessions);
});

describe('login', () => {
  it('creates a server-side session and sets a hardened host-only cookie', async () => {
    const res = await call('/api/auth/login', { method: 'POST', body: { email: FX.users.studentA.email, password: FX.password } });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie')!;
    expect(setCookie).toMatch(new RegExp(`^${COOKIE_NAME}=`));
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/Secure/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\//i);
    expect(setCookie).not.toMatch(/Domain=/i);
    expect(setCookie).toMatch(/Expires=/i);

    const body = (await res.json()) as { user: { role: string }; csrfToken: string };
    expect(body.user.role).toBe('STUDENT');
    expect(body.csrfToken.length).toBeGreaterThan(20);
    expect(JSON.stringify(body)).not.toContain(setCookie.split(';')[0]!.split('=')[1]!); // raw token not in body
  });

  it('stores only the SHA-256 hash of the token', async () => {
    const s = await login(FX.users.studentA.email);
    const rows = await db.select().from(schema.sessions);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.tokenHash).toBe(hashSessionToken(s.token));
    expect(row.tokenHash).not.toBe(s.token);
    expect(JSON.stringify(row)).not.toContain(s.token);
    expect(row.revokedAt).toBeNull();
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(row.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 12 * 3600 * 1000 + 5000);
  });

  it('returns the same generic failure for unknown email, wrong password and inactive accounts', async () => {
    const attempts = [
      { email: 'nobody@e2e.test', password: FX.password },
      { email: FX.users.studentA.email, password: 'wrong-password' },
      { email: FX.users.inactive.email, password: FX.password },
    ];
    const results = [];
    for (const body of attempts) {
      const res = await call('/api/auth/login', { method: 'POST', body });
      expect(res.status).toBe(401);
      expect(res.headers.get('set-cookie')).toBeNull();
      results.push(await res.json());
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
    expect(results[0]).toEqual({ error: 'Invalid credentials' });
    expect(await db.select().from(schema.sessions)).toHaveLength(0);
  });
});

describe('authenticated requests', () => {
  it('rejects requests without a session', async () => {
    const res = await call('/api/me');
    expect(res.status).toBe(401);
  });

  it('resolves identity from the server-side session', async () => {
    const s = await login(FX.users.studentA.email);
    const res = await call('/api/me', { session: s });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { id: string; email: string; role: string }; csrfToken: string };
    expect(body.user.id).toBe(FX.users.studentA.id);
    expect(body.csrfToken).toBe(s.csrf);
  });

  it('includes the project status so the shell needs no extra team calls', async () => {
    const statusFor = async (email: string) => {
      const s = await login(email);
      const body = (await (await call('/api/me', { session: s })).json()) as { user: { projectStatus: string | null } };
      return body.user.projectStatus;
    };
    expect(await statusFor(FX.users.studentA.email)).toBe('APPROVED');
    expect(await statusFor(FX.users.spare.email)).toBeNull();
    expect(await statusFor(FX.users.admin.email)).toBeNull();
  });

  it('includes the student team id so pages skip the /api/teams lookup', async () => {
    const teamIdFor = async (email: string) => {
      const s = await login(email);
      const body = (await (await call('/api/me', { session: s })).json()) as { user: { teamId: string | null } };
      return body.user.teamId;
    };
    expect(await teamIdFor(FX.users.studentA.email)).toBe(FX.teamA);
    expect(await teamIdFor(FX.users.spare.email)).toBeNull();
    expect(await teamIdFor(FX.users.admin.email)).toBeNull();
  });

  it('does not accept Authorization: Bearer as authentication', async () => {
    const s = await login(FX.users.studentA.email);
    const res = await call('/api/me', { headers: { Authorization: `Bearer ${s.token}` } });
    expect(res.status).toBe(401);
  });

  it('rejects a forged / unknown cookie value', async () => {
    const res = await call('/api/me', { session: { cookie: `${COOKIE_NAME}=not-a-real-token` } });
    expect(res.status).toBe(401);
  });

  it('ignores client-supplied identity (query string / headers)', async () => {
    const s = await login(FX.users.studentA.email);
    const res = await call(`/api/me?userId=${FX.users.admin.id}`, { session: s, headers: { 'X-User-Id': FX.users.admin.id, 'X-Role': 'ADMIN' } });
    const body = (await res.json()) as { user: { id: string; role: string } };
    expect(body.user.id).toBe(FX.users.studentA.id);
    expect(body.user.role).toBe('STUDENT');
  });
});

describe('logout and revocation', () => {
  it('revokes the session server-side so a stolen token stops working', async () => {
    const s = await login(FX.users.studentA.email);
    expect((await call('/api/me', { session: s })).status).toBe(200);

    const out = await call('/api/auth/logout', { method: 'POST', session: s, csrf: s.csrf });
    expect(out.status).toBe(200);
    expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i);

    const [row] = await db.select().from(schema.sessions);
    expect(row!.revokedAt).not.toBeNull();

    // The *old* token replayed afterwards:
    expect((await call('/api/me', { session: s })).status).toBe(401);
  });

  it('logout without a session is an idempotent no-op', async () => {
    const res = await call('/api/auth/logout', { method: 'POST' });
    expect(res.status).toBe(200);
  });

  it('revoking via the database invalidates the session immediately', async () => {
    const s = await login(FX.users.studentA.email);
    await db.update(schema.sessions).set({ revokedAt: new Date() });
    expect((await call('/api/me', { session: s })).status).toBe(401);
  });

  it('rejects an expired session', async () => {
    const s = await login(FX.users.studentA.email);
    await db.update(schema.sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await call('/api/me', { session: s })).status).toBe(401);
  });
});

describe('account state is read from the database on every request', () => {
  it('rejects a user deactivated after the session was created', async () => {
    const s = await login(FX.users.spare.email);
    expect((await call('/api/me', { session: s })).status).toBe(200);
    await db.update(schema.users).set({ status: 'INACTIVE' }).where(eq(schema.users.id, FX.users.spare.id));
    expect((await call('/api/me', { session: s })).status).toBe(401);
  });

  it('rejects a user deleted after the session was created', async () => {
    const s = await login(FX.users.spare.email);
    await db.delete(schema.studentProfiles).where(eq(schema.studentProfiles.userId, FX.users.spare.id));
    await db.delete(schema.users).where(eq(schema.users.id, FX.users.spare.id));
    expect((await call('/api/me', { session: s })).status).toBe(401);
    // restore for later tests
    await resetAndSeed(process.env.TEST_DATABASE_URL!);
  });

  it('reflects a role change immediately (no stale role)', async () => {
    const s = await login(FX.users.spare.email);
    expect(((await (await call('/api/me', { session: s })).json()) as { user: { role: string } }).user.role).toBe('STUDENT');
    expect((await call('/api/cycles', { session: s, method: 'POST', csrf: s.csrf, body: { name: 'x', academicYear: '2026', department: 'CS', startDate: '2026-01-01', endDate: '2026-02-01' } })).status).toBe(403);

    await db.update(schema.users).set({ role: 'ADMIN' }).where(eq(schema.users.id, FX.users.spare.id));
    expect(((await (await call('/api/me', { session: s })).json()) as { user: { role: string } }).user.role).toBe('ADMIN');
    const created = await call('/api/cycles', { session: s, method: 'POST', csrf: s.csrf, body: { name: 'x', academicYear: '2026', department: 'CS', startDate: '2026-01-01', endDate: '2026-02-01' } });
    expect(created.status).toBe(200);
  });
});
