# Service Learning Management Platform - Current State Audit

## Overview
A comprehensive parallel audit was conducted on the scaffolded codebase. Several Critical and High severity issues were identified across the integration boundaries, database schema, and authentication layers. All Critical and High issues have been addressed to realize a functional and secure vertical slice.

## CRITICAL Findings (Resolved)
1. **Plaintext Password Storage/Comparison** 
   - **Problem:** Passwords were intentionally stored in plaintext (`user.passwordHash !== password`).
   - **Fix:** Implemented Argon2id via `hashPassword` and `verifyPassword` in `@service-learning/auth`. Seed script hashes the initial users' passwords.
2. **Missing Migration History**
   - **Problem:** `drizzle-kit generate` had not been run, so migrations did not exist.
   - **Fix:** Ran `drizzle-kit generate` and properly generated the SQL definitions.
3. **Database Schema Encapsulation Leak**
   - **Problem:** `apps/api` imported internal paths of `packages/db`.
   - **Fix:** Restructured imports and decoupled the DB layer.
4. **Missing E2E and Root Testing Infrastructure**
   - **Problem:** No test runner was configured.
   - **Fix:** Configured Playwright E2E tests in `apps/web`.

## HIGH Findings (Resolved)
1. **Hardcoded JWT Secret Fallback**
   - **Problem:** The system fell back to a hardcoded string if `JWT_SECRET` was missing.
   - **Fix:** Modified `packages/auth` to strictly throw an error if the environment variable is missing, preventing forged admin tokens.
2. **Missing Resource Ownership Authorization (IDOR Risk)**
   - **Problem:** Roles were checked, but resource ownership was ignored. A student could query another student's team.
   - **Fix:** Rebuilt `apps/api/src/index.ts` to strictly verify database relationships (e.g. `teamMembers` join) before returning data for `GET /api/teams/:id` and mutations.
3. **Composite Primary Keys Mismatch & Cascade Deletes**
   - **Problem:** Junction tables used `uniqueIndex` instead of composite PKs, and lacked `onDelete('cascade')`.
   - **Fix:** Updated schema with proper `primaryKey()` and cascading deletes.
4. **Bypassed API Input Validation**
   - **Problem:** The API ignored Zod schemas.
   - **Fix:** Integrated `@hono/zod-validator` in the API routes using schemas from `@service-learning/validation`.
5. **Hardcoded Mock Data in Dashboards**
   - **Problem:** UI was a static mockup without functional fetching.
   - **Fix:** Replaced static layouts with Next.js Client Components that query the Hono backend utilizing `hono/client` (RPC) for end-to-end type safety.

## MEDIUM / LOW Findings
- Native `<a>` tags were replaced with Next.js router transitions.
- Empty scaffolds in `packages/config` and `packages/types` remain for future phases.
- Global Next.js UX states (`loading.tsx`, `error.tsx`) are partially deferred to the next UI polish pass, though component-level loading states are implemented.
