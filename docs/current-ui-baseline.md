# Current UI Rendered Baseline (N2.8)

Baseline only. No application code, CSS, config, dependency, route, API, schema or seed file was changed. No defect below was fixed. This is the "before" record for N3.

Every finding carries one tag:

| Tag | Meaning |
| --- | --- |
| OBSERVED | Seen or measured in the rendered app |
| CODE-VERIFIED | Read in source only, not rendered |
| SPECIFICATION | Required by the N2 design system, not implemented |
| NOT TESTED | Not exercised. Never read as a pass. |

## 1. Purpose

Record what the current application renders, before N3 starts, so N3 can be compared against it and so the N1 audit claims are checked against rendering rather than trusted.

The N2 specification (`docs/design-system-specification.md`, with D3 resolved and D12 approved for N3) is the target. This file does not redesign anything.

## 2. Environment

| Item | Value |
| --- | --- |
| Baseline commit | `ffbbf44` (`main`). Working tree: untracked docs only (`current-ui-baseline.md`, `design-freeze-review.md`, `design-system-specification.md`, `frontend-design-audit.md`). |
| Capture date | 2026-10-09. Pass 1 (screenshots, axe): 17:57Z to 18:00Z. Pass 2 (probes, tokens, contrast nodes): same day. |
| OS | Windows 11 Home (10.0.26300) |
| Browser | Chromium 153.0.8010.12 via Playwright 1.63.0, headless. Only Chromium. Firefox and WebKit: NOT TESTED. |
| Runtime | Node 22.20.0 (capture scripts), Bun 1.3.1 (API and web dev servers) |
| Frontend | Next.js 14.2.35 (`next dev`), React 18.3.1, Tailwind 3.4.17, `next-themes` (`attribute="class"`, `defaultTheme="system"`, `enableSystem`) |
| Viewports | 1440x900, 1024x900, 768x844, 390x844 |
| Theme state | Dashboards: light and dark forced through `localStorage.theme` plus `colorScheme` emulation. Everything else: `system`, which Playwright resolves to light. Resolved theme is in each filename. |
| Seed accounts | Existing fixtures: `admin@e2e.test`, `faculty1@e2e.test`, `student-a@e2e.test` (password is the test-only constant in `apps/web/e2e/support`). Logged in through the real `/login` form. No injected auth. |
| HTTPS setup | Browser, `https://app.service-learning.test` (Caddy `tls internal`), Next.js :3000; `https://api.service-learning.test`, Hono API :3001; PostgreSQL :5432. Cookies are `Secure`. `ignoreHTTPSErrors: true` because the Caddy CA is not in the trust store. |
| Database | `service_learning_test`, deterministic fixtures from `apps/api/tests/support` |
| axe | axe-core 4.13.0, already in `node_modules/.bun` as a transitive dependency. Injected into live pages. Nothing installed. It ran. |
| Repo effect | `git status` shows no tracked change from running the stack. |

### Seed data disclosure

- Pass 1 inserted one community ("Community A"), one field visit ("Visit of Team A") and one evidence row into the `_test` DB by SQL, only to render `/student/visits/[id]` and the evidence list. These mirror what the e2e specs seed themselves. The N2.8 brief says not to add seed data for screenshots, so this is disclosed: the 78 pass-1 screenshots of the visit pages, and the pass-1 `student-dashboard` field-visit cards, were taken with those rows present.
- Pass 2 re-ran `test:db:prepare`, which reset the DB to the pure fixtures. All pass-2 measurements used that state. Row counts then: users 7, teams 2, projects 2, weekly_updates 2, reporting_periods 1, communities 0, field_visits 0, evidence 0, notifications 0, reports 0.
- Consequence: any state that needs a visit, evidence, notification or report is "Not observable with current seed data" in pass 2. Pass-1 screenshots are kept as evidence for the visit detail page, with this caveat.

## 3. Route Inventory

Routes enumerated from `apps/web/src/app`. No route was invented. `/` is a redirect entry point, not a page.

