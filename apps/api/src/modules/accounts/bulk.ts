import { schema, eq, and, sql } from '@service-learning/db';
import type { BulkSetupInput } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { logger } from '../../observability/logger';
import type { AppContext } from '../../shared/app-context';
import { inviteMessage } from '../../mail/templates';
import { lockTeamForAdd, addMemberTx } from '../teams/members';
import { resolveCycleId } from '../cycles/service';
import { setTeamFaculty } from '../teams/rules';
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

type BatchError = { code: string; message: string };
type StudentInput = BulkSetupInput['teams'][number]['students'][number];
type FacultyTarget = { email: string; name?: string };
/** The batch group: className is always known. groupId is null until a group that does not exist yet is created, inside the first team that is saved. */
interface BatchGroup { className: string; groupId: string | null; createName?: string }

/** Duplicates across teams of one request cannot be seen by per-team transactions (a dry run rolls each back): catch them up front. */
function checkBatchStudent(s: StudentInput, teamName: string, regOwner: Map<string, string>, emailOwner: Map<string, string>): BatchError | null {
  const regKey = s.registerNumber.toLowerCase();
  const owner = regOwner.get(regKey);
  let error: BatchError | null = null;
  if (owner === undefined) regOwner.set(regKey, teamName);
  else error = { code: owner === teamName ? 'DUPLICATE_IN_BATCH' : 'STUDENT_IN_TWO_TEAMS', message: `Register number ${s.registerNumber} appears more than once in this request` };
  if (!s.email) return error;
  if (emailOwner.has(s.email) && owner === undefined) return { code: 'DUPLICATE_IN_BATCH', message: `Email ${s.email} appears more than once in this request` };
  emailOwner.set(s.email, teamName);
  return error;
}

function findBatchDuplicates(teams: BulkSetupInput['teams'], facultyEmail: string): Map<string, BatchError> {
  const regOwner = new Map<string, string>();
  const emailOwner = new Map<string, string>([[facultyEmail, 'faculty']]); // a student cannot reuse the batch faculty's email
  const batchErrors = new Map<string, BatchError>(); // `${teamName}|${index}`
  for (const t of teams) {
    for (const [i, s] of t.students.entries()) {
      const error = checkBatchStudent(s, t.name, regOwner, emailOwner);
      if (error) batchErrors.set(`${t.name}|${i}`, error);
    }
  }
  return batchErrors;
}

interface BulkEnv { actorUserId: string; ttlMs: number; dryRun: boolean; cycleId: string; batchErrors: Map<string, BatchError>; faculty: FacultyTarget; group: BatchGroup; previewFaculty: Set<string> }

const teamFailed = (out: BulkTeamResult) => out.errors.length > 0 || out.rows.some((r) => r.status === 'ERROR');

function markTeamSkipped(out: BulkTeamResult) {
  out.status = 'SKIPPED';
  out.teamCreated = false;
  for (const r of out.rows) if (r.status !== 'ERROR') { r.status = 'SKIPPED'; r.message = 'Not saved: another row in this team failed'; }
  for (const r of out.rows) delete r.invite;
  if (out.faculty && out.faculty.status !== 'ERROR') { out.faculty = { email: out.faculty.email, status: 'SKIPPED', message: 'Not saved: the team was skipped' }; }
}

interface TeamCtx { tx: Tx; group: BatchGroup; teamRow: typeof schema.teams.$inferSelect; teamName: string; env: BulkEnv; out: BulkTeamResult; teamPending: PendingInvite[] }

async function addStudentRow(c: TeamCtx, index: number, s: StudentInput) {
  const { tx, teamRow, teamName, env, out, teamPending } = c;
  const r: BulkRowResult = { registerNumber: s.registerNumber, status: 'ERROR', ...(s.email ? { email: s.email } : {}) };
  out.rows.push(r);
  const preset = env.batchErrors.get(`${teamName}|${index}`);
  if (preset) { Object.assign(r, preset); return; }
  try {
    const res = await placeStudent(tx, teamRow, c.group, s, env.actorUserId, env.ttlMs);
    r.status = res.created ? 'CREATED_USER' : 'REUSED';
    r.email = res.email;
    if (res.created) teamPending.push({ userId: res.userId, email: res.email, name: res.name, token: res.token, target: r });
  } catch (e) {
    const info = errInfo(e);
    if (!info) throw e;
    Object.assign(r, info);
  }
}

