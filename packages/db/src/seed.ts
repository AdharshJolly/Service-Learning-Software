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
  await db.execute(sql`TRUNCATE TABLE faculty_reviews, weekly_updates, notifications, domain_events, evidence, field_visits, communities, projects, faculty_assignments, team_members, teams, service_learning_cycles, faculty_profiles, student_profiles, users CASCADE;`);
  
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
    { userId: at(facultyUsers, 0).id, employeeId: 'FAC001', name: 'Dr. John Doe' },
    { userId: at(facultyUsers, 1).id, employeeId: 'FAC002', name: 'Prof. Jane Smith' },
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
      section: i < 4 ? '3BCA A' : '3BCA B',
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

  // Create 2 Projects. Team Alpha started 17 days ago, so it is in week 3 (weeks are rolling 7-day windows from startedAt).
  const DAY = 24 * 60 * 60 * 1000;
  const startedAt = new Date(Date.now() - 17 * DAY);
  const projects = await db.insert(schema.projects).values([
    { teamId: at(teams, 0).id, title: 'Digital Literacy for Rural Schools', description: 'Teaching basic computer skills to children.', status: 'IN_PROGRESS', startedAt }, // IN_PROGRESS so weekly updates and field visits can be tried locally
    { teamId: at(teams, 1).id, title: 'E-Waste Management Awareness', description: 'Campaigning for proper e-waste disposal in local neighborhoods.', status: 'APPROVED' },
  ]).returning();

  // Create 2 Communities
  await db.insert(schema.communities).values([
    { projectId: at(projects, 0).id, name: 'Rural Education NGO', location: 'Village XYZ' },
    { projectId: at(projects, 1).id, name: 'City Green Initiative', location: 'City Center' },
  ]);

  // Weekly updates for Team Alpha: week 1 on time and reviewed, week 2 filed late (shows as Late), week 3 (current) left open.
  const author = at(studentProfiles, 0);
  const [week1] = await db.insert(schema.weeklyUpdates).values([
    {
      teamId: at(teams, 0).id, weekNumber: 1, submittedById: author.id, status: 'REVIEWED',
      summary: 'Surveyed the school and met the head teacher.', workCompleted: 'Visited the school, listed available computers.',
      challenges: null, nextSteps: 'Plan the first lesson.', submittedAt: new Date(startedAt.getTime() + 6 * DAY),
    },
    {
      teamId: at(teams, 0).id, weekNumber: 2, submittedById: author.id, status: 'SUBMITTED',
      summary: 'Ran the first lesson on typing basics.', workCompleted: 'Taught 20 students; prepared handouts.',
      challenges: 'Only five working computers.', nextSteps: 'Repair or borrow more machines.', submittedAt: new Date(startedAt.getTime() + 15 * DAY),
    },
  ]).returning();
  if (!week1) throw new Error('Seed failed to create weekly updates');
  await db.insert(schema.facultyReviews).values({
    weeklyUpdateId: week1.id, facultyId: at(facultyProfiles, 0).id, remarks: 'Good start. Keep the attendance record.',
  });

  console.log('Seeding complete.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