| Role | Route | Rendered | Light | Dark | Mobile | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Anonymous | `/login` | yes | yes | NOT TESTED | 390 yes | Validation and bad-credentials states at 4 widths. Dark: NOT TESTED. |
| Student | `/student/dashboard` | yes | yes | yes | 390 yes | Overflows at 768 (802px). |
| Student | `/student/progress` | yes | yes | yes (1440, 390) | 390 yes | Seed week is `SUBMITTED`, so the form shows "Update Locked". Overflows at 768. |
| Student | `/student/visits` | yes | yes | yes (1440, 390) | 390 yes | Empty state observed (no community, no visits). Overflows at 768. |
| Student | `/student/visits/[id]` | yes (pass 1) | yes | yes (1440, 390) | 390 yes | Needs a visit. The pass-1 visit was SQL-added (see disclosure). Not rendered in pass 2. |
| Faculty | `/faculty/dashboard` | yes | yes | yes | 390 yes | |
| Faculty | `/faculty/teams/[id]` | yes | yes | yes (1440, 390) | 390 yes | "No Field Visits" state. |
| Admin | `/admin/dashboard` | yes | yes | yes | 390 yes | |
| Admin | `/admin/users` | yes | yes | yes (1440, 390) | 390 yes | |
| Admin | `/admin/teams/create` | yes | yes | yes (1440, 390) | 390 yes | |
| Admin | `/admin/teams/[id]` | yes | yes | yes (1440, 390) | 390 yes | |
| Any | `/` | NOT TESTED | | | | Redirect only. |

Theme verification summary: the four required routes (Login, Student, Faculty, Admin dashboards) are verified in light. Dark is verified for the three dashboards at all four widths. Login dark is NOT TESTED (the login page was captured in light only). Secondary pages: dark at 1440 and 390 only (`screenshots2`); 1024 and 768 dark NOT TESTED.

## 4. Global Shell

Source: `components/layout/header.tsx`, `theme-toggle.tsx`, `notifications/notification-center.tsx`, `app/layout.tsx`.

| Part | Finding | Tag |
| --- | --- | --- |
| Header | One sticky bar, 65px tall at every width, `bg-background/95` with `backdrop-blur`, bottom border and shadow. Hidden on `/login`. | OBSERVED |
| Page container | `max-w-7xl` in the header. Page bodies use their own containers. | CODE-VERIFIED |
| Navigation | Inline `nav`, `hidden md:flex`. Student 3 links (Dashboard, Progress, Field Visits). Faculty 1 link ("My Teams"). Admin 1 link ("Admin"). | OBSERVED |
| Sidebar or drawer | None exists. | OBSERVED |
| Mobile navigation | At 390 the `nav` is `display: none`. The only extra control is a hamburger `button.md:hidden`. Clicking it changed nothing: no DOM change, no `nav`, no `dialog` or `menu`, link count unchanged, in all three roles. The button has no accessible name, no `aria-expanded`, no handler. Source comment: "Mobile menu fallback for later". Result: a student on a phone has no way to reach Progress or Field Visits from the header. | OBSERVED |
| 768 | The hamburger is hidden (`md:hidden` applies at 768) and the nav is shown. Faculty and admin fit (right edge 744px). Student does not fit: header content ends at 802px in a 768px viewport and the page scrolls horizontally. | OBSERVED |
| Breadcrumbs | None. Secondary pages use a hand-built "Back to Dashboard" button. | OBSERVED |
| Active nav state | Visual only (`bg-secondary`). No `aria-current` anywhere on any page (0 of 9 routes). Active logic differs per link (`startsWith` vs `===`). | OBSERVED / CODE-VERIFIED |
| Notification UI | Bell (36x36), `aria-label="Notifications"`, `aria-haspopup="dialog"`, `aria-expanded` toggles. Panel: `role="dialog"`, labelled "Notifications", no `aria-modal`. Escape closes it. On open, focus stays on the bell (not moved into the panel). Empty state text: "You're all caught up. No notifications yet." Populated list, unread badge, toasts: Not observable with current seed data. | OBSERVED |
| Notification panel at 390 | Panel is 367px wide at x = -158 to 209. The left 158px is off-screen. Title and most of the empty text are clipped. | OBSERVED |
| User menu | No menu. Identity block (email, role) is `hidden sm:flex`, so it disappears below 640px. A decorative avatar icon and a Logout icon button are always shown. | OBSERVED |
| Logout | 32x32 icon button. `title="Logout"` plus `sr-only` text. | OBSERVED |
| Theme toggle | Sun/Moon icon button, 44x32, `sr-only` "Toggle theme", no `aria-pressed`. It is styled `text-primary-foreground` on a ghost button. Light theme: colour `rgb(248,250,252)` on a `rgb(248,250,252)` header, ratio 1.0 (invisible in the 390 screenshot). Dark theme: `rgb(15,23,42)` on `rgb(2,8,23)`, ratio about 1.1. Toggle works: switches class and persists in `localStorage` after reload. First click from a `system` theme sets an explicit value. | OBSERVED |
| Logo and title | Logo link plus `<h1>CHRIST University</h1>` in the header on every page. Combined with the page `<h1>`, every authenticated page has two `h1` elements. | OBSERVED |
| Landmarks | `header`, `nav` (once a user is loaded), `main`. Forms appear as `form`. No `footer`, no skip link. Tab order starts at the logo link. | OBSERVED |
| Responsive behaviour | See sections 9 and 12. | OBSERVED |

