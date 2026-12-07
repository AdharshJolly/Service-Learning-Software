import { schema, eq } from '@service-learning/db';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { logger } from '../../observability/logger';
import type { AppContext } from '../../shared/app-context';
import { inviteMessage, resetMessage } from '../../mail/templates';
import { recordAudit } from './audit';
import { issueAccountToken, buildAccountLink, type AccountTokenPurpose } from './tokens';

export interface AccountLinkResult {
  emailSent: boolean;
  emailError?: string;
  /** Always returned so the admin can hand the link over when mail is not delivered. */
  link: string;
  purpose: AccountTokenPurpose;
}

/**
 * Issues a fresh INVITE (account still has no password) or RESET (account is active with a password) link, invalidating any
 * earlier unused link of that purpose, then emails it. A mail failure never fails the request.
 */
export async function issueAccountLink(
  actorUserId: string,
  targetId: string,
  purpose: AccountTokenPurpose,
  { config, mailer }: Pick<AppContext, 'config' | 'mailer'>,
): Promise<AccountLinkResult> {
  const issued = await db.transaction(async (tx) => {
    const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, targetId)).for('update');
    if (!user) throw new HttpError(404, 'User not found', 'NOT_FOUND');
    if (user.status !== 'ACTIVE') throw new HttpError(409, 'Reactivate the account first', 'USER_INACTIVE');
    if (purpose === 'INVITE' && user.passwordHash) throw new HttpError(409, 'This account already has a password. Use reset password instead', 'ALREADY_ACTIVATED');
    if (purpose === 'RESET' && !user.passwordHash) throw new HttpError(409, 'This account has not accepted its invite yet. Resend the invite instead', 'NOT_ACTIVATED');

    const [student] = await tx.select({ name: schema.studentProfiles.name }).from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id));
    const [faculty] = await tx.select({ name: schema.facultyProfiles.name }).from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id));
    const [admin] = await tx.select({ name: schema.adminProfiles.name }).from(schema.adminProfiles).where(eq(schema.adminProfiles.userId, user.id));
    const name = student?.name ?? faculty?.name ?? admin?.name ?? user.email;

    const t = await issueAccountToken(tx, { userId: user.id, purpose, createdBy: actorUserId, ttlMs: config.mail.tokenTtlMs });
    await recordAudit(tx, { actorUserId, action: purpose === 'INVITE' ? 'USER_INVITE_SENT' : 'USER_PASSWORD_RESET_ISSUED', targetUserId: user.id, metadata: { reissued: true } });
    return { email: user.email, name, token: t.token };
  });

  const link = buildAccountLink(config.frontendUrl, purpose, issued.token);
  const hours = Math.round(config.mail.tokenTtlMs / 3_600_000);
  const message = purpose === 'INVITE' ? inviteMessage(issued.email, issued.name, link, hours) : resetMessage(issued.email, issued.name, link, hours);
  const sent = await mailer.send(message);
  if (!sent.ok) logger.warn('account link email not sent', { userId: targetId, purpose, provider: mailer.provider, error: sent.error });
  return { emailSent: sent.ok, ...(sent.ok ? {} : { emailError: sent.error }), link, purpose };
}
