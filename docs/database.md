# Database Architecture

## Entity Relationship Overview
The core data flow relies on this hierarchy:
`User -> Team -> Project -> Community/NGO -> Weekly Updates / Field Visits / Evidence -> Reports`

## Tables

### Users
- `id`: UUID (Primary Key)
- `email`: String (Unique)
- `password_hash`: String (For local dev/MVP)
- `role`: Enum ('STUDENT', 'FACULTY', 'ADMIN')
- `status`: Enum ('ACTIVE', 'INACTIVE')
- `created_at`, `updated_at`: Timestamps

### StudentProfiles
- `id`: UUID (Primary Key)
- `user_id`: UUID (Foreign Key to Users, Unique)
- `roll_number`: String (Unique)
- `name`: String
- `programme`: String
- `department`: String
- `section`: String

### FacultyProfiles
- `id`: UUID (Primary Key)
- `user_id`: UUID (Foreign Key to Users, Unique)
- `employee_id`: String (Unique)
- `name`: String
- `department`: String

## New Schemas (Phase 3: Weekly Progress)

The following schemas were added to support Weekly Progress Tracking:

- `reporting_periods`: Defines the weeks or phases for which teams must submit updates. Belongs to a `cycleId`.
- `weekly_updates`: Submitted by students (teams) for a specific `reportingPeriodId`. Includes summary, challenges, next steps. Uses a composite unique constraint on `(team_id, reporting_period_id)` to ensure one submission per team per week.
- `faculty_reviews`: Submitted by faculty to provide remarks on a `weekly_update`. Includes the faculty's `remarks` and status outcome (`REVIEWED` or `NEEDS_REVISION`).

Cascading deletes (`onDelete: 'cascade'`) are restricted to profile entities (`student_profiles`, `faculty_profiles`). Core domain entities (`projects`, `teams`, `communities`, `weekly_updates`) do not cascade on delete to preserve audit history.

## Development & Migrations
- `bun run generate` to create migrations (`drizzle-kit generate:pg`)
- `bun run migrate` to apply migrations
- `bun run seed` to insert realistic test data, including cycles, teams, projects, communities, and a reporting period.

### ServiceLearningCycles
- `id`: UUID (Primary Key)
- `name`: String
- `academic_year`: String
- `department`: String
- `start_date`: Date
- `end_date`: Date
- `status`: Enum ('DRAFT', 'ACTIVE', 'COMPLETED')

### Teams
- `id`: UUID (Primary Key)
- `cycle_id`: UUID (Foreign Key to ServiceLearningCycles)
- `name`: String
- `leader_id`: UUID (Foreign Key to StudentProfiles, Nullable)

### TeamMembers
- `team_id`: UUID (Foreign Key to Teams)
- `student_id`: UUID (Foreign Key to StudentProfiles)
- Primary Key: (team_id, student_id)

### FacultyAssignments
- `team_id`: UUID (Foreign Key to Teams)
- `faculty_id`: UUID (Foreign Key to FacultyProfiles)
- Primary Key: (team_id, faculty_id)

### Projects
- `id`: UUID (Primary Key)
- `team_id`: UUID (Foreign Key to Teams, Unique)
- `title`: String
- `description`: Text
- `status`: Enum ('PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED')
- ...other metadata

### Communities
- `id`: UUID (Primary Key)
- `project_id`: UUID (Foreign Key to Projects, Unique)
- `name`: String
- `contact_info`: Text
- `location`: String

### WeeklyUpdates, FieldVisits, Evidence, Reviews
(To be detailed during their specific slice implementation)

## Constraints & Indexes
- Foreign Keys enforce relational integrity.
- Unique constraints on `roll_number`, `employee_id`, and `email`.
- Indexes on `role`, `team_id`, `project_id` for quick lookups.
- Cascading deletes restricted where audit trails must be preserved (e.g., softly detach users instead of hard delete).