## 5. Login

Route `/login`. Evidence: `login*__{1440,1024,768,390}__light.png`.

- Renders at all four widths with no horizontal overflow. OBSERVED.
- Layout: centred card over a `fixed inset-0` full-screen overlay. CODE-VERIFIED.
- Fields are labelled ("University Email", "Password") and Playwright found them by label. OBSERVED.
- Empty submit and bad credentials both render. axe is clean on the default and the empty-submit states (10 clean scans). OBSERVED.
- Bad-credentials state has an axe `color-contrast` violation in pass 1. OBSERVED.
- Dark mode: NOT TESTED.
- Server error beyond bad credentials (5xx, network): NOT TESTED on this page.

## 6. Student

Evidence prefix: `student-*`.

Dashboard (`/student/dashboard`): "Student Dashboard", My Team, Project Status, Current Week, Project Workspace card, Field Visits, Weekly Action. Overflows horizontally at 768 (document 802px). The week label reads "Week Week 1" (duplicated word, from seed data plus label concatenation; the same string appears on progress and faculty pages). Both are OBSERVED. The status badges use success and info text at 2.8 to 3.3:1 in light (OBSERVED) and about 4.3:1 in dark.

Progress (`/student/progress`): the form is locked ("Update Locked") because the seed update is `SUBMITTED`. The editable form state, and its validation, are Not observable with current seed data. The pass-1 "validation" screenshots for this page show the locked page, not a validation state.

Visits (`/student/visits`): community form, "Record a visit" form, "No visits yet" empty state. Labels are associated (`htmlFor`). Required fields use native `required` with no `aria-invalid` or `aria-describedby`. 3 fields, 0 unlabelled. OBSERVED.

Visit detail (`/student/visits/[id]`): rendered in pass 1 only, with the SQL-added visit and evidence row. Evidence upload and the evidence-list controls were NOT exercised (no upload performed). The `type="file"` native control is CODE-VERIFIED.

## 7. Faculty

Evidence prefix: `faculty-*`.

Dashboard (`/faculty/dashboard`): "Faculty report" card with a Generate report button, "Needs attention" panel, "Your Teams" card. The "2 items need attention" pill is 1.04:1 in light (`#fef3c8` on `#fdecce`) and 1.44:1 in dark (`#312002` on `#3e3e32`). OBSERVED. Single nav link "My Teams".