async function runTeamTransaction(team: BulkSetupInput['teams'][number], env: BulkEnv, out: BulkTeamResult, teamPending: PendingInvite[]): Promise<string | null> {
  let savedGroupId = env.group.groupId;
  await db.transaction(async (tx) => {
    const settings = await readTeamSizeSettings(tx);
    const teamId = await findOrCreateTeam(tx, env.actorUserId, env.cycleId, team.name, out);
    const row = await lockTeamForAdd(tx, teamId);
    if (row.archivedAt) throw new HttpError(409, `Team "${team.name}" is archived; restore it before adding people`, 'TEAM_ARCHIVED');

    const facultyId = await attachFaculty(tx, teamId, env.faculty, out, teamPending, env.actorUserId, env.ttlMs);
    // A new group is created by the first team that is saved, so a batch where every team is skipped leaves no empty group behind.
    if (!env.dryRun && !savedGroupId && env.group.createName) savedGroupId = await ensureClassGroup(tx, env.cycleId, env.group.className, env.group.createName);
    const group: BatchGroup = { className: env.group.className, groupId: savedGroupId };
    const ctx: TeamCtx = { tx, group, teamRow: row, teamName: team.name, env, out, teamPending };
    await [...team.students.entries()].reduce<Promise<void>>((prev, [i, s]) => prev.then(() => addStudentRow(ctx, i, s)), Promise.resolve());

    const size = (await tx.select({ studentId: schema.teamMembers.studentId }).from(schema.teamMembers).where(eq(schema.teamMembers.teamId, teamId))).length;
    out.fill = describeFill(size, settings);
    if (teamFailed(out) || env.dryRun) throw new Rollback();
    if (facultyId && group.groupId) await grantFacultyCoverage(tx, env.cycleId, facultyId, group.className, group.groupId);
    await recordAudit(tx, { actorUserId: env.actorUserId, action: 'BULK_SETUP_COMMITTED', teamId, metadata: { cycleId: env.cycleId, students: team.students.length } });
  });
  return savedGroupId;
}

/** A dry run rolls every team back, so each would create the new faculty. A real run creates it once and later teams reuse it: preview the same. */
function previewFacultyOnce(out: BulkTeamResult, seen: Set<string>) {
  const f = out.faculty;
  if (f?.status !== 'CREATED_USER') return;
  if (!seen.has(f.email)) { seen.add(f.email); return; }
  out.faculty = { email: f.email, status: 'REUSED' };
}

/** One team in its own transaction. Returns its result and the invites to send (only when it was committed). */
async function processTeam(team: BulkSetupInput['teams'][number], env: BulkEnv): Promise<{ out: BulkTeamResult; invites: PendingInvite[] }> {
  const out: BulkTeamResult = { name: team.name, status: 'OK', teamCreated: false, errors: [], rows: [] };
  const teamPending: PendingInvite[] = [];
  let committed = false;
  try {
    const groupId = await runTeamTransaction(team, env, out, teamPending);
    if (!env.dryRun) env.group.groupId = groupId;
    committed = true;
  } catch (e) {
    if (!(e instanceof Rollback)) {
      const info = errInfo(e);
      if (!info) throw e;
      out.errors.push(info);
    }
  }
  if (teamFailed(out)) markTeamSkipped(out);
  else if (env.dryRun) previewFacultyOnce(out, env.previewFaculty);
  return { out, invites: committed && !env.dryRun ? teamPending : [] };
}

function summarizeBulk(results: BulkTeamResult[]): BulkResult['summary'] {
  const all = results.flatMap((t) => t.rows);
  const invites = [...all.map((r) => r.invite), ...results.map((t) => t.faculty?.invite)];
  return {
    teamsOk: results.filter((t) => t.status === 'OK').length,
    teamsSkipped: results.filter((t) => t.status === 'SKIPPED').length,
    usersCreated: all.filter((r) => r.status === 'CREATED_USER').length + new Set(results.filter((t) => t.status === 'OK' && t.faculty?.status === 'CREATED_USER').map((t) => t.faculty?.email)).size,
    studentsPlaced: all.filter((r) => r.status === 'CREATED_USER' || r.status === 'REUSED').length,
    rowErrors: all.filter((r) => r.status === 'ERROR').length,
    invitesSent: invites.filter((i) => i?.sent).length,
    invitesNotSent: invites.filter((i) => i && !i.sent).length,
  };
}

