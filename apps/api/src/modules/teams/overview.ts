import { schema, eq, and, inArray, sql, desc, isNull, isNotNull } from '@service-learning/db';
import { db } from '../../db';
import { describeFill, readTeamSizeSettings } from '../accounts/settings';

export type TeamOverviewQuery = { q?: string; cycleId?: string; archived?: 'exclude' | 'include' | 'only'; page: number; pageSize: number };

/** Admin overview: one page of teams with members, faculty, project and cycle status, and size against the limits. Archived teams are hidden unless asked for. */
export async function listTeamOverview({ q, cycleId, archived = 'exclude', page, pageSize }: TeamOverviewQuery) {
  const t = schema.teams;
  const conditions = [];
  if (archived === 'exclude') conditions.push(isNull(t.archivedAt));
  if (archived === 'only') conditions.push(isNotNull(t.archivedAt));
  if (cycleId) conditions.push(eq(t.cycleId, cycleId));
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    conditions.push(sql`(${t.name} ILIKE ${like} OR EXISTS (
      SELECT 1 FROM ${schema.teamMembers} tm JOIN ${schema.studentProfiles} sp ON sp.id = tm.student_id
      WHERE tm.team_id = ${t.id} AND (sp.name ILIKE ${like} OR sp.roll_number ILIKE ${like})))`);
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(t).where(where) as [{ total: number }];
  const pageRows = await db.select({ team: t, cycle: schema.serviceLearningCycles })
    .from(t)
    .innerJoin(schema.serviceLearningCycles, eq(t.cycleId, schema.serviceLearningCycles.id))
    .where(where)
    .orderBy(desc(t.createdAt), t.name)
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const ids = pageRows.map((r) => r.team.id);
  const settings = await db.transaction((tx) => readTeamSizeSettings(tx));
  if (ids.length === 0) return { teams: [], total, page, pageSize, settings };

  const [members, faculty, projects] = await Promise.all([
    db.select({
      teamId: schema.teamMembers.teamId, studentId: schema.studentProfiles.id, name: schema.studentProfiles.name,
      registerNumber: schema.studentProfiles.rollNumber, className: schema.studentProfiles.section,
    }).from(schema.teamMembers)
      .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
      .where(inArray(schema.teamMembers.teamId, ids)).orderBy(schema.studentProfiles.name),
    db.select({ teamId: schema.facultyAssignments.teamId, facultyId: schema.facultyProfiles.id, name: schema.facultyProfiles.name })
      .from(schema.facultyAssignments)
      .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
      .where(inArray(schema.facultyAssignments.teamId, ids)),
    db.select({ teamId: schema.projects.teamId, status: schema.projects.status })
      .from(schema.projects).where(inArray(schema.projects.teamId, ids)),
  ]);

  const teams = pageRows.map(({ team, cycle }) => {
    const mine = members.filter((m) => m.teamId === team.id);
    return {
      id: team.id, name: team.name, cycleId: cycle.id, cycleName: cycle.name, cycleStatus: cycle.status,
      leaderId: team.leaderId, archivedAt: team.archivedAt,
      members: mine.map((m) => ({ studentId: m.studentId, name: m.name, registerNumber: m.registerNumber, className: m.className, isLeader: m.studentId === team.leaderId })),
      faculty: faculty.filter((f) => f.teamId === team.id).map((f) => ({ facultyId: f.facultyId, name: f.name })),
      projectStatus: projects.find((p) => p.teamId === team.id)?.status ?? null,
      fill: describeFill(mine.length, settings),
      pendingRequest: false, // set by the change-request module
    };
  });
  return { teams, total, page, pageSize, settings };
}