Team detail (`/faculty/teams/[id]`): "Team report" panel, Project Details, Team, Recent Activity, "Field Visits & Evidence" ("No Field Visits" state), Weekly Progress with Review and Start Project buttons. Heading order skips (h1, h3, h2). OBSERVED.

Report panel: panel and Generate report button render. Generating a report was NOT performed (it writes a stored artifact). The report states beyond "Ready": NOT TESTED.

## 8. Admin

Evidence prefix: `admin-*`.

Dashboard (`/admin/dashboard`): stats (Cycles 1, Total Teams 2, Students 3, Faculty 2), Management Actions with three forms (Create New Cycle, Open Reporting Period, Team Roster Management), Recent Teams. 9 fields, 5 unlabelled (Label has no `htmlFor`, Input has no `id`). Native controls: 1 `select`, 4 `type="date"`. 2 team rows are clickable `div`s with no role and no `tabindex` (not keyboard reachable). Submitting any of the three forms was NOT performed.

Users (`/admin/users`): rows with status badges ("Active" at 3.26:1 light, 4.34:1 dark), Deactivate buttons. 6 `color-contrast` nodes. The Deactivate and reactivate action was NOT exercised (it changes data).

Mass create (`/admin/teams/create`): paste area plus a 14-column, 11-row table whose cells are all inputs. 130 inputs, 130 unlabelled, header cells have no `scope`, no caption. The table scrolls inside its container. At 390 the document does not overflow. Empty-submit validation is shown by a `role="alert"` paragraph (CODE-VERIFIED) and was captured in pass 1.

Team edit (`/admin/teams/[id]`): "Team Details" and "Student Roster" form. 15 fields, 9 unlabelled, 2 `select` with no name. Dark axe: `label` 1, `select-name` 2.

## 9. Responsive Findings

| Width | Finding | Tag |
| --- | --- | --- |
| 1440 | No overflow on any route. Header nav inline. | OBSERVED |
| 1024 | No overflow on any route. | OBSERVED |
| 768 | Student routes overflow by 34px (802 in 768): dashboard, progress, visits (and visit detail in pass 1). Cause is the header: logo block, three nav links, theme, bell, identity block do not fit. Faculty and admin fit. Hamburger is hidden here. | OBSERVED |
| 390 | No document-level overflow on the 9 routes probed. Nav is hidden and the hamburger is a dead control. Identity block is hidden. Header holds logo, theme (invisible in light), bell, avatar, logout and a dead hamburger. Notification panel is clipped 158px off the left edge. | OBSERVED |
| 390, touch targets | Every probed route has interactive elements below 44px: for example logo 36x36, theme 44x32, bell 36x36, logout 32x32. None is below 24px. Counts below 44px: student dashboard 7 of 7, faculty dashboard 9 of 9, admin dashboard 18 of 18, mass create 138 of 138. | OBSERVED |
| Tables | Mass create is the only `table`. It scrolls inside its container; no horizontal page overflow. | OBSERVED |
| Date pairs, sticky actions, footer | No footer or sticky bottom action exists. Date pair layout at 390 (`grid-cols-2` at all widths): seen in the admin dashboard screenshot. | OBSERVED / CODE-VERIFIED |

## 10. Theme Findings

Token contrast, computed from the live `:root` and `.dark` values (OBSERVED tokens, ratios calculated):

| Pair | Light | Dark |
| --- | --- | --- |
| `muted-foreground` on `background` | 4.55 | 7.80 |
| `muted-foreground` on `card` | 4.76 | 6.96 |
| `warning-foreground` on `background` | 1.06 | 1.27 |
| `warning-foreground` on `warning-muted` | 1.00 | 1.28 |
| `warning-muted-foreground` on `warning-muted` | 3.77 | 10.14 |
| `destructive` on `card` | 3.76 | 3.56 |
| `info` on `card` | 3.64 | 4.90 |
| `success` on `card` | 3.33 | 7.68 |
| `primary-foreground` on `background` (theme toggle) | 1.00 | 1.12 |
| `border` on `card` | 1.23 | 1.22 |
| `card` on `background` (surface step) | 1.05 | 1.12 |