/** Admin bulk setup: creates missing students (and faculty), places them in teams, one transaction per team. */
export async function bulkSetup(actorUserId: string, input: BulkSetupInput, dryRun: boolean, { config, mailer }: Pick<AppContext, 'config' | 'mailer'>): Promise<BulkResult> {
  const [cycle] = await db.select().from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, await resolveCycleId(input.cycleId)));
  if (!cycle) throw new HttpError(404, 'Cycle not found', 'CYCLE_NOT_FOUND');
  if (cycle.status === 'COMPLETED') throw new HttpError(409, 'This cycle is completed; its teams cannot gain members', 'CYCLE_COMPLETED');

  const faculty = await resolveBatchFaculty(input.faculty);
  const group = await resolveBatchGroup(input.group, cycle.id);
  const env: BulkEnv = { actorUserId, ttlMs: config.mail.tokenTtlMs, dryRun, cycleId: cycle.id, batchErrors: findBatchDuplicates(input.teams, faculty.email), faculty, group, previewFaculty: new Set() };
  const pending: PendingInvite[] = [];
  const results: BulkTeamResult[] = [];
  const ttlHours = Math.round(config.mail.tokenTtlMs / 3_600_000);

  await input.teams.reduce<Promise<void>>((prev, team) => prev.then(async () => {
    const { out, invites } = await processTeam(team, env);
    pending.push(...invites);
    results.push(out);
  }), Promise.resolve());

  if (!dryRun) await sendInvites(pending, config.frontendUrl, ttlHours, mailer, actorUserId);
  return { dryRun, summary: summarizeBulk(results), teams: results };
}

/** An existing faculty is looked up by id and then handled like any other faculty email; a new one is created by the first team that is saved. */
async function resolveBatchFaculty(f: BulkSetupInput['faculty']): Promise<FacultyTarget> {
  if (!('facultyId' in f)) return { email: f.email, name: f.name };
  const [found] = await db.select({ email: schema.users.email }).from(schema.facultyProfiles)
    .innerJoin(schema.users, eq(schema.users.id, schema.facultyProfiles.userId)).where(eq(schema.facultyProfiles.id, f.facultyId));
  if (!found) throw new HttpError(400, 'The selected faculty member was not found', 'FACULTY_NOT_FOUND');
  return { email: found.email };
}

/** The group is resolved once for the whole batch. A dry run never creates it. */
async function resolveBatchGroup(g: BulkSetupInput['group'], cycleId: string): Promise<BatchGroup> {
  if ('groupId' in g) {
    const [found] = await db.select().from(schema.classGroups).where(eq(schema.classGroups.id, g.groupId));
    if (found?.cycleId !== cycleId) throw new HttpError(400, 'The selected group does not exist in this cycle', 'GROUP_NOT_FOUND');
    return { className: found.className, groupId: found.id };
  }
  const [existing] = await db.select({ id: schema.classGroups.id }).from(schema.classGroups)
    .where(and(eq(schema.classGroups.cycleId, cycleId), eq(schema.classGroups.className, g.className), eq(schema.classGroups.name, g.name)));
  return { className: g.className, groupId: existing?.id ?? null, createName: g.name };
}

