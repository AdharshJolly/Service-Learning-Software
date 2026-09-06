import { pgTable, uuid, varchar, timestamp, text, pgEnum, uniqueIndex, primaryKey } from 'drizzle-orm/pg-core';

export const roleEnum = pgEnum('role', ['STUDENT', 'FACULTY', 'ADMIN']);
export const statusEnum = pgEnum('status', ['ACTIVE', 'INACTIVE']);
export const cycleStatusEnum = pgEnum('cycle_status', ['DRAFT', 'ACTIVE', 'COMPLETED']);
export const projectStatusEnum = pgEnum('project_status', ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  role: roleEnum('role').default('STUDENT').notNull(),
  status: statusEnum('status').default('ACTIVE').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const studentProfiles = pgTable('student_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull().unique(),
  rollNumber: varchar('roll_number', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  programme: varchar('programme', { length: 255 }).notNull(),
  department: varchar('department', { length: 255 }).notNull(),
  section: varchar('section', { length: 50 }),
});

export const facultyProfiles = pgTable('faculty_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull().unique(),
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
}));

export const facultyAssignments = pgTable('faculty_assignments', {
  teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }).notNull(),
  facultyId: uuid('faculty_id').references(() => facultyProfiles.id, { onDelete: 'cascade' }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.teamId, t.facultyId] }),
}));

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').references(() => teams.id).notNull().unique(),
  title: varchar('title', { length: 255 }).notNull(),
  description: text('description').notNull(),
  status: projectStatusEnum('status').default('PROPOSED').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const communities = pgTable('communities', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').references(() => projects.id).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  contactInfo: text('contact_info'),
  location: text('location'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