Rendered failures from axe (fg on bg, 1440, per page):

| Theme | Element | Ratio | Needs |
| --- | --- | --- | --- |
| Light | "2 items need attention" pill (faculty) | 1.04 | 4.5 |
| Light | "Approved" status badge | 2.77 to 2.99 | 4.5 |
| Light | "Submitted" and "Active" badges (info) | 3.20 to 3.26 | 4.5 |
| Light | "Update Locked" success text | 2.99 | 4.5 |
| Light | Team name caption (muted, student dashboard) | 4.39 | 4.5 |
| Dark | "2 items need attention" pill | 1.44 | 4.5 |
| Dark | "Submitted" and "Active" badges (info) | 4.19 to 4.34 | 4.5 |

Notes:

- Light and dark both change colour correctly with the class; the page background, card and text tokens resolve as designed. OBSERVED.
- Dark mode is not a uniform pass: the warning pill fails worse in dark, info badges sit just under 4.5, and the theme toggle icon is nearly invisible. OBSERVED.
- Surface hierarchy is faint: card vs background is 1.05:1 (light) and 1.12:1 (dark); borders are about 1.2:1 against both. OBSERVED (computed).
- `success` and `info` as small text on tinted backgrounds fail in light. The Badge text colour tokens are not the `-muted-foreground` pair used in the badge background. CODE-VERIFIED.
- Dark mode is verified for all dashboards and for the secondary pages at 1440 and 390 (axe: contrast 6 on `/admin/users`, 2 on `/student/progress`, 1 on faculty team detail; none on `/student/visits`). Not every state was captured in dark (login, validation, loading, notification: NOT TESTED).

## 11. Accessibility Findings

### Confirmed issues (OBSERVED)

| Area | Finding |
| --- | --- |
| Button name | The mobile menu button has no accessible name. Fails axe `button-name` on every authenticated route at 390. |
| Labels | 130 unlabelled inputs on mass create, 5 on admin dashboard, 9 on admin team edit. 2 `select`s with no name on admin team edit. |
| Heading order | Two `h1` per page (header title plus page title). Skipped levels on student visits, faculty dashboard and team detail, admin dashboard (h1 to h4) and team detail. |
| Contrast | Section 10. |
| Names | The theme toggle and logout names are `sr-only` text. The bell has a name and count in its label. These pass. |
| Keyboard | Tab order reaches nav, theme toggle, bell, logout and page actions in DOM order on dashboards. The hamburger is reachable at 390 but does nothing. The first stop is the logo link. There is no skip link. |
| Focus indicator | Computed styles show a focus indicator on every stop I tabbed through: browser-default `auto` outlines on links and logout, and a 2px outline plus ring on buttons and inputs. Contrast and visibility of the indicator against each background: NOT TESTED. |
| Clickable divs | Two admin dashboard team rows are mouse-only `div`s. Not focusable. |
| Overlays | Notification dialog: not modal, focus is not moved in, Escape closes. No focus trap. |
| Table | Mass create `table` has 14 `th`, no `scope`, no caption. |
| Form errors | 0 `aria-invalid` and 0 `aria-describedby` on any field in any probed state. |
| Status/alert semantics | `role="alert"` or `role="status"` or `aria-live` exists on every page (1 to 2). Loading and error state components have neither (CODE-VERIFIED). |
| Reduced motion | No `prefers-reduced-motion` or `motion-reduce` in `apps/web/src` (CODE-VERIFIED). At load with reduced motion on, the dashboard ran 0 animations (OBSERVED, but only one page and state). |
| Decorative icons | `aria-hidden` is not set on the decorative icons (CODE-VERIFIED; the per-page counts from the probe were not recorded). |

### Verified passes (OBSERVED)

- `html lang="en"`. Login labels. Field-work forms (`/student/visits`: 3 of 3 labelled). Bell accessible name. Logout has a name. Progress form fields labelled.
- axe is clean on `/login` default and empty-validation states, and on `/admin/teams/[id]` light contrast.

