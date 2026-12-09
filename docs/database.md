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

- `weekly_updates`: Submitted by students (teams) for a specific `weekNumber`. Weeks are not stored: they are computed from `projects.started_at` (rolling 7-day weeks, ending at `completed_at`). Includes summary, work completed, next steps. Uses a composite unique constraint on `(team_id, week_number)` to ensure one submission per team per week. Late is computed (`submitted_at` after the week's end), never stored.
- `reports` / `report_artifacts` (Milestone I, migration 0008): immutable report snapshots (jsonb payload, schema/renderer version, scope, who/when, per-user idempotency key) and one stored file per format (metadata + server-generated storage key; bytes are not in PostgreSQL). `UPDATE`/`DELETE` are refused by trigger. See [reporting.md](reporting.md).
- `faculty_reviews`: Submitted by faculty to provide remarks on a `weekly_update`. Includes the faculty's `remarks` and status outcome (`REVIEWED` or `NEEDS_REVISION`).

Cascading deletes (`onDelete: 'cascade'`) are restricted to profile entities (`student_profiles`, `faculty_profiles`). Core domain entities (`projects`, `teams`, `communities`, `weekly_updates`) do not cascade on delete to preserve audit history. The one exception is a team and its own empty rows: deleting a team with no history removes it and its roster in one transaction, while any other reference gives 409 `HAS_HISTORY`.

## Sessions
`sessions` (migration `0004`): `id`, `user_id` (FK, cascade), `token_hash` (SHA-256 hex, unique), `created_at`, `expires_at`, `last_seen_at`, `revoked_at`. Indexes on `token_hash` (unique), `user_id`, `expires_at`. The raw token is never stored.

## Development & Migrations
Migrations are SQL files in `packages/db/drizzle/` and **are tracked in Git** (never ignore this directory).
- Change `packages/db/src/schema.ts`, then `bun run db:generate` to create a migration; review the generated SQL and commit it together with the schema change.
- `bun run db:migrate` applies pending migrations (requires `DATABASE_URL`; there is no default database).
- A fresh clone can recreate the schema with `bun install && bun run db:migrate`; the API integration tests do exactly this against an empty `*_test` database on every run.
- Never edit an applied migration; add a new one. Never change a deployed database by hand.
- `bun run db:seed` to insert realistic test data, including cycles, teams, projects, communities, and an in-progress project started 17 days ago (weeks 1 to 3). The seed truncates its tables first and refuses `NODE_ENV=production`.
- Connection pool (Milestone J): `DB_POOL_MAX` (10), `DB_IDLE_TIMEOUT_SECONDS` (30), `DB_CONNECT_TIMEOUT_SECONDS` (10), `DB_STATEMENT_TIMEOUT_MS` (30000; 0 disables).
- `apps/api/tests/infra/migrations.test.ts` proves a fresh database builds, a re-run is a no-op, and a database at an older migration with data upgrades. Backups and restore remain an operator task.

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
- Unique index `team_members_student_id_unique` on `student_id` (migration `0006`): **a student belongs to at most one team**, enforced by the database. Violations surface as 409 `STUDENT_ALREADY_ASSIGNED`. The migration fails (rather than deleting data) if existing rows already violate it.

### FacultyAssignments
- `team_id`: UUID (Foreign Key to Teams)
- `faculty_id`: UUID (Foreign Key to FacultyProfiles)
- Primary Key: (team_id, faculty_id)

### Projects
- `id`: UUID (Primary Key)
- `team_id`: UUID (Foreign Key to Teams, Unique)
- `title`: String
- `description`: Text
- `status`: Enum ('PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED')
- ...other metadata

- `updated_at`: Timestamp (changed on every transition/edit)

### ProjectStatusHistory
- Append-only trace of lifecycle changes: `project_id` (FK, no cascade), `from_status` (NULL for the creation row), `to_status`, `actor_user_id` (FK to Users, no cascade), `comment`, `created_at`. Indexed on `(project_id, created_at)`. Written in the same transaction as the change; see [project-workflow.md](project-workflow.md).

### Communities
- `id`: UUID (Primary Key)
- `project_id`: UUID (Foreign Key to Projects, Unique)
- `name`: String
- `contact_info`: Text
- `location`: String
- `updated_at`: Timestamp (migration `0007`). One community per project; no delete; written only through `PUT /api/projects/:id/community`.

### FieldVisits (migration `0007`)
- `id`, `project_id` (FK Projects), `created_by_id` (FK StudentProfiles, set from the session), `visited_at`, `title`, `purpose`, `outcome` (nullable), `created_at`, `updated_at`. Index `(project_id, visited_at)`. No status column.

### Evidence (migration `0007`)
- `id`, `visit_id` (FK FieldVisits), `uploaded_by_id` (FK StudentProfiles), `type` (`PHOTO`/`DOCUMENT`), `file_name`, `mime_type`, `size_bytes`, `content_sha256`, `storage_key` (unique), `caption`, `captured_at`, `latitude`, `longitude`, `location_source` (`DEVICE`/`MANUAL`), `created_at`, `deleted_at`, `deleted_by_user_id`.
- Partial unique `(visit_id, content_sha256) WHERE deleted_at IS NULL`; CHECKs for coordinate range/pairing/source and `size_bytes > 0` (hand-written in the migration; drizzle-kit 0.20 does not emit them). Full model: [field-visits-evidence.md](field-visits-evidence.md).

### Reviews
(Weekly updates and faculty reviews are described above.)

## Constraints & Indexes
- Authorization lookups are indexed: `team_members(student_id)` (unique, see above), `faculty_assignments(faculty_id)` (the composite primary keys already cover lookups by team).
- Foreign Keys enforce relational integrity. Cross-table relationships a foreign key cannot express (a team with a project/updates may not change cycle) are verified in the API inside the writing transaction, with row locks (see [project-workflow.md](project-workflow.md)); they are **not** database constraints.
- `weekly_updates (team_id, week_number)` is unique: one update per team per week; first-save races resolve through `ON CONFLICT DO NOTHING`.
- `users.status` (`ACTIVE`/`INACTIVE`) is the account state. An account is deleted (`DELETE /api/users/:id`) only when no row references it; the foreign keys decide, and any reference gives 409 `HAS_HISTORY` with everything rolled back, so deactivate instead. `teams.archived_at` / `archived_by` mark an archived team (hidden from lists, closed to new members); `DELETE /api/teams/:id` follows the same rule. The three `audit_events` foreign keys were dropped in migration 0017 so audit rows outlive the rows they describe. Deactivation also stamps `sessions.revoked_at` for the user's live sessions.
- Unique constraints on `roll_number`, `employee_id`, and `email`.
- Indexes on `role`, `team_id`, `project_id` for quick lookups.
- Cascading deletes restricted where audit trails must be preserved (e.g., softly detach users instead of hard delete).

## Notifications (Milestone K, migration 0009)
- `domain_events`: one row per business event (type enum `domain_event_type`, actor, team, entity, occurrence key, payload). Immutable: a trigger rejects UPDATE and DELETE. Index `domain_events_team_idx`.
- `notifications`: one row per recipient (title, body, payload, `read_at`, `source_event_id`). A trigger rejects DELETE and allows `read_at` to change once (NULL to a timestamp). Indexes: `notifications_recipient_dedupe_unique` (recipient + dedupe key), `notifications_recipient_chrono_idx` (keyset pagination), `notifications_recipient_unread_idx` (partial, unread count), `notifications_source_event_idx`.
- `TRUNCATE` bypasses row triggers; tests rely on that to reset. See [notifications.md](notifications.md).
