# Cross-Role Design Freeze Review (Milestone N2.6)

Docs-only reconciliation. No application source, config, dependency, route, API or database change was made. Date: 2026-10-09. Baseline commit: `ffbbf44`.

**Inputs.** `docs/frontend-design-audit.md` (N1), `docs/design-system-specification.md` (N2), the three frozen Claude Design explorations (Student, Faculty, Admin; 44 boards, light + dark), and the repository: `packages/db/src/schema.ts`, `docs/database.md`, `docs/field-visits-evidence.md`, `packages/validation/src/index.ts`, `apps/api/src` (routes, services, reporting), `apps/web/src` (`globals.css`, `tailwind.config.ts`, `header.tsx`, `button.tsx`, `lib/api/types.ts`, forms, pages by grep).

**Method limits.** Graphify was run first; its TS/TSX coverage of `apps/web` is poor, so conclusions rest on direct source reads. Board content was read from the board HTML source (labels, structure), not re-rendered. Contrast values in the N2 spec are computed from HSL, not measured from pixels. DB timestamp behaviour is stated from the schema and the drizzle mapping, not from a live query. Items I could not verify are in §16.

**Source-of-truth order for N3:** (1) the repository's real data contract, (2) this document, (3) the N2 spec, (4) the frozen boards. Boards are binding for **visual language**; they are not evidence of what data exists (see §6).

---

## 1. Executive summary

1. The three role designs share one visual language. The cross-role audit (§3) found **no accidental role-specific styling**. Role differences are in information architecture and which domain blocks appear, and they are legitimate.
2. N2 decisions: **4 resolved** (D2, D4, D10, D13), **3 still open** (D1, D3, D12). *Update N2.7: D3 is now RESOLVED. Update N2.9: D12 is now RESOLVED / APPROVED; only D1 remains open*, **6 deferred** with a fixed default (D5–D9, D11). Tables in §4–5.
3. **The frozen boards contradict the real domain model in five places.** These are not visual problems; they are data-contract corrections N3 must apply without redesigning the boards (§6.3):
   - Student "Weekly Update Ledger" shows **evidence per weekly update** ("Each update carries its own evidence", "3 files"). In the schema, **evidence belongs to a Field Visit only**; weekly updates have no evidence.
   - Student Field Visit table has a **Duration** column and a **different Location per visit**. Visits have no duration, and a project has exactly one community.
   - Admin and Faculty boards offer **Send reminder**, **Manage period / Edit dates / close**, **Reports**, **Activity**, and a faculty **Field visits** nav item. No API or route exists for these.
   - "Week 4 of 12", cycle **Phase**, and **Evidence incomplete** / **No recent activity** exceptions are not in the API's data (`AttentionCode` has 7 codes; none is these).
4. **Date/time contract:** the API accepts any `Date.parse`-able string, converts to `Date`, and returns ISO-8601 UTC (`…Z`) via JSON. The browser sends `YYYY-MM-DD → new Date(...).toISOString()` (a UTC-midnight instant for date-only fields) and `datetime-local → toISOString()`. The DB columns are `timestamp without time zone`. **There is no timezone policy in the system beyond "store UTC".** Date-only fields are therefore instants at UTC midnight, and the current web code displays them with the browser's zone (`toLocaleDateString()`), which is a latent off-by-one for zones behind UTC. N2 §17.2 said "dates are calendar dates, no zone"; that needs one correction (§7).
5. **Domain model:** `Cycle → Team → Project (1:1) → Community (1:1)`; `Project → FieldVisit → Evidence`; `Cycle → ReportingPeriod`; `(Team, ReportingPeriod) → WeeklyUpdate` (unique); `WeeklyUpdate → FacultyReview`. **Field Visit has no FK or status relationship to Reporting Period or Weekly Update.** Field Visit UI stays independent (§6).
6. **Dependencies:** nothing is installed. Recommendation: approve Radix primitives (per package) and `react-day-picker`; reject Framer Motion, a form library, Storybook, a toast library. *N2.9: D12 is approved (§13).*
7. N2.6 ends here. N3 starts with four prerequisites (§15), the first being the board-vs-data corrections in §6.3.

---

## 2. Canonical visual direction

Frozen across Student, Faculty and Admin. The direction is the N2 spec as exercised by 44 boards; the boards confirmed it and did not change it.

