import { pgTable, uuid, varchar, timestamp, text, pgEnum, uniqueIndex, index, primaryKey, integer, doublePrecision, check, jsonb } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const roleEnum = pgEnum('role', ['STUDENT', 'FACULTY', 'ADMIN']);
export const statusEnum = pgEnum('status', ['ACTIVE', 'INACTIVE']);
export const cycleStatusEnum = pgEnum('cycle_status', ['DRAFT', 'ACTIVE', 'COMPLETED']);
export const projectStatusEnum = pgEnum('project_status', ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  // NULL = invited, password not set yet (account cannot log in until the invite is accepted).
  passwordHash: varchar('password_hash', { length: 255 }),
  role: roleEnum('role').default('STUDENT').notNull(),
  status: statusEnum('status').default('ACTIVE').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Server-side sessions. The raw session token only ever exists in the browser's HttpOnly
// cookie; only its SHA-256 hash is stored here.
export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  tokenHash: varchar('token_hash', { length: 64 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  revokedAt: timestamp('revoked_at'),
}, (t) => ({
  tokenHashIdx: uniqueIndex('sessions_token_hash_idx').on(t.tokenHash),
  userIdIdx: index('sessions_user_id_idx').on(t.userId),
  expiresAtIdx: index('sessions_expires_at_idx').on(t.expiresAt),
}));

export const studentProfiles = pgTable('student_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull().unique(),
  rollNumber: varchar('roll_number', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  // Programme and department are no longer collected (kept nullable for older rows and possible future use).
  programme: varchar('programme', { length: 255 }),
  department: varchar('department', { length: 255 }),
  // "Class" in the UI (e.g. 3BCA A). Required by the API for new students; older rows may be NULL.
  section: varchar('section', { length: 50 }),
  // Optional group inside the class (see class_groups).
  groupId: uuid('group_id').references(() => classGroups.id, { onDelete: 'set null' }),
}, (t) => ({
  sectionIdx: index('student_profiles_section_idx').on(t.section),
}));

export const facultyProfiles = pgTable('faculty_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull().unique(),
  employeeId: varchar('employee_id', { length: 50 }).unique(),
  name: varchar('name', { length: 255 }).notNull(),
  department: varchar('department', { length: 255 }),
});

export const adminProfiles = pgTable('admin_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
});

// Deployment-wide settings editable by admins (min_team_size, max_team_size).
export const appSettings = pgTable('app_settings', {
  key: varchar('key', { length: 100 }).primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const accountTokenPurposeEnum = pgEnum('account_token_purpose', ['INVITE', 'RESET']);

// Single-use invite / password-reset tokens. Only the SHA-256 hash of the token is stored.
export const accountTokens = pgTable('account_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  purpose: accountTokenPurposeEnum('purpose').notNull(),
  tokenHash: varchar('token_hash', { length: 64 }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  tokenHashUnique: uniqueIndex('account_tokens_token_hash_unique').on(t.tokenHash),
  userIdx: index('account_tokens_user_idx').on(t.userId, t.purpose),
}));

// Append-only audit trail of account, membership, settings and request changes (immutable by trigger).
export const auditEvents = pgTable('audit_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Plain ids, no FKs: audit rows must outlive the user/team they describe (ADR 26).
  actorUserId: uuid('actor_user_id'),
  action: varchar('action', { length: 80 }).notNull(),
  targetUserId: uuid('target_user_id'),
  teamId: uuid('team_id'),
  metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  createdIdx: index('audit_events_created_idx').on(t.createdAt),
  targetIdx: index('audit_events_target_idx').on(t.targetUserId),
}));

export const serviceLearningCycles = pgTable('service_learning_cycles', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  academicYear: varchar('academic_year', { length: 50 }).notNull(),
  department: varchar('department', { length: 255 }).notNull(),
  startDate: timestamp('start_date').notNull(),
  endDate: timestamp('end_date').notNull(),
  status: cycleStatusEnum('status').default('DRAFT').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  // Exactly one cycle is "current" (ACTIVE) at a time; switching cycles demotes the old one in the same transaction.
  oneActive: uniqueIndex('service_learning_cycles_one_active_unique').on(t.status).where(sql`status = 'ACTIVE'`),
}));