/** Adds (never replaces) the faculty's coverage of the batch group, in the team's transaction. A lock per faculty and group keeps overlapping requests from adding it twice. */
async function grantFacultyCoverage(tx: Tx, cycleId: string, facultyId: string, className: string, groupId: string) {
  const lockKey = `coverage:${facultyId}:${groupId}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
  const cov = schema.facultyClassAssignments;
  const [have] = await tx.select({ id: cov.id }).from(cov)
    .where(and(eq(cov.cycleId, cycleId), eq(cov.facultyId, facultyId), eq(cov.className, className), eq(cov.groupId, groupId)));
  if (!have) await tx.insert(cov).values({ cycleId, facultyId, className, groupId });
}

async function findOrCreateTeam(tx: Tx, actorUserId: string, cycleId: string, name: string, out: BulkTeamResult): Promise<string> {
  const [existing] = await tx.select({ id: schema.teams.id }).from(schema.teams)
    .where(and(eq(schema.teams.cycleId, cycleId), sql`lower(${schema.teams.name}) = ${name.toLowerCase()}`));
  if (existing) return existing.id;
  const [created] = await tx.insert(schema.teams).values({ name, cycleId }).returning({ id: schema.teams.id });
  if (!created) throw new Error('team insert returned no row');
  await recordAudit(tx, { actorUserId, action: 'TEAM_CREATED', teamId: created.id, metadata: { cycleId, name, bulk: true } });
  out.teamCreated = true;
  return created.id;
}

type FacultyResolution = { facultyId: string } | BatchError;

async function reuseFaculty(tx: Tx, u: typeof schema.users.$inferSelect, email: string, out: BulkTeamResult): Promise<FacultyResolution> {
  if (u.role !== 'FACULTY') return { code: 'FACULTY_EMAIL_NOT_FACULTY', message: `${email} belongs to a ${u.role.toLowerCase()} account, not a faculty member` };
  if (u.status !== 'ACTIVE') return { code: 'FACULTY_INACTIVE', message: `${email} is inactive and cannot supervise a team` };
  const [fp] = await tx.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, u.id));
  if (!fp) return { code: 'FACULTY_PROFILE_MISSING', message: `${email} has no faculty profile` };
  out.faculty = { email, status: 'REUSED' };
  return { facultyId: fp.id };
}

async function createFaculty(
  tx: Tx, teamId: string, f: FacultyTarget, out: BulkTeamResult,
  teamPending: PendingInvite[], actorUserId: string, ttlMs: number,
): Promise<FacultyResolution> {
  if (!f.name) return { code: 'FACULTY_NAME_REQUIRED', message: `${f.email} has no account yet; add the faculty name so one can be created` };
  const [nu] = await tx.insert(schema.users).values({ email: f.email, passwordHash: null, role: 'FACULTY' }).returning();
  if (!nu) throw new Error('user insert returned no row');
  const [fp] = await tx.insert(schema.facultyProfiles).values({ userId: nu.id, name: f.name }).returning();
  if (!fp) throw new Error('faculty profile insert returned no row');
  const issued = await issueAccountToken(tx, { userId: nu.id, purpose: 'INVITE', createdBy: actorUserId, ttlMs });
  await recordAudit(tx, { actorUserId, action: 'USER_CREATED', targetUserId: nu.id, teamId, metadata: { role: 'FACULTY', bulk: true } });
  out.faculty = { email: f.email, status: 'CREATED_USER' };
  teamPending.push({ userId: nu.id, email: f.email, name: f.name, token: issued.token, target: out.faculty });
  return { facultyId: fp.id };
}

async function attachFaculty(tx: Tx, teamId: string, f: FacultyTarget, out: BulkTeamResult, teamPending: PendingInvite[], actorUserId: string, ttlMs: number): Promise<string | null> {
  const fail = (code: string, message: string) => { out.faculty = { email: f.email, status: 'ERROR', message }; out.errors.push({ code, message }); return null; };
  const [u] = await tx.select().from(schema.users).where(eq(schema.users.email, f.email));
  const resolved = u ? await reuseFaculty(tx, u, f.email, out) : await createFaculty(tx, teamId, f, out, teamPending, actorUserId, ttlMs);
  if ('code' in resolved) return fail(resolved.code, resolved.message);
  const { facultyId } = resolved;
  const [current] = await tx.select().from(schema.facultyAssignments).where(eq(schema.facultyAssignments.teamId, teamId));
  if (current && current.facultyId !== facultyId) return fail('FACULTY_MISMATCH', 'This team already has a different faculty member; only the admin can change it on the team page');
  if (!current) await setTeamFaculty(tx, actorUserId, teamId, facultyId, { bulk: true });
  return facultyId;
}

type PlaceResult = { created: boolean; userId: string; email: string; name: string; token: string };

async function placeExistingStudent(
  tx: Tx, team: typeof schema.teams.$inferSelect, found: { profile: typeof schema.studentProfiles.$inferSelect; email: string },
  s: StudentInput, actorUserId: string,
): Promise<PlaceResult> {
  if (s.email && s.email !== found.email) throw new HttpError(409, `Register number ${s.registerNumber} belongs to a student with a different email; it was not changed`, 'EMAIL_MISMATCH');
  const [m] = await tx.select().from(schema.teamMembers).where(eq(schema.teamMembers.studentId, found.profile.id));
  if (m) throw new HttpError(409, m.teamId === team.id ? 'Student is already in this team' : 'Student is already in another team; the admin must move them', 'STUDENT_ALREADY_ASSIGNED');
  await addMemberTx(tx, team, found.profile.id, actorUserId, found.profile.userId, 'TEAM_MEMBER_ADDED', { bulk: true });
  return { created: false, userId: found.profile.userId, email: found.email, name: found.profile.name, token: '' };
}

function isValidEmail(e: string): boolean {
  if (/\s/.test(e)) return false;
  const parts = e.split('@');
  const domain = parts[1] ?? '';
  const dot = domain.lastIndexOf('.');
  return parts.length === 2 && parts[0] !== '' && dot > 0 && dot < domain.length - 1;
}

function requireNewStudentFields(s: StudentInput): { name: string; email: string } {
  const missing = [!s.name && 'name', !s.email && 'email'].filter(Boolean);
  if (missing.length > 0 || !s.name || !s.email) throw new HttpError(400, `New student needs ${missing.join(' and ')}`, 'MISSING_FIELDS');
  if (!isValidEmail(s.email)) throw new HttpError(400, `"${s.email}" is not a valid email`, 'INVALID_EMAIL');
  return { name: s.name, email: s.email };
}

async function createNewStudent(
  tx: Tx, team: typeof schema.teams.$inferSelect, group: BatchGroup, s: StudentInput, actorUserId: string, ttlMs: number,
): Promise<PlaceResult> {
  const { name, email } = requireNewStudentFields(s);
  const [taken] = await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
  if (taken) throw new HttpError(409, `An account with ${email} already exists with a different register number`, 'EMAIL_TAKEN');

  const [u] = await tx.insert(schema.users).values({ email, passwordHash: null, role: 'STUDENT' }).returning();
  if (!u) throw new Error('user insert returned no row');
  const [sp] = await tx.insert(schema.studentProfiles).values({ userId: u.id, rollNumber: s.registerNumber, name, section: group.className, groupId: group.groupId }).returning();
  if (!sp) throw new Error('student profile insert returned no row');
  await addMemberTx(tx, team, sp.id, actorUserId, u.id, 'TEAM_MEMBER_ADDED', { bulk: true });
  const issued = await issueAccountToken(tx, { userId: u.id, purpose: 'INVITE', createdBy: actorUserId, ttlMs });
  await recordAudit(tx, { actorUserId, action: 'USER_CREATED', targetUserId: u.id, teamId: team.id, metadata: { role: 'STUDENT', bulk: true } });
  return { created: true, userId: u.id, email: u.email, name, token: issued.token };
}

async function placeStudent(
  tx: Tx, team: typeof schema.teams.$inferSelect, group: BatchGroup, s: StudentInput, actorUserId: string, ttlMs: number,
): Promise<PlaceResult> {
  const [found] = await tx.select({ profile: schema.studentProfiles, email: schema.users.email }).from(schema.studentProfiles)
    .innerJoin(schema.users, eq(schema.studentProfiles.userId, schema.users.id))
    .where(eq(schema.studentProfiles.rollNumber, s.registerNumber));
  return found ? placeExistingStudent(tx, team, found, s, actorUserId) : createNewStudent(tx, team, group, s, actorUserId, ttlMs);
}
/** Sequential, lightly throttled. After the first failure (usually a quota) the rest are marked not sent but keep their links. */
async function sendInvites(pending: PendingInvite[], frontendUrl: string, ttlHours: number, mailer: AppContext['mailer'], actorUserId: string) {
  const delayMs = mailer.provider === 'log' ? 0 : 300;
  const state: { stopped: string | null } = { stopped: null };
  await pending.reduce<Promise<void>>((prev, p) => prev.then(() => sendOneInvite(p, state, { frontendUrl, ttlHours, mailer, actorUserId, delayMs })), Promise.resolve());
}

async function sendOneInvite(
  p: PendingInvite, state: { stopped: string | null },
  o: { frontendUrl: string; ttlHours: number; mailer: AppContext['mailer']; actorUserId: string; delayMs: number },
) {
  const link = buildAccountLink(o.frontendUrl, 'INVITE', p.token);
  if (state.stopped) { p.target.invite = { sent: false, link, error: `Not attempted: ${state.stopped}` }; return; }
  const sent = await o.mailer.send(inviteMessage(p.email, p.name, link, o.ttlHours));
  if (!sent.ok) {
    state.stopped = sent.error ?? 'mail provider error';
    logger.warn('bulk invite not sent', { userId: p.userId, provider: o.mailer.provider, error: sent.error });
    p.target.invite = { sent: false, link, error: sent.error };
    return;
  }
  p.target.invite = { sent: true, link };
  await db.transaction((tx) => recordAudit(tx, { actorUserId: o.actorUserId, action: 'USER_INVITE_SENT', targetUserId: p.userId })).catch((e) => logger.error('audit write failed', { error: e }));
  if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
}