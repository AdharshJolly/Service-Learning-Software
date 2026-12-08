import { schema, eq } from '@service-learning/db';
import type { LoginInput } from '@service-learning/validation';
import { getConfig } from '../../config';
import { db } from '../../db';
import { verifyPassword, verifyAgainstDummy } from '../../auth';
import { createSession, revokeSession } from '../../sessions';
import type { UserRow } from '../../sessions';
import { deriveCsrfToken } from '../../security/tokens';
import type { AppContext } from '../../shared/app-context';
import { enforceRateLimit, resetRateLimit, accountSubject } from '../../rate-limit';
import type { rateLimitContext } from '../../rate-limit/middleware';
import { notificationHub } from '../../notifications/hub';

/**
 * Auth use cases. Relocated verbatim from the route handlers (Milestone L4.5): the same checks, rate-limit calls, session
 * creation and security events run in the same order. Cookie handling stays in the route (it needs the Hono context); the
 * request-derived values (request id, client IP, rate-limit context) are read there and passed in.
 */

type RateLimitCtx = ReturnType<typeof rateLimitContext>;

export type RequestInfo = { requestId: string; ip: string; rateLimit: RateLimitCtx };

export type LoginResult =
  | { ok: false }
  | { ok: true; token: string; expiresAt: Date; body: { user: { id: string; email: string; role: string }; csrfToken: string } };

export async function login({ email, password }: LoginInput, req: RequestInfo, { config, sessionEvents: events }: AppContext): Promise<LoginResult> {
  // The account bucket is keyed by the submitted login (hashed), whether or not the account exists, and is consumed only
  // by FAILED attempts: a correct password always succeeds (spamming a victim's address cannot lock them out) and
  // success clears the bucket. The per-IP bucket (route middleware) still throttles every attempt, fail-closed.
  const accountKey = accountSubject(email);
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);

  // One generic failure for unknown email, bad password and inactive account.
  const loginFailed = async (reason: 'unknown_user' | 'bad_password' | 'inactive', userId?: string): Promise<LoginResult> => {
    events.loginFailed({ requestId: req.requestId, userId, ip: req.ip, reason });
    // Identical for unknown, wrong-password and inactive: the same bucket and the same 429 once it is spent.
    await enforceRateLimit('loginAccount', accountKey, req.rateLimit);
    return { ok: false };
  };
  if (!user) {
    await verifyAgainstDummy(password);
    return await loginFailed('unknown_user');
  }
  // An invited account has no password yet: spend the same time verifying a dummy hash, then fail generically.
  if (!user.passwordHash) {
    await verifyAgainstDummy(password);
    return await loginFailed('bad_password', user.id);
  }
  const isValid = await verifyPassword(user.passwordHash, password);
  if (!isValid) return await loginFailed('bad_password', user.id);
  if (user.status !== 'ACTIVE') return await loginFailed('inactive', user.id);
  await resetRateLimit('loginAccount', accountKey, req.rateLimit);

  const { token, session } = await createSession(user.id, config.sessionTtlMs);
  events.loginSucceeded({ requestId: req.requestId, userId: user.id, ip: req.ip });
  return {
    ok: true,
    token,
    expiresAt: session.expiresAt,
    body: {
      user: { id: user.id, email: user.email, role: user.role },
      csrfToken: deriveCsrfToken(token, config.sessionSecret),
    },
  };
}

export async function logout(session: { id: string; userId: string } | undefined, req: Pick<RequestInfo, 'requestId' | 'ip'>, { sessionEvents: events }: Pick<AppContext, 'sessionEvents'>) {
  if (session) {
    await revokeSession(session.id);
    notificationHub.disconnectSession(session.id, 'logout');
    events.loggedOut({ requestId: req.requestId, userId: session.userId, ip: req.ip });
    events.sessionRevoked({ requestId: req.requestId, userId: session.userId, detail: { reason: 'logout' } });
  }
}

export async function getMe(user: UserRow, sessionToken: string, { config }: Pick<AppContext, 'config'>) {
  let profile = null;
  // Students also get their team's project status, so the app shell can gate its menu without extra calls.
  // Students also get their team id, so pages skip the /api/teams lookup.
  let projectStatus: string | null = null;
  let teamId: string | null = null;
  if (user.role === 'STUDENT') {
    const [p] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id));
    profile = p ?? null;
    if (p) {
      const [row] = await db
        .select({ teamId: schema.teamMembers.teamId, status: schema.projects.status })
        .from(schema.teamMembers)
        .leftJoin(schema.projects, eq(schema.projects.teamId, schema.teamMembers.teamId))
        .where(eq(schema.teamMembers.studentId, p.id));
      teamId = row?.teamId ?? null;
      projectStatus = row?.status ?? null;
    }
  } else if (user.role === 'FACULTY') {
    const [p] = await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id));
    profile = p ?? null;
  } else if (user.role === 'ADMIN') {
    const [p] = await db.select().from(schema.adminProfiles).where(eq(schema.adminProfiles.userId, user.id));
    profile = p ?? null;
  }
  return {
    user: { id: user.id, email: user.email, role: user.role, profile, projectStatus, teamId },
    csrfToken: deriveCsrfToken(sessionToken, config.sessionSecret),
  };
}
