import { schema, eq, and, sql } from '@service-learning/db';
import type { BulkSetupInput } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { logger } from '../../observability/logger';
import type { AppContext } from '../../shared/app-context';
import { inviteMessage } from '../../mail/templates';
import { lockTeamForAdd, addMemberTx } from '../teams/members';
import { recordAudit } from './audit';
import { ensureClassGroup } from './service';
import { describeFill, readTeamSizeSettings, type TeamFill } from './settings';
import { issueAccountToken, buildAccountLink } from './tokens';
import type { Tx } from './tx';

export type RowStatus = 'CREATED_USER' | 'REUSED' | 'ERROR' | 'SKIPPED';

export interface InviteInfo { sent: boolean; link: string; error?: string }
export interface BulkRowResult {
  registerNumber: string;
  status: RowStatus;
  code?: string;
  message?: string;
  email?: string;
  invite?: InviteInfo;
}
export interface BulkTeamResult {
  name: string;
  /** OK = saved (or would be saved in a dry run); SKIPPED = a row or the faculty failed, nothing of this team was saved. */
  status: 'OK' | 'SKIPPED';
  teamCreated: boolean;
  faculty?: { email: string; status: 'CREATED_USER' | 'REUSED' | 'ERROR' | 'SKIPPED'; message?: string; invite?: InviteInfo };
  errors: { code: string; message: string }[];
  rows: BulkRowResult[];
  fill?: TeamFill;
}
export interface BulkResult {
  dryRun: boolean;
  summary: { teamsOk: number; teamsSkipped: number; usersCreated: number; studentsPlaced: number; rowErrors: number; invitesSent: number; invitesNotSent: number };
  teams: BulkTeamResult[];
}

/** Thrown inside a team transaction to roll it back (dry run, or a team with a failed row) without being an error. */
class Rollback extends Error {}

interface PendingInvite { userId: string; email: string; name: string; token: string; target: { invite?: InviteInfo } }

const errInfo = (e: unknown) => (e instanceof HttpError ? { code: e.code ?? 'ERROR', message: e.message } : null);

/** Admin bulk setup: creates missing students (and faculty), places them in teams, one transaction per team. */
export async function bulkSetup(actorUserId: string, input: BulkSetupInput, dryRun: boolean, { config, mailer }: Pick<AppContext, 'config' | 'mailer'>): Promise<BulkResult> {
  const [cycle] = await db.select().from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, input.cycleId));
  if (!cycle) throw new HttpError(404, 'Cycle not found', 'CYCLE_NOT_FOUND');
  if (cycle.status === 'COMPLETED') throw new HttpError(409, 'This cycle is completed; its teams cannot gain members', 'CYCLE_COMPLETED');

  // Duplicates across teams of one request cannot be seen by per-team transactions (a dry run rolls each back): catch them up front.
  const regOwner = new Map<string, string>();
  const emailOwner = new Map<string, string>();
  const batchErrors = new Map<string, { code: string; message: string }>(); // `${teamName}|${index}`
  input.teams.forEach((t) => t.students.forEach((s, i) => {
    const regKey = s.registerNumber.toLowerCase();
    const owner = regOwner.get(regKey);
    if (owner !== undefined) {
      batchErrors.set(`${t.name}|${i}`, { code: owner === t.name ? 'DUPLICATE_IN_BATCH' : 'STUDENT_IN_TWO_TEAMS', message: `Register number ${s.registerNumber} appears more than once in this request` });
    } else regOwner.set(regKey, t.name);
    if (s.email) {
      if (emailOwner.has(s.email) && owner === undefined) batchErrors.set(`${t.name}|${i}`, { code: 'DUPLICATE_IN_BATCH', message: `Email ${s.email} appears more than once in this request` });
      else emailOwner.set(s.email, t.name);
    }
  }));

  const pending: PendingInvite[] = [];
  const results: BulkTeamResult[] = [];
  const ttlHours = Math.round(config.mail.tokenTtlMs / 3600_000);

  for (const team of input.teams) {
    const out: BulkTeamResult = { name: team.name, status: 'OK', teamCreated: false, errors: [], rows: [] };
    const teamPending: PendingInvite[] = [];
    try {
      await db.transaction(async (tx) => {
        const settings = await readTeamSizeSettings(tx);
        const teamId = await findOrCreateTeam(tx, cycle.id, team.name, out);
        const row = await lockTeamForAdd(tx, teamId);

        if (team.faculty) await attachFaculty(tx, teamId, team.faculty, out, teamPending, actorUserId, config.mail.tokenTtlMs);

        for (const [i, s] of team.students.entries()) {
          const r: BulkRowResult = { registerNumber: s.registerNumber, status: 'ERROR', ...(s.email ? { email: s.email } : {}) };
          out.rows.push(r);
          const preset = batchErrors.get(`${team.name}|${i}`);
          if (preset) { Object.assign(r, preset); continue; }
          try {
            const res = await placeStudent(tx, row, cycle.id, s, actorUserId, config.mail.tokenTtlMs);
            r.status = res.created ? 'CREATED_USER' : 'REUSED';
            r.email = res.email;
            if (res.created) teamPending.push({ userId: res.userId, email: res.email, name: res.name, token: res.token, target: r });
          } catch (e) {
            const info = errInfo(e);
            if (!info) throw e;
            Object.assign(r, info);
          }
        }

        const size = (await tx.select({ studentId: schema.teamMembers.studentId }).from(schema.teamMembers).where(eq(schema.teamMembers.teamId, teamId))).length;
        out.fill = describeFill(size, settings);
        if (out.errors.length > 0 || out.rows.some((r) => r.status === 'ERROR')) throw new Rollback();
        if (!dryRun) await recordAudit(tx, { actorUserId, action: 'BULK_SETUP_COMMITTED', teamId, metadata: { cycleId: cycle.id, students: team.students.length } });
        else throw new Rollback();
      });
      if (!dryRun) pending.push(...teamPending);
    } catch (e) {
      if (!(e instanceof Rollback)) {
        const info = errInfo(e);
        if (!info) throw e;
        out.errors.push(info);
      }
    }
    const failed = out.errors.length > 0 || out.rows.some((r) => r.status === 'ERROR');
    if (failed) {
      out.status = 'SKIPPED';
      out.teamCreated = false;
      for (const r of out.rows) if (r.status !== 'ERROR') { r.status = 'SKIPPED'; r.message = 'Not saved: another row in this team failed'; }
      for (const r of out.rows) delete r.invite;
      if (out.faculty && out.faculty.status !== 'ERROR') { out.faculty = { email: out.faculty.email, status: 'SKIPPED', message: 'Not saved: the team was skipped' }; }
    }
    results.push(out);
  }

  if (!dryRun) await sendInvites(pending, config.frontendUrl, ttlHours, mailer, actorUserId);

  const all = results.flatMap((t) => t.rows);
  return {
    dryRun,
    summary: {
      teamsOk: results.filter((t) => t.status === 'OK').length,
      teamsSkipped: results.filter((t) => t.status === 'SKIPPED').length,
      usersCreated: all.filter((r) => r.status === 'CREATED_USER').length + results.filter((t) => t.status === 'OK' && t.faculty?.status === 'CREATED_USER').length,
      studentsPlaced: all.filter((r) => r.status === 'CREATED_USER' || r.status === 'REUSED').length,
      rowErrors: all.filter((r) => r.status === 'ERROR').length,
      invitesSent: [...all.map((r) => r.invite), ...results.map((t) => t.faculty?.invite)].filter((i) => i?.sent).length,
      invitesNotSent: [...all.map((r) => r.invite), ...results.map((t) => t.faculty?.invite)].filter((i) => i && !i.sent).length,
    },
    teams: results,
  };
}

