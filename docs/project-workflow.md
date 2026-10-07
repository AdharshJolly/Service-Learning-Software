# Project Workflow, Authorization Model & Error Semantics

The API is the authority. The frontend only *suggests* actions (it receives `availableTransitions` from `GET /api/teams/:id`); every rule below is enforced server-side and covered by integration tests (`apps/api/tests/integration/project-workflow.test.ts`, `authorization-matrix.test.ts`) and Playwright (`apps/web/e2e/project-workflow.spec.ts`).

## Project states

`PROPOSED`, `APPROVED`, `IN_PROGRESS`, `COMPLETED`, `REJECTED` (the existing `project_status` enum; nothing was added).

```
                 ┌──── approve ───▶ APPROVED ── start ──▶ IN_PROGRESS ── complete ──▶ COMPLETED (terminal)
PROPOSED ────────┤
   ▲             └──── reject (comment required) ──▶ REJECTED
   └──────────────────────── resubmit (student) ──────────┘
```

## Transition matrix (authoritative source: `apps/api/src/domain/project-workflow.ts`)

| From | To | Allowed actor | Notes |
| --- | --- | --- | --- |
| PROPOSED | APPROVED | assigned FACULTY, ADMIN | |
| PROPOSED | REJECTED | assigned FACULTY, ADMIN | non-blank comment required; stored in `projects.feedback` and history |
| REJECTED | PROPOSED | STUDENT who is a member of the team | resubmission; the UI edits title/description first (separate metadata PATCH) |
| APPROVED | IN_PROGRESS | assigned FACULTY, ADMIN | |
| IN_PROGRESS | COMPLETED | assigned FACULTY, ADMIN | |

Everything else is invalid, including same-state requests and any move out of `COMPLETED`.

**Actor rules.** FACULTY must be assigned to the project's team. STUDENT must be a member of the team and can only request `PROPOSED` (resubmit). **ADMIN follows the same state machine — there is no override.** An admin needs no assignment (admins oversee every team) but cannot skip states, move backward, or resubmit on the team's behalf.

**Check order** (`canTransition`): (1) can this role ever request the target / is the actor related to the team → else **403** `TRANSITION_FORBIDDEN_FOR_ROLE`; (2) is the move legal from the project's *current* state → else **409** `INVALID_PROJECT_TRANSITION`; (3) business conditions (comment on reject) → else **400** `COMMENT_REQUIRED`.

## Status is not a PATCH field

* `PATCH /api/projects/:id/status` is the only way status changes; it runs `canTransition` and records history.
* `PATCH /api/projects/:id` edits `title`/`description` only, by team members only, and only while the project is `REJECTED` (409 `PROJECT_NOT_EDITABLE` otherwise). It never changes status. The body schema is `.strict()`, so a `status`, `teamId` or any other unknown key is a 400.
* `POST /api/projects` always creates `PROPOSED` for a team the session user belongs to; the body cannot set status.

## Atomicity

The transition is validated, then applied as a compare-and-set inside one transaction:
`UPDATE projects SET status = :to … WHERE id = :id AND status = :from RETURNING …` plus the history insert. If another request moved the project in between, zero rows match and the request gets **409** `PROJECT_STATE_CONFLICT` — a stale request can never overwrite a newer state, and no row-level lock is needed. Verified by tests that fire incompatible and identical transitions concurrently (exactly one wins, one history row). The same compare-and-set protects metadata edits and weekly-update reviews.

## Traceability

`project_status_history` (append-only): `project_id`, `from_status` (NULL on creation), `to_status`, `actor_user_id`, `comment`, `created_at`. The existing `faculty_reviews` table is tied to weekly updates and faculty only, so it cannot represent student resubmission or admin actions; a small dedicated table was justified. No cascade deletes: history survives a user being deactivated. Denied/conflicting attempts are not stored but are logged as `[audit] project.transition denied|conflict user=… project=… from=… to=…` (no comment text, no secrets).

