import { Hono, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { db, schema, eq, and, inArray, ne } from '@service-learning/db';
import { decrypt, encrypt, verifyPassword } from './auth';
import { zValidator } from '@hono/zod-validator';
import {
  loginSchema,
  createCycleSchema,
  createTeamSchema,
  updateTeamSchema,
  createReportingPeriodSchema,
  weeklyUpdateSchema,
  facultyReviewSchema,
  createProjectSchema,
  updateProjectStatusSchema,
  updateProjectSchema
} from '@service-learning/validation';

type UserRow = typeof schema.users.$inferSelect;
type Env = { Variables: { user: UserRow } };

const app = new Hono<Env>();

app.use('*', cors({
  origin: ['http://localhost:3000'],
  credentials: true,
}));

// Authorization Middleware
const authMiddleware: MiddlewareHandler<Env> = async (c, next) => {
  const token = getCookie(c, 'session') || c.req.header('Authorization')?.split(' ')[1];
  if (!token) return c.json({ error: 'Unauthorized' }, 401);
  const payload = await decrypt(token);
  if (!payload) return c.json({ error: 'Invalid token' }, 401);

  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, payload.userId)).limit(1);
  if (!user || user.status !== 'ACTIVE') {
    return c.json({ error: 'User is inactive or deleted' }, 401);
  }

  c.set('user', user);
  await next();
};