| Area | Canonical decision | Evidence |
|---|---|---|
| Character | Calm academic instrument panel. Section-first, text-led, borders over shadows | All three desktop boards |
| Shell | Left expanded sidebar (`Main` nav) + top context bar (`Context`, notifications, `Account menu`) at `lg` (1024px); drawer below | `aria-label="Main"/"Context"/"Account menu"` identical on A/F/B desktop; drawer boards for all three roles |
| Page header | Title + one-line context sentence (e.g. "Team Riverside · Week 4 of 12") | Same structure on all three |
| Primary region | One role-specific lead block above sections: Student **Your next step**; Faculty **Needs attention**; Admin **Programme state** + **Exceptions** | Desktop boards |
| Sections | Section title + one-sentence description + (optional) text link action, then a real `<table>` | Weekly updates, Reporting periods, Teams, Recent activity |
| Tables | Semantic tables on desktop with named caption (`aria-label`); mobile becomes a list/stack | Desktop vs mobile boards |
| Exceptions | Ordered list, exceptions first then "N other teams are on track" collapsed to a link | Faculty + Admin |
| Status | Tone is never colour alone: label text + icon; `Overdue / Revision requested / On track / Open / Upcoming / Completed` | Admin period table, team table |
| Grouping | Time-grouped activity (day headers with "N events") | Faculty + Admin activity |
| States | Loading skeleton matching layout; empty state is one calm sentence + one action; error is inline with retry | Loading / empty / error boards per role |
| Themes | Light and dark are both first class; tokens only, no literal colours | 22 dark boards |
| Language | Sentence case; "Reporting period", "Registration number", "Reviewed"; dates `12 Mar` (day, short month), times `10:30` 24-hour on boards | Boards |

Not adopted: collapsible sidebar, charts, hover lifts, page transitions, icon tiles on empty states.

---

## 3. Cross-role consistency matrix

Legend: **Same** = identical; **Legit** = intentionally differs; **Fix** = accidental, correct in N3.

| Dimension | Student | Faculty | Admin | Result |
|---|---|---|---|---|
| Typography scale (8 styles, Inter) | uses N2 scale | same | same | **Same** |
| Spacing (4px base, section rhythm) | same | same | same | **Same** |
| Colour tokens (surface, border, primary, status subtle/text/icon/border/solid) | same | same | same | **Same** |
| Borders / radius / elevation | 1px borders, `lg` cards, overlays only | same | same | **Same** |
| Buttons | one primary per region, text links for section actions | same | same | **Same** |
| Badges / status | label + icon + tone | same registry | same registry | **Same**; registry must add `OPEN`, `CLOSED`, `REJECTED`, `INACTIVE` (N1 F-12) |
| Alerts / inline errors | inline `role="alert"` block with retry | same | same | **Same** |
| Tables | Weekly ledger, Field visits | Review queue, Field visits, Activity | Periods, Teams, Activity | **Same**; columns differ (Legit) |
| Links | text links with underline offset | same | same | **Same** |
| Navigation items | Dashboard, Weekly progress, Field visits | Dashboard, Reviews (3), Teams, Field visits | Dashboard, Reporting periods, Teams, Reports, Activity | **Legit** by role; **Fix**: several targets have no route (§6.3, §14) |
| Header / account menu | same | same | same | **Same** |
| Drawer | same | same | same | **Same** |
| Focus | 2px `focus` ring, offset | same | same | **Same** (replaces `ring-1`, N1 A-06) |
| Loading / empty / error | present | present | present | **Same** (Student empty = "No project"; Faculty = "No assigned teams"/"No pending reviews"; Admin = "No active reporting period"/"No teams") |
| Responsive | table→list, drawer | same | same | **Same** |
| Motion | none beyond 120/180/280 ms tokens | same | same | **Same** |
| Light / dark | both | both | both | **Same** |

**Legitimately role-specific:** the lead block, the exception taxonomy, the nav list, table columns, and which domain components appear. **Accidentally role-specific:** none in visual language. The risk is not styling drift but each role board inventing data (§6.3).

---

## 4. Resolved N2 decisions

Criterion for RESOLVED: the board evidence **and** the repository agree. A board that looks good is not enough.

| ID | Original question | Canonical decision | Evidence | Implementation implication |
|---|---|---|---|---|
| **D2** | Exact API date/time shapes and timezone policy | Keep current contract (§7): date-only values sent as `YYYY-MM-DD` and converted by the client to ISO; date-times as ISO UTC; server returns ISO UTC. No new timezone policy. Date-only display uses UTC date parts; date-times display in the browser zone with its abbreviation. | `packages/validation` `dateString` (`Date.parse`→`Date`), `createFieldVisitSchema` `pastDateString`, `admin/dashboard` + `visit-form` + `evidence-upload-form` conversions, `report-document.ts` UTC formatting, schema `timestamp` columns | Pickers serialise exactly as today; add one shared `formatDate`/`formatDateTime` helper; no backend change |
| **D4** | Sidebar expanded vs collapsible | **Expanded only** (no collapse control) | All six desktop boards show a fixed `Main` nav with no collapse affordance | Simplest shell; no persisted collapse state |
| **D10** | Pagination model | **Client-side**. No list endpoint paginates; only `/api/notifications` has a cursor | `grep limit/offset` in `apps/api/src` finds none on list routes; `/api/teams`, `/api/cycles`, `/api/reporting-periods`, `/api/users` return full arrays | Table "show N of M" and "View all" are client features. `Pagination` component deferred until a list outgrows a screen; build it only for notification history if added |
| **D13** | Dark mode scope | **Supported and verified** for all three roles | 22 dark boards cover desktop, mobile, drawer and every state | QA both themes; no separate dark designs needed |

