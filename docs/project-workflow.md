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
| `GET /api/cycles`, `GET /api/reporting-periods` | all | all | all | (P2: not scoped to the caller's cycles) |
| `POST /api/cycles`, `POST /api/reporting-periods` | — | — | yes | dates validated, end ≥ start |
| `GET /api/teams` | own teams | assigned teams | all | |
| `POST /api/teams`, `PATCH /api/teams/:id` | — | — | yes | unknown roll numbers → 400; a student may be on only one team (409); PATCH without `facultyId` leaves the assignment unchanged |
| `GET /api/teams/:id`, `GET /api/teams/:id/weekly-updates` | related | related | all | |
| `POST /api/projects` | member of `body.teamId` | — | — | one project per team (409) |
| `PATCH /api/projects/:id` (metadata) | member | — | — | only `REJECTED` |
| `PATCH /api/projects/:id/status` | member, target `PROPOSED` only | assigned | all | state machine above |
| `GET /api/students` | — | — | yes | was ADMIN+FACULTY; faculty must not enumerate every student |
| `GET /api/faculty` | — | — | yes | |
| `POST /api/weekly-updates` | member | — | — | open period of the team's cycle; DRAFT/NEEDS_REVISION only |
| `POST /api/weekly-updates/:id/review` | — | assigned | — | `SUBMITTED` only; atomic (409 on race) |

Identity always comes from the session (`user.id`); no endpoint accepts a `userId`. Team and project ownership checks live in `apps/api/src/access.ts`.

## 403 vs 404 policy

For non-admins, **a resource that does not exist and a resource they have no relationship to are indistinguishable: both return 403 `FORBIDDEN`** (team routes, project routes, weekly-update review). Relationship is checked before state, so a response never reveals the existence or status of someone else's resource. ADMIN can see every resource and therefore receives a real 404 `NOT_FOUND`. Malformed identifiers are a 400 for everyone (no information about existence).

## Error model

Responses are `{ error: string, code?: string }`; clients branch on `code`.

| Class | Status | Codes |
| --- | --- | --- |
| Validation | 400 | `VALIDATION_FAILED` (+ `issues`), `COMMENT_REQUIRED`, `UNKNOWN_STUDENTS`, `REFERENCE_NOT_FOUND` |
| Authentication | 401 | `UNAUTHENTICATED` |
| Authorization | 403 | `FORBIDDEN`, `TRANSITION_FORBIDDEN_FOR_ROLE`, `CSRF_INVALID`, origin codes |
| Not found (admin) | 404 | `NOT_FOUND` |
| Conflict / invalid workflow | 409 | `INVALID_PROJECT_TRANSITION`, `PROJECT_STATE_CONFLICT`, `PROJECT_NOT_EDITABLE`, `INVALID_STATE`, `CONFLICT` |
| Unexpected | 500 | `INTERNAL` (generic message; details only in server logs) |

One change to an existing behaviour: reviewing a weekly update that is no longer `SUBMITTED` now returns 409 (was 400), since it is a state conflict, not malformed input.

## Known gaps (deferred, not fixed here)

* P2: `GET /api/cycles` and `/api/reporting-periods` return all cycles/periods to every authenticated role.
* P2: "one team per student" is enforced in application code only (inside the team transactions), not by a unique index, so two concurrent admin requests could race.
* P2: changing a team's `cycleId` is not checked against existing weekly updates/periods.
* P2: `POST /api/weekly-updates` edit/submit uses read-then-write without a compare-and-set.
* P2: no API to deactivate users; account state is only enforced at session resolution.
