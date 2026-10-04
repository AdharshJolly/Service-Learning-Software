# Testing

| Layer | Command | What it covers |
| --- | --- | --- |
| Unit (no DB) | `bun --cwd apps/api run test:unit` | session token generation/hashing, session expiry/revocation state, CSRF token derivation/verification, Origin policy, environment validation |
| API integration (real PostgreSQL) | `bun --cwd apps/api run test:integration` | login, session creation/storage (hash only), cookie attributes, `/api/me`, logout & revocation, expiry, inactive/deleted/role-changed users, bearer rejected, CSRF, Origin, CORS, RBAC, ownership/IDOR, error leakage, **project workflow (full state × target × actor matrix, history rows, concurrency), per-route role matrix, validation bounds, team integrity, cycle/period visibility, team membership uniqueness + concurrent assignment, team cycle-change rules, reporting-period relationships, weekly-update lifecycle + concurrent submit/save/review, account deactivation (session revocation, concurrent admins, history preserved), cross-domain IDOR** |
| Domain rules (no DB) | `bun --cwd apps/api run test:unit` | included above: `canTransition`/`availableTransitions` for the project state machine |
| Everything in the API | `bun run test` | unit + integration |
| Browser E2E / security | `bun run test:e2e` | Playwright: Chromium → Next.js → API → PostgreSQL over HTTPS with real cookies |

## Test database isolation
Integration and E2E tests use **their own database**, `service_learning_test` by default (`TEST_DATABASE_URL`). Every helper that truncates data first asserts the database name ends with `_test` and refuses otherwise, so the development database cannot be touched. The database is created if missing, migrated from the tracked migrations (which also proves a fresh DB can be built from them) and loaded with deterministic fixtures (`apps/api/tests/support/fixtures.ts`: admin, 2 faculty, student A/B in separate teams, an inactive user, a spare user mutated by account-state tests). Fixture credentials are test-only constants; nothing is read from or written to real data.

Prerequisite: PostgreSQL running (`docker compose up -d db`).

## Playwright
Location: `apps/web/playwright.config.ts`, specs in `apps/web/e2e/`.

Prerequisites: the local HTTPS setup from [local-https.md](local-https.md) (Caddy running; hosts file optional for Playwright), `bunx playwright install chromium` once, and **ports 3001 stopped** (the config always starts its own API against the test database and refuses to reuse a running one, which could be pointed at development data).

```bash
cd apps/web
bunx playwright test                     # or: bun run test:e2e
E2E_IGNORE_HTTPS_ERRORS=1 bunx playwright test   # only if Caddy's CA is not yet trusted by the browser
```
`E2E_IGNORE_HTTPS_ERRORS=1` skips certificate-chain validation only; cookies stay `Secure`, CSRF/Origin/CORS stay on. Prefer trusting the CA instead.

The suite starts the API (with `NODE_ENV=test`, a random per-run `SESSION_SECRET`, the test DB) and `next dev`, uses real login (UI form or real API call from the app origin — no injected auth, no disabled security) and arranges server-side state (expiry, revocation, deactivation, role change) with SQL against the test database only. The matrix covers authentication (1–8), session security (9–14), CSRF (15–19), CORS (20–22), RBAC (23–27), IDOR (28) and account state (29–31). Wire-level assertions for requests the browser refuses to let a page read use CDP network events; cross-origin attacks are issued from a real second origin (`evil.service-learning.test`).

Milestone D adds `e2e/project-workflow.spec.ts` (32–40): student view/resubmit/forbidden actions, faculty approve→start→complete in the UI, reject-with-reason, invalid transitions, unrelated-team rejection, admin under the same state machine, lower roles blocked from admin capabilities. Project state is arranged with SQL against the test database only.

Frontend unit/visual tests do not exist yet (P2).

Milestone E adds `e2e/operational-domain.spec.ts` (41–45): student sees only own cycle/period and drafts → submits, a save made after the update changed underneath them shows the 409 message and overwrites nothing, faculty reviews an assigned team's update and cannot touch an unrelated one, admin deactivates a signed-in user in the UI (session rejected, login refused, history retained, reactivation works), self-deactivation and unsafe team cycle change are refused. API integration tests added: `cycle-visibility`, `team-membership` (incl. database-level rejection and racing creates/updates), `team-cycle`, `reporting-periods`, `weekly-updates` (incl. racing submits/first saves/reviews), `user-accounts`, `cross-domain-authorization`. Concurrency tests fire parallel requests at the app against real PostgreSQL and assert exactly one winner.

Migration `0006` was verified two ways: fresh database from all migrations, and upgrade from a database at `0005` containing team members (rows survive, unique index present). See `docs/database.md`.

Milestone F adds API integration tests `community`, `field-visits`, `evidence` (validation matrices, role/ownership/IDOR including guessed and missing ids, Team A + Project B / Visit A + Project B / Evidence A + Visit B mismatches, lifecycle by project state, content-sniffing and size limits, coordinate bounds, duplicate and per-visit cap rules, soft delete + blob removal, database CHECK/FK/unique constraints, and concurrency: racing first community registration, uploads racing the visit cap, identical concurrent uploads, concurrent deletes, visit/evidence writes racing project completion) plus unit tests for the lifecycle rules, file sniffing, file-name sanitizing, storage-key safety and path containment. `e2e/field-work.spec.ts` (46–49): student community → visit → evidence (rejected fake image, invalid coordinates, valid upload, preview, history, delete), pre-start gating, faculty read-only view of an assigned team and denial for others, and student isolation from another team's visit/evidence by guessed ids. Integration tests write evidence under `os.tmpdir()/sl-evidence-integration`; E2E under `sl-evidence-e2e` (`EVIDENCE_STORAGE_DIR`).

Migration `0007` was verified two ways: a fresh database from all migrations (the integration run recreates `*_test` from scratch) and an upgrade of a database at `0006` that already contained a community (the row survives and gains `updated_at`; tables, both CHECKs and the partial unique index are present).

Milestone G adds API integration tests `monitoring` (authorization: assigned/unassigned faculty, admin, student, anonymous; missing vs unassigned indistinguishable for faculty; malformed ids; no write methods; guessed visit/project/evidence ids of another team; aggregation of team/project/community/weekly/field work/evidence; drafts never exposed; review workflow moving items out of attention; every attention rule including expected-period edge cases; no trace of another team in a response) and unit tests `monitoring` for the pure progress/attention rules. `e2e/faculty-monitoring.spec.ts` (52–54): assigned faculty sees project/community/team/visits/evidence/weekly progress/attention/activity and reviews from the view, an unassigned team and guessed ids are denied (UI + API, malformed id = 400), and a student cannot use the endpoint or page. No migration in G.

Milestone H adds API integration tests `faculty-overview` (faculty scope vs admin vs student vs anonymous; guessed faculty/team ids in the query; another team absent from the response; no write methods; empty scope; summary counts; project lifecycle states; missing community/project; multiple attention reasons on one team without double-counted reviews; team created mid-cycle; ordering; overview attention equals the monitoring view for each team across five scenarios; weekly update text and draft timestamps never exposed; counts move with the existing review route) and unit tests `faculty-overview` (shared weekly rows, rule reuse, pending-review counting, aggregation, notification mapping and dedupe keys). `e2e/faculty-overview.spec.ts` (55–58): real overview on the dashboard, pending review count and attention item, drill-down to the monitoring page and counts after reviewing, another faculty member's teams invisible in UI and API, student denied, empty state, team without an active project. No migration in H.
