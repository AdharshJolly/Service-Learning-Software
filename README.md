# Service Learning Management Platform

Institutional platform for tracking Service Learning activities at CHRIST (Deemed to be University).

## Architecture

- **Frontend**: Next.js (App Router, Tailwind CSS, TypeScript)
- **Backend API**: Hono (TypeScript, REST)
- **Database**: PostgreSQL
- **ORM**: Drizzle ORM
- **Authentication**: JWT/Session-based with Backend RBAC
- **Monorepo**: Bun Workspaces

## Directory Structure

- `/apps/web` - Next.js frontend application
- `/apps/api` - Hono backend API
- `/packages/db` - Database schema and migrations
- `/packages/auth` - Authentication utilities
- `/packages/validation` - Zod schemas for shared validation
- `/.agents/` - AI Agent orchestration configs and specialized project skills
- `/docs/` - Architecture and product requirements

## Prerequisites

- [Bun](https://bun.sh/) (for dependency management and running the API)
- Docker (for local PostgreSQL)

## Setup and Running Locally

1. **Install Dependencies**
   ```bash
   bun install
   ```

2. **Environment Variables**
   ```bash
   cp .env.example .env
   ```

3. **Start Database (Docker)**
   ```bash
   docker compose up -d
   ```

4. **Database Setup**
   Ensure the database is running, then generate/migrate schemas and seed the initial data:
   ```bash
   # In a bash/powershell terminal:
   bun run db:generate
   bun run db:migrate
   bun run db:seed
   ```

5. **Start Development Servers**
   ```bash
   bun run dev
   ```
   This will start both the Next.js app (`http://localhost:3000`) and the Hono API (`http://localhost:3001`).

## Development Credentials (Seed Data)

The seed script (`packages/db/src/seed.ts`) provisions the following test accounts:

- **Admin**: `admin@christuniversity.in` (Pass: `password123`)
- **Faculty**: `faculty1@christuniversity.in` (Pass: `password123`)
- **Student**: `student1@christuniversity.in` (Pass: `password123`)

## Testing

This repository uses [Vitest](https://vitest.dev/) for automated API, unit, and integration testing.

To run tests:
```bash
bun --cwd apps/api run test
```

Automated tests focus on verifying security-critical API behaviors (e.g., authorization, data validation, and state transitions). UI/visual testing is verified manually in the browser. Playwright and automated browser tests have been deliberately excluded to keep the setup lightweight.

## Notes on Implementation
- Authentication strictly enforced via Hono middleware (`authMiddleware`, `roleMiddleware`).
- Never bypass backend verification in the UI.
- AI is explicitly excluded from core logic per MVP constraints.
