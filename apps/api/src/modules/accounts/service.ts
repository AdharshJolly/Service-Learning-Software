import { schema, eq, and } from '@service-learning/db';
import type { CreateUserInput } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { logger } from '../../observability/logger';
import type { AppContext } from '../../shared/app-context';
import { inviteMessage } from '../../mail/templates';
import { lockTeamForAdd, addMemberTx } from '../teams/members';
import { recordAudit } from './audit';
import { issueAccountToken, buildAccountLink } from './tokens';
import type { Tx } from './tx';

export interface CreatedUser {
  id: string;
  email: string;
  role: 'STUDENT' | 'FACULTY' | 'ADMIN';
  name: string;
  teamId: string | null;
}

export interface CreateUserResult {
  user: CreatedUser;
  /** False when the mailer failed (or is the `log` provider): the admin must hand over `inviteLink` instead. */
  emailSent: boolean;
  emailError?: string;
  inviteLink: string;
}

/** Finds or creates the optional group of a class inside a cycle, returning its id. */
export async function ensureClassGroup(tx: Tx, cycleId: string, className: string, groupName: string): Promise<string> {
  const [found] = await tx.select({ id: schema.classGroups.id }).from(schema.classGroups)
    .where(and(eq(schema.classGroups.cycleId, cycleId), eq(schema.classGroups.className, className), eq(schema.classGroups.name, groupName)));
  if (found) return found.id;
  const [created] = await tx.insert(schema.classGroups).values({ cycleId, className, name: groupName })
    .onConflictDoNothing().returning({ id: schema.classGroups.id });
  if (created) return created.id;
  const [again] = await tx.select({ id: schema.classGroups.id }).from(schema.classGroups)
    .where(and(eq(schema.classGroups.cycleId, cycleId), eq(schema.classGroups.className, className), eq(schema.classGroups.name, groupName)));
  if (!again) throw new Error('class group upsert returned no row');
  return again.id;
}

async function assertUnique(tx: Tx, input: CreateUserInput) {
  const [email] = await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, input.email));
  if (email) throw new HttpError(409, 'An account with this email already exists', 'EMAIL_TAKEN');
  if (input.role === 'STUDENT') {
    const [r] = await tx.select({ id: schema.studentProfiles.id }).from(schema.studentProfiles).where(eq(schema.studentProfiles.rollNumber, input.registerNumber));
    if (r) throw new HttpError(409, 'A student with this register number already exists', 'REGISTER_NUMBER_TAKEN');
  }
  if (input.role === 'FACULTY' && input.employeeId) {
    const [r] = await tx.select({ id: schema.facultyProfiles.id }).from(schema.facultyProfiles).where(eq(schema.facultyProfiles.employeeId, input.employeeId));
    if (r) throw new HttpError(409, 'A faculty member with this employee ID already exists', 'EMPLOYEE_ID_TAKEN');
  }
}

/**
 * Admin creates a STUDENT (into an existing team with room), FACULTY or ADMIN account. The user has no password: they get
 * an invite link. Everything (user, profile, membership, token, audit) commits together; the email is sent afterwards and
 * its failure never fails the creation.
 */
export async function createUser(actorUserId: string, input: CreateUserInput, { config, mailer }: Pick<AppContext, 'config' | 'mailer'>): Promise<CreateUserResult> {
  const { user, token } = await db.transaction(async (tx) => {
    const team = input.role === 'STUDENT' ? await lockTeamForAdd(tx, input.teamId) : null; // lock first: capacity cannot change under us
    await assertUnique(tx, input);

    const [u] = await tx.insert(schema.users).values({ email: input.email, passwordHash: null, role: input.role }).returning();
    if (!u) throw new Error('user insert returned no row');
    let teamId: string | null = null;

    if (input.role === 'STUDENT' && team) {
      const groupId = input.groupName ? await ensureClassGroup(tx, team.cycleId, input.className, input.groupName) : null;
      const [sp] = await tx.insert(schema.studentProfiles).values({
        userId: u.id, rollNumber: input.registerNumber, name: input.name, section: input.className, groupId,
      }).returning();
      if (!sp) throw new Error('student profile insert returned no row');
      await addMemberTx(tx, team, sp.id, actorUserId, u.id);
      teamId = team.id;
    } else if (input.role === 'FACULTY') {
      await tx.insert(schema.facultyProfiles).values({ userId: u.id, name: input.name, employeeId: input.employeeId ?? null });
    } else if (input.role === 'ADMIN') {
      await tx.insert(schema.adminProfiles).values({ userId: u.id, name: input.name });
    }

    const issued = await issueAccountToken(tx, { userId: u.id, purpose: 'INVITE', createdBy: actorUserId, ttlMs: config.mail.tokenTtlMs });
    await recordAudit(tx, { actorUserId, action: 'USER_CREATED', targetUserId: u.id, teamId, metadata: { role: input.role } });
    return { user: { id: u.id, email: u.email, role: input.role, name: input.name, teamId } satisfies CreatedUser, token: issued.token };
  });

  const inviteLink = buildAccountLink(config.frontendUrl, 'INVITE', token);
  const sent = await mailer.send(inviteMessage(user.email, user.name, inviteLink, Math.round(config.mail.tokenTtlMs / 3_600_000)));
  if (sent.ok) {
    await db.transaction((tx) => recordAudit(tx, { actorUserId, action: 'USER_INVITE_SENT', targetUserId: user.id })).catch((e) => logger.error('audit write failed', { error: String(e) }));
  } else {
    logger.warn('invite email not sent', { userId: user.id, provider: mailer.provider, error: sent.error });
  }
  return { user, emailSent: sent.ok, ...(sent.ok ? {} : { emailError: sent.error }), inviteLink };
}
