import { schema, and, eq, isNull } from '@service-learning/db';
import type { SetPasswordInput } from '@service-learning/validation';
import { db } from '../../db';
import { hashPassword } from '../../auth';
import { createSession } from '../../sessions';
import { deriveCsrfToken } from '../../security/tokens';
import { notificationHub } from '../../notifications/hub';
import type { AppContext } from '../../shared/app-context';
import { recordAudit } from './audit';
import { consumeAccountToken, TokenPurposeMismatch, type AccountTokenPurpose } from './tokens';

export type ActivationResult =
  | { ok: false }
  | { ok: true; token: string; expiresAt: Date; body: { user: { id: string; email: string; role: string }; csrfToken: string } };

type Info = { requestId: string; ip: string };

/**
 * Shared by accept-invite and reset-password. Consumes the single-use token, sets the password, and signs the user in.
 * Every failure (unknown, used, expired, wrong purpose, inactive account) collapses to the same `{ ok: false }` so the
 * response never reveals which case it was. A reset also revokes every existing session of that user.
 */
async function setPasswordWithToken(
  purpose: AccountTokenPurpose,
  { token, password }: SetPasswordInput,
  info: Info,
  { config, sessionEvents: events }: Pick<AppContext, 'config' | 'sessionEvents'>,
): Promise<ActivationResult> {
  const passwordHash = await hashPassword(password); // hash outside the transaction: it is deliberately slow
  const now = new Date();

  const outcome = await db
    .transaction(async (tx) => {
      const consumed = await consumeAccountToken(tx, token, [purpose], now);
      if (!consumed) return null;
      const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, consumed.userId)).limit(1);
      if (!user || user.status !== 'ACTIVE') throw new TokenPurposeMismatch(); // roll back: do not burn the token for a disabled account
      if (purpose === 'INVITE' && user.passwordHash) throw new TokenPurposeMismatch(); // already activated
      await tx.update(schema.users).set({ passwordHash }).where(eq(schema.users.id, user.id));
      let revoked = false;
      if (purpose === 'RESET') {
        const res = await tx
          .update(schema.sessions)
          .set({ revokedAt: now })
          .where(and(eq(schema.sessions.userId, user.id), isNull(schema.sessions.revokedAt)))
          .returning({ id: schema.sessions.id });
        revoked = res.length > 0;
      }
      await recordAudit(tx, {
        actorUserId: user.id,
        action: purpose === 'INVITE' ? 'USER_INVITE_ACCEPTED' : 'USER_PASSWORD_RESET',
        targetUserId: user.id,
      });
      return { user, revoked };
    })
    .catch((err) => {
      if (err instanceof TokenPurposeMismatch) return null;
      throw err;
    });

  if (!outcome) return { ok: false };
  const { user, revoked } = outcome;
  if (revoked) {
    notificationHub.disconnectUser(user.id, 'password_reset');
    events.sessionRevoked({ requestId: info.requestId, userId: user.id, detail: { reason: 'password_reset' } });
  }
  const { token: sessionToken, session } = await createSession(user.id, config.sessionTtlMs, now);
  events.loginSucceeded({ requestId: info.requestId, userId: user.id, ip: info.ip });
  return {
    ok: true,
    token: sessionToken,
    expiresAt: session.expiresAt,
    body: {
      user: { id: user.id, email: user.email, role: user.role },
      csrfToken: deriveCsrfToken(sessionToken, config.sessionSecret),
    },
  };
}

export const acceptInvite = (input: SetPasswordInput, info: Info, ctx: Pick<AppContext, 'config' | 'sessionEvents'>) =>
  setPasswordWithToken('INVITE', input, info, ctx);

export const resetPassword = (input: SetPasswordInput, info: Info, ctx: Pick<AppContext, 'config' | 'sessionEvents'>) =>
  setPasswordWithToken('RESET', input, info, ctx);