### Unable to verify / NOT TESTED

Screen reader announcements, 200 to 400 percent zoom and reflow, forced-colors mode, focus visibility contrast per control, focus return after closing the notification dialog, keyboard use of the admin team editor, browser-native validation bubbles (they are drawn by the browser and are not in the DOM). Any non-Chromium browser.

### axe result

axe ran. Pass-1 totals across 78 scans: 139 violation instances (42 critical, 58 serious, 39 moderate, 0 minor), 0 scan errors. By rule: `color-contrast` (serious) 58 scans, `heading-order` (moderate) 38, `button-name` (critical) 18, `label` (critical) 18, `select-name` (critical) 6, `page-has-heading-one` (moderate) 1. 7 scans have `color-contrast` marked incomplete (axe could not decide). Detail: `axe.json`. Pass-2 contrast nodes with fg, bg and ratio: `pass2/contrast-nodes.json`.

## 12. Existing Interaction and State Inventory

| Item | Status | Tag |
| --- | --- | --- |
| Nav active state | Visual only, no `aria-current` | OBSERVED |
| Mobile nav | Dead hamburger (section 4) | OBSERVED |
| Theme toggle | Works, persists, nearly invisible | OBSERVED |
| Notification center | Opens and closes (bell, Escape). Empty state shown. Clipped at 390. Populated list, unread badge, toast: not observable. | OBSERVED / Not observable with current seed data |
| Form validation | Native `required` on field-work and cycle forms, plus a `role="alert"` paragraph for submit errors on mass create (CODE-VERIFIED). Login validation (empty) rendered. Student progress validation: Not observable with current seed data (update locked). Admin dashboard form validation: NOT TESTED. | mixed |
| Server error | Login bad credentials rendered. In-page API failure: aborting GET requests during the session check sends the user to `/login` with no error shown. | OBSERVED |
| Loading | "Checking your session..." text shown while GETs are delayed 6s | OBSERVED |
| Empty | `/student/visits` ("No visits yet"), faculty "No Field Visits", empty notification panel | OBSERVED |
| Success | Not observed: no mutation was performed | NOT TESTED |
| Table state | Mass create only. No sort, filter or pagination. `/admin/users` is a list of rows, not a table. | OBSERVED |
| Expandable UI | Not found in the routes probed | NOT TESTED |
| Field-work forms | Rendered, not submitted | OBSERVED |
| Evidence upload | `type="file"` input not exercised | NOT TESTED |
| Reporting-period form | Rendered on admin dashboard, not submitted | OBSERVED |
| Team creation and editing | Rendered, not submitted | OBSERVED |
| Report panel | Rendered, Generate report not clicked | OBSERVED |
| Dialogs and popovers | Only the notification dialog exists | OBSERVED |

## 13. N1 Finding Verification

