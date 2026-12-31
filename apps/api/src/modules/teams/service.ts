import { schema, eq, and, inArray, ne, isNull } from '@service-learning/db';
import type { CreateTeamInput, UpdateTeamInput, createCycleSchema } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { requireTeamAccess, visibleCycleIds } from '../../access';
import type { UserRow } from '../../sessions';
import { availableTransitions } from '../../domain/project-workflow';
import { assertTeamHasRoom, describeFill, readTeamSizeSettings } from '../accounts/settings';
import { recordAudit } from '../accounts/audit';
import { getCurrentCycle, resolveCycleId } from '../cycles/service';
import { assertCycleOpen, setTeamFaculty } from './rules';
import { canWriteCommunity, canRecordFieldWork } from '../../domain/field-work';

/**
 * Team / cycle use cases. Relocated verbatim from the route handlers (Milestone L4.3): the same checks
 * run in the same order, and the transaction bodies (including the team row lock) are unchanged. Each function returns the
 * JSON response body the route sends.
 */

/** Roll numbers that match no student are rejected rather than silently dropped. */
function assertAllStudentsFound(found: { rollNumber: string }[], requested: string[]) {
  const have = new Set(found.map((f) => f.rollNumber));
  const missing = [...new Set(requested)].filter((r) => !have.has(r));
  if (missing.length > 0) throw new HttpError(400, `Unknown student roll numbers: ${missing.join(', ')}`, 'UNKNOWN_STUDENTS');
}

export async function listCycles(user: UserRow) {
  const visible = await visibleCycleIds(user);
  if (visible?.length === 0) return { cycles: [], currentCycleId: null };
  const cycles = visible
    ? await db.select().from(schema.serviceLearningCycles).where(inArray(schema.serviceLearningCycles.id, visible))
    : await db.select().from(schema.serviceLearningCycles);
  const current = await getCurrentCycle();
  return { cycles, currentCycleId: current?.id ?? null };
}

export async function createCycle(body: ReturnType<typeof createCycleSchema.parse>, actorUserId: string) {
  // The very first cycle becomes current right away; later ones wait as drafts until an admin switches.
  const status = (await getCurrentCycle()) ? 'DRAFT' : 'ACTIVE';
  const cycle = await db.transaction(async (tx) => {
    const [created] = await tx.insert(schema.serviceLearningCycles).values({
      name: body.name,
      academicYear: body.academicYear,
      department: body.department,
      startDate: body.startDate,
      endDate: body.endDate,
      status,
    }).returning();
    if (!created) throw new Error('Cycle insert returned no row');
    const { id: cycleId, name, academicYear, department, startDate, endDate } = created;
    await recordAudit(tx, { actorUserId, action: 'CYCLE_CREATED', metadata: { cycleId, name, academicYear, department, startDate, endDate, status } });
    return created;
  });
  return { cycle };
}

/** Faculty see the running cycle's teams by default; scope 'past' lists their earlier (read-only) cycles instead. */
export async function listTeams(user: UserRow, scope: 'current' | 'past' = 'current') {
  if (user.role === 'FACULTY') {
    const assigned = await db.select({ teamId: schema.facultyAssignments.teamId })
      .from(schema.facultyAssignments)
      .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
      .where(eq(schema.facultyProfiles.userId, user.id));
    const teamIds = assigned.map(a => a.teamId);
    if (teamIds.length === 0) return { teams: [] };
    const inScope = scope === 'past' ? eq(schema.serviceLearningCycles.status, 'COMPLETED') : eq(schema.serviceLearningCycles.status, 'ACTIVE');
    const rows = await db.select({ team: schema.teams }).from(schema.teams)
      .innerJoin(schema.serviceLearningCycles, eq(schema.teams.cycleId, schema.serviceLearningCycles.id))
      .where(and(inArray(schema.teams.id, teamIds), isNull(schema.teams.archivedAt), inScope));
    return { teams: rows.map((r) => r.team) };
  } else if (user.role === 'STUDENT') {
    const membership = await db.select({ teamId: schema.teamMembers.teamId })
      .from(schema.teamMembers)
      .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
      .where(eq(schema.studentProfiles.userId, user.id));
    const teamIds = membership.map(m => m.teamId);
    if (teamIds.length === 0) return { teams: [] };
    const teams = await db.select().from(schema.teams).where(and(inArray(schema.teams.id, teamIds), isNull(schema.teams.archivedAt)));
    return { teams };
  }
  const teams = await db.select().from(schema.teams).where(isNull(schema.teams.archivedAt));
  return { teams };
}

