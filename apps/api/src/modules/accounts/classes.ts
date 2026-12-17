import { schema, eq, and, inArray, sql } from '@service-learning/db';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { recordAudit } from './audit';
import { resolveCycleId } from '../cycles/service';
import { readTeamSizeSettings, writeTeamSizeSettings, type TeamSizeSettings } from './settings';

export function getSettings(): Promise<TeamSizeSettings> {
  return db.transaction((tx) => readTeamSizeSettings(tx));
}

export function updateSettings(actorUserId: string, next: TeamSizeSettings): Promise<TeamSizeSettings> {
  return db.transaction(async (tx) => {
    const before = await readTeamSizeSettings(tx);
    await writeTeamSizeSettings(tx, next, actorUserId);
    await recordAudit(tx, { actorUserId, action: 'SETTINGS_UPDATED', metadata: { before, after: next } });
    return next;
  });
}

/** Resolves an omitted cycle to the current one and checks it exists. */
async function requireCycle(cycleId?: string): Promise<string> {
  const id = await resolveCycleId(cycleId);
  const [c] = await db.select({ id: schema.serviceLearningCycles.id }).from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, id));
  if (!c) throw new HttpError(404, 'Cycle not found', 'CYCLE_NOT_FOUND');
  return id;
}

/** Classes seen in a cycle (from its teams' students, its groups and its faculty allotments) with groups and covering faculty. */
export async function listClasses(cycleIdInput?: string) {
  const cycleId = await requireCycle(cycleIdInput);
  const students = await db.select({
    id: schema.studentProfiles.id, name: schema.studentProfiles.name, rollNumber: schema.studentProfiles.rollNumber,
    className: schema.studentProfiles.section, groupId: schema.studentProfiles.groupId, teamId: schema.teams.id, teamName: schema.teams.name,
  }).from(schema.teamMembers)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
    .innerJoin(schema.studentProfiles, eq(schema.studentProfiles.id, schema.teamMembers.studentId))
    .where(eq(schema.teams.cycleId, cycleId));
  const groups = await db.select().from(schema.classGroups).where(eq(schema.classGroups.cycleId, cycleId));
  const allot = await db.select({
    id: schema.facultyClassAssignments.id, facultyId: schema.facultyClassAssignments.facultyId, className: schema.facultyClassAssignments.className,
    groupId: schema.facultyClassAssignments.groupId, facultyName: schema.facultyProfiles.name,
  }).from(schema.facultyClassAssignments)
    .innerJoin(schema.facultyProfiles, eq(schema.facultyProfiles.id, schema.facultyClassAssignments.facultyId))
    .where(eq(schema.facultyClassAssignments.cycleId, cycleId));

  const names = new Set<string>([...students.map((s) => s.className ?? ''), ...groups.map((g) => g.className), ...allot.map((a) => a.className)]);
  const classes = [...names].sort((a, b) => a.localeCompare(b)).map((className) => ({
    className: className || '(no class)',
    studentCount: students.filter((s) => (s.className ?? '') === className).length,
    groups: groups.filter((g) => g.className === className).sort((a, b) => a.name.localeCompare(b.name))
      .map((g) => ({ id: g.id, name: g.name, studentCount: students.filter((s) => s.groupId === g.id).length })),
    faculty: allot.filter((a) => a.className === className).map((a) => ({ assignmentId: a.id, facultyId: a.facultyId, name: a.facultyName, groupId: a.groupId })),
    students: students.filter((s) => (s.className ?? '') === className)
      .map((s) => ({ id: s.id, name: s.name, rollNumber: s.rollNumber, groupId: s.groupId, teamId: s.teamId, teamName: s.teamName })),
  }));
  return { classes };
}

export async function createGroup(actorUserId: string, rawInput: { cycleId?: string; className: string; name: string }) {
  const input = { ...rawInput, cycleId: await requireCycle(rawInput.cycleId) };
  return db.transaction(async (tx) => {
    const [dupe] = await tx.select({ id: schema.classGroups.id }).from(schema.classGroups)
      .where(and(eq(schema.classGroups.cycleId, input.cycleId), eq(schema.classGroups.className, input.className), eq(schema.classGroups.name, input.name)));
    if (dupe) throw new HttpError(409, 'That group already exists in this class', 'GROUP_EXISTS');
    const [g] = await tx.insert(schema.classGroups).values(input).returning();
    await recordAudit(tx, { actorUserId, action: 'CLASS_GROUP_CHANGED', metadata: { op: 'create', ...input } });
    return { group: g! };
  });
}

export function renameGroup(actorUserId: string, id: string, name: string) {
  return db.transaction(async (tx) => {
    const [g] = await tx.select().from(schema.classGroups).where(eq(schema.classGroups.id, id));
    if (!g) throw new HttpError(404, 'Group not found', 'NOT_FOUND');
    const [dupe] = await tx.select({ id: schema.classGroups.id }).from(schema.classGroups)
      .where(and(eq(schema.classGroups.cycleId, g.cycleId), eq(schema.classGroups.className, g.className), eq(schema.classGroups.name, name)));
    if (dupe && dupe.id !== id) throw new HttpError(409, 'That group already exists in this class', 'GROUP_EXISTS');
    const [updated] = await tx.update(schema.classGroups).set({ name }).where(eq(schema.classGroups.id, id)).returning();
    await recordAudit(tx, { actorUserId, action: 'CLASS_GROUP_CHANGED', metadata: { op: 'rename', id, from: g.name, to: name } });
    return { group: updated! };
  });
}