| N1 Finding | Rendered Verification | Status | Evidence |
| --- | --- | --- | --- |
| F-14 / A-03 No mobile navigation | At 390 the nav is hidden and the hamburger does nothing; student cannot reach Progress or Field Visits from the header | CONFIRMED | `pass2/screenshots2/menu-click__*__390.png`, `probe.json` shell.menu |
| F-10 Warning text unreadable in light | "2 items need attention" 1.04:1 light, 1.44:1 dark | CONFIRMED | `contrast-nodes.json` (faculty dashboard) |
| F-11 `text-destructive`/`text-info` small text | Token ratios: destructive on card 3.76 light, 3.56 dark; info on card 3.64 light. Rendered info badges: 3.20 to 3.26 light, 4.19 to 4.34 dark. Rendered destructive text: no instance found in the observed states. | PARTIALLY CONFIRMED | `contrast-nodes.json`, section 10 |
| F-12 Inconsistent status badges | `StatusBadge` has no mapping for REJECTED, OPEN, CLOSED. INACTIVE rendering was not observed (no inactive user in seed). | NOT TESTED (code only) |  `status-badge.tsx` |
| F-13 Dark `bg-warning/20`, `bg-info/10` | Warning pill 1.44:1 in dark. Info badge text 4.19 to 4.34 in dark | CONFIRMED | `contrast-nodes.json` |
| A-01 Label without `htmlFor` | 5 unlabelled on admin dashboard, 9 on team edit, 130 on mass create | CONFIRMED | `probe.json` pages, axe `label` |
| F-15 Native controls | Rendered: admin dashboard 1 `select`, 4 `date`; team edit 2 `select`. `datetime-local` and `file` inputs are on pages not rendered with data. | PARTIALLY CONFIRMED | `probe.json` native |
| F-25 Nav per role | Faculty 1 link, admin 1 link, student 3 | CONFIRMED | `probe.json` navLinks |
| F-26 No breadcrumbs | None; "Back to Dashboard" button on secondary pages | CONFIRMED | page text in `probe.json` |
| F-27 / A-12 No `aria-current` | 0 on all 9 routes | CONFIRMED | `probe.json` aria.current |
| F-28 / A-04 Clickable divs | 2 on admin dashboard, no role or tabindex | CONFIRMED | `probe.json` forms.adminDash.clickDiv |
| A-05 Duplicate `h1` and skipped levels | Two `h1` on every authenticated page; h1 to h4 on admin dashboard | CONFIRMED | `probe.json` hs |
| A-06 Thin focus ring | Computed focus styles exist on every stop; the ring is 1px on some controls (links, logout) | PARTIALLY CONFIRMED | `probe.json` kb |
| A-07 No `aria-invalid`/`aria-describedby` | 0 in every state probed | CONFIRMED | `probe.json` |
| A-08 Popover focus handling | Notification panel: not modal, focus stays on bell, Escape closes | CONFIRMED | `probe.json` notif |
| A-09 Loading/Error roles | `LoadingState` and `ErrorState` have no role (source). Rendered states not inspected for roles. | NOT TESTED (code only) | `states.tsx` |
| A-10 Decorative icons not hidden | Counted in probe, but the result was not captured (script typo) | NOT TESTED |  |
| A-11 No skip link | First tab stop is the logo link | CONFIRMED | `probe.json` kb |
| A-13 No reduced-motion handling | None in source; 0 animations at load | PARTIALLY CONFIRMED | grep, `probe.json` motion |
| §15 Header at 390 | Fits (right edge 374), no overflow | PARTIALLY CONFIRMED | `probe.json` shell |
| §15 Mass create `min-w-max` table | Scrolls inside its container; no page overflow at 390 | PARTIALLY CONFIRMED | `probe.json` overflow |
| §15 Touch targets | All probed routes have controls below 44px | CONFIRMED | `probe.json` targets |
| §15 Notification panel width | Clipped 158px off the left at 390 | CONFIRMED | `notif-open__390.png` |
| §15 Login `fixed inset-0` | Source only. Login renders and scrolls at 4 widths in pass 1. | NOT TESTED (code only) | `login/page.tsx` |
| §17 Dead `animate-in fade-in duration-500` | 1 element per page, computed `animation-name: none` | CONFIRMED | `probe.json` dead |
| §17 Framer Motion not installed | Source/package only | NOT TESTED (code only) | |
| New: 768 student header overflow | 802px in a 768px viewport | OBSERVED, not in N1 | `manifest.json` |
| New: theme toggle invisible in light | ratio 1.0 | OBSERVED, not in N1 | section 4 |
| New: "Week Week 1" duplicated word | Visible on 3 pages | OBSERVED, not in N1 | `student-dashboard__*` |

## 14. Baseline vs N2 Target

No redesign is proposed here. "N2 Target" quotes the specification direction.

