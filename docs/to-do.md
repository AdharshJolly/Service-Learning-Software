# To-do: pilot implementation

Source: [Service-Learning-Pilot-Plan.md](Service-Learning-Pilot-Plan.md). "§" refers to its sections. Phases 1 to 9 are the plan's stages 1 to 9. Phase 10 is the plan's pilot operation and closeout.

Everything here comes from the plan, except testing and commit steps and additions approved by the owner, marked **(approved addition)**. Tests under **Added tests** are not in the plan; they cover work the plan describes without a test.

## Start here (new session, no earlier context)

1. Follow `CLAUDE.md` for how to explore the code. It is not repeated here.
2. Run `git status` and `git log --oneline -10`. Do not discard uncommitted work; it may be a half-finished phase.
3. In **Progress**, find the first phase that is not committed. In that phase, find the first unticked item.
4. Read the plan sections (§) named in that phase, plus its **Where to look** block.
5. Check each code fact below against the current code before relying on it. These notes were written on 31 December 2026.
6. Do the work, then tick the item here in the same commit as the code. Tick only what is finished and tested.

**Stop and ask the owner when:**

- an item needs a choice the plan does not make, or the plan and the code conflict in a way this file does not cover
- you want to add anything that is not in the plan or this file
- a new dependency is needed (it also needs approval on the PR: [operations.md](operations.md), "Dependency approval")
- an item needs people, accounts or servers, such as approvals, real mail, the pilot environment or campus Wi-Fi
- the next step is a push, a PR, a deploy or a change to live data

### The project in brief

A service learning platform for CHRIST University. Student teams propose a community project, submit weekly reports, record field visits with evidence and generate reports. Faculty review the work, and admins manage cycles, accounts and teams. Today there are three fixed roles (`STUDENT`, `FACULTY`, `ADMIN`) and one active cycle for the whole system. Phase 2 replaces both.

| Part | Location |
|---|---|
| Web app (Next.js) | `apps/web/src/app` for pages, `apps/web/src/components`, `apps/web/src/lib/api` for all API calls |
| API (Hono on Bun) | `apps/api/src/modules/<area>/routes.ts` for HTTP, `service.ts` for logic, `apps/api/src/domain` for pure rules |
| Database (PostgreSQL, Drizzle) | `packages/db/src/schema.ts`, migrations in `packages/db/drizzle` |
| Shared validation (zod) | `packages/validation/src/index.ts` |
| Tests | `apps/api/tests/{unit,integration,infra}`, `apps/web/tests/unit`, `apps/web/e2e` |

Setup and commands are in the root `README.md`. Read [architecture-decisions.md](architecture-decisions.md) for why things are built this way, [architecture-security.md](architecture-security.md) for security rules, and `DESIGN.md` before changing any screen.

### Existing patterns to follow

- **Security:** the API enforces every rule. Web route guards are only for convenience. Team access checks live in `apps/api/src/access.ts`.
- **New route:** add its zod schema to `packages/validation`, its client call to `apps/web/src/lib/api`, and its entry in `apps/api/tests/integration/route-inventory.test.ts`, which fails until every route is listed.
- **Errors:** throw `HttpError` from `apps/api/src/errors.ts` with a stable code. Clients check the code, not the message.
- **Notifications:** wrap the change in `transactionWithEvents` (`apps/api/src/notifications/recorder.ts`). It saves events in the same transaction and sends them after commit.
- **Audit:** call `recordAudit` (`apps/api/src/modules/accounts/audit.ts`) inside the transaction.
- **Schema change:** edit `schema.ts`, run `bun run db:generate`, review the SQL and commit both. Never edit an applied migration. Keep migrations compatible with the previous release, because a rollback does not undo them.
- **Immutable tables:** reports, audit events, domain events and notifications have database triggers that block changes or deletion. Add new rows instead.

### While coding

- Run one API test file: `cd apps/api && bunx vitest run --project integration tests/integration/cycles.test.ts`
- Run one web test file: `cd apps/web && bunx vitest run tests/unit/nav.test.ts`
- Run one browser test file: `cd apps/web && bunx playwright test e2e/project-workflow.spec.ts`
- Integration tests need Postgres: `bun run test:services` starts it with Redis and MinIO.
- Browser tests also need Caddy (`docker compose --profile https up -d caddy`) and port 3001 free, because they start their own API.
- Tests use a separate database whose name ends in `_test`. Never point them at another one.
- Test users and helpers are in `apps/api/tests/support`.
- If a test times out while suites run in parallel, rerun it alone before treating it as a failure.

## How to work through this file

For each phase, in order:

1. Build the items under **Build**.
2. Write the tests under **Tests from the plan** and **Added tests**.
3. Run the **test run** below and fix every failure.
4. Demonstrate the **Exit check** with synthetic records.
5. Record the test result, responsible person, build identifier and date in the release record.
6. Commit the phase, then start the next one. Phases 2, 5 and 6 also have commit checkpoints partway through. **(approved addition)**

Independent tasks can proceed at the same time. A phase passes only when its exit check succeeds. **Pushing and creating PRs is the owner's decision and is never automatic.**

### Test run for every phase

- [ ] Type checking: `bun run typecheck`
- [ ] Lint: `bun run lint`
- [ ] Build: `bun run build`
- [ ] Web unit tests: `cd apps/web && bun run test:unit`
- [ ] API unit, integration and infrastructure tests: `bun run test:all` (needs Docker)
- [ ] Browser tests: `bun run test:e2e` (setup in [testing.md](testing.md)). Check that the output says how many tests passed.
- [ ] Offline browser script, when offline work changed: `cd apps/web && node tests/browser/student-offline.cjs`

## Progress

| Phase | Owner | Built | Tests pass | Exit check | Committed |
|---|---|---|---|---|---|
| 0. Commit current work | Owner | n/a | [x] | n/a | [x] |
| 1. Baseline and stability | Engineering and IT | [ ] | [x] | [ ] | [ ] |
| 2. Identity and permissions | API and IT | [ ] | [ ] | [ ] | [ ] |
| 3. Record protection | API and IT | [ ] | [ ] | [ ] | [ ] |
| 4. Onboarding | Department Head and engineering | [ ] | [ ] | [ ] | [ ] |
| 5. Academic corrections | Faculty and engineering | [ ] | [ ] | [ ] | [ ] |
| 6. Fieldwork and deliverables | Faculty and engineering | [ ] | [ ] | [ ] | [ ] |
| 7. Reporting and marks | SM faculty and Department Head | [ ] | [ ] | [ ] | [ ] |
| 8. Engagement and navigation | Web and API teams | [ ] | [ ] | [ ] | [ ] |
| 9. Live readiness | IT and pilot owner | [ ] | [ ] | [ ] | [ ] |
| 10. Pilot operation and closeout | IT, Department Head and pilot owner | [ ] | [ ] | [ ] | [ ] |

