import { checkReadiness } from './health';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { cors } from 'hono/cors';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { zValidator } from '@hono/zod-validator';
import { schema, eq, and, inArray, ne, isNull, desc } from '@service-learning/db';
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
  updateProjectSchema,
  updateUserStatusSchema,
  uuidParamSchema
} from '@service-learning/validation';
import { getConfig } from './config';
import { db } from './db';
import { verifyPassword, verifyAgainstDummy } from './auth';
import { createSession, resolveSession, revokeSession, type SessionRow, type UserRow } from './sessions';
import { deriveCsrfToken, verifyCsrfToken } from './security/tokens';
import { checkOrigin, MUTATING_METHODS } from './security/origin';
import { securityHeaders } from './security/headers';
import { HttpError } from './errors';
import { emitSecurityEvent } from './observability/security-events';
import { rateLimitByIp, rateLimitByUser, rateLimitContext } from './rate-limit/middleware';
import { enforceRateLimit, resetRateLimit, accountSubject } from './rate-limit';
import { bodyLimit } from 'hono/body-limit';
import { requestContext, clientIp, REQUEST_ID_HEADER } from './observability/request-context';
import { requireTeamAccess, isRelatedToTeam, isTeamMember, loadProjectForActor, visibleCycleIds } from './access';
import { canTransition, availableTransitions, canEditProjectMetadata, type ProjectStatus } from './domain/project-workflow';
import { canWriteCommunity, canRecordFieldWork } from './domain/field-work';
import { registerFieldWorkRoutes } from './field-work';
import { registerNotificationRoutes } from './notifications/routes';
import { notificationHub } from './notifications/hub';
import { transactionWithEvents, periodWeekNumber } from './notifications/recorder';
import type { DomainEventType } from './notifications/events';
import { registerMonitoringRoutes } from './monitoring';
import { registerFacultyOverviewRoutes } from './faculty-overview';
import { registerReportRoutes } from './reports';
import { logger } from './observability/logger';

/**
 * `__Host-` prefix: browsers only accept the cookie if it is Secure, has Path=/ and has no
 * Domain attribute — i.e. it is host-only and cannot be set/overwritten by sibling subdomains.
 */
const SESSION_COOKIE = 'sl_session'; // emitted as __Host-sl_session

export type Env = {
  Variables: {
    user: UserRow;
    session: SessionRow;
    sessionToken: string;
    requestId: string;
  };
};

/** Roll numbers that match no student are rejected rather than silently dropped. */
function assertAllStudentsFound(found: { rollNumber: string }[], requested: string[]) {
  const have = new Set(found.map((f) => f.rollNumber));
  const missing = [...new Set(requested)].filter((r) => !have.has(r));
  if (missing.length > 0) throw new HttpError(400, `Unknown student roll numbers: ${missing.join(', ')}`, 'UNKNOWN_STUDENTS');
}

const config = getConfig();
/** Workflow transitions that notify the team. COMPLETED is deliberately absent: it has no notification in the milestone scope. */
const PROJECT_TRANSITION_EVENTS: Partial<Record<string, DomainEventType>> = {
  PROPOSED: 'PROJECT_SUBMITTED',
  APPROVED: 'PROJECT_APPROVED',
  REJECTED: 'PROJECT_REJECTED',
  IN_PROGRESS: 'PROJECT_STARTED',
};

const app = new Hono<Env>();

/** Every JSON body is validated at the boundary; failures share one client-safe shape. */
const validationHook = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, c: Context) => {
  if (result.success) return;
  const issues = (result.error?.issues ?? []).map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
  return c.json({ error: issues[0]?.message ?? 'Validation failed', code: 'VALIDATION_FAILED', issues }, 400);
};

app.use('*', requestContext());
app.use('*', securityHeaders({ hsts: config.isProduction }));

// Origin allowlist (defence layer independent of CORS, which only governs what browsers may *read*).
app.use('*', async (c, next) => {
  const decision = checkOrigin(c.req.method, c.req.header('Origin'), config.allowedOrigins);
  if (!decision.ok) {
    emitSecurityEvent({ type: 'INVALID_ORIGIN', requestId: c.get('requestId'), ip: clientIp(c, config.proxy.trustProxy), detail: { reason: decision.reason, method: c.req.method, route: c.req.path } });
    return c.json({ error: 'Forbidden', code: decision.reason }, 403);
  }
  await next();
});