| Area | Current | N2 Target | Evidence |
| --- | --- | --- | --- |
| Mobile navigation | Dead hamburger, nav hidden below 768 | Working drawer with names and `aria-expanded` (SPECIFICATION) | section 4 |
| Header | 5 or more controls at 390, no user menu | Shell with user menu and notification (SPECIFICATION) | section 4 |
| Focus | Mixed 1px browser outline and ring | Visible 2px ring everywhere (SPECIFICATION) | section 11 |
| Contrast | Warning 1.0, badges 2.8 to 3.3 | 4.5:1 text (SPECIFICATION) | section 10 |
| Form fields | Unlabelled inputs, no error semantics | Label, `aria-invalid`, `aria-describedby` (SPECIFICATION) | section 8 |
| Dates | 4 native `date`, 2 `datetime-local` | DatePicker, DateRangePicker, DateTimePicker (D3, SPECIFICATION) | section 8 |
| Selects | 3 native `select` rendered | Radix Select (D12, SPECIFICATION) | section 8 |
| Overlays | Notification dialog without focus handling | Radix Dialog/Popover (SPECIFICATION) | section 4 |
| Touch targets | 32 to 44px | 44px (SPECIFICATION) | section 9 |
| Motion | Dead `animate-in` classes | Defined, reduced-motion safe (SPECIFICATION) | section 11 |
| Surfaces | Faint steps (1.05 to 1.12) | Defined elevation (SPECIFICATION) | section 10 |

## 15. N3 Watchlist

Not fixed here. Items to re-check after N3.

- Accessibility: unlabelled inputs, `button-name`, duplicate `h1`, heading order, `aria-current`, skip link, error semantics, clickable `div` rows, table `scope`, notification dialog focus.
- Responsive: student header overflow at 768, notification panel clipped at 390, 44px touch targets, mass-create table at 390.
- Visual hierarchy: faint card and border steps; "Week Week 1".
- Component duplication: repeated hand-built nav link classes; three status colour sets (Badge, StatusBadge, inline).
- Navigation: mobile drawer, per-role nav (faculty and admin have one link each), breadcrumbs.
- Forms: `Label` and `Input` association, native `select`, native date inputs, mass create (130 inputs).
- Scheduling: replace `date` and `datetime-local` with the D3 pickers (Monday first, 24-hour, separate hour and minute, explicit timezone, 336px popover, mobile bottom sheet, 44px targets). Install is NOT done here.
- Feedback: loading and error roles, API-failure state (currently a redirect to `/login`), toast and notification states with data.
- Overlays: notification dialog focus, Escape, outside click, small-screen placement.
- Dark mode: warning pill, info badge, theme toggle, 1.12 surface step, login dark.

## 16. Evidence

Outside the repo (no project convention commits screenshots; `.gitignore` treats `test-results/` and `playwright-report/` as artifacts):

```
D:\Ongoing Projects\Service-Learning-UI-Baseline\2026-10-09\
  screenshots\        78 PNG, pass 1. File names: <name>__<width>__<theme>.png. Role is in the name prefix (login-, student-, faculty-, admin-).
  manifest.json       per capture: role, route, final path, viewport, theme, state, overflow, timestamp
  axe.json            pass-1 axe per capture
  capture.cjs         pass-1 script (note: inserts the SQL rows described in section 2)
  pass2\
    screenshots2\     20 PNG: dark secondary pages (1440, 390), menu clicks (390), focus after tabs, notification panel open (1440, 390)
    probe.json        structure, header geometry, keyboard order, theme, notification, targets, contrast tokens
    contrast-nodes.json  axe contrast nodes with fg, bg, ratio, light and dark
    probe.cjs, cx.cjs read-only probe scripts (no DB writes)
```

Reproduction: start DB and Caddy with `docker compose`, run the API on the `_test` DB with the env block from `apps/web/playwright.config.ts`, run `next dev` from `apps/web` with the two `NEXT_PUBLIC_*` URLs, and set `PORT=3000` for the web process if `PORT=3001` is exported for the API. Then `node probe.cjs`.

Limits of this baseline: Chromium only; fixed waits instead of network idle; no mutation was performed in pass 2; populated notification, toast, visit, evidence and report states are not observable with the current seed.