## Rules that apply to every phase

- Keep submissions, reviews and evaluation at team level. (§1)
- Do not build individual scoring, contribution tracking, or minimum hours or visits. (§1, §10)
- Preserve academic records, their history and their files. (§1)
- Make the reminder schedule, five-team reporting threshold, seven-day partner link and daily backup schedule configurable. Audit every change to them. (Operating defaults)
- Use synthetic data for rehearsals. Exclude destructive seed and cleanup operations from live deployment. (§9.2)

---

## Phase 0: Commit the current work (approved addition)

- [x] 0.1 Review the uncommitted changes: the docs cleanup, the pilot plan and this file.
- [x] 0.2 Full test run passes.
- [x] 0.3 Commit: `Docs cleanup, pilot plan and to-do`

---

## Phase 1: Baseline and stability

**Where to look**

- Read §8, §9.2 of the plan.
- `apps/web/src/app/admin/teams/new/page.tsx`: the Create button is disabled while `cycleId` is empty, although the current cycle is shown as the default (1.2, 1.6).
- `apps/api/src/app.ts`, `UNIQUE_VIOLATIONS`: lists `weekly_updates_team_period_idx`, an index that has been renamed to `weekly_updates_team_week_idx` (1.7).
- `apps/api/src/modules/teams`, `apps/api/src/modules/accounts/bulk.ts`: team rules and imports (1.8).
- `apps/api/src/modules/users/service.ts`: account status changes are only logged, not audited. `replaceFaculty` in `apps/api/src/modules/teams/service.ts`, cycle creation, team creation and roster replacement also write no audit entry (1.9).
- `apps/web/src/app/login/page.tsx`, `apps/web/src/app/page.tsx`: login message and hour-logging text (1.10, 1.11).
- `infra/staging/deploy.sh`: `docker image prune -f` removes only untagged images, so old releases stay (1.12).
- `apps/api/src/tools/reconcile-storage.ts`: the cleanup command (1.4).
- GitHub PR #50: the open dependency upgrade. One API test in `operational-hardening.test.ts` failed on it (1.14).
- `.github/workflows/ci.yml`: already runs type checking, lint and API and web unit tests. It has no build or browser step (1.15).

### First task (do this before anything else)

- [x] 1.1 Run the existing checks against a clean synthetic database and record every failure.
- [x] 1.2 Reproduce the default-cycle team creation defect.
- [x] 1.3 Add its browser regression test before changing onboarding.
- [x] 1.4 Disable destructive evidence cleanup in any environment holding retained work, until §7 passes in Phase 3.

### Defect register (1.5), checked 31 December 2026

| Finding (§8) | Lead | Evidence | Disposition |
|---|---|---|---|
| A failed bulk invite stops later sends; live links are returned for export | IT | Code: `sendOneInvite` in `accounts/bulk.ts` | Open: 4.13 |
| Invite links in server logs | IT | Code: `LogMailer` redacts only when `NODE_ENV=production` | Open: 4.13, 9.2 |
| Shared-IP login limit, no retry time; Redis outage blocks logins and uploads | IT | Retry time: browser unit test | Retry time fixed (1.10). Limits and outage rehearsal: Phase 9 |
| Old releases fill the staging disk; rollback does not reverse migrations | IT | `infra/staging` script tests | Fixed (1.13), cleanup written (1.12). Disk alert and restore test open |
| Malware scanning off on staging, no alerting | IT | `docker-compose.yml`: `MALWARE_SCANNER: none` | Open: 9.2 |
| Inactive supervisors, closed cycles, leader outside roster | API team | `team-rules.test.ts` | Fixed (1.8) |
| Incomplete audit records | API team | `team-rules.test.ts` | Fixed (1.9) |
| Late visit edit overwrites a newer one | Web and API teams | Reproduced: second edit replaced the first, both 200 | Open: 5.8 |
| Faculty page shows only ten visits | Web team | Reproduced: 10 shown of 11; the visit list API returns all 11 | Open: 6.14 |
| Completion has no confirmation and is irreversible | Faculty and project team | Reproduced: reopen 409, visit edit 409, weekly submission still accepted | Open: 5.16, 5.22 |
| Amendment in a past cycle gets no faculty review | Department Head and API team | Code: `approveEditAccess` creates no review task (not reproduced) | Open: 5.20 |
| Move requests: no team badge, no new-request alert | Web and API teams | Reproduced: badge false with a pending request, no admin notification | Open: 8.10 |
| Default cycle blocks the new-team form | Web and API teams | `team-creation.spec.ts` | Fixed (1.6) |
| Concurrent weekly submissions give a generic error | Web and API teams | `operational-domain.spec.ts` | Fixed (1.7) |

### Build

- [x] 1.5 Reproduce the other defects listed in §8. Track the owner, test evidence and disposition of each.
- [x] 1.6 Fix team creation so the displayed default cycle works.
- [x] 1.7 Show a clear conflict when two people submit the same weekly report, and preserve the second writer's draft.
- [x] 1.8 Apply the same rules to forms, imports and API calls: reject inactive supervisors, reject team creation in closed cycles, and clear a removed leader while preserving membership history.
- [x] 1.9 Audit account status changes, faculty changes, cycle and team creation, and roster replacements.
- [x] 1.10 Show a retry time when login is rate limited.
- [x] 1.11 Correct the hour-logging promise and the inconsistent request errors.
- [ ] 1.12 Fix staging storage: retain a known rollback image, clean older releases and alert on disk pressure.
- [x] 1.13 Fix deployment recovery so the previous application works against the migrated schema.
- [x] 1.14 Check the dependency upgrade separately from feature work.
- [ ] 1.15 Run type checking, lint, build, unit and database integration tests on every pull request. Add the default-cycle browser test to the required checks.

### Tests from the plan

- [x] A team can be created with the displayed default cycle (browser).
- [x] Simultaneous weekly submissions preserve the second draft and show a clear conflict.
- [x] Every entry path records actor, scope, previous value and new value. Phase 2 completes the scope check once department units exist.
- [ ] The previous application runs against the migrated schema.

### Added tests

