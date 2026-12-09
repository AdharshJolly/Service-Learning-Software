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
- **Decision**: Weekly updates belong to the `Team`, keyed by `(team_id, week_number)`; weeks are derived from the project's `started_at` (rolling 7-day weeks), not admin-defined.
- **Reasoning**: Instead of tracking progress at the individual student level, work is submitted on behalf of the team to reflect collective contribution, while still capturing `submitted_by_id` for accountability. State machine transitions (DRAFT -> SUBMITTED -> REVIEWED/NEEDS_REVISION) enforce structured workflow between Students and Faculty.
## 10. Monorepo Package Boundaries
- **Decision**: Strict containment of architectural boundaries. Empty/unused packages (`config`, `storage`, `types`) and purely backend-specific packages (`auth`) are consolidated or removed. `packages/db` and `packages/validation` remain as explicit shared infrastructure.
- **Reasoning**: Premature abstraction creates maintenance overhead. A package should only exist if it provides a genuine dependency boundary or is heavily reused across multiple applications.

## 11. Project Lifecycle Is a Domain Rule, Not a Mutable Field
- **Decision**: Project lifecycle transitions are enforced as domain rules (`apps/api/src/domain/project-workflow.ts`) rather than as an arbitrary mutable `status` field. Status changes only through `PATCH /api/projects/:id/status`, which validates actor, team relationship, current state and business conditions, then applies a compare-and-set update and a history row in one transaction. The metadata PATCH cannot touch status. ADMIN follows the same state machine (no override).
- **Reasons**: prevents workflow bypass (a student resetting an approved project); centralizes the rules in one deterministic function that knows nothing about HTTP; makes transitions auditable (`project_status_history`); protects state integrity under concurrent requests; keeps the frontend a convenience layer instead of the security authority.
- See [project-workflow.md](project-workflow.md) for the matrix, authorization model, 403/404 policy and error codes.

## 12. One Team Per Student, Enforced by the Database
- **Decision**: a student can belong to at most one team **institution-wide** (`team_members_student_id_unique`). Domain evidence: the PRD does not say; the API has enforced and tested this since Milestone C; seed data and UI assume it. The concurrency gap (application-only check) is closed by the index; the API maps the violation to 409 `STUDENT_ALREADY_ASSIGNED`.
- **Unresolved question (documented, not assumed)**: whether the rule should instead be *one team per cycle*. That would let a student join a team each cycle. It needs `cycle_id` on `team_members` (composite FK to `teams(id, cycle_id)`) and a unique `(student_id, cycle_id)`. The stricter global rule was kept because it preserves current behaviour and relaxing a unique index later cannot fail on existing data, whereas tightening a looser rule could.
- A team that already has a project or weekly updates cannot change cycle (409 `TEAM_CYCLE_LOCKED`) so academic history is never silently re-parented.

## 13. Account Deactivation, Not Deletion
- **Decision**: users are deactivated (`INACTIVE`) by an ADMIN through the API; deactivation is the account archive. An account with no history can also be deleted (superseded by ADR 26: delete succeeds only when no row references it, otherwise 409 `HAS_HISTORY`). Deactivation revokes the user's sessions explicitly in the same transaction, and session resolution still rejects inactive users. Admins may deactivate other admins but not themselves; admin rows are locked during the change so concurrent requests cannot remove every active admin.
- **Reason**: historical project/workflow/review records must stay attributable (no cascade from users); immediate revocation is explicit rather than an emergent property of one check.

## 14. Community/NGO Is Per-Project Partner Data
- **Decision**: keep the existing 1:1 `communities.project_id`; no reusable NGO directory, no delete, no `communityId` in any request contract (the community is derived from the project in the URL). Students may shape it while the proposal is open and only *supply* a missing one after approval; admins correct it any time.
- **Reasons**: the schema already modelled it (no duplicate concept); shared NGOs need ownership/dedup/approval rules the PRD does not ask for; deriving instead of accepting ids makes "Project A + Community B" unrepresentable. Reuse can be added later with a nullable FK.
- See [field-visits-evidence.md](field-visits-evidence.md).

## 15. Field Visits and Evidence: Relational Ownership, Status-Free, Gated by Project State
- **Decision**: Project → Field Visit → Evidence with explicit FKs (no polymorphic parent). A visit has no status; visits and evidence are recorded only while the project is `IN_PROGRESS`; mutations lock the project row (shared) and re-check state, so they serialize against project transitions. Evidence deletion is a soft delete (row kept, bytes removed); only the uploader (or an admin) may delete.
- **Geolocation**: optional, on evidence, stored with an explicit `DEVICE`/`MANUAL` source, always labelled unverified. Browser geolocation is a convenience, not proof of presence.
- **Reasons**: avoids inventing workflow; keeps authorization a single join path (resource → project → team); no cascade preserves audit history (ADR 8); the transitions are the one place project state changes, so locking against them is enough.

