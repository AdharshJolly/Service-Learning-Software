# CI, Staging and Deployment

## Overview

A push to `main` runs CI, builds the API and web images, deploys them to the staging VM over SSH, migrates the database, health-checks, and rolls back on failure. `deploy.sh` checks the mail settings first (`smtp` needs host, user, password and `MAIL_FROM`; `webhook` needs URL and secret) and stops before touching the running stack if any are missing. A rollback restores the previous `.env` as it was, mail settings included.

| Piece | Where |
| --- | --- |
| CI | `.github/workflows/ci.yml` (runs on pull requests and is reused by the deploy workflow) |
| Deploy | `.github/workflows/deploy.yml` (push to `main`) |
| VM scripts and stack | `infra/staging/` (`docker-compose.yml`, `Caddyfile`, `deploy.sh`) |
| Dependency updates | `.github/dependabot.yml` (weekly: GitHub Actions grouped in one PR, `bun` packages) |

Staging runs on a single small VM: Postgres, Redis, API, web and Caddy. Caddy terminates HTTPS (Let's Encrypt), routes `app.<suffix>` to the web container and `api.<suffix>` to the API, and sets the client IP header the rate limiter trusts. Evidence and report files go to Cloudflare R2 (`STORAGE_PROVIDER=s3`). ClamAV and MinIO are not part of staging.

## CI (`ci.yml`)

Docs-only changes (`docs/`, `*.md`, `.github/dependabot.yml`, `LICENSE`) skip the heavy steps; the `checks` job still runs and reports success so the required status is satisfied, and if the diff cannot be computed everything runs. Docs-only pushes to `main` also skip the build and staging deploy (`paths-ignore` in `deploy.yml`). Otherwise it installs with `bun install --frozen-lockfile`, then runs typecheck, web lint, migrations and the API test suite against service containers (Postgres 15, Redis 7). The storage contract tests run against a dedicated Cloudflare R2 test bucket; the `TEST_S3_*` secrets are scoped to that step only. Local `bun run test:all` and the pre-push hook use MinIO instead (see `testing.md`).

## Deploy (`deploy.yml`)

1. `ci`: the CI workflow (secrets are inherited).
2. `build`: builds `apps/api/Dockerfile` and `apps/web/Dockerfile`, pushes both to GHCR tagged with the commit SHA. The web image bakes in `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_APP_URL` at build time.
3. `deploy`: copies `infra/staging/*` to the VM and runs `deploy.sh` over SSH. Secrets travel over stdin, never on the command line.

`deploy.sh` pulls the new images, starts the database and Redis, runs migrations in a one-off API container, brings the stack up, and polls `/health/ready` for up to 90 seconds. If migration or the health check fails, it restores the previous image tags and exits non-zero, so the workflow run fails. A schema migration that already ran is not reverted, so keep migrations backward compatible.

Runs are serialised (`concurrency: deploy-staging`). To redeploy without a code change, re-run the workflow from the GitHub Actions tab.

### Resetting staging data

Staging holds dummy data only. To wipe and reseed it: GitHub Actions → "Deploy staging" → Run workflow → tick `reset_db`. Only this manual run resets; pushes never do. `deploy.sh` then stops api and web, drops the `public` and `drizzle` schemas, flushes Redis, re-runs migrations and runs the seed (with a one-run `NODE_ENV=staging` override, because the image's `production` setting makes the seed refuse). Seed users share the dummy password `password123`, and staging is public, so treat it as demo data only. If the reset fails, the rollback restores the previous image tags but cannot restore the wiped data.

## Repository secrets

| Secret | Used for |
| --- | --- |
| `STAGING_HOST`, `STAGING_USER`, `STAGING_SSH_KEY`, `STAGING_KNOWN_HOSTS` | SSH access to the VM (host key is pinned) |
| `STAGING_HOST_SUFFIX` | Hostname suffix, for example `<vm-ip-with-dashes>.sslip.io` |
| `STAGING_POSTGRES_PASSWORD`, `STAGING_SESSION_SECRET` | Database password, session secret |
| `STAGING_S3_ENDPOINT`, `STAGING_S3_BUCKET`, `STAGING_S3_ACCESS_KEY`, `STAGING_S3_SECRET_KEY` | Cloudflare R2 bucket used by staging |
| `STAGING_SMTP_USER`, `STAGING_SMTP_PASS` (secrets); `STAGING_SMTP_HOST`, `STAGING_SMTP_PORT` (variables) | Optional: SMTP mail when `STAGING_MAIL_PROVIDER=smtp` |
| `STAGING_MAIL_WEBHOOK_URL`, `STAGING_MAIL_WEBHOOK_SECRET` (secrets) | Optional: Apps Script mail when `STAGING_MAIL_PROVIDER=webhook` |
| `STAGING_MAIL_PROVIDER`, `STAGING_MAIL_FROM` (variables) | Optional: `log` (default when unset), `smtp` or `webhook`; the sender address. Switch provider by changing the variable and re-running the deploy. Values must not contain a single quote. |
| `TEST_S3_ENDPOINT`, `TEST_S3_BUCKET`, `TEST_S3_ACCESS_KEY`, `TEST_S3_SECRET_KEY` | Cloudflare R2 test bucket used by CI (separate from staging) |

`GITHUB_TOKEN` is used for GHCR. Dependabot cannot read repository secrets, so Dependabot pull requests that need the `TEST_S3_*` secrets cannot pass the storage tests until the same secrets are added under Dependabot secrets.

## Supply-chain rules

- Every third-party action is pinned to a full commit SHA with a version comment (for example `# v7.0.1`). Dependabot proposes bumps; review the changelog before merging a major.
- Dependabot treats `0.x` minor bumps as minor, but in `0.x` they are breaking. Such packages (currently `drizzle-orm`, `drizzle-kit`) are in the `ignore` list in `dependabot.yml` and are upgraded by hand with a migration dry run. Add any new `0.x` dependency that touches the database or auth to that list. The framework majors (`next`, `react`, `react-dom`, `@types/react`, `@types/react-dom`, `eslint`, `eslint-config-next`, `tailwindcss`, `typescript`) and the data libraries `zod` and `postgres` are also ignored: they must be upgraded together on a branch, with the full Playwright suite run locally, because CI does not run browser tests. Zod and postgres majors need the integration tests run by hand. Their minor and patch updates still arrive.
- A failing Dependabot PR must never be merged: the `checks` job (typecheck, lint, migrations, tests) is what catches breaking bumps, as it did for drizzle-kit.
- Action majors must run on Node 24. GitHub-hosted runners satisfy the minimum runner version.
- `main` is protected: the `checks` job must pass before a pull request merges, and force pushes and deletion are blocked. Administrators are not enforced, so the owner can still push directly to `main`.

## Monitoring

Two external HTTP monitors (UptimeRobot, 5-minute interval, email alerts): the API `/health/ready` (expects 200) and the web `/login` (expects 200). `/health/ready` checks Postgres, storage and, where configured, Redis and the scanner; see `production-readiness.md` section 8.

Data retention: at startup and then daily, the API deletes sessions and invite/reset tokens that have been expired, revoked or used for more than 30 days. The audit log is not affected.

## Account email (invites and password reset)

Admins create accounts; each user gets a single-use link to set their own password. `ACCOUNT_TOKEN_TTL_HOURS` sets how long invite and reset links stay valid (default 48, allowed 0.1 to 336). Issuing a new link cancels the user's earlier unused one. `MAIL_PROVIDER` selects delivery:

- `log` (default): the message is written to the API log. A send failure never fails account creation; the admin UI shows a copyable invite link.
- `smtp`: OCI Email Delivery, port 587 STARTTLS. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` (an approved sender).
- `webhook`: Google Apps Script web app. Set `MAIL_WEBHOOK_URL` (https) and `MAIL_WEBHOOK_SECRET`. Free quota is about 100 emails/day, so bulk invites that exceed it are reported as not sent.

Apps Script (deploy as a web app, execute as you, access anyone):

```js
function doPost(e) {
  var d = JSON.parse(e.postData.contents);
  if (d.secret !== PropertiesService.getScriptProperties().getProperty('SECRET'))
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'forbidden' }));
  try {
    MailApp.sendEmail({ to: d.to, subject: d.subject, body: d.text, htmlBody: d.html, name: d.from });
    return ContentService.createTextOutput(JSON.stringify({ ok: true }));
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }));
  }
}
```

## Account management (admin)

- **Create users**: Admin > Users > Create user (student, faculty, admin). A student needs name, email, register number, class and a team with room. Resend invite and Reset password are on each user row; reset revokes sessions.
- **Bulk setup**: Admin > Teams > Create teams (bulk). One row per student (Team, Register no, Name, Email, Class, optional Group, optional Faculty email/name). Run **Preview** first (nothing is saved), then **Create**. A team with any bad row is skipped whole (its faculty row shows `SKIPPED`); other teams are saved. Max 300 rows per call. Existing students need only a register number; one already in another team fails the row, nothing is moved silently. Unsent invites appear in the result with copyable links.
- **Team size** (Admin > Settings): minimum (default 2) only flags a team as "Incomplete"; maximum (default 6) is a hard block (`409 TEAM_FULL`) on create, add, move and request approval. 1 <= min <= max <= 50. Lowering the maximum never removes anyone; larger teams show "Over limit".
- **Classes** (Admin > Classes): per cycle, create groups inside a class, put students in groups, and allot faculty to a whole class or specific groups (many-to-many). Faculty covering a team's class are listed first in the team's faculty picker; nothing is auto-assigned.
- **Roster changes** are admin-only. Faculty raise a change request from their team page; the admin approves or rejects in Admin > Requests. Approval re-checks capacity (a full target returns `TEAM_FULL` and the request stays pending). The faculty member is notified of the decision.
- Every account, membership, settings and request change is written to the append-only `audit_events` table.

## Dependency approval

No new dependency reaches `main` without an explicit approval.

- **Gate**: the `new-dependencies` check (`.github/workflows/dependency-gate.yml`, script `scripts/check-new-dependencies.mjs`) compares every `package.json` against the PR base. A package name that did not exist in that manifest fails the check. Version bumps and moves between sections do not.
- **Also checked**: new or changed `overrides`, `resolutions`, `bundleDependencies` and `workspaces`, in every tracked `package.json`.
- **Approve**: after reviewing the package (see below), the code owner adds the `dependency-approved` label to the PR. The check re-runs and passes.
- **Approval is per push**: the check passes only on the run started by adding the label. Any later push, reopen or label change re-runs it without approval, even if the label is still shown. To re-approve the new head, remove the label and add it again. Also enable "Dismiss stale pull request approvals when new commits are pushed" in branch protection.
- **Never auto-approved**: only plain semver versions or ranges, dist-tags and `workspace:` are treated as registry specs. `npm:` aliases, git, GitHub shorthand, URL, `file:` and `link:` fail even with the label. Publish or vendor them properly instead.
- **Code owners**: `.github/CODEOWNERS` covers all manifests, `bun.lock` and `.github/`. In GitHub, set branch protection on `main` to require the `new-dependencies` status check and "Require review from Code Owners".
- **Vulnerabilities**: the `dependency-audit` workflow runs `bun audit --audit-level=high` on PRs that touch manifests or the lockfile, on pushes to `main`, weekly (Monday 03:17 UTC) and on demand. Fix or document any finding before approving.
- **Version bumps** stay with Dependabot (weekly, `.github/dependabot.yml`).

Reviewing a new dependency: is it needed (could the platform or an existing package do it), maintained, widely used, license-compatible, and does it run install scripts. Check the lockfile diff for unexpected transitive additions.

## Known gaps

- Invite sending is sequential and unthrottled beyond the mailer; on the `webhook` provider a large bulk run may exceed the daily quota (rows are reported as not sent).
- Playwright covers invite onboarding and the change-request flow, but not the bulk, settings or classes pages; those are covered by API integration tests only.

- No database backups on staging.
- Playwright end-to-end tests do not run in CI, and CI does not run web unit tests.
- Docs-only pushes to `main` do not redeploy staging, so a docs-only change never appears on the VM.