## Authorization matrix

Authentication is the session cookie (401 `UNAUTHENTICATED` otherwise). "Related" = student is a team member / faculty is assigned to the team. Role gates are tested for every route × role in `authorization-matrix.test.ts`.

| Endpoint | STUDENT | FACULTY | ADMIN | State restriction |
| --- | --- | --- | --- | --- |
| `GET /api/me` | self | self | self | |
| `GET /api/cycles`, `GET /api/reporting-periods` | cycles of own team | cycles of assigned teams | all | filtered collection, never 403 (see Operational domain) |
| `POST /api/cycles`, `POST /api/reporting-periods` | — | — | yes | dates validated, end ≥ start; period needs an existing, non-`COMPLETED` cycle |
| `GET /api/teams` | own teams | assigned teams | all | |
| `POST /api/teams`, `PATCH /api/teams/:id` | — | — | yes | unknown roll numbers → 400; a student may be on only one team (409 `STUDENT_ALREADY_ASSIGNED`, enforced by a unique index); PATCH without `facultyId` leaves the assignment unchanged; changing `cycleId` of a team with a project/weekly updates → 409 `TEAM_CYCLE_LOCKED` |
| `GET /api/teams/:id`, `GET /api/teams/:id/weekly-updates` | related | related | all | |
| `POST /api/projects` | member of `body.teamId` | — | — | one project per team (409) |
| `PATCH /api/projects/:id` (metadata) | member | — | — | only `REJECTED` |
| `PATCH /api/projects/:id/status` | member, target `PROPOSED` only | assigned | all | state machine above |
| `GET /api/students` | — | — | yes | was ADMIN+FACULTY; faculty must not enumerate every student |
| `GET /api/faculty` | — | — | yes | |
| `POST /api/weekly-updates` | member | — | — | `OPEN` period of the team's own cycle; existing update must be DRAFT/NEEDS_REVISION; one transaction with row locks |
| `POST /api/weekly-updates/:id/review` | — | assigned | — | `SUBMITTED` only; atomic (409 on race) |
| `GET /api/users`, `PATCH /api/users/:id/status` | — | — | yes | `ACTIVE` ⇄ `INACTIVE`; revokes sessions; see Account lifecycle |

Identity always comes from the session (`user.id`); no endpoint accepts a `userId`. Team and project ownership checks live in `apps/api/src/access.ts`.

## 403 vs 404 policy

For non-admins, **a resource that does not exist and a resource they have no relationship to are indistinguishable: both return 403 `FORBIDDEN`** (team routes, project routes, weekly-update review). Relationship is checked before state, so a response never reveals the existence or status of someone else's resource. ADMIN can see every resource and therefore receives a real 404 `NOT_FOUND`. Malformed identifiers are a 400 for everyone (no information about existence).

## Error model

Responses are `{ error: string, code?: string }`; clients branch on `code`.

| Class | Status | Codes |
| --- | --- | --- |
| Validation | 400 | `VALIDATION_FAILED` (+ `issues`), `COMMENT_REQUIRED`, `UNKNOWN_STUDENTS`, `REFERENCE_NOT_FOUND`, `INVALID_REPORTING_PERIOD` |
| Authentication | 401 | `UNAUTHENTICATED` |
| Authorization | 403 | `FORBIDDEN`, `TRANSITION_FORBIDDEN_FOR_ROLE`, `CSRF_INVALID`, origin codes |
| Not found (admin) | 404 | `NOT_FOUND`, `CYCLE_NOT_FOUND` |
| Conflict / invalid workflow | 409 | `INVALID_PROJECT_TRANSITION`, `PROJECT_STATE_CONFLICT`, `PROJECT_NOT_EDITABLE`, `INVALID_STATE`, `CONFLICT`, `STUDENT_ALREADY_ASSIGNED`, `TEAM_CYCLE_LOCKED`, `CYCLE_COMPLETED`, `REPORTING_PERIOD_NOT_OPEN`, `WEEKLY_UPDATE_NOT_EDITABLE`, `WEEKLY_UPDATE_CONFLICT`, `USER_STATE_UNCHANGED`, `CANNOT_DEACTIVATE_SELF` |
| Unexpected | 500 | `INTERNAL` (generic message; details only in server logs) |

