import { describe, it, expect, beforeAll } from 'vitest';
import { schema, eq, sql } from '@service-learning/db';
import { db } from '../../src/db';
import { issueAccountToken, type AccountTokenPurpose } from '../../src/modules/accounts/tokens';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, COOKIE_NAME } from '../support/http';
import { rows } from '../support/domain';

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
});

let n = 0;
async function invitedUser() {
  const email = `invited${++n}@example.test`;
  const [u] = await db.insert(schema.users).values({ email, passwordHash: null, role: 'ADMIN' }).returning();
  await db.insert(schema.adminProfiles).values({ userId: u!.id, name: 'Invited Admin' });
  return u!;
}
const issue = (userId: string, purpose: AccountTokenPurpose, ttlMs = 3600_000) =>
  db.transaction((tx) => issueAccountToken(tx, { userId, purpose, createdBy: null, ttlMs }));
const accept = (token: string, password = 'a-good-password') => call('/api/auth/accept-invite', { method: 'POST', body: { token, password } });
const reset = (token: string, password = 'a-new-password') => call('/api/auth/reset-password', { method: 'POST', body: { token, password } });

describe('accept invite', () => {
  it('sets the password, signs the user in and lets them log in afterwards', async () => {
    const u = await invitedUser();
    const { token } = await issue(u.id, 'INVITE');
    const res = await accept(token);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain(COOKIE_NAME);
    expect(await (await call('/api/auth/login', { method: 'POST', body: { email: u.email, password: 'a-good-password' } })).status).toBe(200);
    const audit = await rows<{ action: string }>(sql`SELECT action FROM audit_events WHERE target_user_id = ${u.id}`);
    expect(audit.map((a) => a.action)).toContain('USER_INVITE_ACCEPTED');
  });

  it('an invited account cannot log in before accepting', async () => {
    const u = await invitedUser();
    const res = await call('/api/auth/login', { method: 'POST', body: { email: u.email, password: 'whatever-123' } });
    expect(res.status).toBe(401);
  });

  it('is single use', async () => {
    const u = await invitedUser();
    const { token } = await issue(u.id, 'INVITE');
    expect((await accept(token)).status).toBe(200);
    expect((await accept(token, 'another-password')).status).toBe(400);
  });

  it('rejects unknown, expired and wrong-purpose tokens with the same generic 400', async () => {
    const u = await invitedUser();
    const expired = await issue(u.id, 'INVITE', -1000);
    const wrong = await issue(u.id, 'RESET');
    const bodies = [];
    for (const t of ['x'.repeat(43), expired.token, wrong.token]) {
      const res = await accept(t);
      expect(res.status).toBe(400);
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1);
    // the wrong-purpose attempt must not burn the reset token
    expect((await reset(wrong.token)).status).toBe(200);
  });

  it('a newer invite invalidates the previous link', async () => {
    const u = await invitedUser();
    const first = await issue(u.id, 'INVITE');
    const second = await issue(u.id, 'INVITE');
    expect((await accept(first.token)).status).toBe(400);
    expect((await accept(second.token)).status).toBe(200);
  });

  it('refuses a short password and does not consume the token', async () => {
    const u = await invitedUser();
    const { token } = await issue(u.id, 'INVITE');
    expect((await accept(token, 'short')).status).toBe(400);
    expect((await accept(token)).status).toBe(200);
  });

  it('does not activate a disabled account and leaves the token unused', async () => {
    const u = await invitedUser();
    await db.update(schema.users).set({ status: 'INACTIVE' }).where(eq(schema.users.id, u.id));
    const { token } = await issue(u.id, 'INVITE');
    expect((await accept(token)).status).toBe(400);
    const [row] = await rows<{ used_at: string | null }>(sql`SELECT used_at FROM account_tokens WHERE user_id = ${u.id}`);
    expect(row?.used_at).toBeNull();
  });
});

describe('reset password', () => {
  it('changes the password and revokes existing sessions', async () => {
    const old = await login(FX.users.faculty2.email);
    const { token } = await issue(FX.users.faculty2.id, 'RESET');
    const res = await reset(token, 'brand-new-password');
    expect(res.status).toBe(200);
    expect((await call('/api/me', { session: old })).status).toBe(401);
    expect((await call('/api/auth/login', { method: 'POST', body: { email: FX.users.faculty2.email, password: FX.password } })).status).toBe(401);
    expect((await call('/api/auth/login', { method: 'POST', body: { email: FX.users.faculty2.email, password: 'brand-new-password' } })).status).toBe(200);
  });

  it('an invite token cannot be used to reset', async () => {
    const u = await invitedUser();
    const { token } = await issue(u.id, 'INVITE');
    expect((await reset(token)).status).toBe(400);
    expect((await accept(token)).status).toBe(200);
  });
});