// CORS: explicit allowlist from configuration; credentials only ever paired with explicit origins.
app.use('*', cors({
  origin: (origin) => (config.allowedOrigins.includes(origin) ? origin : null),
  credentials: true,
  allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'X-CSRF-Token', REQUEST_ID_HEADER],
  exposeHeaders: [REQUEST_ID_HEADER, 'Retry-After'],
  maxAge: 600,
}));

// Resolve the server-side session (if any) from the cookie. Never trusts client-provided identity.
app.use('*', async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE, 'host');
  if (token) {
    const resolved = await resolveSession(token);
    if (resolved) {
      c.set('sessionToken', token);
      c.set('session', resolved.session);
      c.set('user', resolved.user);
    }
  }
  await next();
});

// CSRF: every state-changing request that carries a valid session must present that session's token.
// (Login has no session yet and is protected by the Origin check; unauthenticated mutations are
// rejected with 401 by authMiddleware, and logout without a session is a harmless idempotent clear.)
app.use('*', async (c, next) => {
  if (MUTATING_METHODS.has(c.req.method) && c.get('session')) {
    const provided = c.req.header('X-CSRF-Token');
    if (!verifyCsrfToken(provided, c.get('sessionToken'), config.sessionSecret)) {
      emitSecurityEvent({ type: 'CSRF_FAILURE', requestId: c.get('requestId'), userId: c.get('user').id, ip: clientIp(c, config.proxy.trustProxy), detail: { method: c.req.method, route: c.req.path } });
      return c.json({ error: 'Forbidden', code: 'CSRF_INVALID' }, 403);
    }
  }
  await next();
});

// Body-size cap for JSON endpoints (uploads are multipart and enforce their own, larger cap).
const jsonBodyLimit = bodyLimit({ maxSize: config.limits.maxJsonBodyBytes, onError: (c) => c.json({ error: 'Request body is too large', code: 'BODY_TOO_LARGE' }, 413) });
app.use('*', async (c, next) => {
  if (MUTATING_METHODS.has(c.req.method) && !(c.req.header('Content-Type') ?? '').toLowerCase().startsWith('multipart/')) return jsonBodyLimit(c, next);
  await next();
});

// General abuse ceiling for authenticated state changes (per user). Fails open if the limiter backend is down.
app.use('*', async (c, next) => {
  if (MUTATING_METHODS.has(c.req.method) && c.get('user')) await enforceRateLimit('mutation', `user:${c.get('user').id}`, rateLimitContext(c as never));
  await next();
});

const authMiddleware: MiddlewareHandler<Env> = async (c, next) => {
  if (!c.get('user')) return c.json({ error: 'Unauthorized', code: 'UNAUTHENTICATED' }, 401);
  await next();
};

const roleMiddleware = (allowedRoles: string[]): MiddlewareHandler<Env> => async (c, next) => {
  const user = c.get('user');
  if (!user || !allowedRoles.includes(user.role)) {
    emitSecurityEvent({ type: 'FORBIDDEN_ACCESS', requestId: c.get('requestId'), userId: user?.id, ip: clientIp(c, config.proxy.trustProxy), detail: { route: c.req.path, reason: 'role' } });
    return c.json({ error: 'Forbidden', code: 'FORBIDDEN' }, 403);
  }
  await next();
};

