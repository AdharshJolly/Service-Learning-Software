<div align="center">

<a href="https://github.com/AdharshJolly/Service-Learning-Software">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/images/christ-logo-white.png">
    <img src="apps/web/public/images/christ-logo-black.png" alt="CHRIST (Deemed to be University)" width="260">
  </picture>
</a>

# Service Learning Management Platform

**Plan, track, review and report community service-learning work, from weekly updates to faculty-signed PDF and PPTX reports.**

[![Last commit](https://img.shields.io/github/last-commit/AdharshJolly/Service-Learning-Software?style=flat-square&logo=github)](https://github.com/AdharshJolly/Service-Learning-Software/commits/main)
[![Repo size](https://img.shields.io/github/repo-size/AdharshJolly/Service-Learning-Software?style=flat-square)](https://github.com/AdharshJolly/Service-Learning-Software)
![Status](https://img.shields.io/badge/status-pre--production-orange?style=flat-square)
![Bun](https://img.shields.io/badge/Bun-workspaces-000000?style=flat-square&logo=bun&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-14-000000?style=flat-square&logo=nextdotjs&logoColor=white)
![Hono](https://img.shields.io/badge/Hono-API-E36002?style=flat-square&logo=hono&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Drizzle-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Playwright](https://img.shields.io/badge/E2E-Playwright-2EAD33?style=flat-square&logo=playwright&logoColor=white)

[Features](#features) · [Architecture](#architecture) · [Quick start](#quick-start) · [Commands](#commands) · [Operations](#operations) · [Security](#security) · [Documentation](#documentation)

</div>

---

## Overview

A web platform for CHRIST (Deemed to be University) that runs the full service-learning cycle: coordinators open cycles and weekly reporting periods, student teams work on community projects and submit weekly updates with field-visit evidence, and faculty review progress and generate immutable, auditable reports.

## Features

| Role | What they can do |
| --- | --- |
| **Student** | Join a team, work a project workflow, submit weekly updates, log field visits, upload photo evidence, get in-app notifications |
| **Faculty** | Monitor assigned teams, review and request revisions on weekly updates, see an overview of every team, generate team and faculty reports (PDF / PPTX) |
| **Admin** | Create cycles, open reporting periods, bulk-assign teams from Excel, search and manage thousands of accounts (paginated, debounced) |

Platform capabilities:

- **Immutable reports.** A report is a point-in-time snapshot read in a `REPEATABLE READ` transaction and rendered to PDF and PPTX from that one snapshot. Database triggers forbid `UPDATE` and `DELETE`.
- **Async generation.** `POST /api/reports/jobs` returns `202`; a bounded worker pool renders in the background, with a render timeout, idempotent retries and crash recovery.
- **Evidence handling.** Magic-byte file validation, image metadata sanitising, optional ClamAV scanning, local-disk or S3/MinIO storage.
- **Storage hygiene.** `storage:reconcile` audits blobs against the database and can delete orphans after a grace period.
- **Accessible, themed UI.** Light and dark themes, a shared design system, automated accessibility checks.

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS| W[Next.js<br/>UI only]
  B -->|HTTPS + HttpOnly cookie| A[Hono API<br/>sessions - RBAC - CSRF]
  A --> P[(PostgreSQL)]
  A -.->|rate limits| R[(Redis)]
  A -->|artifacts| S[(Local disk / S3 / MinIO)]
  A -.->|optional| C[ClamAV]
```

The web app holds no secrets and no database access. **The API is the single security authority**; frontend route guards are UX only.

```text
apps/web          Next.js 14 (App Router, Tailwind, next-themes)
apps/api          Hono REST API, report renderers, storage adapters, job queue
packages/db       Drizzle schema, tracked migrations, seed
packages/validation   Zod contracts shared by web and API
docs/             Architecture, security, product and operations docs
```

## Quick start

Requires [Bun](https://bun.sh/) and Docker.

```bash
bun install

cp .env.example .env
cp apps/api/.env.example apps/api/.env          # set SESSION_SECRET (32+ random chars)
cp apps/web/.env.example apps/web/.env.local

docker compose up -d db redis                   # use RATE_LIMIT_PROVIDER=memory to skip Redis
bun run db:migrate
bun run db:seed                                 # development data only

bun run dev
```

The app runs on two HTTPS origins, `app.service-learning.test` (web) and `api.service-learning.test` (API). One-time hosts-file and CA-trust setup: [docs/local-https.md](docs/local-https.md). Start the local proxy with `docker compose --profile https up -d caddy`.

<details>
<summary><b>Development seed accounts</b> (never use outside local development)</summary>

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@christuniversity.in` | `password123` |
| Faculty | `faculty1@christuniversity.in` | `password123` |
| Student | `student1@christuniversity.in` | `password123` |

</details>

## Commands

| Command | What it does |
| --- | --- |
| `bun run dev` | Run web and API together |
| `bun run typecheck` | Type-check every workspace |
| `bun run lint` | Lint every workspace |
| `bun run test` | API unit + integration tests against an isolated `*_test` PostgreSQL database |
| `bun run test:e2e` | Playwright tests over the real two-origin HTTPS stack |
| `bun run build` | Build web and API |
| `bun run db:generate` / `db:migrate` | Create / apply Drizzle migrations |

## Operations

| Task | Command |
| --- | --- |
| Full local stack (adds MinIO and ClamAV) | `docker compose --profile full up -d` |
| Create the MinIO bucket | `bun --cwd apps/api run storage:init-bucket` |
| Audit storage vs. database (report-only) | `bun --cwd apps/api run storage:reconcile [-- --verify]` |
| Preview orphan cleanup | `bun --cwd apps/api run storage:reconcile -- --delete-orphans --dry-run` |
| Delete orphans older than 24 h | `bun --cwd apps/api run storage:reconcile -- --delete-orphans [--min-age-hours=24]` |
| Purge finished report jobs | `bun --cwd apps/api run jobs:purge [-- --days=30]` |
| Infra tests (Redis, MinIO, migrations) | `bun --cwd apps/api run test:infra` |

Health endpoints: `GET /health/live`, `GET /health/ready`.

Notable settings: `REPORT_RENDER_TIMEOUT_MS` (default 60000), `REPORT_JOB_CONCURRENCY` (default 2), `STORAGE_PROVIDER`, `RATE_LIMIT_PROVIDER`, `MALWARE_SCANNER`. The API refuses to start on missing or invalid configuration; the full variable reference is in [docs/architecture-security.md](docs/architecture-security.md#environment-variables).

## Security

- Server-side sessions in `HttpOnly` cookies, CSRF and `Origin` checks, role-based access plus resource ownership, all enforced by the API.
- Per-user and per-IP rate limiting (Redis or in-memory), security events on the log stream.
- Uploads validated by content, not extension; metadata stripped from images; optional ClamAV.
- Immutable report snapshots with integrity hashes.

Limitations are listed honestly in [docs/production-readiness.md](docs/production-readiness.md#11-known-limitations-and-deferred-work).

## Testing

Unit tests, API integration tests on a real isolated PostgreSQL database, and Playwright end-to-end, security and accessibility tests through browser → Next.js → API → PostgreSQL with real cookies. See [docs/testing.md](docs/testing.md).

## Documentation

| Topic | Doc |
| --- | --- |
| Architecture and security | [architecture-security.md](docs/architecture-security.md), [architecture-decisions.md](docs/architecture-decisions.md) |
| Product requirements | [product-requirements.md](docs/product-requirements.md) |
| Production readiness | [production-readiness.md](docs/production-readiness.md) |
| Reports and presentations | [reporting.md](docs/reporting.md) |
| Field visits and evidence | [field-visits-evidence.md](docs/field-visits-evidence.md) |
| Faculty monitoring and overview | [faculty-monitoring.md](docs/faculty-monitoring.md), [faculty-overview.md](docs/faculty-overview.md) |
| Notifications | [notifications.md](docs/notifications.md) |
| Design system | [design-system-specification.md](docs/design-system-specification.md) |
| Database | [database.md](docs/database.md) |
| Project workflow and authorization | [project-workflow.md](docs/project-workflow.md) |
| Testing | [testing.md](docs/testing.md) |
| Local HTTPS | [local-https.md](docs/local-https.md) |
| CI, staging and deployment | [operations.md](docs/operations.md) |

## Contributing

Create a branch, keep `bun run typecheck` and `bun run test` green, and add a Drizzle migration for any schema change. Do not commit secrets or `.env` files.
