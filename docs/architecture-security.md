# Architecture, Authentication & Deployment Boundary

## Topology

```
app.example.com  (Next.js)  ──HTTPS/JSON──>  api.example.com  (Hono)  ──>  PostgreSQL
   UI, routing, client state                  authentication, sessions, RBAC,           (+ object storage later)
   no DB, no secrets, no authz                CSRF, Origin, business logic, DB access
```

| Concern | Owner |
| --- | --- |
| UI, presentation routing, form UX, client state | `apps/web` |
| Authentication, sessions, authorization, ownership checks, CSRF, Origin, CORS, DB | `apps/api` |
| Shared Zod schemas + browser-safe request types | `packages/validation` |
| Drizzle schema, migrations | `packages/db` (consumed only by the API and tooling) |

### Frontend/API separation (enforced rules)

* `apps/web` does **not** depend on `@service-learning/api`, `@service-learning/db` or `hono`, and never decodes/verifies tokens or decides authorization.
* All HTTP goes through `apps/web/src/lib/api/` (`fetch`, `credentials: "include"`, typed requests/responses, `ApiError`). Response types are hand-written in `types.ts`; request types come from `packages/validation`.
* Route guards in the web app (`components/auth/role-guard.tsx`) ask `GET /api/me` and redirect. **This is UX, not security**; every API route enforces its own checks.
* Each app builds without the other's source tree (verified by building `apps/web` with `apps/api` + `packages/db` absent and vice versa).

## Authentication model

Server-side sessions. The browser holds an opaque random token in a cookie; the database is the source of truth.

**Login** (`POST /api/auth/login`): validate input → load user → verify password (**Argon2id**) → reject inactive users (same generic `401 Invalid credentials` as unknown email / wrong password; a dummy Argon2 verification equalises timing for unknown emails) → generate 32 random bytes (`crypto.randomBytes`, base64url) → store only `SHA-256(token)` in `sessions` → set the cookie → return `{ user, csrfToken }`.

**Account deactivation** (`PATCH /api/users/:id/status`, ADMIN): sets the user `INACTIVE` and revokes all of the user's sessions in one transaction, so the next request with an old cookie is `401` and login is refused; reactivation requires a fresh login.

**Account delete** (`DELETE /api/users/:id`, ADMIN): allowed only for an account nothing references (no history); an admin cannot delete themselves (409 `CANNOT_DELETE_SELF`), so at least one admin always remains. Sessions are revoked and team `leaderId` cleared in the same transaction, and an audit row keeps a snapshot (name, email, role). **Team archive / restore / delete** (`POST /api/teams/:id/archive`, `POST /api/teams/:id/restore`, `DELETE /api/teams/:id`, ADMIN): archive hides the team and rejects roster changes with 409 `TEAM_ARCHIVED`; delete returns 409 `HAS_HISTORY` when a project, report, update or request exists.

**Every request**: read cookie → hash → look up session → must be not revoked, not expired → load the **current** user row → must be `ACTIVE` → request context. Role/status/deletion changes in the database apply on the very next request; nothing about identity or role is read from the client. `Authorization: Bearer` is **not** accepted (there is no documented non-browser consumer; one mechanism only).

**Logout** (`POST /api/auth/logout`): revoke the session row (`revoked_at`), then clear the cookie. A copied token stops working immediately.

**Lifetime**: absolute 12 hours (`SESSION_TTL_HOURS`) — covers a working day at an institution without leaving a perpetual credential. There is no sliding renewal; `last_seen_at` is recorded (throttled to once a minute) for auditing and a future idle-timeout.

### Cookie

`__Host-sl_session`: `HttpOnly; Secure; SameSite=Lax; Path=/`, **no `Domain`** (host-only). The `__Host-` prefix makes browsers refuse any variant that is not Secure/host-only, so a sibling subdomain cannot plant or overwrite it. It belongs to the API host only; the web origin never receives it. `Secure` is always on (local development uses HTTPS via Caddy; browsers also accept it on `http://localhost`).

> **Deployment requirement:** web and API must be *same-site* (e.g. `app.example.com` + `api.example.com`, same registrable domain). `SameSite=Lax` cookies are not sent on cross-site `fetch`.

### `/api/me`

Returns the authenticated user (+ student/faculty profile) and the session's CSRF token; the frontend uses it as the source of truth for "who am I".

## CSRF, Origin and CORS (defence in depth)

Layers, in order of execution for every request:

