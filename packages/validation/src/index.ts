import { z } from 'zod';

// The web app's Content-Security-Policy forbids eval. In the browser, stop zod from probing for it (the probe is
// caught but still reported as a violation). Must run before any schema below is built. The API keeps zod's JIT.
if ('window' in globalThis) z.config({ jitless: true });

const dateString = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date')
  .transform((s) => new Date(s));
// Skip the ordering check when either date failed to parse; the field-level "Invalid date" issue already covers it.
const endNotBeforeStart = (v: { startDate: Date; endDate: Date }) =>
  !(v.startDate instanceof Date && v.endDate instanceof Date) || v.endDate >= v.startDate;
const endNotBeforeStartIssue = { message: 'End date must not be before start date', path: ['endDate'] };

export const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

// Accept-invite and reset-password share one body: the emailed single-use token plus the password the user chooses.
export const setPasswordSchema = z.object({
  token: z.string().min(20, 'Invalid link').max(200, 'Invalid link'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password must be at most 128 characters'),
});
export type SetPasswordInput = z.infer<typeof setPasswordSchema>;

export const createCycleSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  academicYear: z.string().min(1, 'Academic Year is required').max(50),
  department: z.string().min(1, 'Department is required').max(255),
  startDate: dateString,
  endDate: dateString,
}).refine(endNotBeforeStart, endNotBeforeStartIssue);

export const createTeamSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  // Omitted = the current cycle.
  cycleId: z.string().uuid().optional(),
  facultyId: z.string().uuid().optional(),
  studentRollNumbers: z.array(z.string().min(1).max(50)).max(50).optional(),
});

// facultyId: omitted = leave the assignment unchanged, null = clear it, uuid = replace it.
export const updateTeamSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  // Omitted = the team stays in its cycle (nothing silently changes cycle).
  cycleId: z.string().uuid().optional(),
  facultyId: z.string().uuid().optional().nullable(),
  // leaderId: omitted = unchanged, null = clear, uuid = a member's student profile id.
  leaderId: z.string().uuid().optional().nullable(),
  studentRollNumbers: z.array(z.string().min(1).max(50)).max(50).optional(),
});

// Accounts are created by an admin and activated by an emailed invite link, so there is no password here.
// Programme and department are intentionally not collected.
const emailField = z.string().trim().toLowerCase().email().max(255);
const personName = z.string().trim().min(1, 'Name is required').max(255);

export const createStudentSchema = z.object({
  role: z.literal('STUDENT'),
  email: emailField,
  name: personName,
  registerNumber: z.string().trim().min(1, 'Register number is required').max(50),
  className: z.string().trim().min(1, 'Class is required').max(50),
  groupName: z.string().trim().min(1).max(100).optional(),
  teamId: z.string().uuid('Choose a team'),
});

export const createFacultySchema = z.object({
  role: z.literal('FACULTY'),
  email: emailField,
  name: personName,
  employeeId: z.string().trim().min(1).max(50).optional(),
});

export const createAdminSchema = z.object({
  role: z.literal('ADMIN'),
  email: emailField,
  name: personName,
});

export const createUserSchema = z.discriminatedUnion('role', [createStudentSchema, createFacultySchema, createAdminSchema]);

export const BULK_MAX_ROWS = 300;
const classNameField = z.string().trim().min(1, 'Class is required').max(50);
const bulkText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);

// Existing students need only a register number; new ones need name and email (their class and group come from the batch).
export const bulkStudentRowSchema = z.object({
  registerNumber: z.string().trim().min(1, 'Register number is required').max(50),
  name: bulkText(255),
  email: z.string().trim().toLowerCase().max(255).optional().transform((v) => v || undefined),
});

export const bulkTeamSchema = z.object({
  name: z.string().trim().min(1, 'Team name is required').max(255),
  students: z.array(bulkStudentRowSchema).min(1, 'A team needs at least one student').max(50),
});

// One faculty and one group for the whole batch: an existing one (by id) or a new one.
export const bulkFacultySchema = z.union([
  z.object({ facultyId: z.string().uuid() }).strict(),
  z.object({ email: emailField, name: z.string().trim().min(1, 'Faculty name is required').max(255) }).strict(),
]);