- [x] An inactive supervisor and a closed cycle are rejected through the form, the import and the API.
- [x] Removing the leader clears the leader and keeps membership history.
- [x] A rate-limited login shows the retry time.
- [x] Release cleanup keeps the rollback image and removes older ones.

### Exit check

- [ ] A clean build and migration pass. The default-cycle browser test succeeds. A rollback rehearsal preserves data.

**Release record, 31 December 2026** (local machine, run by Claude for the owner; build: the `Phase 1` commit):
typecheck, lint and build pass; API 1,102 of 1,102; web unit 507 of 507; Playwright 129 of 129; offline script passes.

**Notes**
- 1.4: `storage:reconcile --delete-orphans` is refused when `NODE_ENV=production`; `--dry-run` still works. Other environments are not guarded: do not delete there if they hold retained work.
- 1.12 open: the disk-pressure alert is built in 9.12 (IT dashboard and email).
- 1.14: PR #50 fails because Hono 5 changed `routePath(c)` after `next()`. `routePath(c, -1)` in `observability/request-context.ts` works on both versions; apply it with the upgrade.
- 1.15 open: the CI steps are written but have not run on a PR. Making them required is a repository setting.
- Open: the CI check of the previous application against a changed schema (no migration in this phase), and the staging rollback rehearsal.

### Finish

- [x] Full test run passes.
- [ ] Commit: `Phase 1: baseline and stability`

---

## Phase 2: Identity and permissions

**Where to look**

- Read §3.1, §4 and §6.3 of the plan.
- `packages/db/src/schema.ts`: `roleEnum`, `teams`, `facultyAssignments`, `serviceLearningCycles`. The index `service_learning_cycles_one_active_unique` allows one active cycle in the whole system.
- `apps/api/src/access.ts` and every `roleMiddleware([...])` call: the current access checks (2.9 to 2.11).
- `apps/api/src/domain/project-workflow.ts`, `apps/api/src/domain/field-work.ts`: rules that treat `ADMIN` as always allowed (2.11).
- `apps/api/src/modules/cycles/service.ts`, `activateCycle`: completes every other active cycle (2.4).
- `apps/api/src/reporting/jobs.ts`, `apps/api/src/notifications/hub.ts`: queued reports and live connections that need access rechecks (2.10, 2.17).
- `apps/web/src/lib/nav.ts`, `apps/web/src/components/auth/role-guard.tsx`, `apps/web/src/components/layout/app-shell.tsx`: role-based navigation (2.15, 2.16).
- `authorization-matrix.test.ts` and `route-inventory.test.ts` in `apps/api/tests/integration`: extend these for the new roles.

### Build: organisation, membership and cycles (§3.1, §4.1)

- [ ] 2.1 Add campus, school, campus–school association and department-unit records. Store each school once.
- [ ] 2.2 Keep identity university-wide. Link each student enrolment to a department unit and cycle. Support multiple faculty affiliations.
- [ ] 2.3 Give each team a department unit and a cycle. Projects, reports and evidence follow the team's recorded unit, including after transfers or organisational changes.
- [ ] 2.4 Allow only one active cycle per department unit, replacing the global limit. Require explicit activation and closure. Reject activation while the unit already has an active cycle.
- [ ] 2.5 Require explicit cycle selection for users who span units.

**Commit checkpoint (approved addition)**

- [ ] Write and run the tests for the items above, then pass the full test run.
- [ ] Commit: `Phase 2a: organisation, membership and cycles`

### Build: roles and access (§4.2 to §4.5)

- [ ] 2.6 Store role templates, permissions, role–permission links and scoped assignments separately from user identity. Link each assignment to a validated scope, validity period and audit trail.
- [ ] 2.7 Seed the permission catalogue in §4.3 and the evidence permissions in §6.3.
- [ ] 2.8 Seed the seven default roles in §4.2: University Service Learning Centre Head, Campus Head, School Head, Department Head, Faculty, Student and IT Administrator.
- [ ] 2.9 On every request, resolve the user and target on the server. Require one valid assignment that covers both the action and its scope, then enforce team relationship, workflow state and field visibility. Deny unmatched requests.
- [ ] 2.10 Apply 2.9 to lists, direct links, files, exports, notifications and background jobs. Recheck access when a queued report runs and when it is downloaded.
- [ ] 2.11 Replace broad admin checks on existing routes, including project decisions and evidence deletion.
- [ ] 2.12 Enforce the delegation rules: no self-elevation, no grants beyond delegated authority, and no removal of the last authorised IT administrator. Keep exceptional content access disabled.

### Build: IT assignments and workspaces (§4.2, §4.4)

- [ ] 2.13 Let IT register units and select a standard role or create a template from existing permissions. Show allowed scope types and affected accounts before saving.
- [ ] 2.14 Let IT assign a user, role, scope, start date and optional expiry. Record the grantor and reason.
- [ ] 2.15 Build the management, IT, faculty and student workspaces.
- [ ] 2.16 Let a person with several appointments choose a workspace and scope. Show the active one in the header. Switching refreshes data, filters and notifications.
- [ ] 2.17 On expiry or revocation, close live subscriptions and invalidate cached access. Record grants, edits, revocations and exceptional access.
- [ ] 2.18 Build department operations: unassigned students, teams without supervisors, pending transfers, overdue submissions and missing reports.
- [ ] 2.19 Calculate aggregates on the server. Suppress groups below five teams, including complementary totals. Disable unsafe breakdowns. Show period, eligible population, numerator and denominator. Keep project completion separate from evaluation completion.

**Commit checkpoint (approved addition)**

- [ ] Write and run the tests for the items above, then pass the full test run.
- [ ] Commit: `Phase 2b: roles, assignments and workspaces`

### Build: migration (§3.1, §4.5)

- [ ] 2.20 Migrate existing faculty and student relationships first, then teams and enrolments to validated units.
- [ ] 2.21 Resolve ambiguous mappings with the Department Head. Keep unresolved accounts out of operational access.
- [ ] 2.22 Review each legacy admin account individually and map it to the narrowest assignment. Disable legacy bypasses.
- [ ] 2.23 Reconcile counts, roster history and faculty assignments against the backup.

### Tests from the plan (§3.1, §4.5)