---

## 5. Remaining N2 decisions

| ID | Status | Reason | Default until decided |
|---|---|---|---|
| **D1** Brand colour/logo | **STILL OPEN** | Needs the institution; repo has no brand assets | Keep `217 91% 33%` (PROPOSED), text wordmark "CHRIST University" |
| **D3** Week start, 12/24h, outside-month days | **STILL OPEN at N2.6; RESOLVED in N2.7** (Monday-first, 24-hour, outside days visible/muted/selectable; see spec §32.2) | No board shows a calendar, date picker or time picker. Dashboard boards use `12 Mar`, `10:30`, `Fri 14 Mar` and week ranges `10–14 Mar` (Mon–Fri). | Monday-first; 24-hour display (boards) with 12-hour accepted on entry; outside days shown muted. **Run a short scheduling exploration before the picker phase** |
| **D12** Radix + react-day-picker | **STILL OPEN at N2.6; RESOLVED / APPROVED in N2.9** | A dependency approval is the user's decision (§13) | Recommendation in §13 |
| **D5** Admin routes | **DEFERRED TO IMPLEMENTATION** | Board nav assumes `Reporting periods`, `Teams`, `Reports`, `Activity` as destinations; only `dashboard`, `users`, `teams/create`, `teams/[id]` exist, and **`Accounts` (`/admin/users`) is missing from the board nav**. N3 may not add routes | Keep current routes; map board nav only to existing destinations (§14) |
| **D6** Upload progress | **DEFERRED** | `client.ts` uses `fetch`; no upload board | Indeterminate progress; XHR is a transport change, out of scope |
| **D7** Native vs custom select on touch | **DEFERRED** | No select board | Custom Select ≤ 7 options, sheet above; native acceptable on touch if testing shows custom is worse |
| **D8** Checkbox/Radio/Switch | **DEFERRED** | Zero usages today; no board | Radio for review decision (REVIEWED / NEEDS_REVISION); no Switch until account-active control exists |
| **D9** Data visualisation | **DEFERRED** | No chart appears in any board; progress is text ("4 of 12 teams submitted") and a thin `Progress` | None |
| **D11** Component docs | **DEFERRED** | Policy, no evidence needed | Markdown in `docs/`; no Storybook |

---

## 6. Domain-model findings

### 6.1 Verified relationships (from `schema.ts`, `docs/database.md`, `docs/field-visits-evidence.md`)

```
Cycle ──1:N── Team ──1:1── Project ──1:1── Community
  │             │             └──1:N── FieldVisit ──1:N── Evidence ──(bytes)
  │             └──1:N── WeeklyUpdate ──1:N── FacultyReview
  └──1:N── ReportingPeriod ──1:N── WeeklyUpdate        (unique: team + period)
Team ──N:M── Faculty (assignments)      Student ──N:1──(at most one)── Team
```

| Relationship | Reality | Enforced by |
|---|---|---|
| Team → Project | 1:1 (`team_id` unique) | DB |
| Project → Community | 1:1 (`project_id` unique) | DB |
| FieldVisit → Project | N:1, required; community derived via project | DB FK; API |
| Evidence → FieldVisit | N:1, required, **exactly one parent** | DB FK |
| ReportingPeriod → Cycle | N:1 | DB FK |
| WeeklyUpdate → (Team, ReportingPeriod) | unique pair; period's cycle must equal team's cycle | DB unique; **cycle match in API only** |
| FacultyReview → WeeklyUpdate | N:1 | DB FK |
| **FieldVisit ↔ ReportingPeriod / WeeklyUpdate** | **No relationship** | — |
| Field Visit status | **None** (no workflow) | — |
| Field work recording | Only while Project is `IN_PROGRESS`; frozen at `COMPLETED` | API (409 `FIELD_WORK_NOT_ALLOWED`) |
| Weekly update evidence | **Not modelled** ("weekly-update evidence is out of scope") | `docs/field-visits-evidence.md` §D |

### 6.2 Consequences

- Field Visit UI stays **independent**: a project-scoped list ordered by `visitedAt`, with its own evidence. It must not be rendered as a child of a week.
- Associating a visit with a week by comparing `visitedAt` to a period's dates is **derived, not stored**. It would imply a relationship the product has not defined (a visit on a boundary day, a visit across a closed period). N3 MUST NOT present it as a fact. A neutral "visits during this period" count is permitted only if labelled as a date-range count, and is **not** recommended for N3.
- `weekNumber` is a **free-text string** (`maxLength 50`), not an integer. "Period 3" and "Week 4 of 12" cannot be computed from it. "of 12" has no source.

### 6.3 Board-vs-data corrections (binding for N3)

The visual language of each board is frozen. These **content** items are not supported by real data and must be adapted without changing layout, tokens or hierarchy.