export const bulkGroupSchema = z.union([
  z.object({ groupId: z.string().uuid() }).strict(),
  z.object({ className: classNameField, name: z.string().trim().min(1, 'Group name is required').max(100) }).strict(),
]);

export const bulkSetupSchema = z.object({
  cycleId: z.string().uuid().optional(),
  faculty: bulkFacultySchema,
  group: bulkGroupSchema,
  teams: z.array(bulkTeamSchema).min(1).max(100),
}).strict().superRefine((v, ctx) => {
  const rows = v.teams.reduce((n, t) => n + t.students.length, 0);
  if (rows > BULK_MAX_ROWS) ctx.addIssue({ code: 'custom', message: `At most ${BULK_MAX_ROWS} students per request (got ${rows})` });
  const seen = new Set<string>();
  for (const t of v.teams) {
    const k = t.name.toLowerCase();
    if (seen.has(k)) ctx.addIssue({ code: 'custom', message: `Team "${t.name}" appears more than once` });
    seen.add(k);
  }
});

export const teamOverviewQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  cycleId: z.string().uuid().optional(),
  archived: z.enum(['exclude', 'include', 'only']).default('exclude'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const bulkQuerySchema = z.object({ dryRun: z.enum(['true', 'false']).default('true').transform((v) => v === 'true') });

export const teamSizeSettingsSchema = z.object({
  minTeamSize: z.number().int().min(1).max(50),
  maxTeamSize: z.number().int().min(1).max(50),
}).refine((v) => v.minTeamSize <= v.maxTeamSize, { message: 'Minimum cannot exceed maximum', path: ['minTeamSize'] });

export const classesQuerySchema = z.object({ cycleId: z.string().uuid().optional() });
export const createClassGroupSchema = z.object({
  cycleId: z.string().uuid().optional(),
  className: classNameField,
  name: z.string().trim().min(1, 'Group name is required').max(100),
});
export const renameClassGroupSchema = z.object({ name: z.string().trim().min(1, 'Group name is required').max(100) });
export const setStudentGroupSchema = z.object({ groupId: z.string().uuid().nullable() });
export const facultyClassAssignmentsSchema = z.object({
  cycleId: z.string().uuid().optional(),
  facultyId: z.string().uuid(),
  assignments: z.array(z.object({ className: classNameField, groupId: z.string().uuid().nullable().default(null) })).max(200),
});

export const weeklyUpdateSchema = z.object({
  teamId: z.string().uuid(),
  // Weeks are derived from the project's start (see the API's domain/weeks.ts); the client names one by number.
  weekNumber: z.number().int().min(1).max(520),
  summary: z.string().max(5000),
  workCompleted: z.string().max(5000),
  challenges: z.string().max(5000).optional(),
  nextSteps: z.string().max(5000),
  action: z.enum(['DRAFT', 'SUBMIT']), // Tells the backend what to do
  expectedUpdatedAt: z.iso.datetime().nullable().optional(),
  expectedWeekStart: z.iso.datetime().optional(),
 }).superRefine((update, ctx) => {
  if (update.action !== 'SUBMIT') return;
  for (const [field, message] of [
    ['summary', 'Summary is required'],
    ['workCompleted', 'Work completed is required'],
    ['nextSteps', 'Next steps are required'],
  ] as const) {
    if (!update[field].trim()) ctx.addIssue({ code: 'custom', path: [field], message});
  }
});

export const facultyReviewSchema = z.object({
  remarks: z.string().min(1, 'Remarks are required').max(5000),
  status: z.enum(['REVIEWED', 'NEEDS_REVISION']),
});

export const createProjectSchema = z.object({
  teamId: z.string().uuid(),
  title: z.string().trim().min(1, 'Title is required').max(255),
  description: z.string().trim().min(1, 'Description is required').max(5000),
}).strict();

// Workflow field: applied only through the server-side transition rules (apps/api/src/domain).
export const updateProjectStatusSchema = z.object({
  status: z.enum(['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED']),
  feedback: z.string().trim().max(5000).optional(),
}).strict();

// Editable metadata only. `status` is deliberately absent and unknown keys are rejected.
export const updateProjectSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(255).optional(),
  description: z.string().trim().min(1, 'Description is required').max(5000).optional(),
}).strict();

