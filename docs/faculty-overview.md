# Faculty Overview and Notification Boundary (Milestone H)

The faculty dashboard (`/faculty/dashboard`) shows the state of every team a faculty member oversees. The team monitoring page ([faculty-monitoring.md](faculty-monitoring.md)) stays the only drill-down; the dashboard links to it and never reproduces it.

```
/faculty/dashboard -> GET /api/faculty/overview -> domain/faculty-overview.ts -> domain/monitoring.ts (rules)
        | link                                                                          ^
/faculty/teams/:id -> GET /api/teams/:id/monitoring ------------------------------------+
```

## Endpoint
`GET /api/faculty/overview`, read-only, no parameters.

| Caller | Result |
|---|---|
| FACULTY | teams assigned to the caller's own faculty profile |
| ADMIN | every team (same as `GET /api/teams`) |
| STUDENT | 403, before any query |
| anonymous | 401 |

Scope comes only from the authenticated session. Query strings are ignored, so a client cannot choose a faculty or team. Response: `summary`, `teams` (sorted by attention count, then name) and `attention` (flat list, each item carrying its team id/name/project title for the link). No weekly update text is selected, drafts included; `lastActivityAt` ignores drafts.

## Query shape
One scope query (teams + cycle), then five concurrent queries keyed by the scoped team ids: projects, communities, reporting periods of the teams' cycles, weekly update metadata, and a last-visit aggregate. The count does not grow with the number of teams; everything else is in-memory aggregation. No cache or materialized view: not needed at the expected scale.

## Rule reuse
`domain/monitoring.ts` is the only definition of the seven attention rules and of which periods a team owes (`weeklyRows`, including the team-created-mid-cycle rule). The monitoring endpoint, the overview and the notification mapping all derive from it. `domain/faculty-overview.ts` only aggregates.

## Summary counts
| Field | Definition |
|---|---|
| `totalTeams` | teams in scope |
| `activeProjects` | teams whose project is IN_PROGRESS |
| `teamsWithoutActiveProject` | the rest (no project, proposed, approved, completed, rejected) |
| `awaitingProjectDecision` | teams with PROJECT_AWAITING_DECISION |
| `setupIncomplete` | teams with NO_PROJECT or COMMUNITY_MISSING |
| `pendingReviews` | submitted weekly updates not yet reviewed, summed over teams |
| `teamsWithPendingReviews` | teams with at least one |
| `teamsNeedingRevisionFollowUp` | teams with WEEKLY_REVISION_OUTSTANDING |
| `teamsNeedingAttention` | teams with at least one attention item, each counted once |

**Pending review counting**: one per SUBMITTED weekly update (one WEEKLY_UPDATE_UNREVIEWED item). Other attention reasons are not review obligations and add nothing, so a team with several reasons is never double counted. A revision the team has not resubmitted is follow-up, not a pending review. Reviewing through `POST /api/weekly-updates/:id/review` changes the counts on the next load.

## Notification boundary
`domain/notifications.ts` is a pure mapping from attention items to `NotificationEvent`s: WEEKLY_REVIEW_PENDING (faculty), PROJECT_DECISION_REQUIRED (faculty), REVISION_REQUESTED (team). Each has a dedupe key (`kind:teamId:updateId|periodId|project`) that is stable for the same condition. Milestone K builds persisted, delivered in-app notifications separately (see [notifications.md](notifications.md)); this mapping remains a pure, unused boundary.

Still deferred after Milestone K: email/push, queues and schedulers, preferences and digests, and notifications for attention conditions (as opposed to actions). Add them when a delivery channel exists; the events above are the input. Conditions without a mapping (missing update, missing community, awaiting start) are not notifiable yet.

## Limitations
- Admins see all teams on the faculty dashboard; there is no per-faculty filter for admins.
- Team rows list no per-week detail; that is the monitoring page.
- A REVISION_REQUESTED dedupe key is per update, so a second revision request on the same update looks like the first.
