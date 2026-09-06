# Weekly Progress Tracking - Pre-Implementation Audit

This audit was conducted before implementing Weekly Progress Tracking to verify the foundation.

## 1. Multi-Team Authorization Leak
* **Severity**: CRITICAL
* **Affected File**: `apps/api/src/index.ts`
* **Why it matters**: The `GET /api/teams` route constrained authorized database queries to only `teamIds[0]`, incorrectly assuming a student or faculty member is only ever associated with a single team. This artificially isolated users from their full authorized scope.
* **Recommended Fix**: Replace `eq` with `inArray` to fetch all authorized teams, fully decoupling domain reality from the naive assumption of a 1:1 relationship.
* **Fixed**: Yes

## 2. Weak E2E Test Coverage
* **Severity**: HIGH
* **Affected File**: `apps/web/tests/e2e.spec.ts`
* **Why it matters**: The existing E2E test essentially validated if `/login` rendered a heading, bypassing the actual testing of authentication workflows, role routing, and dashboard data verification.
* **Recommended Fix**: Rewrite the E2E test to actually fill in forms, submit against the running backend, assert session establishment, and confirm correct role isolation (e.g. Students cannot see Admin dashboards).
* **Fixed**: Yes

## 3. Insufficient Seed Data for Relationship Testing
* **Severity**: MEDIUM
* **Affected File**: `packages/db/src/seed.ts`
* **Why it matters**: A realistic verification of multi-team authorization and Weekly Progress tracking is impossible with a database consisting of exactly 1 user, 1 team, and 1 project.
* **Recommended Fix**: Dramatically expand the deterministic seed script to include 8 students, 2 faculty, 2 teams with multi-student memberships, and a cross-assigned faculty member.
* **Fixed**: Yes

## 4. Hardcoded JWT Secret in Templates
* **Severity**: HIGH
* **Affected File**: `.env.example`
* **Why it matters**: Leaking a usable JWT secret (`super-secret-service-learning-key`) in example environment configurations encourages developers to deploy insecure defaults, leading to catastrophic token forgery.
* **Recommended Fix**: Replace the default value with `replace-with-a-long-random-secret`.
* **Fixed**: Yes

## 5. Dangerous Cascading Deletes
* **Severity**: HIGH
* **Affected File**: `packages/db/src/schema.ts`
* **Why it matters**: Blindly enforcing cascading deletes everywhere (e.g., automatically deleting a project because a team changes or cycle completes) destroys historical audit data crucial to institutional record keeping.
* **Recommended Fix**: Restrict `onDelete('cascade')` exclusively to strictly composite entities (e.g., `team_members` and `studentProfiles` tied directly to a `user` deletion). Use soft deletions or standard foreign key blocks for domain entities.
* **Fixed**: Yes