export const teams = pgTable('teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  cycleId: uuid('cycle_id').references(() => serviceLearningCycles.id).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  leaderId: uuid('leader_id').references(() => studentProfiles.id), // Nullable initially
  createdAt: timestamp('created_at').defaultNow().notNull(),
  // Archived teams are hidden from lists and closed to new members; null = active (ADR 26).
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  archivedBy: uuid('archived_by'),
});

export const teamMembers = pgTable('team_members', {
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }).notNull(),
  studentId: uuid('student_id').references(() => studentProfiles.id, { onDelete: 'cascade' }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.teamId, t.studentId] }),
  // One team per student (institution-wide, as enforced since Milestone C). See docs/architecture-decisions.md ADR 12.
  studentUnique: uniqueIndex('team_members_student_id_unique').on(t.studentId),
}));

export const facultyAssignments = pgTable('faculty_assignments', {
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }).notNull(),
  facultyId: uuid('faculty_id').references(() => facultyProfiles.id, { onDelete: 'cascade' }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.teamId, t.facultyId] }),
  facultyIdx: index('faculty_assignments_faculty_id_idx').on(t.facultyId),
}));

// Optional named subdivision of a class (section) inside a cycle, e.g. class "3BCA A", group "G1".
export const classGroups = pgTable('class_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  cycleId: uuid('cycle_id').references(() => serviceLearningCycles.id).notNull(),
  className: varchar('class_name', { length: 50 }).notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  unique: uniqueIndex('class_groups_cycle_class_name_unique').on(t.cycleId, t.className, t.name),
}));

// Which faculty handle which class (groupId NULL = the whole class). Many-to-many, decided by the admin.
export const facultyClassAssignments = pgTable('faculty_class_assignments', {
  id: uuid('id').primaryKey().defaultRandom(),
  cycleId: uuid('cycle_id').references(() => serviceLearningCycles.id).notNull(),
  facultyId: uuid('faculty_id').references(() => facultyProfiles.id, { onDelete: 'cascade' }).notNull(),
  className: varchar('class_name', { length: 50 }).notNull(),
  groupId: uuid('group_id').references(() => classGroups.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  facultyIdx: index('faculty_class_assignments_faculty_idx').on(t.facultyId),
}));

export const teamChangeRequestStatusEnum = pgEnum('team_change_request_status', ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);

// A faculty member asks for a student to move teams; only an admin can approve (and perform) the move.
export const teamChangeRequests = pgTable('team_change_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  studentId: uuid('student_id').references(() => studentProfiles.id, { onDelete: 'cascade' }).notNull(),
  fromTeamId: uuid('from_team_id').references(() => teams.id).notNull(),
  toTeamId: uuid('to_team_id').references(() => teams.id).notNull(),
  requestedBy: uuid('requested_by').references(() => users.id).notNull(),
  reason: text('reason').notNull(),
  status: teamChangeRequestStatusEnum('status').default('PENDING').notNull(),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  // At most one open request per student.
  onePendingPerStudent: uniqueIndex('team_change_requests_one_pending_unique').on(t.studentId).where(sql`status = 'PENDING'`),
  statusIdx: index('team_change_requests_status_idx').on(t.status, t.createdAt),
}));

export const editAccessStatusEnum = pgEnum('edit_access_status', ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);

/** A student in a non-current cycle is read-only; an admin can grant a short edit window (15 or 30 minutes). */
export const editAccessRequests = pgTable('edit_access_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  cycleId: uuid('cycle_id').references(() => serviceLearningCycles.id).notNull(),
  reason: text('reason').notNull(),
  status: editAccessStatusEnum('status').default('PENDING').notNull(),
  durationMinutes: integer('duration_minutes'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  onePendingPerUser: uniqueIndex('edit_access_requests_one_pending_unique').on(t.userId).where(sql`status = 'PENDING'`),
  userIdx: index('edit_access_requests_user_idx').on(t.userId, t.createdAt),
  statusIdx: index('edit_access_requests_status_idx').on(t.status, t.createdAt),
}));

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').references(() => teams.id).notNull().unique(),
  title: varchar('title', { length: 255 }).notNull(),
  description: text('description').notNull(),
  status: projectStatusEnum('status').default('PROPOSED').notNull(),
  feedback: text('feedback'),
  // Weekly reporting runs from startedAt (APPROVED -> IN_PROGRESS) to completedAt (IN_PROGRESS -> COMPLETED); see domain/weeks.ts.
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Append-only trace of every project lifecycle change (who, from, to, when, comment).
// fromStatus is NULL for the creation row. No cascade: history outlives accounts being deactivated.
export const projectStatusHistory = pgTable('project_status_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').references(() => projects.id).notNull(),
  fromStatus: projectStatusEnum('from_status'),
  toStatus: projectStatusEnum('to_status').notNull(),
  actorUserId: uuid('actor_user_id').references(() => users.id).notNull(),
  comment: text('comment'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  projectIdx: index('project_status_history_project_idx').on(t.projectId, t.createdAt),
}));

