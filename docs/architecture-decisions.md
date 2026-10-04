# Architecture Decisions

## 1. Monorepo Structure
- **Decision**: Use a monorepo setup (using `bun workspaces` or similar).
- **Reasoning**: Allows sharing types, database schemas, and validation logic between the Next.js frontend and Hono backend, ensuring end-to-end type safety.

## 2. Frontend Framework
- **Decision**: Next.js with App Router, TypeScript, Tailwind CSS.
- **Reasoning**: Modern, supports React Server Components, and provides a robust foundation for building institutional dashboards.

## 3. Backend Framework
- **Decision**: Hono (TypeScript).
- **Reasoning**: Lightweight, fast, Edge-compatible, with excellent TypeScript support. Provides a clean REST API layer separate from Next.js server actions.

## 4. Database & ORM
- **Decision**: PostgreSQL with Drizzle ORM.
- **Reasoning**: Relational data model is strictly required for this institutional platform. Drizzle provides excellent type safety and migration management.

## 5. Authentication & Authorization
- **Decision**: Backend-enforced RBAC (Role-Based Access Control). Server-side sessions (opaque random token in an HttpOnly, host-only cookie; SHA-256 hash stored in PostgreSQL) with CSRF-token and Origin-allowlist protection. The web app and API are separate origins and deploy independently. See `docs/architecture-security.md`.
- **Reasoning**: Security requirement. The backend API must verify roles before serving any data or accepting mutations. Frontend route hiding is not sufficient.

## 6. File Storage
- **Decision**: Object storage abstraction (S3-compatible). For local MVP, use local file system storage.
- **Reasoning**: Keeps the database lean. Allows easy migration to production storage solutions (AWS S3, MinIO) later.

## 7. AI Strategy
- **Decision**: Complete isolation of AI from the MVP core functionality.
- **Reasoning**: The platform must function fully without AI. AI will be added later as an optional layer consuming authorized structured data.

## 8. Data Retention & Deletion Semantics
- **Decision**: No cascading deletes for core domain/activity records (Projects, Teams, Communities, Weekly Updates). Cascading deletes are strictly limited to tightly coupled identity records (Student/Faculty Profiles -> Users).
- **Reasoning**: Institutional platforms require audit trails. Deleting a cycle or project must not silently wipe historical progress records.

## 9. Weekly Progress Tracking Model
- **Decision**: Weekly updates belong to the `Team`, constrained by a `reporting_period`.
- **Reasoning**: Instead of tracking progress at the individual student level, work is submitted on behalf of the team to reflect collective contribution, while still capturing `submitted_by_id` for accountability. State machine transitions (DRAFT -> SUBMITTED -> REVIEWED/NEEDS_REVISION) enforce structured workflow between Students and Faculty.
## 10. Monorepo Package Boundaries
- **Decision**: Strict containment of architectural boundaries. Empty/unused packages (`config`, `storage`, `types`) and purely backend-specific packages (`auth`) are consolidated or removed. `packages/db` and `packages/validation` remain as explicit shared infrastructure.
- **Reasoning**: Premature abstraction creates maintenance overhead. A package should only exist if it provides a genuine dependency boundary or is heavily reused across multiple applications.

## 11. Project Lifecycle Is a Domain Rule, Not a Mutable Field
- **Decision**: Project lifecycle transitions are enforced as domain rules (`apps/api/src/domain/project-workflow.ts`) rather than as an arbitrary mutable `status` field. Status changes only through `PATCH /api/projects/:id/status`, which validates actor, team relationship, current state and business conditions, then applies a compare-and-set update and a history row in one transaction. The metadata PATCH cannot touch status. ADMIN follows the same state machine (no override).
- **Reasons**: prevents workflow bypass (a student resetting an approved project); centralizes the rules in one deterministic function that knows nothing about HTTP; makes transitions auditable (`project_status_history`); protects state integrity under concurrent requests; keeps the frontend a convenience layer instead of the security authority.
- See [project-workflow.md](project-workflow.md) for the matrix, authorization model, 403/404 policy and error codes.