- [ ] Activating a cycle in Department B leaves Department A's project status, student write access, faculty queues and reports unchanged.
- [ ] A Department Head who supervises Team Alpha cannot grade Team Beta. Use the permission check here; repeat with the marks screen in Phase 7.
- [ ] A campus head cannot see another campus. A school head gets only their own school's aggregates across both campuses.
- [ ] A campus-specific school coordinator cannot change either filter beyond the assignment.
- [ ] A senior manager cannot open an evidence URL or identifiable export, even with a valid identifier.
- [ ] A Department Head can import faculty but cannot create an IT administrator.
- [ ] When an assignment expires, a queued report and live dashboard stop, and later downloads are denied.
- [ ] A past cycle stays read-only except for an approved amendment window or assigned review task. Repeat after Phase 5.
- [ ] Add these access tests to the required pull request checks.

### Added tests

- [ ] Every API route is checked against every default role, inside and outside its scope.
- [ ] A project counts once in each view, and university totals do not double count.
- [ ] A group below five teams cannot be worked out by subtraction.
- [ ] Self-elevation and removal of the last IT administrator are refused.
- [ ] The migration works on a fresh database and on an existing one with data.
- [ ] Switching workspace refreshes data, filters and notifications (browser).

### Exit check

- [ ] All §4.5 scenarios pass with two synthetic campuses, overlapping schools and dual appointments. No account retains unintended global rights.

### Finish

- [ ] Full test run passes.
- [ ] Commit: `Phase 2: identity and permissions`

---

## Phase 3: Record protection

**Where to look**

- Read §2.1 and §7 of the plan.
- `apps/api/src/modules/field-work/service.ts`: `storeEvidence` keeps only the sanitised copy and hashes that copy. `deleteEvidence` erases the file (3.3, 3.6).
- `apps/api/src/domain/metadata-sanitizer.ts`, `apps/api/src/storage`, `apps/api/src/malware`: processing, storage and scanning.
- `apps/api/src/storage/reconcile.ts`: removes files of deleted evidence when run with `--delete-orphans` (3.7).
- `auditEvents` in `packages/db/src/schema.ts`: has no department unit column. No screen or route reads it (3.9).
- `apps/api/tests/infra/storage-reconcile.test.ts`: extend for withdrawal and cleanup.

### Build: versions and evidence storage (§2.1, §7.1, §7.2)

- [ ] 3.1 Make every submission a numbered version. Store actor, time, previous version, decision and correction reason. Change state and write history atomically.
- [ ] 3.2 Reject stale writes, retain the user's draft and show the latest version. Send notifications once, after commit.
- [ ] 3.3 Store the restricted original and the sanitised copy as separate objects, each with its own hash and processing status. Keep storage keys independent of filenames.
- [ ] 3.4 Generate stamped and report-ready variants from the sanitised copy on demand. Default downloads return only authorised, cleared copies.
- [ ] 3.5 Label older files without originals as legacy processed copies.
- [ ] 3.6 Replace evidence deletion with withdrawal in the API, interface and workers. Keep the original private with reason, actor and timestamp.
- [ ] 3.7 Make cleanup treat retained versions, withdrawn objects, snapshots and quarantined items as referenced. Run reconciliation in dry-run mode first.
- [ ] 3.8 Archive accounts and teams that have academic history.

### Build: audit, backup and restore (§7.3)

- [ ] 3.9 Build a read-only audit view filtered by actor, unit, action and date. Enforce scope on every page and export. Mask sensitive values.
- [ ] 3.10 Keep assessment changes in restricted academic history and scores out of technical logs.
- [ ] 3.11 Automate daily database backups and protection of matching file versions. Record the last successful recovery point. Send failures to IT.
- [ ] 3.12 Restore a sample project into an isolated environment.

### Tests from the plan

- [ ] In an isolated test environment, withdraw a file and run `storage:reconcile -- --delete-orphans`. Both stored hashes, the record and its access restrictions remain. Keep live cleanup blocked until this passes.
- [ ] The restore matches on counts, hashes, historical associations and access restrictions, with roster, evidence, reports and evaluation history together. Repeat for evaluation history after Phase 7.

### Added tests

- [ ] An ordinary user cannot download an original or a withdrawn file by direct link.
- [ ] Two simultaneous edits create one new version and one clear conflict.
- [ ] The audit view and its export never show another unit's entries.
- [ ] A failed backup alerts IT.

### Exit check

- [ ] A withdrawn file survives cleanup and restoration. Ordinary users cannot retrieve it. Audit history identifies each change.

### Finish

- [ ] Full test run passes.
- [ ] Commit: `Phase 3: record protection`

---

## Phase 4: Onboarding

**Where to look**

- Read §3.2, §7.3 and §8 of the plan.
- `apps/api/src/modules/accounts/bulk.ts`: `sendInvites` stops after the first failure, and every result includes its invite link (4.13).
- `apps/api/src/modules/accounts/links.ts`, `apps/api/src/modules/accounts/tokens.ts`, `apps/api/src/mail`: invite and reset links. Staging uses the `log` mail provider by the owner's decision; leave it unchanged (4.13, 4.14).
- `team_members_student_id_unique` in the schema: one team per student, for good. It must allow kept history (4.11, 4.12). See ADR 12.
- `apps/api/src/modules/teams/change-requests.ts`, and `pendingRequest` in `apps/api/src/modules/teams/overview.ts`, which is always `false` (4.8).
- `apps/web/src/app/admin/teams/create/page.tsx`, `apps/web/src/lib/bulk-team-grid.ts`: the bulk grid (4.3).

### Build: roster import and allocation (§3.2)

- [ ] 4.1 Support individual accounts, independent student and faculty lists, and the existing combined team import. Take the department from the authorised workspace.
- [ ] 4.2 Keep unassigned students in a searchable pool without project access. Faculty affiliation alone gives no team access.
- [ ] 4.3 In the preview, validate register numbers as text, email conflicts, inactive faculty, existing identities, unit ownership and capacity. Show per-row errors and link the first invalid cell.
- [ ] 4.4 Reuse a verified identity without overwriting its affiliations. Reject ambiguous matches.
- [ ] 4.5 For combined imports, commit valid teams independently and retry failed rows without duplicates.
- [ ] 4.6 Show class-level unassigned counts. Assign members, an optional leader and one active supervisor. Class allotment only suggests.
- [ ] 4.7 Keep exactly one active primary supervisor before academic work begins. Keep past assignments, support future co-supervisors in the data model and reject duplicate active primaries.
- [ ] 4.8 For move requests, notify the responsible department and show the pending count. Recheck capacity and membership on approval, then notify the requester and affected team.

### Build: corrections and exceptions (§3.2)

