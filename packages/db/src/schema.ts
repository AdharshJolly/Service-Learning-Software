import { pgTable, uuid, varchar, timestamp, text, pgEnum, uniqueIndex, index, primaryKey } from 'drizzle-orm/pg-core';

export const roleEnum = pgEnum('role', ['STUDENT', 'FACULTY', 'ADMIN']);
export const statusEnum = pgEnum('status', ['ACTIVE', 'INACTIVE']);
export const cycleStatusEnum = pgEnum('cycle_status', ['DRAFT', 'ACTIVE', 'COMPLETED']);
export const projectStatusEnum = pgEnum('project_status', ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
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
  programme: varchar('programme', { length: 255 }).notNull(),
  department: varchar('department', { length: 255 }).notNull(),
  section: varchar('section', { length: 50 }),
});

export const facultyProfiles = pgTable('faculty_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull().unique(),
  employeeId: varchar('employee_id', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  department: varchar('department', { length: 255 }).notNull(),
});

export const serviceLearningCycles = pgTable('service_learning_cycles', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  academicYear: varchar('academic_year', { length: 50 }).notNull(),
  department: varchar('department', { length: 255 }).notNull(),
  startDate: timestamp('start_date').notNull(),
  endDate: timestamp('end_date').notNull(),
  status: cycleStatusEnum('status').default('DRAFT').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const teams = pgTable('teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  cycleId: uuid('cycle_id').references(() => serviceLearningCycles.id).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  leaderId: uuid('leader_id').references(() => studentProfiles.id), // Nullable initially
  createdAt: timestamp('created_at').defaultNow().notNull(),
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

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').references(() => teams.id).notNull().unique(),
  title: varchar('title', { length: 255 }).notNull(),
  description: text('description').notNull(),
  status: projectStatusEnum('status').default('PROPOSED').notNull(),
  feedback: text('feedback'),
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
});

export const reportingPeriodStatusEnum = pgEnum('reporting_period_status', ['DRAFT', 'OPEN', 'CLOSED']);
export const weeklyUpdateStatusEnum = pgEnum('weekly_update_status', ['DRAFT', 'SUBMITTED', 'REVIEWED', 'NEEDS_REVISION']);

export const reportingPeriods = pgTable('reporting_periods', {
  id: uuid('id').primaryKey().defaultRandom(),
  cycleId: uuid('cycle_id').references(() => serviceLearningCycles.id).notNull(),
  weekNumber: varchar('week_number', { length: 50 }).notNull(),
  startDate: timestamp('start_date').notNull(),
  endDate: timestamp('end_date').notNull(),
  status: reportingPeriodStatusEnum('status').default('DRAFT').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const weeklyUpdates = pgTable('weekly_updates', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').references(() => teams.id).notNull(),
  reportingPeriodId: uuid('reporting_period_id').references(() => reportingPeriods.id).notNull(),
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
  unq: uniqueIndex('weekly_updates_team_period_idx').on(t.teamId, t.reportingPeriodId),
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