Behaviour changes: reviewing a weekly update that is no longer `SUBMITTED` returns 409 (was 400) since it is a state conflict, not malformed input (Milestone D). Milestone E: saving a weekly update that is already submitted/reviewed returns 409 `WEEKLY_UPDATE_NOT_EDITABLE` (was 400); a closed/draft period returns 409 `REPORTING_PERIOD_NOT_OPEN` and a period of another cycle (or unknown) 400 `INVALID_REPORTING_PERIOD` (was one generic 400).

## Operational domain (Milestone E)

### Domain graph and who may see what
```
CYCLE ── TEAM ── PROJECT
  │        └──── WEEKLY UPDATE ── FACULTY REVIEW
  └── REPORTING PERIOD ────────┘
```
A weekly update is the pair (team, reporting period) and is valid only if **the period's cycle equals the team's cycle**. The server derives and verifies this on every write; the client only names the two ids.

**Cycle / reporting-period visibility.** The PRD does not define it, so it is derived from the one relationship the model has: *team*. `GET /api/cycles` and `GET /api/reporting-periods` are collection endpoints and return a **filtered list**, never 403: ADMIN all; STUDENT the cycles of the team(s) they belong to; FACULTY the cycles of the teams they are assigned to (periods follow their cycle). A user with no team gets `[]`. A student/faculty therefore cannot enumerate other cycles' names, departments, dates or periods. (If the institution later wants students to see upcoming cycles before being placed in a team, that is a product decision to add explicitly.)

### Team membership invariant
**One team per student, institution-wide**, enforced by the unique index `team_members_student_id_unique`. Evidence: the PRD is silent; since Milestone C the API rejected a second team (tested, documented above); the seed data and UI assume one team per student. A per-cycle rule is the plausible alternative if students must be re-teamed in a later cycle — **unresolved domain question, see ADR 12**; relaxing a unique index later is non-destructive, so the stricter rule was kept. The application check still runs first for a friendly message listing roll numbers; the index is the authority and wins races: a violation maps to the same 409 `STUDENT_ALREADY_ASSIGNED`. (Faculty may be assigned to many teams.)

### Team cycle changes
`PATCH /api/teams/:id` may change `cycleId` only if the team has **no project and no weekly update** (reviews hang off updates). Otherwise 409 `TEAM_CYCLE_LOCKED` and nothing changes; there is deliberately no migration endpoint (re-parenting academic history is an explicit future administrative workflow, not a field edit). Members and faculty assignments are not cycle-bound and do not block a move. The check runs in the same transaction as the update with the team row locked `FOR UPDATE`; weekly-update and project creation take the team row `FOR SHARE`, so a concurrent write and cycle change serialise (either the move wins and the write is refused as a wrong-cycle period, or the write wins and the move is refused).

### Reporting periods
Created `OPEN` for an existing cycle (404 `CYCLE_NOT_FOUND`); a `COMPLETED` cycle refuses new periods (409 `CYCLE_COMPLETED`). Dates are validated `end ≥ start`; `weekNumber` is trimmed and non-empty. There is no API to close a period yet; tests close one directly in the database. Writing to a period that is not `OPEN` is 409 `REPORTING_PERIOD_NOT_OPEN`.