export async function createTeam(body: CreateTeamInput, actorUserId: string) {
  const { name, facultyId, studentRollNumbers } = body;

  const team = await db.transaction(async (tx) => {
    const cycleId = await resolveCycleId(body.cycleId, tx);
    await assertCycleOpen(tx, cycleId);
    const [newTeam] = await tx.insert(schema.teams).values({ name, cycleId }).returning();
    if (!newTeam) throw new Error('Team insert returned no row');

    if (facultyId) await setTeamFaculty(tx, actorUserId, newTeam.id, facultyId);
    let placed: string[] = [];

    if (studentRollNumbers && studentRollNumbers.length > 0) {
      const students = await tx.select().from(schema.studentProfiles).where(inArray(schema.studentProfiles.rollNumber, studentRollNumbers));
      assertAllStudentsFound(students, studentRollNumbers);

      if (students.length > 0) {
        const studentIds = students.map(s => s.id);

        // Check if any of these students are already assigned to ANY team
        const existingMembers = await tx.select().from(schema.teamMembers).where(inArray(schema.teamMembers.studentId, studentIds));
        if (existingMembers.length > 0) {
          const duplicateIds = new Set(existingMembers.map(em => em.studentId));
          const duplicates = students.filter(s => duplicateIds.has(s.id));
          const duplicateRolls = duplicates.map(d => d.rollNumber).join(', ');
          // Rolling back the transaction by throwing
          throw new HttpError(409, `Duplicate assignment: Students [${duplicateRolls}] are already assigned to a team.`, 'STUDENT_ALREADY_ASSIGNED');
        }

        await assertTeamHasRoom(tx, newTeam.id, students.length);
        const membersData = students.map(s => ({
          teamId: newTeam.id,
          studentId: s.id,
        }));
        await tx.insert(schema.teamMembers).values(membersData);
        placed = studentIds;
      }
    }
    await recordAudit(tx, { actorUserId, action: 'TEAM_CREATED', teamId: newTeam.id, metadata: { cycleId, name, studentIds: placed } });
    return newTeam;
  });
  return { team };
}

type TeamTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Projects and weekly updates (and the reviews hanging off them) belong to the team's cycle; moving the team would silently re-parent academic history. */
async function assertCycleUnlocked(tx: TeamTx, teamId: string) {
  const [project] = await tx.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.teamId, teamId)).limit(1);
  const [weekly] = await tx.select({ id: schema.weeklyUpdates.id }).from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.teamId, teamId)).limit(1);
  if (project || weekly) {
    throw new HttpError(409, 'This team already has a project or weekly updates and cannot be moved to another cycle', 'TEAM_CYCLE_LOCKED');
  }
}

/** Overwrite student assignments. Returns the new roster's student ids. */
async function writeRoster(tx: TeamTx, teamId: string, studentRollNumbers: string[]): Promise<string[]> {
  await tx.delete(schema.teamMembers).where(eq(schema.teamMembers.teamId, teamId));
  if (studentRollNumbers.length === 0) return [];
  const students = await tx.select().from(schema.studentProfiles)
    .where(inArray(schema.studentProfiles.rollNumber, studentRollNumbers));
  assertAllStudentsFound(students, studentRollNumbers);
  if (students.length === 0) return [];

  const studentIds = students.map(s => s.id);
  // Check duplicates (excluding this team)
  const existingMembers = await tx.select().from(schema.teamMembers)
    .where(and(inArray(schema.teamMembers.studentId, studentIds), ne(schema.teamMembers.teamId, teamId)));
  if (existingMembers.length > 0) {
    const duplicateIds = new Set(existingMembers.map(em => em.studentId));
    const duplicateRolls = students.filter(s => duplicateIds.has(s.id)).map(d => d.rollNumber).join(', ');
    throw new HttpError(409, `Duplicate assignment: Students [${duplicateRolls}] are already assigned to a team.`, 'STUDENT_ALREADY_ASSIGNED');
  }

  await assertTeamHasRoom(tx, teamId, students.length);
  await tx.insert(schema.teamMembers).values(students.map(s => ({ teamId, studentId: s.id })));
  return studentIds;
}

/** Replaces the whole roster and audits the previous and new members, which is where the membership history lives. */
async function replaceStudents(tx: TeamTx, actorUserId: string, teamId: string, studentRollNumbers: string[]) {
  const before = (await tx.select({ id: schema.teamMembers.studentId }).from(schema.teamMembers).where(eq(schema.teamMembers.teamId, teamId))).map((m) => m.id).sort();
  const after = (await writeRoster(tx, teamId, studentRollNumbers)).sort();
  if (before.join() !== after.join()) {
    await recordAudit(tx, { actorUserId, action: 'TEAM_ROSTER_REPLACED', teamId, metadata: { fromStudentIds: before, toStudentIds: after } });
  }
  return after;
}