// Account state only; role, email and password are not changeable through this contract.
export const updateUserStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE']),
}).strict();

export const USER_PAGE_SIZES = [10, 25, 50, 100] as const;
export const listUsersQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  role: z.enum(['ADMIN', 'FACULTY', 'STUDENT']).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListUsersQuery = z.output<typeof listUsersQuerySchema>;

export const uuidParamSchema = z.object({ id: z.string().uuid() });
export const teamMemberParamSchema = z.object({ id: z.string().uuid(), studentId: z.string().uuid() });
export const addTeamMemberSchema = z.object({ studentId: z.string().uuid() });
export const moveTeamMemberSchema = z.object({ toTeamId: z.string().uuid() });

export const TEAM_CHANGE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export const createTeamChangeRequestSchema = z.object({
  studentId: z.string().uuid(),
  toTeamId: z.string().uuid(),
  reason: z.string().trim().min(3, 'Give a short reason').max(1000),
});
export const teamChangeRequestQuerySchema = z.object({ status: z.enum(TEAM_CHANGE_STATUSES).optional() });
export const createEditAccessRequestSchema = z.object({ reason: z.string().trim().min(5, 'Say briefly why you need to edit').max(500) });
export const decideEditAccessSchema = z.object({ durationMinutes: z.union([z.literal(15), z.literal(30)]) });
export const editAccessQuerySchema = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'DECIDED']).optional(),
  before: z.string().datetime().optional(),
});
export const approveTeamChangeSchema = z.object({ note: z.string().trim().max(1000).optional() });
export const rejectTeamChangeSchema = z.object({ note: z.string().trim().min(3, 'Give a reason for rejecting').max(1000) });

// Browser-safe request contract types (input side of each schema, i.e. what a client sends).
export type LoginInput = z.input<typeof loginSchema>;
export type CreateCycleInput = z.input<typeof createCycleSchema>;
export type CreateTeamInput =z.input<typeof createTeamSchema>;
export type BulkSetupInput = z.output<typeof bulkSetupSchema>;
export type CreateUserInput = z.output<typeof createUserSchema>;
export type UpdateTeamInput = z.input<typeof updateTeamSchema>;
export type WeeklyUpdateInput = z.input<typeof weeklyUpdateSchema>;
export type FacultyReviewInput = z.input<typeof facultyReviewSchema>;
export type CreateProjectInput = z.input<typeof createProjectSchema>;
export type UpdateProjectStatusInput = z.input<typeof updateProjectStatusSchema>;
export type UpdateProjectInput = z.input<typeof updateProjectSchema>;
export type UpdateUserStatusInput = z.input<typeof updateUserStatusSchema>;

// ---- Milestone F: community, field visits, evidence (docs/field-visits-evidence.md) ----

/** Evidence limits are part of the contract so the UI can pre-check; the API re-validates everything. */
export * from './evidence';

const CLOCK_SKEW_MS = 5 * 60 * 1000;
const notInFuture = (d: Date) => d.getTime() <= Date.now() + CLOCK_SKEW_MS;
const pastDateString = dateString.refine(notInFuture, 'Date cannot be in the future');
const optionalText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

// Partner details of the project (1:1). No id/project fields: the project comes from the URL, the community from the project.
export const upsertCommunitySchema = z.object({
  name: z.string().trim().min(1, 'Community name is required').max(255),
  contactInfo: optionalText(2000),
  location: optionalText(500),
}).strict();

export const createFieldVisitSchema = z.object({
  clientId: z.string().uuid().optional(),
  title: z.string().trim().min(1, 'Title is required').max(255),
  purpose: z.string().trim().min(1, 'Purpose is required').max(2000),
  outcome: optionalText(5000),
  visitedAt: pastDateString,
}).strict();

