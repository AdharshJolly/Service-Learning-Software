import { createDb } from './index';
import * as schema from './schema';
import argon2 from 'argon2';
import { sql } from 'drizzle-orm';

/** Index into a freshly inserted result set, failing loudly if a row is missing. */
function at<T>(rows: T[], i: number): T {
  const row = rows[i];
  if (row === undefined) throw new Error(`Seed expected a row at index ${i}`);
  return row;
}

const hashPassword = async (password: string) => {
  return argon2.hash(password, { type: argon2.argon2id });
};

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required to seed the database.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run the destructive development seed with NODE_ENV=production.');
  process.exit(1);
}
const { db } = createDb(databaseUrl, { max: 1 });

async function main() {
  console.log('Clearing existing data...');
  await db.execute(sql`TRUNCATE TABLE evidence, field_visits, communities, projects, faculty_assignments, team_members, teams, service_learning_cycles, faculty_profiles, student_profiles, users CASCADE;`);
  
  console.log('Seeding database...');
  
  const defaultPassword = await hashPassword('password123');

  // Create an admin
  await db.insert(schema.users).values({
    email: 'admin@christuniversity.in',
    passwordHash: defaultPassword,
    role: 'ADMIN',
  });

  // Create 2 faculty
  const facultyUsers = await db.insert(schema.users).values([
    { email: 'faculty1@christuniversity.in', passwordHash: defaultPassword, role: 'FACULTY' },
    { email: 'faculty2@christuniversity.in', passwordHash: defaultPassword, role: 'FACULTY' },
  ]).returning();

  const facultyProfiles = await db.insert(schema.facultyProfiles).values([
    { userId: at(facultyUsers, 0).id, employeeId: 'FAC001', name: 'Dr. John Doe', department: 'Computer Science' },
    { userId: at(facultyUsers, 1).id, employeeId: 'FAC002', name: 'Prof. Jane Smith', department: 'Computer Science' },
  ]).returning();

  // Create 8 students
  const studentUsers = await db.insert(schema.users).values(
    Array.from({ length: 8 }).map((_, i) => ({
      email: `student${i + 1}@christuniversity.in`,
      passwordHash: defaultPassword,
      role: 'STUDENT' as const,
    }))
  ).returning();

  const studentProfiles = await db.insert(schema.studentProfiles).values(
    studentUsers.map((u, i) => ({
      userId: u.id,
      rollNumber: `24BCS00${i + 1}`,
      name: `Student ${i + 1}`,
      programme: 'BCA',
      department: 'Computer Science',
    }))
  ).returning();

  // Create cycle
  const [cycleRow] = await db.insert(schema.serviceLearningCycles).values({
    name: 'Odd Semester 2026',
    academicYear: '2026-2027',
    department: 'Computer Science',
    startDate: new Date('2026-07-01'),
    endDate: new Date('2026-12-01'),
    status: 'ACTIVE',
  }).returning();
  if (!cycleRow) throw new Error('Seed failed to create a cycle');
  const cycle = cycleRow;

  // Create 2 teams
  const teams = await db.insert(schema.teams).values([
    { cycleId: cycle.id, name: 'Team Alpha' },
    { cycleId: cycle.id, name: 'Team Beta' },
  ]).returning();

  // Assign students to teams (4 per team)
  await db.insert(schema.teamMembers).values([
    ...studentProfiles.slice(0, 4).map(s => ({ teamId: at(teams, 0).id, studentId: s.id })),
    ...studentProfiles.slice(4, 8).map(s => ({ teamId: at(teams, 1).id, studentId: s.id })),
  ]);

  // Assign faculty to teams
  await db.insert(schema.facultyAssignments).values([
    { teamId: at(teams, 0).id, facultyId: at(facultyProfiles, 0).id },
    { teamId: at(teams, 1).id, facultyId: at(facultyProfiles, 1).id },
    { teamId: at(teams, 0).id, facultyId: at(facultyProfiles, 1).id }, // multi-faculty team
  ]);

  // Create 2 Projects
  const projects = await db.insert(schema.projects).values([
    { teamId: at(teams, 0).id, title: 'Digital Literacy for Rural Schools', description: 'Teaching basic computer skills to children.', status: 'IN_PROGRESS' }, // IN_PROGRESS so field visits can be tried locally
    { teamId: at(teams, 1).id, title: 'E-Waste Management Awareness', description: 'Campaigning for proper e-waste disposal in local neighborhoods.', status: 'APPROVED' },
  ]).returning();

  // Create 2 Communities
  await db.insert(schema.communities).values([
    { projectId: at(projects, 0).id, name: 'Rural Education NGO', location: 'Village XYZ' },
    { projectId: at(projects, 1).id, name: 'City Green Initiative', location: 'City Center' },
  ]);

  // Create a reporting period for the current week
  await db.insert(schema.reportingPeriods).values({
    cycleId: cycle.id,
    weekNumber: 'Week 1',
    startDate: new Date(),
    endDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    status: 'OPEN',
  });

  console.log('Seeding complete.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
