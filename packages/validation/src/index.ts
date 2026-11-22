import { z } from 'zod';

const dateString = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date')
  .transform((s) => new Date(s));
const endNotBeforeStart = (v: { startDate: Date; endDate: Date }) => v.endDate >= v.startDate;
const endNotBeforeStartIssue = { message: 'End date must not be before start date', path: ['endDate'] };

export const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export const createCycleSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  academicYear: z.string().min(1, 'Academic Year is required').max(50),
  department: z.string().min(1, 'Department is required').max(255),
  startDate: dateString,
  endDate: dateString,
}).refine(endNotBeforeStart, endNotBeforeStartIssue);

export const createTeamSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  cycleId: z.string().uuid(),
  facultyId: z.string().uuid().optional(),
  studentRollNumbers: z.array(z.string().min(1).max(50)).max(50).optional(),
});

// facultyId: omitted = leave the assignment unchanged, null = clear it, uuid = replace it.
export const updateTeamSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  cycleId: z.string().uuid(),
  facultyId: z.string().uuid().optional().nullable(),
  studentRollNumbers: z.array(z.string().min(1).max(50)).max(50).optional(),
});

export const createStudentSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1),
  rollNumber: z.string().min(1),
  programme: z.string().min(1),
  department: z.string().min(1),
  section: z.string().optional(),
});

export const createFacultySchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1),
  employeeId: z.string().min(1),
  department: z.string().min(1),
});

export const createReportingPeriodSchema = z.object({
  cycleId: z.string().uuid(),
  weekNumber: z.string().trim().min(1, 'Week number is required').max(50),
  startDate: dateString,
  endDate: dateString,
}).refine(endNotBeforeStart, endNotBeforeStartIssue);

export const weeklyUpdateSchema = z.object({
  teamId: z.string().uuid(),
  reportingPeriodId: z.string().uuid(),
  summary: z.string().min(1, 'Summary is required').max(5000),
  workCompleted: z.string().min(1, 'Work completed is required').max(5000),
  challenges: z.string().max(5000).optional(),
  nextSteps: z.string().min(1, 'Next steps are required').max(5000),
  action: z.enum(['DRAFT', 'SUBMIT']), // Tells the backend what to do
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

// Browser-safe request contract types (input side of each schema, i.e. what a client sends).
export type LoginInput = z.input<typeof loginSchema>;
export type CreateCycleInput = z.input<typeof createCycleSchema>;
export type CreateReportingPeriodInput = z.input<typeof createReportingPeriodSchema>;
export type CreateTeamInput =z.input<typeof createTeamSchema>;
export type UpdateTeamInput = z.input<typeof updateTeamSchema>;
export type WeeklyUpdateInput = z.input<typeof weeklyUpdateSchema>;
export type FacultyReviewInput = z.input<typeof facultyReviewSchema>;
export type CreateProjectInput = z.input<typeof createProjectSchema>;
export type UpdateProjectStatusInput = z.input<typeof updateProjectStatusSchema>;
export type UpdateProjectInput = z.input<typeof updateProjectSchema>;
export type UpdateUserStatusInput = z.input<typeof updateUserStatusSchema>;

// ---- Milestone F: community, field visits, evidence (docs/field-visits-evidence.md) ----

/** Evidence limits are part of the contract so the UI can pre-check; the API re-validates everything. */
export const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;
export const EVIDENCE_MAX_PER_VISIT = 20;
export const EVIDENCE_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;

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
 * FACULTY: facultyId omitted = the caller's own scope (faculty) or every team (admin).
 */
export const createReportSchema = z.discriminatedUnion('reportType', [
  z.object({ reportType: z.literal('TEAM'), teamId: z.string().uuid(), formats: reportFormats, idempotencyKey }).strict(),
  z.object({ reportType: z.literal('FACULTY'), facultyId: z.string().uuid().optional(), formats: reportFormats, idempotencyKey }).strict(),
]);
export type CreateReportInput = z.input<typeof createReportSchema>;

// ---- Milestone K: in-app notifications (docs/notifications.md) ----

export const NOTIFICATION_PAGE_DEFAULT = 20;
export const NOTIFICATION_PAGE_MAX = 50;

/** Query contract of GET /api/notifications. The cursor is opaque to clients; the server validates its shape. */
export const notificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(NOTIFICATION_PAGE_MAX).default(NOTIFICATION_PAGE_DEFAULT),
  cursor: z.string().min(1).max(200).optional(),
  unreadOnly: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});