- [ ] 4.9 Add a scoped account form and API for name, email, register number and class corrections. Audit old and new values with restricted visibility.
- [ ] 4.10 Require IT verification for shared identity or login email changes. Prevent a Department Head from deactivating a university-wide identity through a roster action.
- [ ] 4.11 Add exceptional reassignment for a repeat year: show the prior enrolment, require reason and confirmation, record administrator and time, end-date the old membership and keep its roster and project history.
- [ ] 4.12 Enforce one active team per student. Require an override after prior participation. Leave work with the original team on a routine move.

### Build: invitations, passwords and cycles (§3.1, §7.3, §8)

- [ ] 4.13 Continue sending later invites after one fails, and allow failed ones to be retried. Redact links from logs and disable bulk exports of live invite links.
- [ ] 4.14 Add forgot-password and signed-in password change. Give the same response for known and unknown addresses, limit requests and make links single-use with expiry. Revoke other sessions after a change and all prior sessions after a reset.
- [ ] 4.15 Add cycle controls: draft preparation, audited name and date corrections, and explicit activation. Calendar changes leave existing project start times and deadlines intact.

### Tests from the plan

- [ ] Import an unassigned student and a faculty member affiliated elsewhere. Allocate both, reimport and verify one identity each.
- [ ] Test a repeat-year override and a normal move. Historical reports keep the original roster.
- [ ] A delivery failure in the middle of a batch does not stop later invites. Failed accounts can be retried and no usable token appears in logs.
- [ ] Password recovery handles replay, expiry and account deactivation.

### Added tests

- [ ] Leading zeros in register numbers survive import.
- [ ] A Department Head cannot correct an account outside their unit.
- [ ] Two simultaneous approvals cannot overfill a team or give a student two active teams.
- [ ] A cycle date correction does not change existing project weeks.
- [ ] Import, preview, correction, retry and allocation work end to end (browser).

### Exit check

- [ ] Import a class, resolve errors, retry invitations and demonstrate independent cycles and historical reassignment.

### Finish

- [ ] Full test run passes.
- [ ] Commit: `Phase 4: onboarding`

---

## Phase 5: Academic corrections

**Where to look**

- Read §2.1 to §2.3 of the plan.
- `apps/api/src/domain/weeks.ts`: a submission exactly at the week end is not late today. The plan says it is (5.9).
- `apps/api/src/modules/weekly-updates/service.ts`: still accepts reports after completion. The plan allows them only during active work (5.10).
- `apps/api/src/modules/projects/service.ts`, `apps/api/src/domain/project-workflow.ts`: project states and decisions.
- `apps/api/src/modules/cycles/service.ts`: the existing 15 or 30 minute edit access requests. Reuse them for correction windows (5.17 to 5.21).
- `apps/api/src/notifications/events.ts`: event types and recipients (5.11 to 5.14).
- `apps/web/src/lib/offline-student.ts`: offline queue for visits and reports (5.8).

### Build: submissions and reviews (§2.1)

- [ ] 5.1 Let any current member act for the team during an active cycle. Keep the leader designation informational.
- [ ] 5.2 Withdraw a proposal awaiting a decision: keep the submitted version, return a copy to draft, cancel the review task and notify faculty. Resubmission creates a new version.
- [ ] 5.3 Revise a rejected proposal: show the reasons and next actor, and resubmit for a fresh decision. Lock approved content.
- [ ] 5.4 Withdraw a submitted weekly report before a decision: keep the first submission, return to draft and notify faculty. Judge lateness on the latest submission and show both times. Lock reviewed reports.
- [ ] 5.5 Request a revision with required remarks. Clear the old task and create a new one on resubmission.
- [ ] 5.6 Amend a review: require a reason, append a decision linked to the exact submission, preserve prior remarks and notify the team. Reopen the revision task if required. Never amend a superseded submission as the current one.
- [ ] 5.7 Withdraw a mistaken visit with a reason. If already accepted, keep it until faculty approve. Preserve files, remove it from future reports, log restorations and leave historical snapshots intact.
- [ ] 5.8 Add visit revision numbers and conflict recovery.

**Commit checkpoint (approved addition)**

- [ ] Write and run the tests for the items above, then pass the full test run.
- [ ] Commit: `Phase 5a: submissions and reviews`

### Build: weeks and reminders (§2.1, §2.2)

- [ ] 5.9 Apply weekly timing: week 1 starts when faculty start the project, then rolling seven-day intervals. Store UTC and display campus-local time. A submission at or after the next interval starts is late.
- [ ] 5.10 Prevent future submissions. Allow missed weeks only during active work. Keep offline capture time separate from server submission time.
- [ ] 5.11 Send in-app reminders 24 hours before a deadline and when it is missed. Escalate to team and faculty 48 hours later.
- [ ] 5.12 Send faculty a weekly pending-work digest, and Department Heads one summary each Monday at 09:00 India time.
- [ ] 5.13 Recheck status and recipients before delivery. Send once per team, week, trigger and recipient. Stop routine reminders on completion or cycle closure.
- [ ] 5.14 Clear missing-work alerts on submission. Give revisions their own action item. Withdrawal restores the relevant task without replaying old notices.

**Commit checkpoint (approved addition)**

- [ ] Write and run the tests for the items above, then pass the full test run.
- [ ] Commit: `Phase 5b: weeks and reminders`

### Build: completion, correction windows and closure (§2.3)

- [ ] 5.15 Before completion, show unresolved reviews, missing weeks, pending visit decisions, report version and upload status. Require the team to confirm all devices have synced. Resolve outstanding items or record a faculty disposition for each.
- [ ] 5.16 On completion, notify the team, freeze the week count and stop routine edits. Partner feedback and visit counts never block closure.
- [ ] 5.17 Add correction requests after completion, from a student or faculty. Record the object, reason and change. Require faculty sponsorship and a separate Department Head decision.
- [ ] 5.18 Prevent self-approval. Route to another authorised approver in the unit, and keep the request pending if there is none.
- [ ] 5.19 Limit the window to the named editor and record for 15 or 30 minutes, enforced on the server. Allow a named pending upload after rechecking membership. Keep all other records locked.
- [ ] 5.20 Queue a review task limited to the amendment, including in a closed cycle. Keep the last approved version authoritative until acceptance. Return rejected amendments with reasons.
- [ ] 5.21 On expiry, close access and keep unsent drafts locally. Accepted changes mark reports stale, allow a replacement snapshot and require reassessment when assessed content changed. Never create extra weeks.
- [ ] 5.22 Add explicit cycle closure with a linked checklist. All projects must be completed or archived with reasons. Block closure for open correction tasks, missing evaluations or unresolved roster requests. Closed records are read-only except for approved corrections. Phase 7 completes the evaluation check.

