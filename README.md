# Service Learning Management Platform

Institutional platform for tracking Service Learning activities at CHRIST (Deemed to be University).

## Architecture

- **Frontend**: Next.js (App Router, Tailwind CSS, TypeScript)
- **Backend API**: Hono (TypeScript, REST)
- **Database**: PostgreSQL
- **ORM**: Drizzle ORM
- **Authentication**: server-side sessions (HttpOnly cookie), CSRF + Origin protection, backend RBAC — see [docs/architecture-security.md](docs/architecture-security.md)
- **Monorepo**: Bun Workspaces

## Directory Structure

- `/apps/web` - Next.js frontend application
- `/apps/api` - Hono backend API
- `/packages/db` - Database schema and migrations
- `/packages/validation` - Zod schemas for shared validation contracts
- `/.agents/` - AI Agent orchestration configs and specialized project skills
- `/docs/` - Architecture and product requirements (field visits & evidence: [docs/field-visits-evidence.md](docs/field-visits-evidence.md); faculty monitoring: [docs/faculty-monitoring.md](docs/faculty-monitoring.md); faculty overview: [docs/faculty-overview.md](docs/faculty-overview.md); reports and presentations: [docs/reporting.md](docs/reporting.md); notifications: [docs/notifications.md](docs/notifications.md))

## Architecture at a glance

```
Browser ── HTTPS ──> Next.js (app.example.com)      UI only, no secrets, no DB
   │
   └─ HTTPS + HttpOnly session cookie ──> Hono API (api.example.com) ──> PostgreSQL
                                           sessions · RBAC · CSRF · Origin · business logic
```

`apps/web` and `apps/api` are independently buildable and deployable (they share only `packages/validation`).
The API is the single security authority. Details: [docs/architecture-security.md](docs/architecture-security.md).

## Prerequisites

- [Bun](https://bun.sh/) (dependency management, API runtime)
- Docker (local PostgreSQL, optional Caddy for local HTTPS)

## Setup and Running Locally

1. **Install**: `bun install`
2. **Environment files** (all git-ignored; copy the examples and adjust):
   ```bash
   cp .env.example .env                       # DATABASE_URL for db tooling / docker
   cp apps/api/.env.example apps/api/.env     # set SESSION_SECRET (>= 32 random chars)
   cp apps/web/.env.example apps/web/.env.local
   ```
   The API refuses to start with missing/invalid configuration. See the variable reference in
   [docs/architecture-security.md](docs/architecture-security.md#environment-variables).
3. **Database**: `docker compose up -d db redis` (Redis is needed when `RATE_LIMIT_PROVIDER=redis`; use `memory` for a single local process), then `bun run db:migrate` and (development data only) `bun run db:seed`.
4. **Local HTTPS (two origins)**: one-time hosts-file + CA-trust setup in [docs/local-https.md](docs/local-https.md), then
   `docker compose --profile https up -d caddy`.
5. **Run**: `bun run dev` → https://app.service-learning.test (web) and https://api.service-learning.test (API).

## Common commands

| Command | What it does |
| --- | --- |
| `bun run typecheck` | TypeScript check of every workspace (a failure in one never hides another) |
| `bun run lint` | Lint every workspace that defines `lint` |
| `bun run test` | API unit + integration tests (real PostgreSQL, isolated `*_test` database) |
| `bun run test:e2e` | Playwright browser tests over the real two-origin HTTPS stack ([docs/testing.md](docs/testing.md)) |
| `bun run build` | Build web and API |
| `bun run db:generate` / `db:migrate` | Create / apply tracked Drizzle migrations (`packages/db/drizzle`) |

## Local infrastructure (Milestone J)

Everything runs locally; no cloud account is needed. Details: [docs/production-readiness.md](docs/production-readiness.md).

| Stack | Command |
| --- | --- |
| Minimal (Postgres + Redis) | `docker compose up -d db redis` (+ `--profile https up -d caddy`) |
| Full (adds MinIO + ClamAV) | `docker compose --profile full up -d` |
| Storage audit (report-only) | `bun --cwd apps/api run storage:reconcile [-- --verify]` |
| MinIO bucket bootstrap | `bun --cwd apps/api run storage:init-bucket` |
| Infra tests (Redis, MinIO, migrations) | `bun --cwd apps/api run test:infra` |

Health: `GET /health/live`, `GET /health/ready`.

## Development Credentials (Seed Data)

The seed script (`packages/db/src/seed.ts`) provisions the following test accounts:

- **Admin**: `admin@christuniversity.in` (Pass: `password123`)
- **Faculty**: `faculty1@christuniversity.in` (Pass: `password123`)
- **Student**: `student1@christuniversity.in` (Pass: `password123`)

## Testing

See [docs/testing.md](docs/testing.md): unit tests, API integration tests against a real isolated PostgreSQL database, and Playwright E2E/security tests that exercise browser → Next.js → API → PostgreSQL over HTTPS with real cookies.

## Notes on Implementation
- Authentication, authorization (RBAC + resource ownership), CSRF and Origin checks are enforced only by the API. Frontend route guards are UX, not security.
- Never bypass backend verification in the UI.
- AI is explicitly excluded from core logic per MVP constraints.
