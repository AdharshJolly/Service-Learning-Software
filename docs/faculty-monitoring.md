# Faculty Monitoring (Milestone G)

One read-only view of a team for its assigned faculty: team, members, project, community, weekly progress, field visits,
evidence metadata, recent activity and attention items. This is the G0 design record plus the reference for what was built.
Source of truth for behaviour is the code (`apps/api/src/monitoring.ts`, `apps/api/src/domain/monitoring.ts`) and its tests.

## G0: audit and design decision

```
Faculty ──assigned──> Team ──1:1── Project ──1:1── Community
                        │             └──1:N── Field Visit ──1:N── Evidence
                        ├──1:N── Weekly Update ──1:N── Faculty Review   (one per reporting period of the team's cycle)
                        └──N:1── Cycle ──1:N── Reporting Period
```

Existing endpoints that already return pieces of this (all authorized `resource → team`): `GET /api/teams/:id`,
`GET /api/teams/:id/weekly-updates`, `GET /api/reporting-periods`, `GET /api/projects/:id/field-visits`,
`GET /api/field-visits/:id`, `GET /api/evidence/:id/file`; writes: `POST /api/weekly-updates/:id/review`, `PATCH /api/projects/:id/status`.

The faculty team page used to issue four sequential requests (team, periods, updates, visits) and re-derive everything in
the browser, including "which periods exist for this team" (it received *every* visible period, not the team's cycle's). It could
not express anything that needs a join (missing periods, review author, counts, activity). **Decision: add one composed read
model, `GET /api/teams/:id/monitoring`** (ADR 17). The individual endpoints stay as they are and remain the only write paths
(review and project transitions are reused unchanged, including their transactional/concurrency handling). Evidence bytes are
still opened through `GET /api/evidence/:id/file`.

## Authorization

| Caller | Result |
| --- | --- |
| Faculty assigned to the team | 200 |
| Faculty not assigned / team does not exist | 403 `FORBIDDEN` (identical body: no existence oracle) |
| Admin | 200 for any team; 404 for a missing team (admins get real 404s, as everywhere) |
| Student (any team, including their own) | 403 `FORBIDDEN` from the role check, before any lookup |
| No session | 401 |
| Malformed id | 400 `VALIDATION_FAILED` |

Order: session → role (`FACULTY`/`ADMIN`) → team lookup → `isRelatedToTeam` (assignment checked in the database) → queries.
Every query is keyed by the *verified* team id (project, community, visits and evidence are reached through it); nothing else from the
client is used. The route is `GET` only. Faculty stay read-only for visits/evidence/community; the monitoring endpoint creates no write capability.
`availableTransitions` in the response is a UI hint computed with the same state machine; `PATCH /api/projects/:id/status` still enforces it.
Frontend route guards are UX only.

## Response (`TeamMonitoring`)

| Field | Content |
| --- | --- |
| `team` | id, name, leaderId, createdAt, `cycle {id, name, academicYear}` |
| `members` | id, name, rollNumber, programme, `isLeader` |
| `faculty` | assigned faculty (id, name, department) |
| `project` | title, description, status, feedback, timestamps, `history` (newest first) — or `null` |
| `community` | the project's community — or `null` |
| `availableTransitions` | transitions the caller may request now |
| `weekly.periods` | one row per **expected** period, newest first: `period`, `progress`, `update` (or null), latest `review` (remarks, reviewerName, reviewedAt) |
| `weekly.summary` | counts of the rows by progress (`expected, submitted, reviewed, needsRevision, missing, draft, notStarted`) |
| `fieldWork` | `visitCount`, `evidenceCount` (live files), `lastVisitAt`, `recentVisits` (10 newest, with evidence metadata DTOs) |
| `attention` | deterministic items (below) |
| `recentActivity` | newest 15 events derived from existing timestamps |

Aggregation semantics:
* **Expected period** — a period of the team's own cycle that is not `DRAFT`, and did not end before the team was created (unless the team reported on it anyway). A team created mid-cycle owes nothing for earlier weeks.
* **Period is over** — `CLOSED`, or its end date has passed.
* **Progress** — no update: `NOT_STARTED` while running, `MISSING` once over. `DRAFT` update: `DRAFT` while running, `MISSING` once over (a draft is nothing submitted). `SUBMITTED`/`REVIEWED`/`NEEDS_REVISION` as stored.
* **Drafts are private**: faculty see that a draft exists (status, timestamps) but never its text.
* **Reviews**: the latest review per update; an update resubmitted after a revision request may have several, only the newest is shown.
* **Counts** are over live evidence only (soft-deleted files are excluded). Evidence DTOs never contain `storageKey` or `contentSha256`; locations are shown as reported, with their source, and are unverified (see field-visits-evidence.md).
* **Recent activity** = weekly update submitted, review completed, project status change, field visit recorded, evidence uploaded. Nothing is stored for it; it is computed from the rows. Only the newest visits/evidence feed it, so very old events never appear.

## Attention rules (all of them)

No scoring, no ranking, no AI. Each item is produced by one rule from structured data (`domain/monitoring.ts`, unit-tested).

| Code | Condition | Why it is objective |
| --- | --- | --- |
| `NO_PROJECT` | the team has no project | absence of a row |
| `PROJECT_AWAITING_DECISION` | project `PROPOSED` | the only next transitions (approve/reject) belong to faculty |
| `PROJECT_AWAITING_START` | project `APPROVED` | the only next transition (start) belongs to faculty |
| `COMMUNITY_MISSING` | project `IN_PROGRESS` and no community | visits are refused without one (`COMMUNITY_REQUIRED`) |
| `WEEKLY_UPDATE_MISSING` | expected period is over and has no submitted update | periods and submissions are data |
| `WEEKLY_UPDATE_UNREVIEWED` | update `SUBMITTED` | review is the only way out of that state |
| `WEEKLY_REVISION_OUTSTANDING` | update `NEEDS_REVISION` | faculty asked, the team has not resubmitted |

**Deliberately absent: any field-visit rule.** The domain does not say a visit is required per week (or at all), so "no visit this week" is not flagged. Add a rule only when the product defines one.

## Notifications: not in this milestone (action-based in-app notifications arrived in Milestone K, see [notifications.md](notifications.md))

Boundary: nothing here generates, stores or delivers notifications. The monitoring view is pull-based. When notifications are built, the events are the ones
the recent-activity list already names (update submitted, review completed, visit recorded, evidence uploaded, project status changed); event
generation will be separate from delivery, in-app first, and no workflow will depend on an external provider. The derived activity list is not an event log
and is not meant to be reused as one (no ids/actors, bounded window).

## Known gaps (deferred)
* The faculty-level overview and the dashboard "Pending Reviews" count are covered in [faculty-overview.md](faculty-overview.md) (Milestone H); both reuse the rules in this document.
* P2: monitoring is per team; one request does ~10 small queries (no caching, no pagination of periods).
* P2: only the 10 newest visits are returned; there is no paging endpoint for older ones (the existing `GET /api/projects/:id/field-visits` returns all).
* P2: timestamps are `timestamp without time zone` like the rest of the schema, so "period over" compares against server local time.
* P3: no admin UI for this view (the endpoint allows admins).