### Tests from the plan

- [ ] Race a proposal withdrawal against an approval. Only one succeeds.
- [ ] Edit one visit on two devices and sync the older edit last. Both versions are preserved.
- [ ] A late sync after completion preserves blocked work for an authorised correction.
- [ ] A closed-cycle amendment gets a review while unrelated records stay locked and the assessed version stays accessible.

### Added tests

- [ ] Race a weekly report withdrawal against a review. Only one succeeds.
- [ ] Submissions just before, exactly at and just after the deadline get the correct late status.
- [ ] Retried reminder jobs send nothing twice, and a submission just before sending stops the reminder.
- [ ] The Monday summary goes out at 09:00 India time.
- [ ] A correction window rejects the wrong editor, the wrong record and anything after expiry.
- [ ] Each closure blocker prevents closure on its own.

### Exit check

- [ ] Competing edits preserve work. No double reminders. A closed-cycle amendment receives review while unrelated work stays locked.

### Finish

- [ ] Rerun the Phase 2 past-cycle access test.
- [ ] Full test run passes, including the offline script.
- [ ] Commit: `Phase 5: academic corrections`

---

## Phase 6: Fieldwork and deliverables

**Where to look**

- Read §2 (projects with few or no visits), §6 and §8 of the plan.
- `apps/api/src/modules/field-work`, `apps/api/src/domain/evidence-files.ts`: visits, uploads and file checks.
- `apps/web/src/components/field-work`, `apps/web/src/lib/offline-student.ts`: camera, upload form and offline queue.
- `apps/api/src/queries/team-monitoring.ts`: faculty get only the 10 newest visits (6.14).
- `apps/api/src/domain/metadata-sanitizer.ts`: cleans images only, not PDF, audio or video (6.18).
- `apps/web/tests/browser/student-offline.cjs`: the offline script to extend.

### Technical trial before building (approved addition)

- [ ] Try removing location metadata from sample phone videos and audio files, then confirm that none remains and the files still play. Needed for 6.18.
- [ ] Record the result and the chosen approach before starting the build.

### Build: deliverables and capture (§2, §6.1)

- [ ] 6.1 Add project deliverables with title, date, description and a file or link. Preserve a copy of important deliverables when possible. Reuse the existing file access and validation rules.
- [ ] 6.2 Let faculty approve an NGO location, several sites or a one-time alternative. Record site, radius, approver and version.
- [ ] 6.3 Offer camera capture and external upload. Explain why location is requested and who sees it. Request a fresh reading only at capture.
- [ ] 6.4 Never attach the current location to an older gallery photo. Label manual locations separately and treat evidence of unknown origin as unverified.
- [ ] 6.5 Show accuracy radius and age of the fix. Aim for 20 m, suggest waiting above 50 m and warn above 100 m. Allow retry, or submission with an explanation. Keep device readings read-only and corrections as separate notes.
- [ ] 6.6 Record the provenance fields in §6.1 step 4. Use a short-lived server session for online captures and record server receipt time independently. Validate relationships, coordinates and time consistency on the server.

**Commit checkpoint (approved addition)**

- [ ] Write and run the tests for the items above, then pass the full test run.
- [ ] Commit: `Phase 6a: deliverables and capture`

### Build: offline work and processing (§6.1)

- [ ] 6.7 Queue file and metadata together in IndexedDB under the capturing account. Show pending, failed and confirmed states.
- [ ] 6.8 Keep the original device time and sync once with a stable item ID. Warn that clearing browser storage loses work. Recheck access at sync and offer recovery for rejected items.
- [ ] 6.9 Validate file type and size, scan before distribution and quarantine failures.
- [ ] 6.10 Generate the stamped view on the server with evidence ID, source, reported time, locality, accuracy and sync status. Label receipt time separately.

**Commit checkpoint (approved addition)**

- [ ] Write and run the tests for the items above, then pass the full test run.
- [ ] Commit: `Phase 6b: offline work and processing`

### Build: site comparison, review and privacy (§6.2, §6.3)

- [ ] 6.11 Compare location with the approved site. Consistent when distance plus accuracy fits inside the radius, outside when distance minus accuracy exceeds it, otherwise uncertain. Show "cannot compare" when data is missing. Never accept or reject work automatically.
- [ ] 6.12 Keep source, online/offline capture, site comparison, duplicate flags and faculty decision separate. Retain the site version used.
- [ ] Before 6.13, choose a map that does not send visit locations to an outside service. **(approved addition)**
- [ ] 6.13 Build the faculty viewer with all visits, a restricted map, both radii, timestamps and review history. Faculty can accept, request clarification or reject with a reason.
- [ ] 6.14 Add paginated access to the complete visit history.
- [ ] 6.15 Flag matching file hashes across visits within the project without exposing other teams. Keep retry deduplication.
- [ ] 6.16 Enforce the §6.3 permissions on thumbnails, cached files, notifications, report snapshots and downloads. Department Heads see flags, senior dashboards see counts, and IT sees processing errors without images or coordinates.
- [ ] 6.17 Keep exact coordinates out of standard exports and shared photos. Create shareable copies from a clean image before stamping. Redact or omit older images with printed locations.
- [ ] 6.18 Remove location metadata from distributed photos, PDFs, audio and video. Withhold and flag a file if no safe copy can be made.

### Tests from the plan (§6.2, §6.4, §8)

- [ ] Submit a permitted capture, a denied location request, a weak reading and an approved alternative site. The faculty decision stays separate.
- [ ] Capture offline and reconnect twice. One record exists with separate capture and receipt times.
- [ ] After a roster change, the original user cannot sync into a different team.
- [ ] A gallery photo from elsewhere never shows the phone's current location as its origin.
- [ ] A PDF, presentation, thumbnail and phone video contain no precise coordinates in metadata or visible text. Direct access to the original is denied.
- [ ] Matching evidence is flagged and not automatically rejected.
- [ ] With eleven visits, faculty can retrieve and review the oldest evidence.
- [ ] With the scanner unavailable, files stay inaccessible until cleared.
- [ ] With Redis down, queued evidence survives.
- [ ] The four §6.2 examples for a 200 m site give the listed results.

### Added tests

- [ ] Opening the faculty map sends no visit coordinates to an outside service.
- [ ] Values exactly on the site radius boundary give the right result.
- [ ] A new site version does not change earlier assessments.
- [ ] Deliverable files and links follow team access rules, and unsafe links are refused.
- [ ] A second account on the same device cannot see or sync the first account's queue.

### Exit check

