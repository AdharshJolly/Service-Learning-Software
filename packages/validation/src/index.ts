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