async function findOrCreateTeam(tx: Tx, cycleId: string, name: string, out: BulkTeamResult): Promise<string> {
  const [existing] = await tx.select({ id: schema.teams.id }).from(schema.teams)
    .where(and(eq(schema.teams.cycleId, cycleId), sql`lower(${schema.teams.name}) = ${name.toLowerCase()}`));
  if (existing) return existing.id;
  const [created] = await tx.insert(schema.teams).values({ name, cycleId }).returning({ id: schema.teams.id });
  if (!created) throw new Error('team insert returned no row');
  out.teamCreated = true;
  return created.id;
}

async function attachFaculty(tx: Tx, teamId: string, f: { email: string; name?: string | undefined }, out: BulkTeamResult, teamPending: PendingInvite[], actorUserId: string, ttlMs: number) {
  const fail = (code: string, message: string) => { out.faculty = { email: f.email, status: 'ERROR', message }; out.errors.push({ code, message }); };
  const [u] = await tx.select().from(schema.users).where(eq(schema.users.email, f.email));
  let facultyId: string;
  if (u) {
    if (u.role !== 'FACULTY') return fail('FACULTY_EMAIL_NOT_FACULTY', `${f.email} belongs to a ${u.role.toLowerCase()} account, not a faculty member`);
    const [fp] = await tx.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, u.id));
    if (!fp) return fail('FACULTY_PROFILE_MISSING', `${f.email} has no faculty profile`);
    facultyId = fp.id;
    out.faculty = { email: f.email, status: 'REUSED' };
  } else {
    if (!f.name) return fail('FACULTY_NAME_REQUIRED', `${f.email} has no account yet; add the faculty name so one can be created`);
    const [nu] = await tx.insert(schema.users).values({ email: f.email, passwordHash: null, role: 'FACULTY' }).returning();
    if (!nu) throw new Error('user insert returned no row');
    const [fp] = await tx.insert(schema.facultyProfiles).values({ userId: nu.id, name: f.name }).returning();
    if (!fp) throw new Error('faculty profile insert returned no row');
    facultyId = fp.id;
    const issued = await issueAccountToken(tx, { userId: nu.id, purpose: 'INVITE', createdBy: actorUserId, ttlMs });
    await recordAudit(tx, { actorUserId, action: 'USER_CREATED', targetUserId: nu.id, teamId, metadata: { role: 'FACULTY', bulk: true } });
    out.faculty = { email: f.email, status: 'CREATED_USER' };
    teamPending.push({ userId: nu.id, email: f.email, name: f.name, token: issued.token, target: out.faculty });
  }
  const [current] = await tx.select().from(schema.facultyAssignments).where(eq(schema.facultyAssignments.teamId, teamId));
  if (current && current.facultyId !== facultyId) return fail('FACULTY_MISMATCH', 'This team already has a different faculty member; only the admin can change it on the team page');
  if (!current) {
    await tx.insert(schema.facultyAssignments).values({ teamId, facultyId });
    await recordAudit(tx, { actorUserId, action: 'TEAM_FACULTY_CHANGED', teamId, targetUserId: u?.id ?? null, metadata: { facultyId, bulk: true } });
  }
}