const roleMiddleware = (allowedRoles: string[]): MiddlewareHandler<Env> => async (c, next) => {
  const user = c.get('user');
  if (!user || !allowedRoles.includes(user.role)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  await next();
};

const routes = app
  .post('/api/auth/login', zValidator('json', loginSchema), async (c) => {
    const { email, password } = c.req.valid('json');
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);

    if (!user || user.status !== 'ACTIVE') {
      return c.json({ error: 'Invalid credentials' }, 401);
    }

    const isValid = await verifyPassword(user.passwordHash, password);
    if (!isValid) {
      return c.json({ error: 'Invalid credentials' }, 401);
    }

    const token = await encrypt({ userId: user.id, role: user.role, email: user.email });
    setCookie(c, 'session', token, { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7 });
    return c.json({ user: { id: user.id, email: user.email, role: user.role } });
  })
  .post('/api/auth/logout', (c) => {
    deleteCookie(c, 'session', { path: '/' });
    return c.json({ success: true });
  })
  .get('/api/me', authMiddleware, async (c) => {
    const user = c.get('user') as UserRow;
    let profile = null;
    if (user.role === 'STUDENT') {
      const [p] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id));
      profile = p ?? null;
    } else if (user.role === 'FACULTY') {
      const [p] = await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id));
      profile = p ?? null;
    }
    return c.json({ user: { id: user.id, email: user.email, role: user.role, profile } });
  })
  .get('/api/cycles', authMiddleware, async (c) => {
    const cycles = await db.select().from(schema.serviceLearningCycles);
    return c.json({ cycles });
  })
  .post('/api/cycles', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createCycleSchema), async (c) => {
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
  })
  .get('/api/teams', authMiddleware, async (c) => {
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
  })
  .post('/api/teams', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createTeamSchema), async (c) => {
    const { name, cycleId, facultyId, studentRollNumbers } = c.req.valid('json');
    
    try {
      const team = await db.transaction(async (tx) => {
        const [newTeam] = await tx.insert(schema.teams).values({ name, cycleId }).returning();
        
        if (facultyId) {
          await tx.insert(schema.facultyAssignments).values({
            teamId: newTeam.id,
            facultyId,
          });
        }

        if (studentRollNumbers && studentRollNumbers.length > 0) {
          const students = await tx.select().from(schema.studentProfiles).where(inArray(schema.studentProfiles.rollNumber, studentRollNumbers));
          
          if (students.length > 0) {
            const studentIds = students.map(s => s.id);
            
            // Check if any of these students are already assigned to ANY team
            const existingMembers = await tx.select().from(schema.teamMembers).where(inArray(schema.teamMembers.studentId, studentIds));
            if (existingMembers.length > 0) {
              const duplicateIds = existingMembers.map(em => em.studentId);
              const duplicates = students.filter(s => duplicateIds.includes(s.id));
              const duplicateRolls = duplicates.map(d => d.rollNumber).join(', ');
              // Rolling back the transaction by throwing
              throw new Error(`Duplicate assignment: Students [${duplicateRolls}] are already assigned to a team.`);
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
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  })
  .patch('/api/teams/:id', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', updateTeamSchema), async (c) => {
    const teamId = c.req.param('id');
    const { name, cycleId, facultyId, studentRollNumbers } = c.req.valid('json');

    try {
      const team = await db.transaction(async (tx) => {
        // Update basic team info
        const [updatedTeam] = await tx.update(schema.teams)
          .set({ name, cycleId })
          .where(eq(schema.teams.id, teamId))
          .returning();
        
        if (!updatedTeam) throw new Error("Team not found");

        // Overwrite faculty assignments
        await tx.delete(schema.facultyAssignments).where(eq(schema.facultyAssignments.teamId, teamId));
        if (facultyId) {
          await tx.insert(schema.facultyAssignments).values({ teamId, facultyId });
        }

        // Overwrite student assignments
        if (studentRollNumbers) {
          await tx.delete(schema.teamMembers).where(eq(schema.teamMembers.teamId, teamId));
          
          if (studentRollNumbers.length > 0) {
            const students = await tx.select().from(schema.studentProfiles)
              .where(inArray(schema.studentProfiles.rollNumber, studentRollNumbers));
            
            if (students.length > 0) {
              const studentIds = students.map(s => s.id);
              
              // Check duplicates (excluding this team)
              const existingMembers = await tx.select().from(schema.teamMembers)
                .where(and(inArray(schema.teamMembers.studentId, studentIds), ne(schema.teamMembers.teamId, teamId)));
              
              if (existingMembers.length > 0) {
                const duplicateIds = existingMembers.map(em => em.studentId);
                const duplicates = students.filter(s => duplicateIds.includes(s.id));
                const duplicateRolls = duplicates.map(d => d.rollNumber).join(', ');
                throw new Error(`Duplicate assignment: Students [${duplicateRolls}] are already assigned to a team.`);
              }

              const membersData = students.map(s => ({ teamId, studentId: s.id }));
              await tx.insert(schema.teamMembers).values(membersData);
            }
          }
        }
        
        return updatedTeam;
      });
      return c.json({ team });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  })
  .get('/api/teams/:id', authMiddleware, async (c) => {
    const teamId = c.req.param('id');
    const user = c.get('user') as UserRow;
    if (user.role === 'STUDENT') {
      const mem = await db.select().from(schema.teamMembers)
        .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
        .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.studentProfiles.userId, user.id))).limit(1);
      if (mem.length === 0) return c.json({ error: 'Forbidden' }, 403);
    } else if (user.role === 'FACULTY') {
      const mem = await db.select().from(schema.facultyAssignments)
        .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
        .where(and(eq(schema.facultyAssignments.teamId, teamId), eq(schema.facultyProfiles.userId, user.id))).limit(1);
      if (mem.length === 0) return c.json({ error: 'Forbidden' }, 403);
    }
    const [team] = await db.select().from(schema.teams).where(eq(schema.teams.id, teamId)).limit(1);
    if (!team) return c.json({ error: 'Not found' }, 404);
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
    return c.json({ team, members: members.map(m => m.student), faculty: faculty.map(f => f.faculty), project: project ?? null, community });
  })
  .post('/api/projects', authMiddleware, roleMiddleware(['STUDENT']),
    zValidator('json', createProjectSchema),
    async (c) => {
      const body = c.req.valid('json');
      const user = c.get('user') as UserRow;
      const [profile] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id)).limit(1);
      if (!profile) return c.json({ error: 'Student profile not found' }, 403);
      const mem = await db.select().from(schema.teamMembers)
        .where(and(eq(schema.teamMembers.teamId, body.teamId), eq(schema.teamMembers.studentId, profile.id))).limit(1);
      if (mem.length === 0) return c.json({ error: 'Forbidden' }, 403);

      const [project] = await db.insert(schema.projects).values({
        teamId: body.teamId,
        title: body.title,
        description: body.description,
        status: 'PROPOSED',
      }).returning();
      return c.json({ project });
    })
  .patch('/api/projects/:id/status', authMiddleware, roleMiddleware(['FACULTY', 'ADMIN']), zValidator('json', updateProjectStatusSchema), async (c) => {
    const projectId = c.req.param('id');
    const { status, feedback } = c.req.valid('json');
    const user = c.get('user') as UserRow;

    // Verify project exists
    const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
    if (!project) return c.json({ error: 'Project not found' }, 404);

    // If faculty, verify they are assigned to this team
    if (user.role === 'FACULTY') {
      const [profile] = await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id)).limit(1);
      if (!profile) return c.json({ error: 'Profile not found' }, 403);
      
      const mem = await db.select().from(schema.facultyAssignments)
        .where(and(eq(schema.facultyAssignments.teamId, project.teamId), eq(schema.facultyAssignments.facultyId, profile.id))).limit(1);
      if (mem.length === 0) return c.json({ error: 'Forbidden: You do not oversee this team' }, 403);
    }

    const [updatedProject] = await db.update(schema.projects)
      .set({ status, feedback })
      .where(eq(schema.projects.id, projectId))
      .returning();
      
    return c.json({ project: updatedProject });
  })
  .patch('/api/projects/:id', authMiddleware, roleMiddleware(['STUDENT']), zValidator('json', updateProjectSchema), async (c) => {
    const projectId = c.req.param('id');
    const { title, description } = c.req.valid('json');
    const user = c.get('user') as UserRow;

    // verify project exists
    const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
    if (!project) return c.json({ error: 'Project not found' }, 404);

    // verify student is in this team
    const [profile] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id)).limit(1);
    if (!profile) return c.json({ error: 'Student profile not found' }, 403);
    const mem = await db.select().from(schema.teamMembers)
      .where(and(eq(schema.teamMembers.teamId, project.teamId), eq(schema.teamMembers.studentId, profile.id))).limit(1);
    if (mem.length === 0) return c.json({ error: 'Forbidden' }, 403);

    // Update the project and set status back to PROPOSED
    const [updatedProject] = await db.update(schema.projects)
      .set({ 
        title: title ?? project.title, 
        description: description ?? project.description,
        status: 'PROPOSED' 
      })
      .where(eq(schema.projects.id, projectId))
      .returning();

    return c.json({ project: updatedProject });
  })
  .get('/api/students', authMiddleware, roleMiddleware(['ADMIN', 'FACULTY']), async (c) => {
    const students = await db.select().from(schema.studentProfiles);
    return c.json({ students });
  })
  .get('/api/faculty', authMiddleware, roleMiddleware(['ADMIN']), async (c) => {
    const faculty = await db.select().from(schema.facultyProfiles);
    return c.json({ faculty });
  })
  .get('/api/reporting-periods', authMiddleware, async (c) => {
    const periods = await db.select().from(schema.reportingPeriods);
    return c.json({ periods });
  })
  .post('/api/reporting-periods', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createReportingPeriodSchema), async (c) => {
    const body = c.req.valid('json');
    const [period] = await db.insert(schema.reportingPeriods).values({
      cycleId: body.cycleId,
      weekNumber: body.weekNumber,
      startDate: body.startDate,
      endDate: body.endDate,
      status: 'OPEN',
    }).returning();
    return c.json({ period });
  })
  .get('/api/teams/:id/weekly-updates', authMiddleware, async (c) => {
    const teamId = c.req.param('id');
    const user = c.get('user') as UserRow;
    if (user.role === 'STUDENT') {
      const mem = await db.select().from(schema.teamMembers)
        .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
        .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.studentProfiles.userId, user.id))).limit(1);
      if (mem.length === 0) return c.json({ error: 'Forbidden' }, 403);
    } else if (user.role === 'FACULTY') {
      const mem = await db.select().from(schema.facultyAssignments)
        .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
        .where(and(eq(schema.facultyAssignments.teamId, teamId), eq(schema.facultyProfiles.userId, user.id))).limit(1);
      if (mem.length === 0) return c.json({ error: 'Forbidden' }, 403);
    }
    const updates = await db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.teamId, teamId));
    const updateIds = updates.map(u => u.id);
    let reviews: (typeof schema.facultyReviews.$inferSelect)[] = [];
    if (updateIds.length > 0) {
      reviews = await db.select().from(schema.facultyReviews).where(inArray(schema.facultyReviews.weeklyUpdateId, updateIds));
    }
    return c.json({ updates, reviews });
  })
  .post('/api/weekly-updates', authMiddleware, roleMiddleware(['STUDENT']), zValidator('json', weeklyUpdateSchema), async (c) => {
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;
    const [profile] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id)).limit(1);
    if (!profile) return c.json({ error: 'Student profile not found' }, 403);
    const mem = await db.select().from(schema.teamMembers)
      .where(and(eq(schema.teamMembers.teamId, body.teamId), eq(schema.teamMembers.studentId, profile.id))).limit(1);
    if (mem.length === 0) return c.json({ error: 'Forbidden' }, 403);

    const [team] = await db.select().from(schema.teams).where(eq(schema.teams.id, body.teamId)).limit(1);
    if (!team) return c.json({ error: 'Team not found' }, 404);

    const [period] = await db.select().from(schema.reportingPeriods).where(eq(schema.reportingPeriods.id, body.reportingPeriodId)).limit(1);
    if (!period || period.cycleId !== team.cycleId || period.status !== 'OPEN') {
      return c.json({ error: 'Invalid or closed reporting period' }, 400);
    }

    const targetStatus = body.action === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT';
    const submittedAt = body.action === 'SUBMIT' ? new Date() : null;

    const [existing] = await db.select().from(schema.weeklyUpdates)
      .where(and(eq(schema.weeklyUpdates.teamId, body.teamId), eq(schema.weeklyUpdates.reportingPeriodId, body.reportingPeriodId)))
      .limit(1);

    if (existing && !['DRAFT', 'NEEDS_REVISION'].includes(existing.status)) {
      return c.json({ error: 'Cannot edit a submitted or reviewed update' }, 400);
    }

    let update;
    if (existing) {
      [update] = await db.update(schema.weeklyUpdates).set({
        summary: body.summary,
        workCompleted: body.workCompleted,
        challenges: body.challenges,
        nextSteps: body.nextSteps,
        status: targetStatus as 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION',
        submittedAt,
        submittedById: profile.id,
        updatedAt: new Date(),
      }).where(eq(schema.weeklyUpdates.id, existing.id)).returning();
    } else {
      [update] = await db.insert(schema.weeklyUpdates).values({
        teamId: body.teamId,
        reportingPeriodId: body.reportingPeriodId,
        submittedById: profile.id,
        summary: body.summary,
        workCompleted: body.workCompleted,
        challenges: body.challenges,
        nextSteps: body.nextSteps,
        status: targetStatus as 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION',
        submittedAt,
      }).returning();
    }
    return c.json({ update });
  })
  .post('/api/weekly-updates/:id/review', authMiddleware, roleMiddleware(['FACULTY']), zValidator('json', facultyReviewSchema), async (c) => {
    const updateId = c.req.param('id');
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;

    const [update] = await db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.id, updateId)).limit(1);
    if (!update) return c.json({ error: 'Not found' }, 404);
    if (update.status !== 'SUBMITTED') return c.json({ error: 'Only SUBMITTED updates can be reviewed' }, 400);

    const [profile] = await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id)).limit(1);
    if (!profile) return c.json({ error: 'Faculty profile not found' }, 403);
    const mem = await db.select().from(schema.facultyAssignments)
      .where(and(eq(schema.facultyAssignments.teamId, update.teamId), eq(schema.facultyAssignments.facultyId, profile.id))).limit(1);
    if (mem.length === 0) return c.json({ error: 'Forbidden' }, 403);

    const [review] = await db.insert(schema.facultyReviews).values({
      weeklyUpdateId: updateId,
      facultyId: profile.id,
      remarks: body.remarks,
    }).returning();

    await db.update(schema.weeklyUpdates)
      .set({ status: body.status as 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION', updatedAt: new Date() })
      .where(eq(schema.weeklyUpdates.id, updateId));

    return c.json({ review });
  })
  .get('/health', (c) => c.json({ status: 'ok' }));

export type AppType = typeof routes;

export { app };

export default {
  port: process.env.PORT || 3001,
  fetch: app.fetch,
};
