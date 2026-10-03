import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export const createCycleSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  academicYear: z.string().min(1, 'Academic Year is required'),
  department: z.string().min(1, 'Department is required'),
  startDate: z.string().transform((str) => new Date(str)),
  endDate: z.string().transform((str) => new Date(str)),
});

export const createTeamSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  cycleId: z.string().uuid(),
  facultyId: z.string().uuid().optional(),
  studentRollNumbers: z.array(z.string()).optional(),
});

export const updateTeamSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  cycleId: z.string().uuid(),
  facultyId: z.string().uuid().optional().nullable(),
  studentRollNumbers: z.array(z.string()).optional(),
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
  weekNumber: z.string().min(1),
  startDate: z.string().transform((str) => new Date(str)),
  endDate: z.string().transform((str) => new Date(str)),
});

export const weeklyUpdateSchema = z.object({
  teamId: z.string().uuid(),
  reportingPeriodId: z.string().uuid(),
  summary: z.string().min(1, 'Summary is required'),
  workCompleted: z.string().min(1, 'Work completed is required'),
  challenges: z.string().optional(),
  nextSteps: z.string().min(1, 'Next steps are required'),
  action: z.enum(['DRAFT', 'SUBMIT']), // Tells the backend what to do
});

export const facultyReviewSchema = z.object({
  remarks: z.string().min(1, 'Remarks are required'),
  status: z.enum(['REVIEWED', 'NEEDS_REVISION']),
});

export const createProjectSchema = z.object({
  teamId: z.string().uuid(),
  title: z.string().min(1, 'Title is required'),
  description: z.string().min(1, 'Description is required'),
});

export const updateProjectStatusSchema = z.object({
  status: z.enum(['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED']),
  feedback: z.string().optional(),
});

export const updateProjectSchema = z.object({
  title: z.string().min(1, 'Title is required').optional(),
  description: z.string().min(1, 'Description is required').optional(),
});