/** Deleting a group clears its students' group (FK set null) and removes faculty allotments scoped to it (FK cascade). */
export function deleteGroup(actorUserId: string, id: string) {
  return db.transaction(async (tx) => {
    const [g] = await tx.select().from(schema.classGroups).where(eq(schema.classGroups.id, id));
    if (!g) throw new HttpError(404, 'Group not found', 'NOT_FOUND');
    await tx.delete(schema.classGroups).where(eq(schema.classGroups.id, id));
    await recordAudit(tx, { actorUserId, action: 'CLASS_GROUP_CHANGED', metadata: { op: 'delete', id, name: g.name, className: g.className } });
    return { deleted: true };
  });
}

export function setStudentGroup(actorUserId: string, studentId: string, groupId: string | null) {
  return db.transaction(async (tx) => {
    const [s] = await tx.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.id, studentId));
    if (!s) throw new HttpError(404, 'Student not found', 'NOT_FOUND');
    if (groupId) {
      const [g] = await tx.select().from(schema.classGroups).where(eq(schema.classGroups.id, groupId));
      if (!g) throw new HttpError(404, 'Group not found', 'NOT_FOUND');
      if (g.className !== s.section) throw new HttpError(409, "The group belongs to a different class than the student's", 'GROUP_CLASS_MISMATCH');
    }
    await tx.update(schema.studentProfiles).set({ groupId }).where(eq(schema.studentProfiles.id, studentId));
    await recordAudit(tx, { actorUserId, action: 'CLASS_GROUP_CHANGED', targetUserId: s.userId, metadata: { op: 'assign', studentId, groupId } });
    return { studentId, groupId };
  });
}

/** Replaces the whole set of class/group allotments for one faculty in one cycle. */
export async function setFacultyClassAssignments(actorUserId: string, rawInput: { cycleId?: string; facultyId: string; assignments: { className: string; groupId: string | null }[] }) {
  const input = { ...rawInput, cycleId: await requireCycle(rawInput.cycleId) };
  return db.transaction(async (tx) => {
    const [f] = await tx.select({ id: schema.facultyProfiles.id, userId: schema.facultyProfiles.userId }).from(schema.facultyProfiles).where(eq(schema.facultyProfiles.id, input.facultyId));
    if (!f) throw new HttpError(404, 'Faculty not found', 'NOT_FOUND');
    const groupIds = [...new Set(input.assignments.map((a) => a.groupId).filter((g): g is string => !!g))];
    if (groupIds.length) {
      const found = await tx.select().from(schema.classGroups).where(and(eq(schema.classGroups.cycleId, input.cycleId), inArray(schema.classGroups.id, groupIds)));
      const byId = new Map(found.map((g) => [g.id, g]));
      for (const a of input.assignments) {
        if (!a.groupId) continue;
        const g = byId.get(a.groupId);
        if (!g) throw new HttpError(404, 'Group not found in this cycle', 'NOT_FOUND');
        if (g.className !== a.className) throw new HttpError(409, 'The group does not belong to that class', 'GROUP_CLASS_MISMATCH');
      }
    }
    const seen = new Set<string>();
    const unique = input.assignments.filter((a) => {
      const k = `${a.className}|${a.groupId ?? ''}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    await tx.delete(schema.facultyClassAssignments).where(and(eq(schema.facultyClassAssignments.cycleId, input.cycleId), eq(schema.facultyClassAssignments.facultyId, input.facultyId)));
    if (unique.length) await tx.insert(schema.facultyClassAssignments).values(unique.map((a) => ({ cycleId: input.cycleId, facultyId: input.facultyId, className: a.className, groupId: a.groupId })));
    await recordAudit(tx, { actorUserId, action: 'FACULTY_CLASS_ASSIGNMENT_CHANGED', targetUserId: f.userId, metadata: { cycleId: input.cycleId, count: unique.length } });
    return { facultyId: input.facultyId, assignments: unique };
  });
}

/** Faculty (profile ids) whose class allotment covers any of the classes of the team's students; used to order the faculty picker. */
export async function facultyCoveringTeam(teamId: string): Promise<string[]> {
  const rows = await db.execute(sql`
    SELECT DISTINCT fca.faculty_id AS id
    FROM faculty_class_assignments fca
    JOIN teams t ON t.id = ${teamId} AND t.cycle_id = fca.cycle_id
    JOIN team_members tm ON tm.team_id = t.id
    JOIN student_profiles sp ON sp.id = tm.student_id
    WHERE sp.section = fca.class_name AND (fca.group_id IS NULL OR fca.group_id = sp.group_id)`);
  return (rows as unknown as { id: string }[]).map((r) => r.id);
}