export const updateFieldVisitSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(255).optional(),
  purpose: z.string().trim().min(1, 'Purpose is required').max(2000).optional(),
  // undefined = leave unchanged; null or empty = clear.
  outcome: z.string().trim().max(5000).nullable().optional(),
  visitedAt: pastDateString.optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Nothing to update');

// Text fields of the multipart evidence upload (the file itself is validated against its bytes in the API).
// Coordinates are optional, client-asserted and unverified; they travel with an explicit source.
export const evidenceMetadataSchema = z.object({
  clientId: z.string().uuid().optional(),
  caption: z.string().trim().max(1000).optional(),
  capturedAt: pastDateString.optional(),
  latitude: z.number().min(-90, 'Latitude must be between -90 and 90').max(90, 'Latitude must be between -90 and 90').optional(),
  longitude: z.number().min(-180, 'Longitude must be between -180 and 180').max(180, 'Longitude must be between -180 and 180').optional(),
  locationSource: z.enum(['DEVICE', 'MANUAL']).optional(),
}).strict().superRefine((v, ctx) => {
  const hasLat = v.latitude !== undefined;
  const hasLng = v.longitude !== undefined;
  if (hasLat !== hasLng) ctx.addIssue({ code: 'custom', path: [hasLat ? 'longitude' : 'latitude'], message: 'Latitude and longitude must be provided together' });
  if ((hasLat && hasLng) && !v.locationSource) ctx.addIssue({ code: 'custom', path: ['locationSource'], message: 'locationSource (DEVICE or MANUAL) is required with coordinates' });
  if (!hasLat && !hasLng && v.locationSource) ctx.addIssue({ code: 'custom', path: ['locationSource'], message: 'locationSource requires coordinates' });
});

export type UpsertCommunityInput = z.input<typeof upsertCommunitySchema>;
export type CreateFieldVisitInput = z.input<typeof createFieldVisitSchema>;
export type UpdateFieldVisitInput = z.input<typeof updateFieldVisitSchema>;

// ---- Milestone I: reports (docs/reporting.md) ----

export const REPORT_TYPES = ['TEAM', 'FACULTY'] as const;
export const REPORT_FORMATS = ['PDF', 'PPTX'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export type ReportFormat = (typeof REPORT_FORMATS)[number];

const reportFormats = z.array(z.enum(REPORT_FORMATS)).min(1, 'Choose at least one format').max(REPORT_FORMATS.length)
  .refine((f) => new Set(f).size === f.length, 'Formats must not repeat')
  .optional();
// Opaque, client-generated de-duplication key (per user). Never interpreted, only compared.
const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/, 'idempotencyKey must be 8-128 characters of A-Z a-z 0-9 _ -').optional();

/**
 * What to report on. The scope identifiers are *requests*: the API resolves them against the caller's own authorization
 * before reading anything. `.strict()` so a TEAM request cannot smuggle a facultyId (or the reverse).
 * Legacy FACULTY requests can still be decoded. The report service only authorizes TEAM generation.
 */
export const createReportSchema = z.discriminatedUnion('reportType', [
  z.object({ reportType: z.literal('TEAM'), teamId: z.string().uuid(), formats: reportFormats, idempotencyKey }).strict(),
  z.object({ reportType: z.literal('FACULTY'), facultyId: z.string().uuid().optional(), formats: reportFormats, idempotencyKey }).strict(),
]);
export type CreateReportInput = z.input<typeof createReportSchema>;
export const listReportsQuerySchema = z.object({ teamId: z.string().uuid().optional() });

// ---- Milestone K: in-app notifications (docs/notifications.md) ----

export const NOTIFICATION_PAGE_DEFAULT = 20;
export const NOTIFICATION_PAGE_MAX = 50;

/** Query contract of GET /api/notifications. The cursor is opaque to clients; the server validates its shape. */
export const notificationBulkSchema = z.object({
  action: z.enum(['read', 'delete']),
  ids: z.array(z.string().uuid()).min(1).max(100),
});

export const notificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(NOTIFICATION_PAGE_MAX).default(NOTIFICATION_PAGE_DEFAULT),
  cursor: z.string().min(1).max(200).optional(),
  unreadOnly: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});
