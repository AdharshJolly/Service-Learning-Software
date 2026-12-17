# Cycles

One cycle is **current** at a time. Admins switch it once or twice a year. Everyone else mostly never notices.

## Rules

- The current cycle is the one cycle with status `ACTIVE`. A unique partial index (`service_learning_cycles_one_active_unique`) enforces at most one.
- The first cycle ever created is `ACTIVE`. Later ones start as `DRAFT`.
- **Admin > Cycles > Make current** demotes the old cycle to `COMPLETED` and promotes the new one in one transaction. Audit action: `CYCLE_ACTIVATED`.
- A student belongs to the cycle of their team. Nothing moves a team between cycles silently. Only an admin can change a team's cycle, and the existing lock still applies once a team has a project or weekly updates (`TEAM_CYCLE_LOCKED`).
- New teams, classes and bulk setups default to the current cycle when `cycleId` is omitted. With no current cycle the API returns 409 `NO_CURRENT_CYCLE`.

## Students in an older cycle

- They can sign in and see their own team's data, read-only.
- Every write (except auth, notifications, reports, `/api/me/*` and edit-access requests) returns 403 `CYCLE_READ_ONLY`.
- A banner on every student page offers **Request edit access** with a reason (5 to 500 characters). One pending request per student.
- An admin approves for **15 or 30 minutes** or rejects. Approval is checked against `expiresAt` on every write, so it ends by itself. No cleanup job.
- Events: `EDIT_ACCESS_REQUESTED` (admins), `EDIT_ACCESS_APPROVED` and `EDIT_ACCESS_REJECTED` (the student). Audit: `EDIT_ACCESS_APPROVED`, `EDIT_ACCESS_REJECTED`.

## Faculty

- Always available while their account is active.
- Teams and the overview show the current cycle by default. **Show past cycles** (`?scope=past`) lists teams from completed cycles (draft/future cycles are never listed).
- Past-cycle teams are view-only: reviewing updates, project decisions and change requests return 403 `CYCLE_READ_ONLY`.

## API

| Route | Who | Purpose |
| --- | --- | --- |
| `GET /api/cycles` | any | `{cycles, currentCycleId}` |
| `POST /api/cycles/:id/activate` | admin | make current |
| `GET /api/me/cycle-access` | student | read-only state, pending request, live window |
| `POST /api/edit-access-requests` | student | `{reason}` |
| `POST /api/edit-access-requests/:id/cancel` | student | cancel own pending request |
| `GET /api/admin/edit-access-requests?status=&before=` | admin | queue and history. `status` may be `DECIDED` (approved, rejected or cancelled). Pages of 50, newest first; pass `nextCursor` as `before` for the next page |
| `POST /api/admin/edit-access-requests/:id/approve` | admin | `{durationMinutes: 15 or 30}` |
| `POST /api/admin/edit-access-requests/:id/reject` | admin | reject |

The student write guard is one middleware in `apps/api/src/app.ts`. The logic is in `apps/api/src/modules/cycles/service.ts`.

Notes: if a student has left their team before the decision, the decision notification goes to the team recorded when they asked. Concurrent switches and duplicate requests are serialized on the server (`CYCLE_CONFLICT`, `EDIT_REQUEST_PENDING`).