export const communities = pgTable('communities', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').references(() => projects.id).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  contactInfo: text('contact_info'),
  location: text('location'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const weeklyUpdateStatusEnum = pgEnum('weekly_update_status', ['DRAFT', 'SUBMITTED', 'REVIEWED', 'NEEDS_REVISION']);

export const weeklyUpdates = pgTable('weekly_updates', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').references(() => teams.id).notNull(),
  // 1-based week of the project, in rolling 7-day windows from projects.startedAt.
  weekNumber: integer('week_number').notNull(),
  submittedById: uuid('submitted_by_id').references(() => studentProfiles.id), // Nullable until submitted
  summary: text('summary').notNull(),
  workCompleted: text('work_completed').notNull(),
  challenges: text('challenges'),
  nextSteps: text('next_steps').notNull(),
  status: weeklyUpdateStatusEnum('status').default('DRAFT').notNull(),
  submittedAt: timestamp('submitted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  unq: uniqueIndex('weekly_updates_team_week_idx').on(t.teamId, t.weekNumber),
}));

export const facultyReviews = pgTable('faculty_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  weeklyUpdateId: uuid('weekly_update_id').references(() => weeklyUpdates.id).notNull(),
  facultyId: uuid('faculty_id').references(() => facultyProfiles.id).notNull(),
  remarks: text('remarks').notNull(),
  reviewedAt: timestamp('reviewed_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const evidenceTypeEnum = pgEnum('evidence_type', ['PHOTO', 'DOCUMENT', 'VIDEO', 'AUDIO']);
export const locationSourceEnum = pgEnum('location_source', ['DEVICE', 'MANUAL']);

// A visit the team made for its project. No status: a visit is a record of something that happened.
// No cascade (ADR 8): visits outlive everything they reference. The community is derived through the
// project (communities.project_id is unique), so a visit can never point at another project's community.
export const fieldVisits = pgTable('field_visits', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').references(() => projects.id).notNull(),
  createdById: uuid('created_by_id').references(() => studentProfiles.id).notNull(),
  visitedAt: timestamp('visited_at').notNull(),
  title: varchar('title', { length: 255 }).notNull(),
  purpose: text('purpose').notNull(),
  outcome: text('outcome'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  projectIdx: index('field_visits_project_idx').on(t.projectId, t.visitedAt),
}));

// Evidence belongs to exactly one field visit (explicit FK, no polymorphic parent). Metadata only: the bytes
// live behind the storage abstraction under `storage_key`. Rows are soft-deleted (the file is removed).
// Coordinates and capture time are client-asserted and unverified (docs/field-visits-evidence.md).
export const evidence = pgTable('evidence', {
  id: uuid('id').primaryKey().defaultRandom(),
  visitId: uuid('visit_id').references(() => fieldVisits.id).notNull(),
  uploadedById: uuid('uploaded_by_id').references(() => studentProfiles.id).notNull(),
  type: evidenceTypeEnum('type').notNull(),
  fileName: varchar('file_name', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  contentSha256: varchar('content_sha256', { length: 64 }).notNull(),
  storageKey: varchar('storage_key', { length: 255 }).notNull(),
  caption: varchar('caption', { length: 1000 }),
  capturedAt: timestamp('captured_at'),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  locationSource: locationSourceEnum('location_source'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
  deletedByUserId: uuid('deleted_by_user_id').references(() => users.id),
}, (t) => ({
  visitIdx: index('evidence_visit_idx').on(t.visitId, t.createdAt),
  storageKeyUnique: uniqueIndex('evidence_storage_key_unique').on(t.storageKey),
  // The same file cannot be attached twice to the same visit (re-uploading after deleting it is fine).
  visitContentUnique: uniqueIndex('evidence_visit_content_unique').on(t.visitId, t.contentSha256).where(sql`${t.deletedAt} IS NULL`),
  coordinatesValid: check('evidence_coordinates_valid', sql`(${t.latitude} IS NULL AND ${t.longitude} IS NULL AND ${t.locationSource} IS NULL) OR (${t.latitude} IS NOT NULL AND ${t.longitude} IS NOT NULL AND ${t.locationSource} IS NOT NULL AND ${t.latitude} BETWEEN -90 AND 90 AND ${t.longitude} BETWEEN -180 AND 180)`),
  sizeValid: check('evidence_size_valid', sql`${t.sizeBytes} > 0`),
}));

export const reportTypeEnum = pgEnum('report_type', ['TEAM', 'FACULTY']);
export const reportFormatEnum = pgEnum('report_format', ['PDF', 'PPTX']);

// Milestone I (docs/reporting.md, ADR 19-21). A report is an immutable, point-in-time snapshot of structured domain
// data. `snapshot` is the complete, schema-versioned source every artifact is rendered from; the other columns are
// the queryable audit facts (who/when/scope/version). Rows are never updated or deleted (trigger in migration 0008);
// no cascade: history outlives accounts being deactivated. The timestamps are timestamptz because they are instants.
export const reports = pgTable('reports', {
  id: uuid('id').primaryKey(),
  reportType: reportTypeEnum('report_type').notNull(),
  // Scope of the report. TEAM: team_id. FACULTY: faculty_id, or NULL for "every team" (admin only).
  teamId: uuid('team_id').references(() => teams.id),
  facultyId: uuid('faculty_id').references(() => facultyProfiles.id),
  generatedByUserId: uuid('generated_by_user_id').references(() => users.id).notNull(),
  generatedAt: timestamp('generated_at', { withTimezone: true }).notNull(),
  dataCutoff: timestamp('data_cutoff', { withTimezone: true }).notNull(),
  schemaVersion: integer('schema_version').notNull(),
  rendererVersion: integer('renderer_version').notNull(),
  snapshot: jsonb('snapshot').notNull(),
  snapshotSha256: varchar('snapshot_sha256', { length: 64 }).notNull(),
  // Client-supplied de-duplication key (per user) and a hash of the request it was first used with.
  idempotencyKey: varchar('idempotency_key', { length: 128 }),
  requestFingerprint: varchar('request_fingerprint', { length: 64 }).notNull(),
}, (t) => ({
  teamIdx: index('reports_team_idx').on(t.teamId, t.generatedAt),
  facultyIdx: index('reports_faculty_idx').on(t.facultyId, t.generatedAt),
  idempotencyUnique: uniqueIndex('reports_user_idempotency_key_unique').on(t.generatedByUserId, t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
  scopeValid: check('reports_scope_valid', sql`(${t.reportType} = 'TEAM' AND ${t.teamId} IS NOT NULL AND ${t.facultyId} IS NULL) OR (${t.reportType} = 'FACULTY' AND ${t.teamId} IS NULL)`),
}));

// One rendered file per (report, format). Metadata only: the bytes live behind the artifact-storage abstraction
// under `storage_key` (server-generated, never client-supplied).
export const reportArtifacts = pgTable('report_artifacts', {
  id: uuid('id').primaryKey().defaultRandom(),
  reportId: uuid('report_id').references(() => reports.id).notNull(),
  format: reportFormatEnum('format').notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  contentSha256: varchar('content_sha256', { length: 64 }).notNull(),
  storageKey: varchar('storage_key', { length: 255 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  reportFormatUnique: uniqueIndex('report_artifacts_report_format_unique').on(t.reportId, t.format),
  storageKeyUnique: uniqueIndex('report_artifacts_storage_key_unique').on(t.storageKey),
  sizeValid: check('report_artifacts_size_valid', sql`${t.sizeBytes} > 0`),
}));

export const reportJobStatusEnum = pgEnum('report_job_status', ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED']);

// Asynchronous report generation. A job is the *request* (who asked for what, and how it is going); the report it
// produces stays an immutable row in `reports`. Jobs are operational state, not history: finished jobs are purged by the
// retention tool, the report and its artifacts are not. `request` holds only the validated CreateReportRequest.
export const reportJobs = pgTable('report_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  status: reportJobStatusEnum('status').default('QUEUED').notNull(),
  request: jsonb('request').notNull(),
  reportId: uuid('report_id').references(() => reports.id),
  // Stable machine code (e.g. REPORT_GENERATION_FAILED, REPORT_GENERATION_TIMEOUT); never a stack trace or path.
  errorCode: varchar('error_code', { length: 64 }),
  attempts: integer('attempts').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  // Lease: the worker instance that owns a RUNNING job and when that claim lapses. Any instance may reclaim an expired lease.
  lockedBy: varchar('locked_by', { length: 64 }),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
}, (t) => ({
  userIdx: index('report_jobs_user_idx').on(t.userId, t.createdAt),
  statusIdx: index('report_jobs_status_idx').on(t.status, t.createdAt),
}));

export const domainEventTypeEnum = pgEnum('domain_event_type', [
  'PROJECT_SUBMITTED', 'PROJECT_APPROVED', 'PROJECT_REJECTED', 'PROJECT_STARTED',
  'WEEKLY_UPDATE_SUBMITTED', 'WEEKLY_UPDATE_REVIEWED', 'WEEKLY_UPDATE_REVISION_REQUESTED', 'WEEKLY_UPDATE_RESUBMITTED',
  'FIELD_VISIT_RECORDED', 'EVIDENCE_UPLOADED', 'EVIDENCE_DELETED', 'COMMUNITY_ADDED', 'COMMUNITY_UPDATED',
  'TEAM_CHANGE_APPROVED', 'TEAM_CHANGE_REJECTED',
  'EDIT_ACCESS_REQUESTED', 'EDIT_ACCESS_APPROVED', 'EDIT_ACCESS_REJECTED',
]);

// Milestone K (docs/notifications.md, ADR 25). The authoritative record that a workflow mutation happened: inserted by the
// mutation's own transaction, so it exists if and only if the mutation committed. Immutable (trigger in migration 0009).
// NOT the recent-activity read model, which is derived and can be rebuilt; this is written once, at the source.
export const domainEvents = pgTable('domain_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  type: domainEventTypeEnum('type').notNull(),
  // No cascade: history outlives accounts being deactivated. The display name is a snapshot taken at event time.
  actorUserId: uuid('actor_user_id').references(() => users.id).notNull(),
  actorDisplayName: varchar('actor_display_name', { length: 255 }).notNull(),
  teamId: uuid('team_id').references(() => teams.id).notNull(),
  entityType: varchar('entity_type', { length: 40 }).notNull(),
  entityId: uuid('entity_id').notNull(),
  payload: jsonb('payload').notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  teamIdx: index('domain_events_team_idx').on(t.teamId, t.createdAt),
}));

// One row per (event, recipient). Immutable except `read_at`, which can only move from NULL to a value (trigger in 0009).
// PostgreSQL is the source of truth; WebSocket delivery is a best-effort courtesy on top of these rows.
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  recipientUserId: uuid('recipient_user_id').references(() => users.id).notNull(),
  type: domainEventTypeEnum('type').notNull(),
  title: varchar('title', { length: 255 }).notNull(),
  body: text('body').notNull(),
  actorUserId: uuid('actor_user_id').references(() => users.id).notNull(),
  actorDisplayName: varchar('actor_display_name', { length: 255 }).notNull(),
  entityType: varchar('entity_type', { length: 40 }).notNull(),
  entityId: uuid('entity_id').notNull(),
  metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  readAt: timestamp('read_at', { withTimezone: true }),
  sourceEventId: uuid('source_event_id').references(() => domainEvents.id).notNull(),
  // Identity of the *occurrence* (e.g. the review id for a revision request), unique per recipient.
  dedupeKey: varchar('dedupe_key', { length: 255 }).notNull(),
}, (t) => ({
  dedupeUnique: uniqueIndex('notifications_recipient_dedupe_unique').on(t.recipientUserId, t.dedupeKey),
  // Newest-first retrieval and keyset pagination.
  recipientChronoIdx: index('notifications_recipient_chrono_idx').on(t.recipientUserId, t.createdAt, t.id),
  // Partial index (hand-written in 0009: drizzle-kit 0.20 drops predicates) so the unread badge stays an index-only count.
  recipientUnreadIdx: index('notifications_recipient_unread_idx').on(t.recipientUserId).where(sql`${t.readAt} IS NULL`),
  sourceEventIdx: index('notifications_source_event_idx').on(t.sourceEventId),
}));

// Removing an inbox entry preserves the immutable event and its deduplication key.
// Each notification already belongs to exactly one recipient.
export const notificationDismissals = pgTable('notification_dismissals', {
  notificationId: uuid('notification_id').primaryKey().references(() => notifications.id),
  dismissedAt: timestamp('dismissed_at', { withTimezone: true }).defaultNow().notNull(),
});
