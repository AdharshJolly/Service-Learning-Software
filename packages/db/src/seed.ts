import { db } from './index';
import * as schema from './schema';
import { hashPassword } from '@service-learning/auth';
import { sql } from 'drizzle-orm';

async function main() {
  console.log('Clearing existing data...');
  await db.execute(sql`TRUNCATE TABLE communities, projects, faculty_assignments, team_members, teams, service_learning_cycles, faculty_profiles, student_profiles, users CASCADE;`);
  
  console.log('Seeding database...');
  
  const defaultPassword = await hashPassword('password123');

  // Create an admin
  const [admin] = await db.insert(schema.users).values({
    email: 'admin@christuniversity.in',
    passwordHash: defaultPassword, // Secure hash
    role: 'ADMIN',
  }).returning();

  // Create faculty
  const [facultyUser] = await db.insert(schema.users).values({
    email: 'faculty@christuniversity.in',
    passwordHash: defaultPassword,
    role: 'FACULTY',
  }).returning();

  const [faculty] = await db.insert(schema.facultyProfiles).values({
    userId: facultyUser.id,
    employeeId: 'FAC001',
    name: 'Dr. John Doe',
    department: 'Computer Science',
  }).returning();

  // Create student
  const [studentUser] = await db.insert(schema.users).values({
    email: 'student@christuniversity.in',
    passwordHash: defaultPassword,
    role: 'STUDENT',
  }).returning();

  const [student] = await db.insert(schema.studentProfiles).values({
    userId: studentUser.id,
    rollNumber: '24BCS001',
    name: 'Alice Student',
    programme: 'BCA',
    department: 'Computer Science',
  }).returning();

  // Create cycle
  const [cycle] = await db.insert(schema.serviceLearningCycles).values({
    name: 'Odd Semester 2026',
    academicYear: '2026-2027',
    department: 'Computer Science',
    startDate: new Date('2026-07-01'),
    endDate: new Date('2026-12-01'),
    status: 'ACTIVE',
  }).returning();

  // Create team
  const [team] = await db.insert(schema.teams).values({
    cycleId: cycle.id,
    name: 'Team Alpha',
  }).returning();

  await db.insert(schema.teamMembers).values({
    teamId: team.id,
    studentId: student.id,
  });

  await db.insert(schema.facultyAssignments).values({
    teamId: team.id,
    facultyId: faculty.id,
  });

  // Create Project
  const [project] = await db.insert(schema.projects).values({
    teamId: team.id,
    title: 'Digital Literacy for Rural Schools',
    description: 'Teaching basic computer skills to children.',
    status: 'APPROVED',
  }).returning();

  console.log('Seeding complete.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