app.onError((err, c) => {
  if (err instanceof HttpError) {
    if (err.status === 403) {
      emitSecurityEvent({ type: 'FORBIDDEN_ACCESS', requestId: c.get('requestId'), userId: c.get('user')?.id, ip: clientIp(c, config.proxy.trustProxy), detail: { route: c.req.path, code: err.code } });
    }
    for (const [k, v] of Object.entries(err.headers ?? {})) c.header(k, v);
    return c.json({ error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
  }
  // A body the JSON parser rejects is the client's mistake, not a server fault.
  if (err instanceof HTTPException && err.status === 400) return c.json({ error: 'Malformed request body', code: 'VALIDATION_FAILED' }, 400);
  // Postgres constraint violations from postgres-js: map to stable, non-leaky client errors.
  const pgCode = (err as { code?: string }).code;
  if (pgCode === '23505') {
    // Deterministic codes for the invariants the database itself enforces (they win races the app-level checks cannot).
    const constraint = (err as { constraint_name?: string }).constraint_name;
    if (constraint === 'team_members_student_id_unique') return c.json({ error: 'A student is already assigned to a team', code: 'STUDENT_ALREADY_ASSIGNED' }, 409);
    if (constraint === 'weekly_updates_team_period_idx') return c.json({ error: 'Weekly update changed; reload and try again', code: 'WEEKLY_UPDATE_CONFLICT' }, 409);
    if (constraint === 'evidence_visit_content_unique') return c.json({ error: 'This file is already attached to the visit', code: 'EVIDENCE_DUPLICATE' }, 409);
    if (constraint === 'communities_project_id_unique') return c.json({ error: 'Community changed; reload and try again', code: 'COMMUNITY_CONFLICT' }, 409);
    return c.json({ error: 'Resource already exists', code: 'CONFLICT' }, 409);
  }
  if (pgCode === '23503') return c.json({ error: 'Referenced resource does not exist', code: 'REFERENCE_NOT_FOUND' }, 400);
  if (pgCode === '22P02') return c.json({ error: 'Invalid identifier', code: 'VALIDATION_FAILED' }, 400);
  logger.error('unhandled_error', { requestId: c.get('requestId'), method: c.req.method, route: c.req.routePath, error: err });
  return c.json({ error: 'Internal server error', code: 'INTERNAL', requestId: c.get('requestId') }, 500);
});

app
  .post('/api/auth/login', rateLimitByIp('loginIp', true), zValidator('json', loginSchema, validationHook), async (c) => {
    const { email, password } = c.req.valid('json');
    // The account bucket is keyed by the submitted login (hashed), whether or not the account exists, and is consumed only
    // by FAILED attempts: a correct password always succeeds (spamming a victim's address cannot lock them out) and
    // success clears the bucket. The per-IP bucket above still throttles every attempt, fail-closed.
    const accountKey = accountSubject(email);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);

    // One generic failure for unknown email, bad password and inactive account.
    const loginFailed = async (reason: 'unknown_user' | 'bad_password' | 'inactive', userId?: string) => {
      emitSecurityEvent({ type: 'LOGIN_FAILURE', requestId: c.get('requestId'), userId, ip: clientIp(c, config.proxy.trustProxy), detail: { reason } });
      // Identical for unknown, wrong-password and inactive: the same bucket and the same 429 once it is spent.
      await enforceRateLimit('loginAccount', accountKey, rateLimitContext(c as never, true));
      return c.json({ error: 'Invalid credentials' }, 401);
    };
    if (!user) {
      await verifyAgainstDummy(password);
      return await loginFailed('unknown_user');
    }
    const isValid = await verifyPassword(user.passwordHash, password);
    if (!isValid) return await loginFailed('bad_password', user.id);
    if (user.status !== 'ACTIVE') return await loginFailed('inactive', user.id);
    await resetRateLimit('loginAccount', accountKey, rateLimitContext(c as never, true));

    const { token, session } = await createSession(user.id, config.sessionTtlMs);
    setCookie(c, SESSION_COOKIE, token, {
      prefix: 'host', // forces Secure, Path=/, no Domain
      httpOnly: true,
      sameSite: 'Lax',
      expires: session.expiresAt,
    });
    emitSecurityEvent({ type: 'LOGIN_SUCCESS', requestId: c.get('requestId'), userId: user.id, ip: clientIp(c, config.proxy.trustProxy) });
    return c.json({
      user: { id: user.id, email: user.email, role: user.role },
      csrfToken: deriveCsrfToken(token, config.sessionSecret),
    });
  })
  .post('/api/auth/logout', async (c) => {
    const session = c.get('session');
    if (session) {
      await revokeSession(session.id);
      notificationHub.disconnectSession(session.id, 'logout');
      emitSecurityEvent({ type: 'LOGOUT', requestId: c.get('requestId'), userId: session.userId, ip: clientIp(c, config.proxy.trustProxy) });
      emitSecurityEvent({ type: 'SESSION_REVOKED', requestId: c.get('requestId'), userId: session.userId, detail: { reason: 'logout' } });
    }
    deleteCookie(c, SESSION_COOKIE, { prefix: 'host', secure: true, path: '/' });
    return c.json({ success: true });
  })
  .get('/api/me', authMiddleware, async (c) => {
    const user = c.get('user');
    let profile = null;
    if (user.role === 'STUDENT') {
      const [p] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id));
      profile = p ?? null;
    } else if (user.role === 'FACULTY') {
      const [p] = await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id));
      profile = p ?? null;
    }
    return c.json({
      user: { id: user.id, email: user.email, role: user.role, profile },
      csrfToken: deriveCsrfToken(c.get('sessionToken'), config.sessionSecret),
    });
  })
  .get('/api/cycles', authMiddleware, async (c) => {
    const visible = await visibleCycleIds(c.get('user') as UserRow);
    if (visible && visible.length === 0) return c.json({ cycles: [] });
    const cycles = visible
      ? await db.select().from(schema.serviceLearningCycles).where(inArray(schema.serviceLearningCycles.id, visible))
      : await db.select().from(schema.serviceLearningCycles);
    return c.json({ cycles });
  })
  .post('/api/cycles', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createCycleSchema, validationHook), async (c) => {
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
  .post('/api/teams', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createTeamSchema, validationHook), async (c) => {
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
  })
  .patch('/api/teams/:id', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', updateTeamSchema, validationHook), async (c) => {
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
  })
  .get('/api/teams/:id', authMiddleware, async (c) => {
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
  })
  .post('/api/projects', authMiddleware, roleMiddleware(['STUDENT']),
    zValidator('json', createProjectSchema, validationHook),
    async (c) => {
      const body = c.req.valid('json');
      const user = c.get('user') as UserRow;
      // Ownership comes from the session user, never from the request body.
      if (!(await isTeamMember(user.id, body.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

      const project = await transactionWithEvents(async (tx, emit) => {
        // Share-lock the team so a concurrent cycle change cannot interleave with this write.
        await tx.select({ id: schema.teams.id }).from(schema.teams).where(eq(schema.teams.id, body.teamId)).for('share');
        const [created] = await tx.insert(schema.projects).values({
          teamId: body.teamId,
          title: body.title,
          description: body.description,
          status: 'PROPOSED',
        }).returning();
        if (!created) throw new Error('Project insert returned no row');
        const [history] = await tx.insert(schema.projectStatusHistory).values({
          projectId: created.id, fromStatus: null, toStatus: 'PROPOSED', actorUserId: user.id,
        }).returning({ id: schema.projectStatusHistory.id });
        if (!history) throw new Error('Status history insert returned no row');
        await emit({
          type: 'PROJECT_SUBMITTED', actorUserId: user.id, teamId: created.teamId, entityType: 'project', entityId: created.id,
          occurrenceKey: history.id, payload: { projectId: created.id, projectTitle: created.title },
        });
        return created;
      });
      logger.info('audit', { event: 'project.create', user: user.id, project: project.id, team: project.teamId });
      return c.json({ project });
    })
  // Workflow transition. `status` is never writable through the metadata PATCH below.
  .patch('/api/projects/:id/status', authMiddleware, zValidator('json', updateProjectStatusSchema, validationHook), async (c) => {
    const projectId = c.req.param('id');
    const { status: targetStatus, feedback } = c.req.valid('json');
    const user = c.get('user') as UserRow;

    const { project, related } = await loadProjectForActor(user, projectId);
    const decision = canTransition({
      actor: { role: user.role, related },
      project: { status: project.status },
      targetStatus,
      comment: feedback,
    });
    if (!decision.ok) {
      logger.warn('audit', { event: 'project.transition.denied', user: user.id, role: user.role, project: project.id, from: project.status, to: targetStatus, code: decision.code });
      throw new HttpError(decision.http, decision.message, decision.code);
    }

    const updated = await transactionWithEvents(async (tx, emit) => {
      // (project.feedback is the reviewers' message to the team; a student's comment lives in history only.)
      // Compare-and-set on the status we validated against: if another request moved the project
      // in the meantime this matches no row and the stale request is refused instead of overwriting.
      const [row] = await tx.update(schema.projects)
        .set({ status: targetStatus, updatedAt: new Date(), ...(feedback && user.role !== 'STUDENT' ? { feedback } : {}) })
        .where(and(eq(schema.projects.id, project.id), eq(schema.projects.status, project.status)))
        .returning();
      if (!row) throw new HttpError(409, 'Project state changed; reload and try again', 'PROJECT_STATE_CONFLICT');
      const [history] = await tx.insert(schema.projectStatusHistory).values({
        projectId: project.id, fromStatus: project.status, toStatus: targetStatus, actorUserId: user.id, comment: feedback || null,
      }).returning({ id: schema.projectStatusHistory.id });
      if (!history) throw new Error('Status history insert returned no row');
      const eventType = PROJECT_TRANSITION_EVENTS[targetStatus];
      if (eventType) {
        await emit({
          type: eventType, actorUserId: user.id, teamId: row.teamId, entityType: 'project', entityId: row.id,
          occurrenceKey: history.id, payload: { projectId: row.id, projectTitle: row.title },
        });
      }
      return row;
    }).catch((err) => {
      if (err instanceof HttpError) logger.warn('audit', { event: 'project.transition.conflict', user: user.id, project: project.id, from: project.status, to: targetStatus });
      throw err;
    });
    logger.info('audit', { event: 'project.transition', user: user.id, role: user.role, project: project.id, from: project.status, to: targetStatus });
    return c.json({ project: updated });
  })
  // Editable metadata only (title/description). Does not touch status; resubmission is a transition.
  .patch('/api/projects/:id', authMiddleware, roleMiddleware(['STUDENT']), zValidator('json', updateProjectSchema, validationHook), async (c) => {
    const { title, description } = c.req.valid('json');
    const user = c.get('user') as UserRow;

    const { project, related } = await loadProjectForActor(user, c.req.param('id'));
    if (!related) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
    if (!canEditProjectMetadata(project.status)) {
      throw new HttpError(409, 'Only rejected projects can be edited', 'PROJECT_NOT_EDITABLE');
    }

    // Conditional on the status we checked, so an edit cannot land on a project that has since moved.
    const [updatedProject] = await db.update(schema.projects)
      .set({ title: title ?? project.title, description: description ?? project.description, updatedAt: new Date() })
      .where(and(eq(schema.projects.id, project.id), eq(schema.projects.status, project.status)))
      .returning();
    if (!updatedProject) throw new HttpError(409, 'Project state changed; reload and try again', 'PROJECT_STATE_CONFLICT');
    logger.info('audit', { event: 'project.edit', user: user.id, project: project.id });
    return c.json({ project: updatedProject });
  })
  .get('/api/students', authMiddleware, roleMiddleware(['ADMIN']), async (c) => {
    const students = await db.select().from(schema.studentProfiles);
    return c.json({ students });
  })
  .get('/api/faculty', authMiddleware, roleMiddleware(['ADMIN']), async (c) => {
    const faculty = await db.select().from(schema.facultyProfiles);
    return c.json({ faculty });
  })
  .get('/api/reporting-periods', authMiddleware, async (c) => {
    const visible = await visibleCycleIds(c.get('user') as UserRow);
    if (visible && visible.length === 0) return c.json({ periods: [] });
    const periods = visible
      ? await db.select().from(schema.reportingPeriods).where(inArray(schema.reportingPeriods.cycleId, visible))
      : await db.select().from(schema.reportingPeriods);
    return c.json({ periods });
  })
  .post('/api/reporting-periods', authMiddleware, roleMiddleware(['ADMIN']), zValidator('json', createReportingPeriodSchema, validationHook), async (c) => {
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
  })
  .get('/api/teams/:id/weekly-updates', authMiddleware, async (c) => {
    const teamId = c.req.param('id');
    const user = c.get('user') as UserRow;
    await requireTeamAccess(user, teamId);
    const updates = await db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.teamId, teamId));
    const updateIds = updates.map(u => u.id);
    let reviews: (typeof schema.facultyReviews.$inferSelect)[] = [];
    if (updateIds.length > 0) {
      reviews = await db.select().from(schema.facultyReviews).where(inArray(schema.facultyReviews.weeklyUpdateId, updateIds));
    }
    return c.json({ updates, reviews });
  })
  .post('/api/weekly-updates', authMiddleware, roleMiddleware(['STUDENT']), zValidator('json', weeklyUpdateSchema, validationHook), async (c) => {
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;
    const [profile] = await db.select().from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, user.id)).limit(1);
    if (!profile) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
    if (!(await isTeamMember(user.id, body.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

    const targetStatus = body.action === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT';
    const submittedAt = body.action === 'SUBMIT' ? new Date() : null;

    // One transaction. Locks: team (share) pins its cycle against a concurrent cycle change, the period
    // (share) pins it OPEN, and the existing update row (update) serializes writers so a stale request
    // re-reads the committed state instead of overwriting it.
    const update = await transactionWithEvents(async (tx, emit) => {
      const [team] = await tx.select().from(schema.teams).where(eq(schema.teams.id, body.teamId)).for('share');
      if (!team) throw new HttpError(404, 'Team not found', 'NOT_FOUND');

      // The server derives the relationship: the period must belong to the team's own cycle.
      const [period] = await tx.select().from(schema.reportingPeriods).where(eq(schema.reportingPeriods.id, body.reportingPeriodId)).for('share');
      if (!period || period.cycleId !== team.cycleId) throw new HttpError(400, 'Invalid reporting period', 'INVALID_REPORTING_PERIOD');
      if (period.status !== 'OPEN') throw new HttpError(409, 'Reporting period is not open', 'REPORTING_PERIOD_NOT_OPEN');

      const [existing] = await tx.select().from(schema.weeklyUpdates)
        .where(and(eq(schema.weeklyUpdates.teamId, body.teamId), eq(schema.weeklyUpdates.reportingPeriodId, body.reportingPeriodId)))
        .limit(1)
        .for('update');

      const values = {
        summary: body.summary,
        workCompleted: body.workCompleted,
        challenges: body.challenges,
        nextSteps: body.nextSteps,
        status: targetStatus as 'DRAFT' | 'SUBMITTED',
        submittedAt,
        submittedById: profile.id,
      };

      if (existing) {
        if (existing.status !== 'DRAFT' && existing.status !== 'NEEDS_REVISION') {
          throw new HttpError(409, 'This update was already submitted or reviewed; reload to see its current state', 'WEEKLY_UPDATE_NOT_EDITABLE');
        }
        // Compare-and-set on the status we validated, on top of the row lock.
        const [row] = await tx.update(schema.weeklyUpdates)
          .set({ ...values, updatedAt: new Date() })
          .where(and(eq(schema.weeklyUpdates.id, existing.id), eq(schema.weeklyUpdates.status, existing.status)))
          .returning();
        if (!row) throw new HttpError(409, 'Weekly update changed; reload and try again', 'WEEKLY_UPDATE_CONFLICT');
        if (body.action === 'SUBMIT') {
          // A prior review means this is a resubmission after a revision request (a DRAFT re-save in between does not hide that).
          const [lastReview] = await tx.select({ id: schema.facultyReviews.id }).from(schema.facultyReviews)
            .where(eq(schema.facultyReviews.weeklyUpdateId, row.id))
            .orderBy(desc(schema.facultyReviews.createdAt), desc(schema.facultyReviews.id)).limit(1);
          await emit({
            type: lastReview ? 'WEEKLY_UPDATE_RESUBMITTED' : 'WEEKLY_UPDATE_SUBMITTED', actorUserId: user.id, teamId: team.id,
            entityType: 'weekly_update', entityId: row.id,
            occurrenceKey: lastReview ? `${row.id}:${lastReview.id}` : row.id,
            payload: { weeklyUpdateId: row.id, weekNumber: period.weekNumber },
          });
        }
        return row;
      }

      // First save for this team/period: if a concurrent request created it first, this one is stale.
      const [row] = await tx.insert(schema.weeklyUpdates)
        .values({ teamId: body.teamId, reportingPeriodId: body.reportingPeriodId, ...values })
        .onConflictDoNothing({ target: [schema.weeklyUpdates.teamId, schema.weeklyUpdates.reportingPeriodId] })
        .returning();
      if (!row) throw new HttpError(409, 'Weekly update changed; reload and try again', 'WEEKLY_UPDATE_CONFLICT');
      if (body.action === 'SUBMIT') {
        await emit({
          type: 'WEEKLY_UPDATE_SUBMITTED', actorUserId: user.id, teamId: team.id, entityType: 'weekly_update', entityId: row.id,
          occurrenceKey: row.id, payload: { weeklyUpdateId: row.id, weekNumber: period.weekNumber },
        });
      }
      return row;
    });
    logger.info('audit', { event: `weekly-update.${body.action === 'SUBMIT' ? 'submit' : 'save'}`, user: user.id, team: body.teamId, update: update.id });
    return c.json({ update });
  })
  .post('/api/weekly-updates/:id/review', authMiddleware, roleMiddleware(['FACULTY']), zValidator('json', facultyReviewSchema, validationHook), async (c) => {
    const updateId = c.req.param('id');
    const body = c.req.valid('json');
    const user = c.get('user') as UserRow;

    // Relationship first: a faculty member learns nothing (existence, status) about updates of teams they do not oversee.
    const [update] = await db.select().from(schema.weeklyUpdates).where(eq(schema.weeklyUpdates.id, updateId)).limit(1);
    if (!update || !(await isRelatedToTeam(user, update.teamId))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
    const [profile] = await db.select().from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id)).limit(1);
    if (!profile) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
    if (update.status !== 'SUBMITTED') throw new HttpError(409, 'Only SUBMITTED updates can be reviewed', 'INVALID_STATE');

    const review = await transactionWithEvents(async (tx, emit) => {
      // Only a still-SUBMITTED update can be reviewed: two concurrent reviews cannot both succeed.
      const [moved] = await tx.update(schema.weeklyUpdates)
        .set({ status: body.status as 'REVIEWED' | 'NEEDS_REVISION', updatedAt: new Date() })
        .where(and(eq(schema.weeklyUpdates.id, updateId), eq(schema.weeklyUpdates.status, 'SUBMITTED')))
        .returning({ id: schema.weeklyUpdates.id });
      if (!moved) throw new HttpError(409, 'Only SUBMITTED updates can be reviewed', 'INVALID_STATE');
      const [created] = await tx.insert(schema.facultyReviews).values({
        weeklyUpdateId: updateId, facultyId: profile.id, remarks: body.remarks,
      }).returning();
      if (!created) throw new Error('Review insert returned no row');
      // One notification per review: a second revision request is a new review id, so it is never deduplicated away.
      await emit({
        type: body.status === 'NEEDS_REVISION' ? 'WEEKLY_UPDATE_REVISION_REQUESTED' : 'WEEKLY_UPDATE_REVIEWED',
        actorUserId: user.id, teamId: update.teamId, entityType: 'weekly_update', entityId: updateId, occurrenceKey: created.id,
        payload: { weeklyUpdateId: updateId, weekNumber: await periodWeekNumber(tx, update.reportingPeriodId) },
      });
      return created;
    });
    logger.info('audit', { event: 'weekly-update.review', user: user.id, update: updateId, status: body.status });
    return c.json({ review });
  })
  .get('/api/users', authMiddleware, roleMiddleware(['ADMIN']), async (c) => {
    const rows = await db.select({
      id: schema.users.id, email: schema.users.email, role: schema.users.role, status: schema.users.status,
      studentName: schema.studentProfiles.name, facultyName: schema.facultyProfiles.name,
    }).from(schema.users)
      .leftJoin(schema.studentProfiles, eq(schema.studentProfiles.userId, schema.users.id))
      .leftJoin(schema.facultyProfiles, eq(schema.facultyProfiles.userId, schema.users.id));
    return c.json({ users: rows.map(({ studentName, facultyName, ...u }) => ({ ...u, name: studentName ?? facultyName ?? null })) });
  })
  // Account lifecycle: ACTIVE <-> INACTIVE only; users are never deleted so history stays attributable.
  .patch('/api/users/:id/status', authMiddleware, roleMiddleware(['ADMIN']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', updateUserStatusSchema, validationHook),
    async (c) => {
      const { id: targetId } = c.req.valid('param');
      const { status } = c.req.valid('json');
      const actor = c.get('user') as UserRow;

      const result = await db.transaction(async (tx) => {
        // Lock every active admin (stable order): concurrent account changes serialize, and an admin who
        // was deactivated while this request was in flight is no longer in the set, so two admins can
        // never deactivate each other and leave the platform without a usable administrator.
        const admins = await tx.select({ id: schema.users.id }).from(schema.users)
          .where(and(eq(schema.users.role, 'ADMIN'), eq(schema.users.status, 'ACTIVE')))
          .orderBy(schema.users.id)
          .for('update');
        if (!admins.some((a) => a.id === actor.id)) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
        if (targetId === actor.id && status === 'INACTIVE') {
          throw new HttpError(409, 'You cannot deactivate your own account', 'CANNOT_DEACTIVATE_SELF');
        }

        const [target] = await tx.select().from(schema.users).where(eq(schema.users.id, targetId)).for('update');
        if (!target) throw new HttpError(404, 'User not found', 'NOT_FOUND');
        if (target.status === status) throw new HttpError(409, `User is already ${status}`, 'USER_STATE_UNCHANGED');

        const [user] = await tx.update(schema.users).set({ status, updatedAt: new Date() }).where(eq(schema.users.id, targetId))
          .returning({ id: schema.users.id, email: schema.users.email, role: schema.users.role, status: schema.users.status });
        // Explicit revocation: deactivation takes effect immediately and a later reactivation does not
        // resurrect old sessions (the user must log in again).
        const revoked = status === 'INACTIVE'
          ? await tx.update(schema.sessions).set({ revokedAt: new Date() })
              .where(and(eq(schema.sessions.userId, targetId), isNull(schema.sessions.revokedAt)))
              .returning({ id: schema.sessions.id })
          : [];
        return { user, revokedSessions: revoked.length };
      });
      if (status === 'INACTIVE') notificationHub.disconnectUser(targetId, 'account deactivated');
      if (result.revokedSessions > 0) emitSecurityEvent({ type: 'SESSION_REVOKED', requestId: c.get('requestId'), userId: targetId, detail: { reason: 'user_status', actor: actor.id, count: result.revokedSessions } });
      logger.info('audit', { event: 'user.status', actor: actor.id, target: targetId, status: status, revokedSessions: result.revokedSessions });
      return c.json(result);
    })
  // Liveness: the process is up and serving. Touches no dependency.
  .get('/health', (c) => c.json({ status: 'ok' }))
  .get('/health/live', (c) => c.json({ status: 'ok' }))
  // Readiness: dependencies required by the selected config. Public body is deliberately minimal;
  // per-check detail goes to the logs, never to unauthenticated clients.
  .get('/health/ready', async (c) => {
    const checks = await checkReadiness();
    const ready = Object.values(checks).every((v) => v === 'ok');
    c.header('Cache-Control', 'no-store');
    return c.json({ status: ready ? 'ready' : 'unavailable' }, ready ? 200 : 503);
  });

registerFieldWorkRoutes(app, { authMiddleware, roleMiddleware, validationHook });
registerMonitoringRoutes(app, { authMiddleware, roleMiddleware, validationHook });
registerFacultyOverviewRoutes(app, { authMiddleware, roleMiddleware });
registerReportRoutes(app, { authMiddleware, roleMiddleware, validationHook });
registerNotificationRoutes(app, { authMiddleware, roleMiddleware, validationHook });

export { app };