async function placeStudent(
  tx: Tx, team: typeof schema.teams.$inferSelect, cycleId: string,
  s: BulkSetupInput['teams'][number]['students'][number], actorUserId: string, ttlMs: number,
): Promise<{ created: boolean; userId: string; email: string; name: string; token: string }> {
  const [found] = await tx.select({ profile: schema.studentProfiles, email: schema.users.email }).from(schema.studentProfiles)
    .innerJoin(schema.users, eq(schema.studentProfiles.userId, schema.users.id))
    .where(eq(schema.studentProfiles.rollNumber, s.registerNumber));

  if (found) {
    if (s.email && s.email !== found.email) throw new HttpError(409, `Register number ${s.registerNumber} belongs to a student with a different email; it was not changed`, 'EMAIL_MISMATCH');
    const [m] = await tx.select().from(schema.teamMembers).where(eq(schema.teamMembers.studentId, found.profile.id));
    if (m) throw new HttpError(409, m.teamId === team.id ? 'Student is already in this team' : 'Student is already in another team; the admin must move them', 'STUDENT_ALREADY_ASSIGNED');
    await addMemberTx(tx, team, found.profile.id, actorUserId, found.profile.userId, 'TEAM_MEMBER_ADDED', { bulk: true });
    return { created: false, userId: found.profile.userId, email: found.email, name: found.profile.name, token: '' };
  }

  const missing = [!s.name && 'name', !s.email && 'email', !s.className && 'class'].filter(Boolean);
  if (missing.length > 0 || !s.name || !s.email || !s.className) throw new HttpError(400, `New student needs ${missing.join(', ')}`, 'MISSING_FIELDS');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email)) throw new HttpError(400, `"${s.email}" is not a valid email`, 'INVALID_EMAIL');
  const [taken] = await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, s.email));
  if (taken) throw new HttpError(409, `An account with ${s.email} already exists with a different register number`, 'EMAIL_TAKEN');

  const [u] = await tx.insert(schema.users).values({ email: s.email, passwordHash: null, role: 'STUDENT' }).returning();
  if (!u) throw new Error('user insert returned no row');
  const groupId = s.groupName ? await ensureClassGroup(tx, cycleId, s.className, s.groupName) : null;
  const [sp] = await tx.insert(schema.studentProfiles).values({ userId: u.id, rollNumber: s.registerNumber, name: s.name, section: s.className, groupId }).returning();
  if (!sp) throw new Error('student profile insert returned no row');
  await addMemberTx(tx, team, sp.id, actorUserId, u.id, 'TEAM_MEMBER_ADDED', { bulk: true });
  const issued = await issueAccountToken(tx, { userId: u.id, purpose: 'INVITE', createdBy: actorUserId, ttlMs });
  await recordAudit(tx, { actorUserId, action: 'USER_CREATED', targetUserId: u.id, teamId: team.id, metadata: { role: 'STUDENT', bulk: true } });
  return { created: true, userId: u.id, email: u.email, name: s.name, token: issued.token };
}

/** Sequential, lightly throttled. After the first failure (usually a quota) the rest are marked not sent but keep their links. */
async function sendInvites(pending: PendingInvite[], frontendUrl: string, ttlHours: number, mailer: AppContext['mailer'], actorUserId: string) {
  const delayMs = mailer.provider === 'log' ? 0 : 300;
  let stopped: string | null = null;
  for (const p of pending) {
    const link = buildAccountLink(frontendUrl, 'INVITE', p.token);
    if (stopped) { p.target.invite = { sent: false, link, error: `Not attempted: ${stopped}` }; continue; }
    const sent = await mailer.send(inviteMessage(p.email, p.name, link, ttlHours));
    if (sent.ok) {
      p.target.invite = { sent: true, link };
      await db.transaction((tx) => recordAudit(tx, { actorUserId, action: 'USER_INVITE_SENT', targetUserId: p.userId })).catch((e) => logger.error('audit write failed', { error: String(e) }));
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    } else {
      stopped = sent.error ?? 'mail provider error';
      logger.warn('bulk invite not sent', { userId: p.userId, provider: mailer.provider, error: sent.error });
      p.target.invite = { sent: false, link, error: sent.error };
    }
  }
}
