import { describe, it, expect, beforeAll } from 'vitest';
import { schema, sql } from '@service-learning/db';
import { db } from '../../src/db';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { rows } from '../support/domain';

let admin: Session;
let fac: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  admin = await login(FX.users.admin.email);
  fac = await login(FX.users.faculty1.email);
});

let n = 0;
async function invitedAdminUser() {
  const [u] = await db.insert(schema.users).values({ email: `links${++n}@example.test`, passwordHash: null, role: 'ADMIN' }).returning();
  await db.insert(schema.adminProfiles).values({ userId: u!.id, name: 'Links Admin' });
  return u!;
}
const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
const body = async (res: Response) => (await res.json()) as Record<string, any>;

describe('resend invite', () => {
  it('returns a working link, invalidates the previous one and audits it', async () => {
    const u = await invitedAdminUser();
    const first = await body(await mutate(`/api/users/${u.id}/invite`, admin, 'POST', {}));
    const second = await body(await mutate(`/api/users/${u.id}/invite`, admin, 'POST', {}));
    expect(first.link).toContain('/accept-invite?token=');
    expect(second.emailSent).toBeDefined();

    const stale = await call('/api/auth/accept-invite', { method: 'POST', body: { token: tokenOf(first.link), password: 'a-good-password' } });
    expect(stale.status).toBe(400);
    const ok = await call('/api/auth/accept-invite', { method: 'POST', body: { token: tokenOf(second.link), password: 'a-good-password' } });
    expect(ok.status).toBe(200);

    const audit = await rows<{ action: string }>(sql`SELECT action FROM audit_events WHERE target_user_id = ${u.id}`);
    expect(audit.filter((a) => a.action === 'USER_INVITE_SENT')).toHaveLength(2);
  });

  it('accepts an invite from a browser that already holds another session, without a CSRF token', async () => {
    const u = await invitedAdminUser();
    const link = (await body(await mutate(`/api/users/${u.id}/invite`, admin, 'POST', {}))).link as string;
    const res = await call('/api/auth/accept-invite', { method: 'POST', session: admin, body: { token: tokenOf(link), password: 'a-good-password' } });
    expect(res.status).toBe(200);
  });

  it('refuses an account that already has a password', async () => {
    const res = await mutate(`/api/users/${FX.users.studentA.id}/invite`, admin, 'POST', {});
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('ALREADY_ACTIVATED');
  });

  it('404s for an unknown user and 403s for faculty', async () => {
    expect((await mutate('/api/users/00000000-0000-4000-8000-000000000999/invite', admin, 'POST', {})).status).toBe(404);
    expect((await mutate(`/api/users/${FX.users.studentA.id}/invite`, fac, 'POST', {})).status).toBe(403);
  });
});

describe('reset password', () => {
  it('issues a link that sets a new password and revokes existing sessions', async () => {
    const victim = await login(FX.users.studentB.email);
    expect((await call('/api/me', { session: victim })).status).toBe(200);

    const res = await mutate(`/api/users/${FX.users.studentB.id}/reset-password`, admin, 'POST', {});
    expect(res.status).toBe(200);
    const { link } = await body(res);
    expect(link).toContain('/reset-password?token=');

    const done = await call('/api/auth/reset-password', { method: 'POST', body: { token: tokenOf(link), password: 'brand-new-password' } });
    expect(done.status).toBe(200);
    expect((await call('/api/me', { session: victim })).status).toBe(401);
    const audit = await rows<{ action: string }>(sql`SELECT action FROM audit_events WHERE target_user_id = ${FX.users.studentB.id}`);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['USER_PASSWORD_RESET_ISSUED', 'USER_PASSWORD_RESET']));
  });

  it('refuses an account that has not accepted its invite', async () => {
    const u = await invitedAdminUser();
    const res = await mutate(`/api/users/${u.id}/reset-password`, admin, 'POST', {});
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('NOT_ACTIVATED');
  });
});

describe('user list', () => {
  it('flags invited accounts and includes admin names', async () => {
    const u = await invitedAdminUser();
    const list = await body(await call(`/api/users?q=${encodeURIComponent(u.email)}`, { session: admin }));
    expect(list.users[0]).toMatchObject({ id: u.id, invited: true, name: 'Links Admin' });
    const seeded = await body(await call(`/api/users?q=${encodeURIComponent(FX.users.studentA.email)}`, { session: admin }));
    expect(seeded.users[0].invited).toBe(false);
  });
});