## 16. Evidence Storage Behind an Interface; Files Classified by Content
- **Decision**: `EvidenceStorage { put, get, delete }` with a local-disk adapter (key validation + path containment, no overwrite, server-generated keys); DB holds metadata + key. Uploads are classified from their **bytes** (JPEG/PNG/WebP/PDF), the client MIME type/name is only cross-checked/sanitized, size is capped while streaming, files are only served as attachments through an authorized endpoint.
- **Reasons**: ADR 6 asks for an S3-compatible abstraction; no vendor coupling in the domain; SVG/HTML/scriptable types are excluded; the client cannot influence a storage path.

## 17. Faculty Monitoring Is a Composed Read Model, Not a New Source of Truth
- **Decision**: one read-only endpoint, `GET /api/teams/:id/monitoring` (FACULTY/ADMIN; students are refused by role), composes team, project, community, weekly progress, field work, recent activity and attention items. The existing endpoints remain the only write paths; review and project transitions are reused unchanged. Attention items come from seven documented pure rules over structured data; there are no scores and no field-visit rule because the domain defines none.
- **Reasons**: the page needs joins (expected periods, review authors, counts) that four browser-side requests could not do correctly; authorization stays one path (`team → isRelatedToTeam`) and every query is keyed by the verified team id; deriving instead of storing (activity, attention, progress) means nothing can drift from the workflow tables. Draft weekly updates are shown as existing, never as content.
- **Deferred on purpose**: notifications (event generation and delivery are separate concerns; in-app first; see [faculty-monitoring.md](faculty-monitoring.md)); the multi-team faculty overview followed in ADR 18.

## 18. Faculty Overview Reuses the Monitoring Rules; Notifications Stop at a Boundary
- **Decision**: `GET /api/faculty/overview` (FACULTY/ADMIN) returns a faculty-scoped summary, a flat attention list and one row per team in a fixed number of queries. It contains no rules of its own: each team's attention comes from `deriveAttention` and the expected-period logic from `weeklyRows` in `domain/monitoring.ts`, which the team monitoring endpoint now also uses. A pending review is one SUBMITTED weekly update. `domain/notifications.ts` maps three attention conditions to pure `NotificationEvent`s with stable dedupe keys; nothing stores, sends or calls them.
- **Reasons**: two implementations of the same rules would drift and show different numbers on the dashboard and the drill-down; a notification table or queue would be built before any delivery channel, read-state or retention policy exists to justify its shape.
- **Deferred on purpose**: persisted notifications, delivery (email/push), an inbox and preferences. See [faculty-overview.md](faculty-overview.md). (In-app persisted notifications, delivery and an inbox were added later in ADR 25; email/push and preferences remain deferred.)

## 19. Reports Are Immutable Snapshots
- **Decision**: a report is a row in `reports` holding the complete, schema-versioned payload (jsonb), read in one `REPEATABLE READ, READ ONLY` transaction, plus who/when/scope/version columns. Rows and artifact rows are never updated or deleted (database triggers; no PATCH/DELETE route). A newer state means a new report. Reporting adds no copies of domain tables.
- **Reasons**: a report that changes when the data changes cannot be audited or trusted; one transaction gives one consistent view; a stored payload (not just a PDF) lets any artifact be re-rendered and verified later. The schema version keeps old snapshots interpretable when the structure evolves.
- **Honest limits**: `dataCutoff` is the database clock read by the snapshot-establishing statement; see [reporting.md](reporting.md).

## 20. PDF and PPTX Share One Snapshot, One Document Model and One Layout Engine
- **Decision**: snapshot -> neutral `ReportDocument` -> shared layout (pagination, wrapping, bounds) -> thin PDF (`pdf-lib`) and PPTX (`pptxgenjs`) painters. Neither renderer queries the database or contains wording.
- **Reasons**: two independent renderers would drift (different facts, different hidden-draft handling); one layout makes "nothing overflows the page" a single, testable property. Trade-off: slide text is hard-wrapped and does not reflow when edited; PDF base fonts render non-Latin characters as `?`.

## 21. Generated Artifacts Use the Storage Abstraction, Written Blob-First
- **Decision**: `EvidenceStorage` became the domain-neutral `ArtifactStorage` (adds `exists`); reports use their own `reports/` key namespace and root (`REPORT_STORAGE_DIR`). Keys are server-generated and strictly validated. Blobs are written before the rows; failures remove them; downloads verify size and sha-256. Idempotency is a per-user key backed by a partial unique index, not a lock or queue.
- **Reasons**: the database never references a missing object; concurrent duplicates cannot corrupt state; no distributed machinery is justified for small synchronous artifacts. Asynchronous generation, retention and cloud storage are documented boundaries, not built.

