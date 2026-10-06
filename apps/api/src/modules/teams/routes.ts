import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { schema, eq, and, inArray, ne } from '@service-learning/db';
import { createCycleSchema, createTeamSchema, updateTeamSchema, createReportingPeriodSchema } from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { requireTeamAccess, visibleCycleIds } from '../../access';
import type { UserRow } from '../../sessions';
import { availableTransitions } from '../../domain/project-workflow';
import { canWriteCommunity, canRecordFieldWork } from '../../domain/field-work';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';

type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

/** Roll numbers that match no student are rejected rather than silently dropped. */
function assertAllStudentsFound(found: { rollNumber: string }[], requested: string[]) {
  const have = new Set(found.map((f) => f.rollNumber));
  const missing = [...new Set(requested)].filter((r) => !have.has(r));
  if (missing.length > 0) throw new HttpError(400, `Unknown student roll numbers: ${missing.join(', ')}`, 'UNKNOWN_STUDENTS');
}

export function registerTeamRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.get('/api/cycles', authMiddleware, async (c) => {
    const visible = await visibleCycleIds(c.get('user') as UserRow);
    if (visible && visible.length === 0) return c.json({ cycles: [] });
    const cycles = visible
      ? await db.select().from(schema.serviceLearningCycles).where(inArray(schema.serviceLearningCycles.id, visible))
      : await db.select().from(schema.serviceLearningCycles);
    return c.json({ cycles });
  });
  app.post('/api/cycles', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createCycleSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    const [cycle] = await db.insert(schema.serviceLearningCycles).values({
      name: body.name,
      academicYear: body.academicYear,
      department: body.department,
      startDate: body.startDate,
      endDate: body.endDate,
      status: 'DRAFT',
    }).returning();
    return c.json({ cycle });
  });
  app.get('/api/teams', authMiddleware, async (c) => {
    const user = c.get('user') as UserRow;
    if (user.role === 'FACULTY') {
      const assigned = await db.select({ teamId: schema.facultyAssignments.teamId })
        .from(schema.facultyAssignments)
        .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
        .where(eq(schema.facultyProfiles.userId, user.id));
      const teamIds = assigned.map(a => a.teamId);
      if (teamIds.length === 0) return c.json({ teams: [] });
      const teams = await db.select().from(schema.teams).where(inArray(schema.teams.id, teamIds));
      return c.json({ teams });
    } else if (user.role === 'STUDENT') {
      const membership = await db.select({ teamId: schema.teamMembers.teamId })
        .from(schema.teamMembers)
        .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
        .where(eq(schema.studentProfiles.userId, user.id));
      const teamIds = membership.map(m => m.teamId);
      if (teamIds.length === 0) return c.json({ teams: [] });
      const teams = await db.select().from(schema.teams).where(inArray(schema.teams.id, teamIds));
      return c.json({ teams });
    }
    const teams = await db.select().from(schema.teams);
    return c.json({ teams });
  });
  app.post('/api/teams', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createTeamSchema, validationHook), async (c) => {
    const { name, cycleId, facultyId, studentRollNumbers } = c.req.valid('json');

    const team = await db.transaction(async (tx) => {
      const [newTeam] = await tx.insert(schema.teams).values({ name, cycleId }).returning();
      if (!newTeam) throw new Error('Team insert returned no row');

      if (facultyId) {
        await tx.insert(schema.facultyAssignments).values({
          teamId: newTeam.id,
          facultyId,
        });
      }

      if (studentRollNumbers && studentRollNumbers.length > 0) {
        const students = await tx.select().from(schema.studentProfiles).where(inArray(schema.studentProfiles.rollNumber, studentRollNumbers));
        assertAllStudentsFound(students, studentRollNumbers);

        if (students.length > 0) {
          const studentIds = students.map(s => s.id);

          // Check if any of these students are already assigned to ANY team
          const existingMembers = await tx.select().from(schema.teamMembers).where(inArray(schema.teamMembers.studentId, studentIds));
          if (existingMembers.length > 0) {
            const duplicateIds = existingMembers.map(em => em.studentId);
            const duplicates = students.filter(s => duplicateIds.includes(s.id));
            const duplicateRolls = duplicates.map(d => d.rollNumber).join(', ');
            // Rolling back the transaction by throwing
            throw new HttpError(409, `Duplicate assignment: Students [${duplicateRolls}] are already assigned to a team.`, 'STUDENT_ALREADY_ASSIGNED');
          }

          const membersData = students.map(s => ({
            teamId: newTeam.id,
            studentId: s.id,
          }));
          await tx.insert(schema.teamMembers).values(membersData);
        }
      }
      return newTeam;
    });
    return c.json({ team });
  });
  app.patch('/api/teams/:id', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', updateTeamSchema, validationHook), async (c) => {
    const teamId = c.req.param('id');
    const { name, cycleId, facultyId, studentRollNumbers } = c.req.valid('json');

    const team = await db.transaction(async (tx) => {
      // Row lock: serializes against weekly-update/project writes (which share-lock the team), so the
      // dependent-record check below cannot go stale before the cycle changes.
      const [current] = await tx.select().from(schema.teams).where(eq(schema.teams.id, teamId)).for('update');
      if (!current) throw new HttpError(404, 'Team not found');
      if (cycleId !== current.cycleId) {
        // Projects and weekly updates (and the reviews hanging off them) belong to the team's cycle; moving the
        // team would silently re-parent academic history. Members/faculty assignments are not cycle-bound.
        const [project] = await tx.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.teamId, teamId)).limit(1);
        const [weekly] = await tx.select({ id: schema.weeklyUpdates.id }).from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.teamId, teamId)).limit(1);
        if (project || weekly) {
          throw new HttpError(409, 'This team already has a project or weekly updates and cannot be moved to another cycle', 'TEAM_CYCLE_LOCKED');
        }
      }
      const [updatedTeam] = await tx.update(schema.teams)
        .set({ name, cycleId })
        .where(eq(schema.teams.id, teamId))
        .returning();

      if (!updatedTeam) throw new HttpError(404, 'Team not found');

      // facultyId omitted = unchanged; null = clear; uuid = replace
      if (facultyId !== undefined) {
        await tx.delete(schema.facultyAssignments).where(eq(schema.facultyAssignments.teamId, teamId));
        if (facultyId) {
          await tx.insert(schema.facultyAssignments).values({ teamId, facultyId });
        }
      }

      // Overwrite student assignments
      if (studentRollNumbers) {
        await tx.delete(schema.teamMembers).where(eq(schema.teamMembers.teamId, teamId));

        if (studentRollNumbers.length > 0) {
          const students = await tx.select().from(schema.studentProfiles)
            .where(inArray(schema.studentProfiles.rollNumber, studentRollNumbers));
          assertAllStudentsFound(students, studentRollNumbers);

          if (students.length > 0) {
            const studentIds = students.map(s => s.id);

            // Check duplicates (excluding this team)
            const existingMembers = await tx.select().from(schema.teamMembers)
              .where(and(inArray(schema.teamMembers.studentId, studentIds), ne(schema.teamMembers.teamId, teamId)));

            if (existingMembers.length > 0) {
              const duplicateIds = existingMembers.map(em => em.studentId);
              const duplicates = students.filter(s => duplicateIds.includes(s.id));
              const duplicateRolls = duplicates.map(d => d.rollNumber).join(', ');
              throw new HttpError(409, `Duplicate assignment: Students [${duplicateRolls}] are already assigned to a team.`, 'STUDENT_ALREADY_ASSIGNED');
            }

            const membersData = students.map(s => ({ teamId, studentId: s.id }));
            await tx.insert(schema.teamMembers).values(membersData);
          }
        }
      }

      return updatedTeam;
    });
    return c.json({ team });
  });
  app.get('/api/teams/:id', authMiddleware, async (c) => {
    const teamId = c.req.param('id');
    const user = c.get('user') as UserRow;
    await requireTeamAccess(user, teamId);
    const [team] = await db.select().from(schema.teams).where(eq(schema.teams.id, teamId)).limit(1);
    if (!team) return c.json({ error: 'Not found', code: 'NOT_FOUND' }, 404);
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
    return c.json({ team, members: members.map(m => m.student), faculty: faculty.map(f => f.faculty), project: project ?? null, community, availableTransitions: actions, fieldWork });
  });
  app.get('/api/students', authMiddleware, roleMiddleware(['ADMIN']), async (c) => {
    const students = await db.select().from(schema.studentProfiles);
    return c.json({ students });
  });
  app.get('/api/faculty', authMiddleware, roleMiddleware(['ADMIN']), async (c) => {
    const faculty = await db.select().from(schema.facultyProfiles);
    return c.json({ faculty });
  });
  app.get('/api/reporting-periods', authMiddleware, async (c) => {
    const visible = await visibleCycleIds(c.get('user') as UserRow);
    if (visible && visible.length === 0) return c.json({ periods: [] });
    const periods = visible
      ? await db.select().from(schema.reportingPeriods).where(inArray(schema.reportingPeriods.cycleId, visible))
      : await db.select().from(schema.reportingPeriods);
    return c.json({ periods });
  });
  app.post('/api/reporting-periods', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createReportingPeriodSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    const [cycle] = await db.select().from(schema.serviceLearningCycles).where(eq(schema.serviceLearningCycles.id, body.cycleId)).limit(1);
    if (!cycle) throw new HttpError(404, 'Cycle not found', 'CYCLE_NOT_FOUND');
    if (cycle.status === 'COMPLETED') throw new HttpError(409, 'Cannot add reporting periods to a completed cycle', 'CYCLE_COMPLETED');
    const [period] = await db.insert(schema.reportingPeriods).values({
      cycleId: body.cycleId,
      weekNumber: body.weekNumber,
      startDate: body.startDate,
      endDate: body.endDate,
      status: 'OPEN',
    }).returning();
    return c.json({ period });
  });
}
