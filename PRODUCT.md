# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Students** (primary volume): work in a service-learning team, submit weekly updates and log field visits with photo evidence. Confirmed as mostly on phones, so mobile web is a first-class surface.
- **Faculty**: monitor assigned teams, review weekly updates, request revisions, generate team and faculty reports. Desktop.
- **Admins / coordinators**: open cycles and reporting periods, bulk-assign teams from Excel, manage thousands of accounts. Desktop.

All users belong to CHRIST (Deemed to be University).

## Product Purpose

Runs the full service-learning cycle for CHRIST University: coordinators open cycles and weekly reporting periods, student teams propose and run community projects with weekly updates and field-visit evidence, and faculty review progress and produce auditable reports. Success is every team reporting on time and faculty trusting the record.

## Positioning

Reports are immutable, point-in-time snapshots (rendered to PDF and PPTX from one database snapshot; triggers forbid UPDATE and DELETE), so the platform is the auditable record of service learning, not a shared spreadsheet.

## Operating Context

Weekly reporting periods drive the rhythm. Evidence is photos and documents uploaded from the field. Reports are handed to the university as PDF or PPTX. Accounts are seeded or bulk-created by admins; sign-in uses university email.

## Capabilities and Constraints

- Role-based areas: `/student`, `/faculty`, `/admin`.
- Project workflow: Proposed, Approved, In progress, Completed (or Rejected and resubmitted).
- Async report generation via a DB-backed job queue with render timeout.
- Evidence uploads validated and sanitised; local disk or S3/MinIO storage.
- Light and dark themes with a shared design system in `apps/web/src/components`.
- Stack: Bun monorepo, Next.js 14 + Tailwind (web), Hono (API), Drizzle (DB), zod (validation).

## Brand Commitments

- The CHRIST name and logo (`apps/web/public/images`, `BrandLogo`) are used as supplied, in black and white variants; never restyled.
- Wording says "Service Learning" for the programme.

## Evidence on Hand

Real data comes only from the app's database. No testimonials, customer logos, benchmarks, or impact statistics exist; none may be invented. Seed data is for local development only.

## Product Principles

1. The record is trustworthy: never imply a generated report or submitted evidence can be silently changed.
2. Task first: each role lands on what needs their action this week.
3. Phone-ready for students: every student flow works at 390px with 44px touch targets.
4. Show real data only; empty states say what to do next.
5. Plain, direct language over administrative jargon.

## Accessibility & Inclusion

WCAG 2.1 AA required. Automated checks live in `apps/web/e2e/accessibility.spec.ts`. Both themes must meet contrast.