## 22. Infrastructure Sits Behind Internal Interfaces, With Local Implementations First
- **Decision**: application -> stable internal interface -> implementation chosen by env var. Storage (`ArtifactStorage`: local disk, S3-compatible/MinIO), rate limiting (`RateLimiter`: Redis, in-memory for tests) and malware scanning (`MalwareScanner`: none/test, ClamAV) each have one interface, one contract/behaviour test shared by every implementation, and an explicit selector in `config.ts`. No cloud-provider implementation exists in the repository, and nothing requires a hosted service to run or test the app.
- **Reasons**: the whole system stays runnable and testable on one machine with Docker Compose; moving to a hosted object store or managed Redis later is a configuration change (S3 speaks the same protocol as MinIO), not a rewrite; there are no silent fallbacks, so production fails fast instead of quietly using local disk. The S3 client and Redis (RESP2) client are small, hand-written and dependency-free because no new packages were needed.
- **Trade-offs**: the hand-written SigV4/RESP clients cover only the operations used and are tested against MinIO and a local Redis only.

## 23. Rate Limiting Is a Redis Token Bucket Evaluated Atomically in Lua
- **Decision**: one Lua script per `consume` reads Redis server time (`TIME`), refills, takes tokens and sets `PEXPIRE`; policies are `capacity/windowSeconds` per named policy (login IP, login account, mutation, upload, report, expensive read). Login, upload and report **fail closed** (503) when Redis is unavailable; mutation and expensive reads **fail open** and log.
- **Reasons**: atomicity makes concurrent requests across instances count exactly (concurrency-tested); server time removes client clock skew; a bucket allows short bursts yet bounds sustained rate; failure mode is chosen per risk: unthrottled credential guessing, scanning and rendering are themselves the hazard, while ordinary authenticated traffic should survive a Redis outage.
- **Rejected**: fixed-window counters (boundary bursts), per-process memory limits in production (not shared), IP-only login limits (distributed guessing of one account).

## 24. Malware Scanning Is a Local Boundary, Mandatory in Production
- **Decision**: uploads pass a `MalwareScanner` after content sniffing and before metadata sanitisation and storage. ClamAV runs locally via clamd (INSTREAM) in Docker; no external scanning API. Production defaults to scanning required: a scanner error rejects the upload and is never treated as clean. Infected files return 422 `MALWARE_DETECTED`, store nothing and raise a security event.
- **Reasons**: keeps evidence handling inside the deployment boundary and free of third-party data sharing; the interface lets tests use a deterministic scanner (EICAR) without ClamAV.
- **Honest limits**: signature-based detection is defence in depth, not a guarantee. See [production-readiness.md](production-readiness.md).

## 25. In-App Notifications: Transactional Events, Post-Commit WebSocket Push
- **Decision**: a mutation records a `domain_events` row and the resulting `notifications` rows inside its own transaction (`transactionWithEvents`). A pure policy (`notifications/events.ts`) resolves recipients (team plus assigned faculty, never the actor). After COMMIT an in-process hub pushes to the recipients' WebSockets (`/api/notifications/stream`, session cookie plus Origin allowlist). The client keeps a framework-free store, re-fetches over REST after every (re)connect, and shows a bell, a notification center and a sequential toast queue.
- **Reasons**: PostgreSQL stays the source of truth, so a lost socket, a restart or a rolled-back mutation can never create or hide a notification; delivery is best-effort on top of it. A per-recipient dedupe key makes retries and replays idempotent. Immutability triggers on `domain_events` and no-delete on `notifications` keep the audit trail honest.
- **Deferred on purpose**: email/push, Kafka/Redis, preferences, digests, schedulers and multi-instance fan-out. The hub is single-instance; other instances' clients catch up via REST. See [notifications.md](notifications.md).

## 26. Archive by Default; Delete Only Rows With No History
- **Decision**: teams are **archived** (`teams.archived_at`) by an ADMIN: hidden from default lists, closed to new members and moves, restorable. A team is **deleted** only when nothing references it besides its membership and faculty links (those cascade); a project, report, update or request makes the database refuse with a foreign-key violation, which the API maps to 409 `HAS_HISTORY` ("archive it instead"). Accounts follow the same split: deactivate (ADR 13) is the archive; `DELETE /api/users/:id` succeeds only for an account with no history, never for yourself or the last active admin, and closes the account's sessions and live socket. Deleting a student clears their team's `leader_id` first.
- **Audit survives deletion**: the three `audit_events` foreign keys (actor, target, team) are dropped; the columns stay plain ids and the table stays append-only by trigger. Every archive, restore and delete writes an audit row, and a delete records a snapshot (name, email, role) in `metadata` because the row it points to no longer exists.
- **Reasons**: ADR 8 forbids silently wiping history, so delete must be impossible when history exists and the database, not application code, is the judge (no race between check and delete). Pure mistakes (a typo'd team, a test account) still need a way out. Supersedes the "never deleted" wording of ADR 13.
