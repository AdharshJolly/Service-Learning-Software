# Frontend Design Implementation

Status record for the frontend design-system migration (N2.9 to N3.10). Source of truth for rules remains `design-system-specification.md` and `design-freeze-review.md`; this file records what was built and how it was verified.

## What was built

| Stage | Result |
| --- | --- |
| N2.9 | Foundations: tokens, themes, typography, motion |
| N3.1 to N3.4 | Primitives, forms, overlays, navigation shell |
| N3.5 | Accessible scheduling components (DatePicker, DateRangePicker, DateTimePicker) |
| N3.6 | Data and service-learning domain components |
| N3.7 | Student experience migrated |
| N3.8 | Faculty experience migrated |
| N3.9 | Admin experience migrated (admin reporting-period uses DateRangePicker) |
| N3.10 | Visual, responsive, accessibility and regression closeout |

## Routes (11)

`/login`, `/student/dashboard`, `/student/progress`, `/student/visits`, `/student/visits/[id]`, `/faculty/dashboard`, `/faculty/teams/[id]`, `/admin/dashboard`, `/admin/users`, `/admin/teams/create`, `/admin/teams/[id]`. `/` only redirects.

## N3.10 fixes

| Area | Fix | Where |
| --- | --- | --- |
| Link name at <640px | Brand link has an `aria-label` | `components/layout/header.tsx` |
| Definition list | Hint moved inside `<dd>` | `components/data/stat-row.tsx` |
| Heading order | Card sections that follow the page `h1` are `h2` | report panel, community card, visit/team/faculty pages |
| Page heading | Loading and error states supply an `h1` | `components/ui/states.tsx` |
| "Week Week 1" | `formatWeekLabel` prefixes only when the value does not already start with "Week" | `lib/datetime.ts` and the four pages that render it |
| Header at tablet | Primary nav, logout and the menu drawer switch at `lg` (1024), as specified; the nav overlapped the theme toggle and bell at 768 to 820 | `components/layout/header.tsx` |
| Touch targets | Buttons, nav links, breadcrumbs, bell and team grid cells are 44px below `lg` | `ui/button.tsx`, header, breadcrumbs, notification center, `admin/teams/create` |
| Notification panel at 390 | Fixed to the viewport with a 12px gutter below `sm` (was clipped 41px off-screen) | `notifications/notification-center.tsx` |
| Theme toggle | Toggles from the resolved theme; the first click used to do nothing when the theme was "system" and the OS was light | `components/theme-toggle.tsx` |

No API, schema, route, auth or date-serialization change.

## Verification method

- Capture sweep: 11 routes x 1440/1024/768/390 x light/dark, plus loading, API-error, notification-panel and validation states (118 captures), each with an axe-core run and a horizontal-overflow check.
- Behaviour probes (Playwright, real Chromium): mobile drawer open, focus entry, focus containment, Escape, focus restore; notification panel bounds at 390 and 768; theme toggle effect; date-range picker bottom sheet at 390, popover at 1440, Monday-first header, focus entry and restore, reduced motion.
- Touch-target probe: every visible interactive element below 44px at 390 and 768, per route.
- Full Playwright suite, single run, one worker.

## Known limits

- Desktop (>=1024) icon controls are 32 to 36px, which the specification allows (minimum 32).
- Three axe "incomplete" items remain while a modal overlay is open (Radix focus guards and the backdrop); they are overlay artefacts, not violations.
- API `infra` tests need a real Redis (and ClamAV) and do not run on this machine.