1. **Security headers** (`nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, restrictive CSP for a JSON API, `Cache-Control: no-store`, HSTS in production).
2. **Origin allowlist** — if an `Origin` header is present it must be in the allowlist (any method, incl. preflights); state-changing methods (`POST/PUT/PATCH/DELETE`) **must** carry an allowed `Origin`. Failure → `403 { code: ORIGIN_NOT_ALLOWED | ORIGIN_MISSING }`.
3. **CORS** (Hono `cors`, configured from the same allowlist): reflects only allowlisted origins, `Access-Control-Allow-Credentials: true` only with an explicit origin, never `*`. Allowed headers: `Content-Type`, `X-CSRF-Token`. CORS is *not* treated as CSRF protection — it only governs what a browser lets a page read.
4. **Session resolution** (above).
5. **CSRF token** — for every `POST/PUT/PATCH/DELETE` with a valid session the `X-CSRF-Token` header must equal the session's token (constant-time compare) → else `403 { code: CSRF_INVALID }`. Login has no session yet and is protected by the Origin check (login CSRF).
6. **RBAC** (`roleMiddleware`) and 7. **resource ownership** (membership / faculty assignment queries in each route).

**CSRF token design.** `csrf = HMAC-SHA256(SESSION_SECRET, "csrf:" + rawSessionToken)`. It is per-session, unpredictable without the server secret, never equal to the session token/ID/user data, needs no storage, and can be re-issued to the legitimate client through `GET /api/me` after a page reload. (Deviation from "store a random token's hash": a stored hash cannot be returned to the client again; deriving it keeps the same guarantees without a second secret in the database. Rotating `SESSION_SECRET` invalidates tokens — clients transparently re-fetch via `/api/me`.) The web client keeps it in memory only.

## Environment variables

API (`apps/api/.env`; validated at startup by `src/config.ts`, process exits with a list of problems):

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | `postgres://…`; **no default** |
| `FRONTEND_URL` | yes | Origin of the web app (no path). Always allowed |
| `CORS_ORIGINS` | no | Extra comma-separated origins. `*` and paths rejected |
| `SESSION_SECRET` | yes | ≥ 32 chars; placeholders rejected in production |
| `SESSION_TTL_HOURS` | no | default 12 |
| `NODE_ENV` | no | `development` (default) / `test` / `production`. Production requires `https` origins and forbids localhost |
| `PORT` | no | default 3001 |
| `EVIDENCE_STORAGE_DIR` | prod: yes | Directory for the local-disk evidence adapter; default `.storage/evidence` (git-ignored). Must be persistent in production |
| `REPORT_STORAGE_DIR` | prod: yes | Directory for the local-disk adapter holding generated report artifacts (PDF/PPTX); default `.storage/reports` (git-ignored). Must be persistent in production; see [reporting.md](reporting.md) |

Web (`apps/web/.env.local`): `NEXT_PUBLIC_API_URL` (required, no fallback — the app throws if missing), `NEXT_PUBLIC_APP_URL`. Only public values may use `NEXT_PUBLIC_*`.
Tooling (`.env`): `DATABASE_URL` for `db:migrate`/`db:seed`; `TEST_DATABASE_URL` for tests (name must end in `_test`).

## Security invariants

1. The browser is never trusted with identity, role, ownership or team membership.
2. The database is the source of truth for user status, role and sessions; raw tokens are never stored or logged.
3. Passwords use Argon2id; session tokens are random + SHA-256 (different mechanisms, not interchangeable).
4. The session cookie is host-only to the API origin and unreadable by scripts.
5. Every state-changing request requires an allowed Origin **and** the session's CSRF token.
6. CORS is allowlist-driven; credentials are never combined with `*`.
7. Error responses are stable and generic; SQL/stack details are logged server-side only (never tokens, cookies or passwords).
8. Authenticated JSON responses are `no-store`.

## Collection visibility and cross-resource integrity (Milestone E)
Collection endpoints return **filtered results, not 403**: `GET /api/cycles` is scoped to the cycles of the caller's teams (admin: all), so they cannot be used to enumerate institutional data. Writes verify the complete relationship server-side (team ↔ cycle ↔ project week ↔ update ↔ faculty assignment) inside the transaction and never trust that two ids are related just because both exist; mismatches are refused without writing. Details: [project-workflow.md](project-workflow.md#operational-domain-milestone-e).

## Authorization & workflow (Milestone D)
Resource ownership is decided server-side from the session user (`apps/api/src/access.ts`); non-admins get the same 403 for a missing and an unrelated resource. Project status is governed by a state machine, not a writable field. Full model, matrix and error codes: [project-workflow.md](project-workflow.md).

## Production deployment assumptions (not verified locally)

* TLS terminates in front of both apps; HSTS is emitted by the API in production. Web and API share a registrable domain.
* `NODE_ENV=production`, real `SESSION_SECRET`, `FRONTEND_URL`/`CORS_ORIGINS` set to the real https origins, `NEXT_PUBLIC_API_URL` set at web **build** time.
* Migrations are applied as a release step (`bun run db:migrate`); never `db:seed` in production (it refuses when `NODE_ENV=production`).
* Behind a reverse proxy, confirm the proxy forwards `Origin`/`Cookie` unchanged and does not cache API responses.

## Field work: community, visits, evidence (Milestone F)
Every route resolves `resource → project → team` in the database and applies the standard relation (member / assigned faculty / admin); no body field is accepted as proof of ownership (strict schemas reject `projectId`/`teamId`/`createdById`/…). Uploads are `multipart/form-data` behind the same Origin + CSRF checks; the body is capped while streaming, the file is classified from its **bytes** (the declared MIME type and name are never trusted), storage keys are server-generated and validated, and files are served only through an authorized endpoint as attachments with the detected type and `nosniff`. Coordinates are client-asserted and stored with their source; they are never treated as proof of presence. Details, matrix and error codes: [field-visits-evidence.md](field-visits-evidence.md). Not covered yet: malware scanning, EXIF stripping, production object storage.

## Faculty monitoring (Milestone G)
`GET /api/teams/:id/monitoring` is FACULTY/ADMIN only (role check first, so students learn nothing), then the same team relationship check as every other team resource; every query is keyed by the verified team id. Missing and unassigned teams are one uniform 403 for faculty (admins: 404). It is read-only and grants no capability beyond the existing routes. Weekly drafts are reported as existing but their text is withheld; evidence DTOs omit storage keys and hashes. Details: [faculty-monitoring.md](faculty-monitoring.md).

## Faculty overview (Milestone H)
`GET /api/faculty/overview` is FACULTY/ADMIN only (role check first; students get 403 and nothing is read). Scope is derived solely from the session: faculty get the teams assigned to their own faculty profile, admins every team (as `GET /api/teams`). The endpoint takes no query or body input, so a guessed faculty or team id cannot widen the scope; another faculty member's teams do not appear anywhere in the response. It selects weekly update metadata only, never update text, so drafts cannot leak. Read-only, hence no CSRF surface; same CORS/Origin behaviour as every other credentialed GET. Details: [faculty-overview.md](faculty-overview.md).

## Operational hardening (Milestone J)
Details, policy tables and limitations: [production-readiness.md](production-readiness.md).
- Login is throttled per IP and per account (hashed email), identically for known and unknown accounts; upload and report generation are throttled per user; all fail closed if Redis is down.
- Every response carries `X-Request-ID`; logs are structured JSON with key-based secret redaction; security events (login failure, rate limit, CSRF, bad origin, forbidden access, malware) go through a non-throwing sink.
- Uploads are malware-scanned (ClamAV, mandatory in production) and image metadata (EXIF/GPS) is stripped losslessly. PDF metadata is not rewritten.
- Env: `STORAGE_PROVIDER`, `S3_*`, `RATE_LIMIT_PROVIDER`, `RATE_LIMIT_<POLICY>`, `REDIS_URL`, `MALWARE_SCANNER`, `MALWARE_SCAN_REQUIRED`, `CLAMAV_HOST/PORT`, `TRUST_PROXY`, `MAX_JSON_BODY_BYTES`, `DB_*`. Production config is validated at startup and the process refuses to start on unsafe values.
- `TRUST_PROXY=true` is only safe behind a proxy that overwrites `X-Forwarded-For` (the bundled Caddy does).

## Notifications and WebSocket (Milestone K)
- The stream upgrade requires an allowlisted `Origin` (blocks cross-site WebSocket hijacking) and a valid `__Host-sl_session` cookie; otherwise 403/401 before any upgrade. A socket only ever receives its own user's notifications.
- REST reads and writes are scoped to the session user; another user's, missing or malformed id returns the same 404 (no IDOR oracle). Mutations keep the CSRF check.
- Notification text carries no secrets or free-text user content beyond team and project names. Push happens only after commit. The hub is in process (single instance); see [notifications.md](notifications.md).
