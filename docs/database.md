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