| # | Board content | Reality | N3 treatment |
|---|---|---|---|
| 1 | Student ledger column **"Evidence for this update"** (`3 files`, `No evidence`), "Each update carries its own evidence", **Add evidence** on a weekly update | Evidence belongs to Field Visits only | Remove the column and the description sentence; replace with **Review feedback** (the board's inline "Faculty advisor: add more detail…" row already exists for revisions). Evidence stays in the Field Visits section, one count per visit |
| 2 | Student Field Visit table **Duration** column | No duration field | Drop. Columns: Date, Time, Title, Evidence (count) |
| 3 | Student Field Visit **Location** differs per row | One community per project; location is only on evidence | Replace with **Title** (`field_visits.title`); show the community name once in the section caption |
| 4 | Faculty activity "**Added 2 files to the Week 4 draft**" | Drafts have no evidence | Reword to a real event type (see 6.4) |
| 5 | Admin/Faculty **Send reminder** | No endpoint; notifications are system events | Hide or render as a disabled/absent action. N3 may not add an endpoint |
| 6 | Admin period **Manage period / Edit dates / Review period / View report** and a period **state transition** | Periods are create-only; `OPEN/CLOSED/DRAFT` set at creation; no PATCH; no period report | Rows are read-only. The only supported action is **Create reporting period** (existing form) |
| 7 | "**Week 4 of 12**", cycle **Phase**, "**Next deadline**" | `of 12` and `Phase` have no source. A next deadline can be derived from the earliest open period `endDate` | Drop "of 12" and Phase; Next deadline and "Closes in N days" are allowed (derived from `endDate`, UTC) |
| 8 | Faculty/Admin exceptions **Evidence incomplete**, **No recent activity** | Not `AttentionCode`s. "Visit with 0 evidence" is derivable from `visits[].evidence.length`; "no recent activity" is derivable from `lastActivityAt` | Allowed only as **client-derived** exceptions, and only where the needed data is already loaded. Not part of the API's attention contract |
| 9 | **Overdue** | Not a code. `WEEKLY_UPDATE_MISSING` (`since`) is the real signal | Map `WEEKLY_UPDATE_MISSING` → "Overdue" label |
| 10 | Faculty nav **Reviews**, **Field visits**; Admin nav **Reporting periods, Reports, Activity** | No such routes | See §14 |
| 11 | Admin "**N of 12 teams submitted**" per period | Needs per-team weekly data across all teams. **Verified:** `GET /api/faculty/overview` allows `ADMIN` and `loadScopedTeams` returns every team for ADMIN, including per-team `weekly` counts, `attention[]`, `pendingReviews`, `lastActivityAt` | Use the overview for Admin Programme State, Exceptions and period counts. No API change |

### 6.4 Activity events that really exist

`MonitoringTeam.recentActivity` items are `{type, at, label}`. Real event types come from the 13 `NotificationType`s: project submitted/approved/rejected/started, weekly update submitted/reviewed/revision-requested/resubmitted, field visit recorded, evidence uploaded/deleted, community added/updated. Use these as the activity vocabulary on all three roles. There is **no** programme-wide activity endpoint; Admin "Activity" is not available without one.

---

## 7. Date/time findings

### 7.1 Verified contract

| Layer | Behaviour | Source |
|---|---|---|
| API input | `dateString = z.string().refine(Date.parse).transform(new Date)`: accepts any parseable string (ISO, `YYYY-MM-DD`) and produces a JS `Date`. `endDate >= startDate` enforced for cycles and periods. | `packages/validation/src/index.ts` |
| Future rule | `visitedAt` and `capturedAt` must not be in the future (5 min clock skew) | same, `pastDateString` |
| DB | `cycles.start/end`, `reporting_periods.start/end`, `field_visits.visited_at`, `evidence.captured_at`, `weekly_updates.submitted_at`, most `created_at/updated_at` are **`timestamp without time zone`**. `reports`, `report_artifacts`, `domain_events`, `notifications` use `withTimezone`. | `schema.ts`; `docs/field-visits-evidence.md` P2 note |
| API output | `Date` objects through Hono JSON → ISO-8601 UTC strings (`2026-03-09T00:00:00.000Z`). Hand-built DTOs use `.toISOString()` | `reporting.ts`, `recorder.ts`, route handlers |
| Web types | all `string` | `lib/api/types.ts` |
| Web sends (date-only) | `new Date('YYYY-MM-DD').toISOString()` → UTC-midnight instant | `admin/dashboard/page.tsx:72-73, 94-95` |
| Web sends (date-time) | `new Date(datetimeLocalValue).toISOString()` → local wall time converted to UTC | `visit-form.tsx:38`, `evidence-upload-form.tsx:62` |
| Web displays | `toLocaleDateString()` / `toLocaleString()` in the **browser zone**; relative `timeAgo`; reports use fixed UTC (`fmtUtc`) | faculty pages, visits pages, `evidence-list`, `report-panel` |
| Reports | Fixed, locale-independent, **UTC** (`YYYY-MM-DD`, `HH:MM UTC`) | `report-document.ts` |

### 7.2 Comparison with N2

| N2 statement | Verdict |
|---|---|
| Dates `YYYY-MM-DD` as UI value; date-times ISO via `toISOString()`; visit `≤ now` | **Confirmed** |
| §17.2 "Dates are calendar dates, no zone. Show nothing" | **Correct in intent, incomplete in fact.** The wire value is a UTC-midnight instant. Displaying it with the browser zone shifts the day for zones behind UTC (e.g. 9 Mar 00:00Z shows as 8 Mar in UTC−5). Fix: date-only display uses UTC date parts. No impact in IST, but the contract should not rely on that |
| §17.4 date-time shown in the browser zone with abbreviation | **Confirmed**, consistent with current behaviour; add the abbreviation |
| "Timezone policy" | **There is none beyond "store UTC".** Do not invent one (no institution time zone setting exists). The report UTC format stays |
| Locale `en-IN` display | **Not current behaviour** (`toLocale*()` uses the browser locale). Adopting `en-IN` is a visual decision allowed in N3, but is a change |

### 7.3 Rules for N3

1. Date pickers emit `YYYY-MM-DD`; the form layer converts exactly as today. Date-time pickers emit a local value converted with `toISOString()`.
2. One shared formatter module; date-only values formatted with `timeZone: 'UTC'`; date-times in the browser zone with an abbreviation caption.
3. "Closes in 22 days" and "Overdue" derive from `endDate` vs now; compute in UTC for date-only values.
4. Do not add a server timezone, a user timezone setting or a date library for formatting. `Intl.DateTimeFormat` is sufficient.
5. Known pre-existing risk, not N3 scope: DB `timestamp without time zone` relies on drizzle writing/reading UTC. Not runtime-verified here.

---

## 8. Shared component taxonomy

Columns: **Existing** = current implementation; **Action** = Keep / Redesign / Extract / New; **Scope** = Shared / Role-specific; **Dep** = dependency requirement.

### Foundations
| Item | Existing | Action | Scope | Dep |
|---|---|---|---|---|
| Colour tokens | `globals.css` HSL vars, `tailwind.config.ts` | Redesign (add surface/hover/selected/border-strong/focus/status subtle-text-icon-border-solid; fix warning) | Shared | none |
| Type scale | none | New | Shared | none |
| Spacing/radius/elevation | partial | New tokens | Shared | none |
| Motion tokens | toast keyframes only | New (120/180/280ms) | Shared | none |
| z-index scale | `z-40/50` ad hoc | New | Shared | none |

### Primitives
| Item | Existing | Action | Scope | Dep |
|---|---|---|---|---|
| Button | `ui/button.tsx` (`ring-1`, h-8/9/10, no loading) | Redesign (loading, 44px touch, focus) | Shared | none |
| IconButton | `Button size="icon"` | Extract | Shared | none |
| Input / Textarea | `ui/input.tsx`, `textarea.tsx` (`bg-transparent`) | Redesign (invalid, helper, default bg) | Shared | none |
| Label / Field | `ui/label.tsx` | Redesign (+ FormField, required marker) | Shared | none |
| Select | native `<select>` ×6 | New | Shared | Radix Select (D12) or native |
| Checkbox / Radio / Switch | none | New (Radio first) | Shared | Radix (D12) or native |
| Separator, Tooltip | none; `title=` once | New | Shared | Radix Tooltip (D12) |

### Feedback
| Item | Existing | Action | Scope | Dep |
|---|---|---|---|---|
| Badge / StatusBadge | `ui/badge.tsx`, `status-badge.tsx` (string switch) | Replace with status registry | Shared | none |
| Alert, InlineError, FieldError | six ad hoc patterns | New | Shared | none |
| Toast | `toast-viewport.tsx` (notification-only) | Extract to generic primitive; keep logic | Shared | none |
| EmptyState | `ui/empty-state.tsx` (64px tile) | Redesign (calm, one action) | Shared | none |
| Skeleton, LoadingState, ErrorState | `ui/states.tsx` (spinner, `min-h-[400px]`) | Redesign + New skeleton | Shared | none |

### Overlays
| Item | Existing | Action | Scope | Dep |
|---|---|---|---|---|
| Dialog / ConfirmDialog | none; inline two-step delete | New | Shared | Radix Dialog |
| Drawer (mobile nav) | none; dead `Menu` button | New | Shared | Radix Dialog (as drawer) |
| Popover | hand-rolled `notification-center` | Replace | Shared | Radix Popover |
| Sheet (mobile dialog/select/date) | none | New | Shared | Radix Dialog |

### Data / Navigation
| Item | Existing | Action | Scope | Dep |
|---|---|---|---|---|
| Table | one `<table>` (team grid); stacked divs elsewhere | New (semantic + responsive list mode) | Shared | none |
| Tabs | none | New (faculty team page) | Shared | Radix Tabs |
| Breadcrumbs | none; 7 copied "Back" buttons | New | Shared | none |
| Pagination | none | Deferred (D10) | Shared | none |
| Progress | none | New (thin, text-labelled) | Shared | none |
| Timeline | none | New (project lifecycle, activity day groups) | Shared | none |
| AppShell, Sidebar, TopBar, NavLink, PageHeader | `header.tsx` (top nav, per-link class strings), `page-header.tsx` | Redesign | Shared; nav items Role-specific | none |

### Scheduling
| Item | Existing | Action | Scope | Dep |
|---|---|---|---|---|
| DatePicker, DateRangePicker, DateTimePicker, TimePicker, Calendar | native `date` ×4, `datetime-local` ×2 | New | Shared | `react-day-picker` (D12) |

### Upload
| Item | Existing | Action | Scope | Dep |
|---|---|---|---|---|
| FileUpload | native `type="file"` (`evidence-upload-form`) with client pre-check of size/type | Redesign (drop zone, hints from `lib/api/limits.ts`) | Shared | none |

---

## 9. Domain component taxonomy

Decision rule: a domain component is **shared** if two roles render the same record in the same shape; **role-specific composition** if the roles differ in actions or columns. Shared components take data and render; roles compose them with their own actions.

| Component | Existing | Action | Decision |
|---|---|---|---|
| StudentCard | none | New (member row: name, roll number, programme, leader) | Shared |
| TeamCard / TeamRow | inline per page | New | Shared row; Faculty/Admin add columns |
| ProjectCard | inline | New | Shared |
| ReportingPeriod (row + status) | inline | New | Shared; Admin adds create form |
| WeeklyUpdate (row + status) | inline | New | Shared |
| FieldVisit (row/card) | `field-work/*`, visits pages | Extract | Shared; **independent of period/update** |
| Evidence (item) | `evidence-list.tsx` | Keep logic, restyle | Shared |
| Review (form + summary) | inline in `faculty/teams/[id]` | New | Faculty writes; Student/Admin read |
| Notification | `notification-center` | Keep logic, restyle | Shared |

### N2.5 components

| Role | Component | Decision | Rationale |
|---|---|---|---|
| Student | **Next Step block** | Role-specific composition over a shared `LeadBlock` | The three roles share the pattern (title, sentence, primary + secondary action); content is role logic |
| Student | **Project Lifecycle** | **Shared** `Timeline` variant | Faculty team page and Admin team detail show the same `Proposed→Approved→In progress→Completed` states; data exists (`project.history`) |
| Student | **Weekly Update Ledger** | Shared `WeeklyUpdateTable`; Student adds "Revise" action | **Without** the evidence column (§6.3-1) |
| Student | **Field Visit section** | Shared `FieldVisitTable` | Faculty has the same table with a Team column |
| Faculty | **Needs Attention** | Shared `ExceptionList` | Admin Exceptions is the same pattern |
| Faculty | **Review Queue** | Role-specific | Only Faculty acts; reads `pendingReviews` and unreviewed `attention` |
| Faculty | **Team Exception Group** | Shared with Admin (`ExceptionGroup`) | Same grouping: exceptions first, then "N on track" |
| Faculty | **Faculty Activity** | Shared `ActivityFeed` | Same day-grouped feed on Admin |
| Faculty | **Faculty Field Visit table** | Shared `FieldVisitTable` (+ Team column) | One component, two column sets |
| Admin | **Programme State** | Role-specific | Needs cross-team aggregation; keep as composition of `StatRow` |
| Admin | **Programme Exceptions** | Shared `ExceptionList` | Same as Faculty |
| Admin | **Reporting Period / grouping** | Shared `ReportingPeriodTable` | Student sees the open period; Admin sees all grouped Open/Upcoming/Completed |
| Admin | **Administrative Activity** | Role-specific data, shared `ActivityFeed` | No data source today (§6.4) |

Net: **4 shared patterns** (`ExceptionList`/`ExceptionGroup`, `ActivityFeed`, `FieldVisitTable`, `WeeklyUpdateTable`) cover most N2.5 blocks. Only Next Step, Review Queue and Programme State remain role-specific.

---

## 10. Responsive contract

| Element | Contract | Evidence |
|---|---|---|
| Breakpoints | `sm` 640, `md` 768, `lg` 1024, `xl` 1280. Shell switches at **`lg`** | Boards 1280 / 390; N2 §13 |
| Sidebar | Expanded, ≥ `lg`, fixed. Not collapsible (D4) | Desktop boards |
| Drawer | < `lg`: top bar with menu `IconButton` (44×44) opening a left drawer holding the same `Main` items + account; focus trapped, Esc closes, focus returns | Drawer boards ×6 |
| Page header | Title + sentence stack; actions wrap below on mobile | Mobile boards |
| Table → list | Below `md` each row becomes a stacked item with the primary cell as the title and remaining cells as labelled lines. The table keeps `role` semantics on desktop only | Mobile boards (Faculty/Admin 2480/3040px) |
| Sticky actions | Primary form action sticks to the bottom on mobile only for long forms (weekly update, visit) | N2 §13 |
| Dialog → sheet | Dialog on ≥ `md`; bottom sheet below | N2 §16 |
| Select / DatePicker | Popover on ≥ `lg`; bottom sheet on touch with 44px rows | N2 §14, §17 |
| Upload | Drop zone ≥ `md`; plain button + file name below | N2 §18 |
| Touch targets | ≥ 44px below `lg`; ≥ 24px minimum anywhere | N1 §15 |
| Overflow | No horizontal page scroll; tables scroll inside their container only as a last resort | N2 §31 |

---

## 11. Accessibility contract

1. Landmarks: `header`, `nav aria-label="Main"`, `main`, a skip link as the first focusable element. One `<h1>` per page (the page title); the brand is not a heading (N1 F-06).
2. Every control has a programmatic label (`htmlFor`/`id` or `aria-label`). Required fixes exist in `admin/teams/[id]`, `admin/teams/create`, `admin/dashboard` (N1 A-01).
3. Field errors: `aria-invalid`, `aria-describedby`, error summary on submit, focus moved to the first invalid field. Server errors naming a field attach to it.
4. Status never relies on colour: label text + icon (`aria-hidden`) + tone. Warning text uses the `warning` *text* token, never `warning-foreground` on a light surface (N1 F-10).
5. Contrast: text ≥ 4.5:1, large text and UI boundaries ≥ 3:1, in light and dark. Verify rendered, not only computed.
6. Focus: visible 2px ring with offset on every control, not clipped, not hidden under the sticky bar.
7. Tables: `<table>` with `<caption>`/`aria-label`, `<th scope>`; clickable rows are real links, never `div onClick` (N1 F-28).
8. Overlays: focus moves in, is trapped, Esc closes, focus returns to the trigger; `role="dialog"` + accessible name.
9. Live regions: loading `role="status"`, errors `role="alert"`, toasts `aria-live="polite"`.
10. Dates: pickers are typeable; calendar is `role="grid"`; selection announced.
11. `prefers-reduced-motion` honoured (N1 A-13). `html lang="en"` stays.
12. Gate for N3: Playwright + axe pass, plus a manual keyboard pass per role.

---

## 12. Motion contract

- Tokens: **120ms** (state change), **180ms** (overlay enter/exit, toast), **280ms** (drawer/sheet). One ease-out curve. No other durations.
- Allowed: overlay/dialog/drawer/popover enter-exit, toast in/out and its progress bar, button/row colour transitions, skeleton shimmer (static under reduced motion).
- Prohibited: page transitions, card hover lifts, parallax, decorative icon motion, pulsing text. The dead `animate-in fade-in duration-500` wrappers on 11 pages are removed (N1 §17).
- Implementation: **CSS only**. Framer Motion is not installed and is **not** adopted. Reduced motion: `@media (prefers-reduced-motion: reduce)` collapses all to opacity-only, ≤ 1ms for transforms.
- Boards contain no motion; this contract comes from N2 §12 and is not contradicted by them.

---

## 13. Dependency decisions

Nothing is installed in N2.6. Current: `clsx`, `tailwind-merge`, `lucide-react`, `next-themes`, `@service-learning/validation`.

| Need | Options | Recommendation | Justification |
|---|---|---|---|
| Dialog, Drawer, Popover, Tooltip, Tabs, Select | Radix / existing / native / custom | **Radix, per package** (`@radix-ui/react-dialog`, `-popover`, `-tooltip`, `-tabs`, `-select`) | `components.json` already declares shadcn "new-york", which assumes Radix. Hand-written focus trapping is the main accessibility risk (N1 F-22). No Radix package is installed today |
| Checkbox, Radio, Switch | Radix / native | **Native inputs, styled** until a real need | Zero usages; native is fully accessible |
| Calendar / DatePicker | `react-day-picker` / custom | **`react-day-picker`**, styled to tokens | Keyboard grid, ranges and locale are error-prone to hand-build. It has no date-library peer requirement beyond its own dependency; confirm bundle size before install |
| Date formatting | date-fns / dayjs / `Intl` | **`Intl.DateTimeFormat`** | The contract is simple (§7); no library |
| Motion | Framer Motion / CSS | **CSS (reject Framer Motion)** | §12 |
| Forms | react-hook-form / existing | **Reject**; keep controlled state + `@service-learning/validation` zod schemas | Forms are few and simple |
| Toast | sonner etc. / existing store | **Reject**; reuse `lib/notifications` store and `toast-viewport` | Logic already exists and works |
| Docs | Storybook / markdown | **Reject Storybook** | D11 |
| Icons | lucide-react | Keep | Already used consistently |

**Status (N2.9): D12 is RESOLVED / APPROVED.** The N2.6 text "open / recommendation / blocked" is kept as history. Approved: `@radix-ui/react-dialog`, `-popover`, `-tooltip`, `-tabs`, `-select`, `-dropdown-menu`, and `react-day-picker`. Rejected: Framer Motion, react-hook-form, toast library, Storybook, date-fns, dayjs, Luxon. Packages are installed only in the N3 stage that needs them.

---

## 14. Implementation boundaries

### N2.6 (this milestone), docs only

Allowed and done: this document and targeted status edits to `docs/design-system-specification.md` (§32 decision table; headline status; §17 timezone note; a "Honest limits" addendum). Forbidden and not done: application source, React components, Tailwind, `package.json`, configuration, routes, API, DB, business logic, dependency installs, commits.

### N3 (implementation)

N3 may: build tokens, primitives, feedback, overlays, shell, tables and scheduling components; migrate pages role by role; add shared formatters; add tests. N3 may **not**: add API routes, change DB schema, add reporting-period transitions, add reminder sending, or redesign the frozen boards.

**Navigation mapping (existing destinations only)**

| Role | Board nav item | N3 destination |
|---|---|---|
| Student | Dashboard | `/student/dashboard` |
| Student | Weekly progress | `/student/progress` |
| Student | Field visits | `/student/visits` |
| Faculty | Dashboard | `/faculty/dashboard` |
| Faculty | Reviews (n pending) | **No route.** Pending reviews live in the dashboard attention list and `faculty/teams/[id]`. Render as dashboard anchor, or omit the item |
| Faculty | Teams | `/faculty/dashboard` team list (no separate route) |
| Faculty | Field visits | **No route.** Visits are on `faculty/teams/[id]`. Omit item, or link to dashboard section |
| Admin | Dashboard | `/admin/dashboard` |
| Admin | Reporting periods / Teams | Sections on `/admin/dashboard`; `/admin/teams/create`, `/admin/teams/[id]` for edit |
| Admin | Reports | **No admin report page.** Report panel exists on the team detail pages |
| Admin | Activity | **No route/API.** Omit |
| Admin | *(missing from board)* Accounts | `/admin/users` exists and must be reachable |

Final nav lists are decided in the first N3 shell task; the rule is "no nav item without a destination".

---

## 15. N3 prerequisites

1. **Apply the §6.3 corrections** to the Student, Faculty and Admin page content specs before building (evidence column, duration, location, reminder, period actions, `of 12`, phase). 0.5 day.
2. **Admin programme data: resolved.** `loadScopedTeams` returns all teams for ADMIN (`apps/api/src/queries/faculty-overview.ts`), so Admin Programme State can use `GET /api/faculty/overview`. Still missing: period close/edit, reminders, programme activity feed. No API change in N3.
3. **Decide D12** (Radix + `react-day-picker`): *RESOLVED / APPROVED in N2.9.* No longer blocking.
4. **Scheduling exploration** (D3): *satisfied in N2.7, exploration complete and accepted.* Originally: one short Claude Design pass for DatePicker, DateRangePicker, DateTimePicker (light + dark, desktop + sheet). Needed before the picker phase only.
5. **Rendered baseline** (N1 §23 step 0): *COMPLETE in N2.8 (`docs/current-ui-baseline.md`; 11 real page routes, not 15).* Originally: screenshots and an axe run of the 15 current pages in light/dark at 1440/1024/768/390, to resolve the *verify* items. 0.5 day.
6. Not blocking but recorded: D1 brand (institution), D5/D6/D7/D8 defaults in §5.

Suggested N3 order follows N1 §23 (foundations → primitives → feedback → overlays → shell → scheduling → data/patterns → pages: login, student, faculty, admin) with the Admin page last and the data corrections applied first.

---

## 16. Explicit unresolved questions

1. **Brand (D1):** official CHRIST colour(s), logo, wordmark.
2. **Dependencies (D12):** *RESOLVED / APPROVED in N2.9.* Originally: approve Radix packages and `react-day-picker`, individually.
3. **Week/time conventions (D3):** *RESOLVED in N2.7: Monday-first, 24-hour, outside days visible, muted, selectable.* Originally asked: Monday-first? 12- or 24-hour display? Outside-month days shown?
4. **Admin data:** the overview aggregate exists for ADMIN. Is there a plan for period close/edit, reminders, a programme activity feed? None exist; the boards assume them.
5. **Faculty/Admin nav:** keep non-routed items out entirely, or schedule routes for a later milestone?
6. **Visit ↔ week:** is a visit-to-week association wanted as a product rule? If yes it is a data-model change outside design, and the Student ledger evidence column could return as a stored relationship.
7. **Locale (`en-IN`):** adopt for display (a change from browser-locale formatting)?
8. **Date-only semantics:** the DB stores `timestamp without time zone` from a UTC-midnight instant. If periods should be true calendar dates, that is a schema decision, not a design one.
9. **Unverified here:** rendered contrast of dark-mode semantic fills; drizzle's runtime UTC mapping for `timestamp` columns; the board mobile layouts beyond their source structure.