- [ ] Run §6.4 and all relevant §8 checks. Demonstrate a project with zero visits and another with eleven.

### Finish

- [ ] Full test run passes, including the offline script.
- [ ] Commit: `Phase 6: fieldwork and deliverables`

---

## Phase 7: Reporting and marks

**Where to look**

- Read §2.3, §4.3 and §5 of the plan.
- `apps/api/src/reporting`: `read-model.ts` reads the data, `layout.ts` paginates, `pdf.ts` and `pptx.ts` draw, `jobs.ts` runs the queue.
- `apps/api/src/domain/reporting.ts`, `apps/api/src/domain/report-document.ts`: snapshot shape and report wording. Old snapshots must still render, so add a new schema version in `renderers.ts`. See ADR 19 to 21.
- `apps/api/src/reports.ts`: report routes. Admins are refused today (7.7).
- `apps/web/src/components/reports/report-panel.tsx`, `apps/web/src/app/student/reports/page.tsx`: report screens.
- Marks do not exist in the code yet. Build them new.

### Technical trial before building (approved addition)

- [ ] Generate a sample PDF with Kannada and Hindi text and have a reader of each language check it. The current PDF fonts cannot show these scripts. Needed for 7.1.
- [ ] Record the result and the chosen approach before starting the build.

### Build: reports (§5, §4.3)

- [ ] 7.1 Build one versioned PDF template and one PPTX template with the default sections in §5. Omit empty optional sections.
- [ ] 7.2 Give the department control of branding, cover page, required sections, formatting and template version.
- [ ] 7.3 Let students choose optional sections, weeks, deliverables, photographs, captions, outcomes and reflections. Let them preview and generate both formats from one consistent snapshot.
- [ ] 7.4 Exclude drafts, withdrawn material, private assessment data and unapproved partner comments.
- [ ] 7.5 Queue work independently of the browser and show retryable errors.
- [ ] 7.6 Show generation time, mark older versions out of date after a source change and preserve every version. Never replace an assessed version automatically.
- [ ] 7.7 Give Department Heads a departmental summary and filtered team report. Withhold the original when the viewer lacks any required permission, including in previews and exports.
- [ ] 7.8 Get the Department Head's approval of the reference PDF and PPTX.

### Build: team marks (§2.3)

- [ ] 7.9 Let the Department Head set a positive maximum per cycle. Freeze it once a mark is finalised.
- [ ] 7.10 Let the assigned SM faculty member select the final report version and draft one team score from zero to the maximum. Keep drafts private to the evaluator.
- [ ] 7.11 Finalise with roster snapshot, report version, score, maximum, remarks, evaluator and time. Allow one current final assessment per team and cycle, and prevent competing finalisations.
- [ ] 7.12 Add optional Department Head verification or correction requests. Record verifier and time. Prevent self-verification and score editing. Verification gives no access to raw evidence and never blocks completion.
- [ ] 7.13 Let only the assigned SM faculty member append a corrected mark with a reason. Preserve prior versions and verification history, and reset verification.
- [ ] 7.14 For closed assessments, let the Department Head authorise a limited window without changing the score. Record both versions and notify the Department Head. Create no student-facing task.
- [ ] 7.15 Reserve a version-specific release record and permission for later. Keep marks out of student APIs, reports, exports, push events, cached views and shared PDFs.
- [ ] 7.16 Require final submission and evaluation before project completion. Complete the missing-evaluation check on cycle closure (5.22).

### Tests from the plan (§2.3, §5, §8)

- [ ] Zero and the maximum are accepted. An invalid score is rejected.
- [ ] Cross-department access to marks is denied.
- [ ] A correction after verification keeps the earlier version and resets verification.
- [ ] A project completes without verification.
- [ ] A student cannot retrieve marks, even by direct request.
- [ ] Department Heads can track completion without opening the marks screen.
- [ ] Kannada and Hindi text, embedded photographs, page breaks, slide readability and report freshness are correct.

### Added tests

- [ ] Two simultaneous finalisations produce one final mark.
- [ ] The maximum cannot change after a mark is finalised.
- [ ] Marks are absent from every student response, notification, report and export.
- [ ] PDF and PPTX from one snapshot contain the same facts.
- [ ] A cycle cannot close while a completed project has no evaluation.

### Exit check

- [ ] Test both projects end to end. One completes without verification. A corrected score preserves its previous version. Student-facing outputs contain no marks.

### Finish

- [ ] Rerun the Phase 2 Team Beta grading test through the marks screen.
- [ ] Rerun the Phase 3 restore test with evaluation history.
- [ ] Full test run passes.
- [ ] Commit: `Phase 7: reporting and marks`

---

## Phase 8: Engagement and navigation

**Where to look**

- Read §2.2, §5 and §9.1 of the plan.
- `apps/api/src/notifications/inbox.ts`, `apps/web/src/lib/notifications/store.ts`, `apps/web/src/components/notifications`: inbox and filters (8.5).
- `apps/web/src/app/{student,faculty,admin}`: the screens in 8.6 to 8.8.
- NGO feedback does not exist in the code yet. `apps/api/src/modules/accounts/tokens.ts` shows how single-use links are stored as hashes (8.1).

### Build: NGO feedback (§5)

- [ ] 8.1 Let faculty create a single-use, seven-day link for one project. Support revocation and reissue.
- [ ] 8.2 Show the partner only the project summary and form. Ask about delivered work, usefulness, unmet needs and suggestions.
- [ ] 8.3 Show faculty whether a response is pending, submitted, expired or revoked. Keep feedback advisory.
- [ ] 8.4 Include comments in student reports only with partner permission and faculty approval. Keep contact details private.

### Build: notifications and interface (§2.2, §9.1)

- [ ] 8.5 Show unread counts from the server, filter unread on the server and clear completed actions across tabs.
- [ ] 8.6 Students see team, supervisor, next actor, revision count, sync queue and report freshness. An offline save stays pending until the server confirms it.
- [ ] 8.7 Faculty keep their review queue position when returning from a team. Tabs show pending counts and report links open the correct team.
- [ ] 8.8 Department Heads keep team filters, go from a student to their team, see unassigned counts in the class picker and jump to the first invalid import cell.
- [ ] 8.9 Empty, loading, conflict, access-denied and retry states explain the next available action.
- [ ] 8.10 Move requests (§8): show a pending badge on the team, alert the responsible department (the Admin until Department Head roles exist) when a request is new, show the pending count, and recheck capacity and current membership on approval. **(approved addition)**

### Tests from the plan