### Weekly-update concurrency
`POST /api/weekly-updates` is one transaction: lock the team row `FOR SHARE` → load the period `FOR SHARE` and verify `period.cycleId = team.cycleId` and `OPEN` → load the existing update `FOR UPDATE` → require `DRAFT`/`NEEDS_REVISION` → conditional `UPDATE … WHERE id = ? AND status = <validated status>`. A first save uses `INSERT … ON CONFLICT (team_id, reporting_period_id) DO NOTHING`; if it inserted nothing a concurrent request won → 409 `WEEKLY_UPDATE_CONFLICT`. Consequences: `DRAFT → SUBMITTED` cannot succeed twice (the loser re-reads `SUBMITTED` → 409 `WEEKLY_UPDATE_NOT_EDITABLE`); a stale save cannot overwrite a submitted/reviewed update; a review (`SUBMITTED → REVIEWED/NEEDS_REVISION`, already compare-and-set) and a student edit are mutually exclusive by state. Two edits of the same *draft* serialise and the later one wins (last-write-wins within `DRAFT`; optimistic versioning of draft contents is P2). States are unchanged: `DRAFT → SUBMITTED → REVIEWED | NEEDS_REVISION → (edit) DRAFT/SUBMITTED`.

### Account lifecycle
`PATCH /api/users/:id/status` `{ "status": "ACTIVE" | "INACTIVE" }`, ADMIN only (plus the usual CSRF/Origin). Users are never deleted; every historical row (project history, weekly updates, reviews, memberships) keeps pointing at the user row. Deactivation sets `status = INACTIVE` **and revokes every unrevoked session of that user in the same transaction** (rather than relying only on session resolution, which still rejects inactive users as defence in depth); reactivation does not resurrect old sessions — the user logs in again. Rules:
* the target must exist (404 `NOT_FOUND`; id must be a UUID, else 400) and the state must change (409 `USER_STATE_UNCHANGED`);
* an admin cannot deactivate themselves (409 `CANNOT_DEACTIVATE_SELF`);
* admins **may** deactivate other admins (the repository defines no stricter policy). The "last usable admin" risk is real only through a race (two admins deactivating each other), so the transaction locks all active admin rows in id order and refuses (403) when the acting admin is no longer active — at least one active admin always remains;
* `GET /api/users` (ADMIN) lists id/email/role/status/name for the UI; it never returns password hashes.
Role changes and user creation are still not exposed by the API (P2).

## Known gaps (deferred)

* P2: reporting-period week numbers are free text and not unique per cycle; period dates are not required to lie inside the cycle's dates (seed data does not satisfy that either).
* Admins open reporting periods from the dashboard ("Open Reporting Period" → `POST /api/reporting-periods`, covered by `e2e/admin-reporting-period.spec.ts`); a UI-created cycle otherwise leaves students on "No Open Reporting Periods".
* Several periods may be `OPEN` at once (nothing closes them). The student progress page renders one report per open period, newest first, and the dashboard summarises each; the admin team row badge shows its cycle's status (a team has no status of its own). Admin screens report failures inline (`role="alert"`); no user-facing `alert()` remains. Covered by `e2e/product-polish.spec.ts`.
* P2: no API to close reporting periods or complete cycles, and no UI to edit or close a period or change a cycle's status; creating teams/periods in a `DRAFT`/`COMPLETED` cycle is only partly restricted.
* P2: weekly-update edits are last-write-wins within `DRAFT` (no client-supplied version); first-save races return 409 instead of merging.
* P2: if per-cycle (rather than global) team membership is wanted, replace the unique index (ADR 12).
* P2: no user creation / role change / password reset endpoints; deactivation is not audit-persisted beyond the `[audit] user.status` log line.

## Field work and project state (Milestone F)
Field visits and evidence are recorded only while a project is `IN_PROGRESS` (409 `FIELD_WORK_NOT_ALLOWED` otherwise); reads are allowed in every state; the community (partner) is editable by the team only while `PROPOSED`/`REJECTED` (create-if-missing also while `APPROVED`/`IN_PROGRESS`), by admins always. Field-work writes take a shared lock on the project row and re-read its status, so they serialize against transitions (e.g. `COMPLETED`). No new state or transition was added. See [field-visits-evidence.md](field-visits-evidence.md).