async function setLeader(tx: TeamTx, actorUserId: string, teamId: string, previousLeaderId: string | null, leaderId: string | null) {
  let leaderUserId: string | null = null;
  if (leaderId) {
    const [m] = await tx.select({ userId: schema.studentProfiles.userId }).from(schema.teamMembers)
      .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
      .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.teamMembers.studentId, leaderId))).limit(1);
    if (!m) throw new HttpError(400, 'The leader must be a member of the team', 'LEADER_NOT_MEMBER');
    leaderUserId = m.userId;
  }
  const [led] = await tx.update(schema.teams).set({ leaderId }).where(eq(schema.teams.id, teamId)).returning();
  if (previousLeaderId !== leaderId) {
    await recordAudit(tx, {
      actorUserId, action: 'TEAM_LEADER_CHANGED', targetUserId: leaderUserId, teamId,
      metadata: { fromLeaderId: previousLeaderId, toLeaderId: leaderId },
    });
  }
  return led;
}

export async function updateTeam(teamId: string, body: UpdateTeamInput, actorUserId: string) {
  const { name, cycleId, facultyId, studentRollNumbers, leaderId } = body;

  const team = await db.transaction(async (tx) => {
    // Row lock: serializes against weekly-update/project writes (which share-lock the team), so the
    // dependent-record check below cannot go stale before the cycle changes.
    const [current] = await tx.select().from(schema.teams).where(eq(schema.teams.id, teamId)).for('update');
    if (!current) throw new HttpError(404, 'Team not found');
    if (current.archivedAt) throw new HttpError(409, 'This team is archived; restore it before editing', 'TEAM_ARCHIVED');
    if (cycleId && cycleId !== current.cycleId) {
      await assertCycleOpen(tx, cycleId);
      await assertCycleUnlocked(tx, teamId);
    }

    const [updatedTeam] = await tx.update(schema.teams)
      .set({ name, ...(cycleId ? { cycleId } : {}) })
      .where(eq(schema.teams.id, teamId))
      .returning();
    if (!updatedTeam) throw new HttpError(404, 'Team not found');

    if (facultyId !== undefined) await setTeamFaculty(tx, actorUserId, teamId, facultyId);
    const roster = studentRollNumbers ? await replaceStudents(tx, actorUserId, teamId, studentRollNumbers) : null;
    // A leader who is no longer on the replaced roster is cleared, unless the request names a new one.
    const dropped = roster !== null && current.leaderId !== null && !roster.includes(current.leaderId);
    const nextLeaderId = leaderId === undefined && dropped ? null : leaderId;
    if (nextLeaderId === undefined) return updatedTeam;
    return (await setLeader(tx, actorUserId, teamId, current.leaderId, nextLeaderId)) ?? updatedTeam;
  });
  return { team };
}
/** Resolves to null when the team does not exist (after the access check), which the route maps to 404. */
export async function getTeamDetail(user: UserRow, teamId: string) {
  await requireTeamAccess(user, teamId);
  const [team] = await db.select().from(schema.teams).where(eq(schema.teams.id, teamId)).limit(1);
  if (!team) return null;
  const members = await db.select({ student: schema.studentProfiles })
    .from(schema.teamMembers)
    .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
    .where(eq(schema.teamMembers.teamId, teamId));
  const faculty = await db.select({ faculty: schema.facultyProfiles })
    .from(schema.facultyAssignments)
    .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
    .where(eq(schema.facultyAssignments.teamId, teamId));
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.teamId, teamId)).limit(1);
  let community = null;
  if (project) {
    const [c2] = await db.select().from(schema.communities).where(eq(schema.communities.projectId, project.id)).limit(1);
    community = c2 ?? null;
  }
  // Access was verified above, so the actor is related to this team; tell the UI which workflow actions to offer.
  const actions = project ? availableTransitions({ role: user.role, related: true }, project.status) : [];
  // Convenience flags for the UI only; the field-work routes enforce the same rules themselves.
  const fieldWork = {
    canRecordVisits: !!project && !!community && user.role === 'STUDENT' && canRecordFieldWork(project.status),
    canEditCommunity: !!project && canWriteCommunity(user, project.status, !!community).ok,
  };
  // Size against the limits, so the admin team page does not need the whole overview for one badge.
  const settings = await db.transaction((tx) => readTeamSizeSettings(tx));
  const fill = describeFill(members.length, settings);
  return { team, members: members.map(m => m.student), faculty: faculty.map(f => f.faculty), project: project ?? null, community, availableTransitions: actions, fieldWork, fill };
}

/** Every student with the team they belong to (null when unplaced), so pickers need no second roster call. */
export async function listStudents() {
  const rows = await db.select({ student: schema.studentProfiles, teamId: schema.teamMembers.teamId })
    .from(schema.studentProfiles)
    .leftJoin(schema.teamMembers, eq(schema.teamMembers.studentId, schema.studentProfiles.id));
  return { students: rows.map((r) => ({ ...r.student, teamId: r.teamId ?? null })) };
}

export async function listFaculty() {
  const rows = await db.select({ profile: schema.facultyProfiles, status: schema.users.status }).from(schema.facultyProfiles)
    .innerJoin(schema.users, eq(schema.users.id, schema.facultyProfiles.userId));
  return { faculty: rows.map((r) => ({ ...r.profile, status: r.status })) };
}