- [ ] Expired, revoked, duplicate and concurrent partner submissions are handled correctly.
- [ ] Both projects can close without a partner response.

### Added tests

- [ ] The feedback page exposes no team records, marks or contact details.
- [ ] A comment without permission or approval never reaches a student report.
- [ ] Each item in 8.5 to 8.9 works on phone and desktop sizes (browser).
- [ ] A new move request shows the badge and count and alerts the responsible department once. Approval is refused if the team is full or the student has moved.

### Exit check

- [ ] Successful, expired and revoked feedback links behave correctly. Both projects can close without partner responses.

### Finish

- [ ] Full test run passes.
- [ ] Commit: `Phase 8: engagement and navigation`

---

## Phase 9: Live readiness

**Where to look**

- Read §7, §8 and §9 of the plan.
- [operations.md](operations.md), [production-readiness.md](production-readiness.md): current deployment, mail, scanning and configuration.
- `infra/staging`, `.github/workflows`: the staging setup to base the pilot environment on. Staging has one server, no backups and no scanning.
- `apps/api/src/config.ts`: every setting and the production checks.
- Most of this phase needs the owner and IT. Prepare what can be prepared, then ask.

### Build and configure (§7, §8, §9)

- [ ] 9.1 Deploy an isolated pilot environment with separate secrets, domain and storage.
- [ ] 9.2 Enable real mail, required malware scanning, monitoring and alerts. Alert IT without logging private data.
- [ ] 9.3 Keep one notification server until cross-instance delivery is tested.
- [ ] 9.4 Confirm destructive seed and cleanup operations are excluded from the live deployment.
- [ ] 9.5 Write short guides for students, faculty, Department Heads and IT.
- [ ] 9.6 Explain to participants what is retained and who can access it. Review storage growth, sensitive media and removal requests with the pilot owner.
- [ ] 9.7 Keep a tested prior release and a migration-compatible rollback procedure.
- [ ] 9.8 Prepare the incident steps: pause affected writes, preserve pending work and audit history, restore safely and rerun affected checks.
- [ ] 9.9 Run the full browser and offline suites nightly and against the release candidate.
- [ ] 9.10 Add an IT Administrator dashboard that shows system errors: disk space, backups, scanner, availability, failed emails and failed jobs. No private data in it. **(approved addition)**
- [ ] 9.11 Send all email through one function that takes a priority. Queue it in the existing database, send high priority (IT alerts) first, and retry a failed email without blocking the others (see 4.13). Keep `MAIL_PROVIDER` choosing log, SMTP or webhook. Protect queued account links and clear them after sending. **(approved addition)**
- [ ] 9.12 Alert on disk pressure (finishes 1.12): show it on the dashboard and email every IT Administrator. A server check that does not need the app or database keeps a local copy of their addresses, refreshed when the list changes and every two weeks, and sends directly with the same mail settings, skipping the queue. **(approved addition)**

### Tests from the plan

- [ ] Rehearse a full class login on campus Wi-Fi with synthetic data. Tune limits while retaining account protection.
- [ ] Repeat the scanner-unavailable and Redis-down tests in the pilot environment.
- [ ] Restore a full project from backup, including its files.
- [ ] Pass mobile, keyboard, screen-reader and interrupted-network tests.
- [ ] Every §8 finding has an owner, test evidence and disposition.

### Added tests

- [ ] Invitation and recovery emails arrive, and their links work once.
- [ ] A test alert reaches IT for disk, backup, scanner and availability failures.
- [ ] Roll back to the prior release in the pilot environment and confirm data is intact.
- [ ] A system error appears on the IT Administrator dashboard, and other roles cannot open it.
- [ ] A high-priority email is sent before queued lower-priority ones, and one failure does not stop the rest.
- [ ] With the app and database stopped, a disk alert still emails every saved IT address.

### Exit check

- [ ] Complete all §8 checks, restore a full project and pass mobile, keyboard, screen-reader and interrupted-network tests.

### Launch decision (§9.2)

- [ ] IT records the recovery result and deployment identifier.
- [ ] The Department Head checks the roster and marking scale.
- [ ] Name a backup approver in the unit for correction requests where the Department Head is also the supervisor (5.18). **(approved addition)**
- [ ] SM faculty confirm both academic walkthroughs: the software project and the field-based project.
- [ ] No failed required checks, access leaks, data loss, incorrect grading or failed recovery remain.
- [ ] The pilot owner records the launch decision.

### Finish

- [ ] Full test run passes against the release candidate.
- [ ] Commit: `Phase 9: live readiness`

---

## Phase 10: Pilot operation and closeout

### During the pilot (§9.3)

- [ ] 10.1 Start with one department.
- [ ] 10.2 IT checks availability, storage, invitation failures, job queues, sync errors and backups daily.
- [ ] 10.3 Department Heads review outstanding work weekly.
- [ ] 10.4 Send academic errors to assigned faculty, roster issues to the department and access incidents to IT.

### At cycle end

- [ ] 10.5 Reconcile enrolments, final assessments, outstanding requests, report versions and stored evidence.
- [ ] 10.6 Complete the archive recovery test.
- [ ] 10.7 Record completion rates, sync failures, support requests, faculty feedback and report corrections. Keep summaries free of identifiable student data.

### Before expanding within one school

- [ ] 10.8 Build the school dashboard.
- [ ] 10.9 Use separate departmental cycles, even when their dates match. (§3.1)
- [ ] 10.10 Pass the overlapping scope tests, departmental isolation and all launch checks.
- [ ] 10.11 Record the decision and outstanding improvements.

### Added tests

- [ ] School dashboard totals match the department totals and respect the five-team threshold.
- [ ] Rerun the full test run after every fix made during the pilot.

### Finish

- [ ] Commit: `Phase 10: pilot closeout`

---

## Later releases: do not build during the pilot (§10)

- **Academic extensions:** full project reopening, co-supervision with one accountable primary evaluator, and separately authorised publication of marks.
- **Institutional expansion:** campus and university dashboards, advanced role editing, periodic access reviews, a shared NGO directory, broader analytics and university SSO.
- **Evidence and reporting:** authenticated QR lookup, visual similarity matching, native device attestation, certificates and AI-assisted reporting.
- **Usability and administration:** advanced visit filters, search parameters in URLs, team-size impact previews, group renaming, saving incomplete import grids, bulk deactivation, identifiable user exports and email reminders.

**Never in scope:** individual contribution scoring, individual grades, ordinary repeat participation, compulsory NGO accounts, mandatory partner feedback, universal hour or visit quotas, and automated grading.
