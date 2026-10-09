# Frontend + Design System Audit (Milestone N1)

Audit only. No source, config, dependency or Git changes were made. Date: 2026-10-09. Baseline commit: `ffbbf44`.

**Method and limits.** Graphify was queried first. It maps `apps/web` poorly (its TypeScript/TSX coverage returned mostly API tests and docs), so structure came from a file inventory and direct source reads. About 4,000 lines of TSX across 41 files were read or grepped. **Responsive and visual findings come from code reading, not rendered screenshots** — no browser sessions were run in N1. Contrast ratios are estimates from the HSL tokens, not measured. Items that need a rendered check are marked *verify*.

Severity scale: CRITICAL / HIGH / MEDIUM / LOW / CONSISTENCY / ENHANCEMENT. No CRITICAL findings exist.

---

## 1. Executive summary

The frontend is small (7 UI primitives, 6 domain components, 15 pages), functional, and has a better token foundation than most projects this size: HSL CSS variables, light/dark themes, semantic success/warning/destructive/info palettes, and **zero hardcoded palette classes** (no `bg-blue-500`-style usage anywhere). The weaknesses are not in the tokens; they are in what is built on top of them.

Top findings, in priority order:

1. **No mobile navigation (HIGH).** The nav is `hidden md:flex`; the mobile `Menu` button has no handler. On a phone, students cannot reach Progress or Field Visits from the header.
2. **Warning colour is unreadable in light mode (HIGH).** `text-warning-foreground` is `48 96% 89%` (near-white yellow) and is used as text/icon on light backgrounds.
3. **Unlabelled form controls (HIGH).** Admin team forms and the cycle form use `<Label>` without `htmlFor`/`id`.
4. **Native controls everywhere a design system needs custom ones (MEDIUM, scoped to N2).** 6 `<select>`, 4 `type="date"`, 2 `type="datetime-local"`, 1 `type="file"`. No Calendar/DatePicker/Select/Popover exists.
5. **Two assumptions in the brief do not hold.** Framer Motion is **not installed**; and the `animate-in fade-in` classes used on 11 pages are **not defined** (no `tailwindcss-animate` plugin), so page transitions are effectively no-ops.
6. **Missing primitives:** Select, Dialog, Tabs, Table, Tooltip, Popover, Toast (general), Skeleton, Progress, Checkbox, Switch, Alert, DatePicker. There is no overlay system at all besides one hand-rolled notification panel.
7. **Feedback is consistent in intent (inline `role="alert"`, no `alert()`), but not in implementation:** at least 6 different markup patterns for the same error.

Verdict: the design foundation is sound enough to **keep the token architecture and rebuild the component layer**. A full visual reset is not warranted.

---

## 2. Current frontend architecture

| Aspect | Finding |
|---|---|
| Framework | Next 14.2 app router, React 18.3, TypeScript. All pages are `"use client"`. |
| Styling | Tailwind 3.4.17 + CSS variables. `components.json` is shadcn "new-york", baseColor slate, lucide icons. |
| Dependencies | `clsx`, `tailwind-merge`, `lucide-react`, `next-themes`, `@service-learning/validation`. **No Radix, no framer-motion, no tailwindcss-animate, no date library, no form library, no toast library.** |
| Font | `Inter` via `next/font/google`, single family. |
| Shell | `app/layout.tsx`: sticky `Header` + `<main max-w-7xl p-4 sm:p-6 lg:p-8>`. Role layouts (`admin/student/faculty/layout.tsx`) are 6-line `RoleGuard` wrappers. |
| Routes (15) | `/login`, `/`; student: `dashboard`, `progress`, `visits`, `visits/[id]`; faculty: `dashboard`, `teams/[id]`; admin: `dashboard`, `users`, `teams/create`, `teams/[id]`. |
| API boundary | `lib/api/{client,config,index,limits,types}.ts`; pages call `api.*`. Clean. |
| Notifications | `lib/notifications/*` (store, SSE/WS, backoff, toast queue) + `components/notifications/{notification-center,toast-viewport}`. |
| Domain components | `field-work/{community-card,evidence-list,evidence-upload-form,visit-form}`, `reports/report-panel`. |
| Largest pages | `faculty/teams/[id]` 416 lines, `student/progress` 334, `student/dashboard` 320, `admin/dashboard` 276, `admin/teams/create` 247. |

Duplicated page-level patterns found: the "Back to Dashboard" ghost button block (7 pages, copy-pasted), `animate-in fade-in duration-500` wrapper (11 pages), `<Card className="border-border shadow-sm">` (≈45 uses of `shadow-sm`), and divide-y list rows with hover (5 pages).

---

## 3. Claude Code design skill inventory

Source: the session's skill listing, `~/.claude/skills/`, and the repo's `.agents/`. I did not read skill bodies in N1; descriptions below come from their listings. `.claude/` is gitignored (confirmed via `git check-ignore`); `.agents/` is tracked project tooling. Nothing was modified.

**Installed and relevant**

| Skill | What it is for | N2 use |
|---|---|---|
| `frontend-design:frontend-design` | Intentional visual design, typography, aesthetic direction | **Use** for direction and type/colour decisions |
| `minimalist-ui` | Clean editorial UI, warm monochrome, flat, no gradients/heavy shadows | **Use as reference** — closest to the "calm, institutional" brief; adopt principles, not its warm palette wholesale |
| `redesign-existing-projects` | Audit an existing UI and upgrade without breaking functionality | **Use** per-page during migration |
| `stitch-design-taste` | Produces a `DESIGN.md` with typography/colour/motion rules | **Optional** for writing the design-system spec doc |
| `design-taste-frontend` (+ `-v1`), `image-to-code`, `imagegen-frontend-mobile` | Present in `~/.claude/skills`; not exposed in the invocable list this session | Not used; unverified |
| `claude-in-chrome` / Chrome tools | Real-browser screenshots, resize, console | **Use for visual QA and responsive checks** (not done in N1) |
| `dataviz` | Charts/dashboards | Use only if admin dashboards get charts |
| `anthropic-skills:theme-factory`, `brand-guidelines`, `canvas-design` | Artifact theming/branding | Low relevance; do not use for app code |
| Repo `.agents/agents/frontend-engineer`, `qa-engineer`, `.agents/skills/service-learning-domain`, `project-verification` | Project-specific roles and domain rules | **Use** to keep domain wording and verification consistent |
| `context7` MCP | Library docs lookup | Listed but **requires authentication** — not usable until the user authenticates |

**Poor fit for this product (avoid):** `gpt-taste` (GSAP scroll pinning, AIDA landing pages), `high-end-visual-design` (agency/marketing aesthetic), `industrial-brutalist-ui`, `brandkit`, `imagegen-frontend-web`. They target marketing sites and directly conflict with the "calm, no visual noise" brief.

**Gaps — no installed skill exists for:** accessibility/WCAG auditing, shadcn/Radix component work, Tailwind, Next.js, or motion/animation implementation (the Motion MCP is a *video* generator, not UI motion). Mitigation for N2: rely on `context7` (once authenticated), Playwright with axe, and manual keyboard testing.

---

## 4. Existing design system inventory

| Layer | Status | Detail |
|---|---|---|
| Colour tokens | EXISTS | 20+ HSL variables, light + dark, incl. `*-muted` and `*-muted-foreground` for success/warning/destructive/info. |
| Typography tokens | MISSING | No scale, no `fontSize` extension; sizes chosen ad hoc per element. |
| Spacing | MISSING | Tailwind defaults only; `p-4/5/6`, `gap-3/4/6/8` mixed. |
| Radius | PARTIAL | `--radius: 0.5rem` with `lg/md/sm`, but code also uses `rounded-xl` (3), `rounded-2xl` (1), `rounded-full` (11), bare `rounded` (3). |
| Elevation | MISSING | No tokens. `shadow-sm` ×45, `shadow` ×2, `shadow-lg`, `shadow-xl` ×2 chosen by hand. |
| Icons | EXISTS | `lucide-react`, consistent `w-4 h-4` / `w-5 h-5` sizing. |
| Motion | MISSING | Only toast keyframes and an accordion keyframe that nothing uses. |
| Breakpoints | DEFAULT | Tailwind defaults. Usage: `sm:` ×38, `lg:` ×22, `md:` ×3. |
| Layout | PARTIAL | Global `max-w-7xl` container; `PageHeader`/`SectionHeader` exist. |
| Dark mode | EXISTS | `next-themes`, `class` strategy, `defaultTheme="system"`, toggle on header and login. |

---

## 5. Design foundation findings

**F-01 · CONSISTENCY · MEDIUM — No typography/spacing/elevation scale.** Evidence: font sizes in use: `text-sm` ×106, `text-xs` ×32, `text-lg` ×18, `text-xl` ×6, plus arbitrary `text-[10px]` ×4 and `text-[11px]` ×3. Impact: hierarchy is set per-page by hand. Direction: define 6–7 named text styles and 3 elevation levels as tokens/utilities.

**F-02 · LOW — Arbitrary values are few and mostly legitimate.** `min-h-[400px]` (loading/error), `w-[min(94vw,24rem)]` (panels), `grid-cols-[1fr_1fr_auto]`. Only the `text-[10px]`/`[11px]` sizes are problematic (see F-07). Direction: keep, move the sub-12px text to a token.

**F-03 · LOW — Unused config.** `accordion-down/up` keyframes reference `--radix-accordion-content-height` but Radix is not installed. `tailwind.config.ts` `content` globs overlap (`./src/**` already covers the others). Direction: remove or adopt in N2.

**F-04 · CONSISTENCY · MEDIUM — Component heights disagree.** `Input` and default `Button` are `h-9`; the six native `<select>` are `h-10`; login inputs are `h-12`. Evidence: `button.tsx`, `input.tsx`, `admin/teams/[id]/page.tsx:129`. Impact: forms with a select next to an input misalign. Direction: one control height scale (e.g. 36/40/44) shared by all form primitives.

**Token usage is good:** the grep for hardcoded Tailwind palette classes and hex/rgb/hsl literals in TSX returned **no matches**. That is the strongest part of the current system.

---

## 6. Typography findings

Inventory: **one family** (Inter, no mono except one `font-mono` for reg numbers). Weights: `semibold` ×48, `medium` ×31, `bold` ×11, `normal` ×2, `light` ×1. Sizes: see F-01. Tracking: `tracking-tight` ×17, `tracking-wider` ×12, `tracking-widest` ×1; `uppercase` ×15.

**F-05 · CONSISTENCY · MEDIUM — Same role, different style.** Card/list titles are `text-lg font-bold` (faculty team name), `text-lg font-semibold` (admin sections), `text-2xl font-bold` (student project title), `font-semibold text-sm` (admin rows). Impact: no reliable hierarchy cue. Direction: named styles `page-title / section-title / card-title / row-title / body / caption / overline`.

**F-06 · MEDIUM — Heading structure is broken.** `Header` renders an `<h1>` ("CHRIST University", visible from `sm:` up) on every page *and* `PageHeader` renders another `<h1>`. Admin dashboard uses `<h4>` with no `h3` above it (`admin/dashboard/page.tsx:137,174,219`). `CardTitle` is `<h3>` regardless of context. Login has `h1 → h2 → h3 → h2`. Impact: WCAG 1.3.1 / 2.4.6 heading navigation. Direction: header brand becomes a non-heading; heading level becomes a prop.

**F-07 · MEDIUM — Sub-12px text.** `text-[10px]` (role label, notification badge, evidence note) and `text-[11px]` (brand subtitle, connection status). Impact: legibility, especially with uppercase + wide tracking. Direction: 12px minimum caption.

**F-08 · LOW — Capitalisation is inconsistent.** Mixed Title Case and sentence case in headings and buttons: "Coordinator Dashboard", "Review Progress", "Needs attention", "Mark all as read", "Open team", "Create Cycle". Direction: pick sentence case, apply in N2.

**F-09 · LOW — Mixed weight inside one component.** Login uses `font-bold` 4xl, `font-light` 3xl, `font-medium` xl in one panel. Direction: two weights (regular/medium) plus one heavier for titles.

---

## 7. Colour findings

**Palette:** primary Academic Blue (`217 91% 33%` light / `217 91% 60%` dark); neutrals are slate; semantic success (green), warning (amber), destructive (red), info (blue) each with a `muted` pair. Secondary/accent/muted are all the same value (`210 40% 96%`), so three tokens carry one colour.

**F-10 · HIGH — Warning text/icon is near-invisible in light mode.** `--warning-foreground: 48 96% 89%` (≈ pale yellow) is meant for text *on* the saturated warning colour, but is used as foreground on light surfaces:
- `Badge` warning: `bg-warning/20 text-warning-foreground` (`badge.tsx`)
- Faculty "needs attention" icon: `text-warning-foreground` on a white card (`faculty/dashboard`, `faculty/teams/[id]`)
- Attention count pill (`faculty/dashboard` ≈ line 123)

Impact: the NEEDS_REVISION status and the "needs attention" signal — the faculty's primary prompt — are close to unreadable (contrast roughly 1.1–1.3:1, estimated). Direction: use `warning-muted-foreground` for text on muted warning surfaces; verify with a contrast check in N2.

**F-11 · MEDIUM (estimated) — Saturated semantic colours used as small text.** `text-destructive` (`0 84% 60%`) on white ≈ 3.8:1 and `text-info` (`217 91% 60%`) on white ≈ 3.4:1, both below AA 4.5:1 for `text-sm`/`text-xs`. All inline errors use `text-sm text-destructive`. `text-success` is borderline. Direction: define text-grade variants (the `*-muted-foreground` tokens are the right ones) and measure.

**F-12 · MEDIUM — Status language is inconsistent and incomplete.** `StatusBadge` maps by string:

| Status | Current | Problem |
|---|---|---|
| PROPOSED / PENDING / DRAFT | secondary + Clock | Three distinct states look identical |
| SUBMITTED / IN_PROGRESS / ACTIVE | info + PlayCircle | "Submitted" and "Active" read the same |
| APPROVED / COMPLETED / REVIEWED | success | Fine |
| NEEDS_REVISION | warning | Hit by F-10 |
| **REJECTED** | falls to default outline + FileText | Project rejection (a student-facing outcome) has no destructive treatment |
| **OPEN / CLOSED** (reporting period) | default outline | Unmapped |
| User `INACTIVE` | passed in as `PENDING` (`admin/users/page.tsx:68`) | Semantically wrong; a deactivated account shows "Pending" |

Direction: one status registry (status → tone, icon, label) shared by every role; add REJECTED, OPEN, CLOSED, INACTIVE.

**F-13 · LOW — Dark mode.** Tokens exist for all semantics. `--ring` differs from `--primary` in dark only (`224 76% 48%`). `Badge` focus ring set on a non-focusable `div`. *Verify* rendered contrast of `bg-warning/20` and `bg-info/10` on `--card` in dark. Not exercised in N1.

---

## 8. Component inventory

Reuse counts are import counts across `src/`.

| Component | Location | Reuse | Styling | A11y | Verdict |
|---|---|---|---|---|---|
| Button | `ui/button.tsx` | all pages | variants/sizes via `cn` | `ring-1` focus (thin); no `aria-busy`/loading prop; sizes 32/36/40px | **Redesign** (focus ring, loading state, 44px touch option) |
| Input | `ui/input.tsx` | most forms | `h-9`, `bg-transparent` (pages override with `bg-background`) | no error/invalid state or `aria-describedby` | **Redesign** (invalid, helper, default bg) |
| Textarea | `ui/textarea.tsx` | progress, project, visit | as Input | same | Redesign with Input |
| Label | `ui/label.tsx` | all forms | plain `<label>` | no required marker | Keep, add required/optional |
| Badge | `ui/badge.tsx` | status + inline | `div`, rounded-full | `focus:ring` on non-focusable | **Redesign** (F-10, use `span`) |
| StatusBadge | `ui/status-badge.tsx` | 9 pages | wraps Badge, string switch | icon not `aria-hidden` | **Replace** with registry (F-12) |
| Card family | `ui/card.tsx` | all pages | `rounded-xl border shadow`; pages add `border-border shadow-sm` | `CardTitle` fixed `h3` | Keep, add `as`/level; remove per-use overrides |
| StatCard | `ui/stat-card.tsx` | 3 dashboards | Card + icon tile | n/a | Keep, simplify |
| EmptyState | `ui/empty-state.tsx` | several | `p-12`, 64px icon tile, `text-xl` | decorative icon not hidden | **Redesign** (oversized for a dense admin tool) |
| LoadingState / ErrorState | `ui/states.tsx` | all pages | `min-h-[400px]` spinner / 64px icon | no `role="status"`/`role="alert"`; pulsing text | **Redesign**; add Skeleton |
| PageHeader / SectionHeader | `layout/page-header.tsx` | all pages | `text-3xl` / `text-xl` | h1/h2 hard-coded | Keep, parametrise level |
| Header | `layout/header.tsx` | global | sticky, `backdrop-blur`, per-link class strings | no `aria-current`; dead mobile button | **Redesign** (F-14) |
| ThemeToggle | `theme-toggle.tsx` | header, login | icon swap | `sr-only` label | Keep |
| RoleGuard | `auth/role-guard.tsx` | 3 layouts | n/a | spinner has no live region | Keep behaviour |
| NotificationCenter | `notifications/notification-center.tsx` | header | custom popover | `role="dialog"`, Esc + click-away; **no focus move/trap/return** | **Replace** with Popover primitive |
| ToastViewport | `notifications/toast-viewport.tsx` | header | portal, `aria-live=polite`, pause-on-hover | dismiss labelled | Keep logic, adopt shared Toast primitive |
| ReportPanel | `reports/report-panel.tsx` | 3 pages | status + error + download | `role=status/alert` present | Keep, restyle |
| VisitForm, CommunityCard, EvidenceUploadForm, EvidenceList | `field-work/*` | visits pages | each hand-builds form chrome | labels via `htmlFor` (good) | Keep logic; migrate to Form primitives |

**Not present at all:** Select, Checkbox, Radio, Switch, Table, Tabs, Dialog/Modal, Drawer, Dropdown, Popover (generic), Tooltip, Toast (generic), Alert, Progress, Skeleton, File upload, Date picker, Calendar. Radio/checkbox/switch have zero usages in the app.

---

## 9. Native control findings

Search covered all of `src/`. Counts exclude `components/ui/`.

| Control | Count | Locations | Classification |
|---|---|---|---|
| `<select>` | 6 | `admin/dashboard` (period cycle), `admin/teams/create` ×2, `admin/teams/[id]` ×2, `faculty/teams/[id]` (review decision) | → **Select** primitive (MEDIUM) |
| `input type="date"` | 4 | `admin/dashboard` cycle start/end, period start/end | → **DatePicker / DateRangePicker** (MEDIUM) |
| `input type="datetime-local"` | 2 | `visit-form` (visit date, with `max=` now), `evidence-upload-form` (captured at) | → **DateTimePicker** (MEDIUM) |
| `input type="file"` | 1 | `evidence-upload-form` | → **FileUpload** with drop zone, type/size hints (MEDIUM) |
| `alert()`, `confirm()`, `prompt()` | **0** | — | Resolved in M11 |
| `<dialog>` / modal | 0 | — | — |
| HTML `required` attribute | ≈18 | login, admin forms, progress, project, field-work | Browser-native validation bubbles are used; → inline field validation (MEDIUM) |
| `type="number"`, checkbox, radio | 0 | — | — |

**F-15 · MEDIUM — Native date controls break visual consistency and are locale-dependent.** The date inputs render the OS picker (different per browser, partly unstyled in dark mode, which is why `text-foreground` is forced on them). Visit datetime has a cross-field rule (`max=now`) enforced only by the browser. Direction: Calendar + DatePicker + DateRangePicker (cycle dates, period dates) + DateTimePicker (visit/evidence); popover-based, with selected/today/hover/disabled/range states. Keep a text fallback for keyboard entry. The `YYYY-MM-DD` ↔ API contract must be preserved.

Destructive confirmation is currently an inline two-step button swap (`evidence-list.tsx`: Delete → "Confirm delete" / "Cancel"). It works and avoids `confirm()`, but there is one such pattern and it is not reusable (see §11).

---

## 10. Feedback and error UX findings

**What works:** no browser dialogs; API errors from the M11 pass appear inline with `role="alert"`; the reporting-period form uses `role="status"` for success; report generation has distinct phases; notifications provide a toast channel.

**F-16 · CONSISTENCY · MEDIUM — One idea, six implementations.** Error markup in use:
1. `<p role="alert" className="text-sm text-destructive">` (admin dashboard, create, [id], faculty, student dashboard, field-work, evidence)
2. Bordered tinted box with icon (login)
3. `<div role="alert" …>` with icon (report panel, notification panel)
4. `<p role="alert" className="… text-destructive">` inside notice state reused for success (student progress `notice`, which is rendered as an alert even for non-errors — *verify*)
5. `ErrorState` full-page block (no role)
6. `<p role="status" className="text-muted-foreground">` for admin users notice (success *and* error share one style, so a failed deactivation looks like a success message)

Direction: an `Alert` (inline, with tone + icon + `role` by tone), a `FieldError` linked via `aria-describedby`, and a `Toast` for transient success.

**F-17 · MEDIUM — Admin users page cannot distinguish failure from success.** `setNotice` is used for both outcomes with identical muted `role="status"` styling (`admin/users/page.tsx:36–41,60`). Impact: a rejected deactivation is easy to miss. Direction: tone-aware Alert.

**F-18 · MEDIUM — No field-level validation.** All validation is browser `required`/`max` or a server message shown in one block at the form foot. A server error naming a field is not attached to it. Direction: per-field errors with `aria-invalid` + `aria-describedby`; zod schemas already exist in `@service-learning/validation` and could drive this (decision for N2).

**F-19 · LOW — Success feedback is sparse.** Saving a team navigates away silently; progress save shows no toast. Direction: toast on save/navigate.

**F-20 · MEDIUM — Loading states are heavy and inaccessible.** `LoadingState` is a `min-h-[400px]` centred spinner with `animate-pulse` text, no `role="status"`; every page blanks to it on every load/refetch (including `RoleGuard` per layout). No skeletons. Direction: Skeleton + stable layout; announce via `role="status"`.

**F-21 · LOW — Destructive actions.** Only evidence deletion exists in the UI; it is recoverable-feeling (two clicks, cancel). Account deactivation (`admin/users`) has **no confirmation** although it signs the user out immediately (stated in the page text). Direction: shared ConfirmDialog for deactivation.

---

## 11. Overlay / tooltip findings

Overlays that exist: notification panel (popover-style, `role="dialog"`), toast viewport, evidence inline confirm. **No modal, drawer, dropdown, tooltip or generic popover.** The one `title="Logout"` attribute is the only tooltip in the app.

| Check | Notification panel | Toast | Notes |
|---|---|---|---|
| Click-away | Yes (`mousedown` listener) | n/a | |
| Escape closes | Yes | Dismiss button only | |
| Focus moved in on open | **No** | n/a | |
| Focus trapped / returned to trigger | **No / No** | n/a | |
| Positioning | Fixed `absolute right-0 mt-2`; can clip on very narrow viewports (*verify*) | `fixed bottom-4 right-4` | Two bespoke systems |
| Accessible name | Yes (`aria-label`) | Yes (region + dismiss) | |
| Reduced motion | No handling | No handling | |
| Z-index | `z-50` | `z-50` | Same layer, no scale |

**F-22 · MEDIUM — Popover behaviour is hand-written and incomplete (focus management).** Impact: keyboard and screen-reader users open the panel with focus still on the bell. Direction: adopt one Popover primitive (focus-in, Esc, return focus, collision-aware positioning).

**F-23 · LOW — Logout is icon-only with `title` + `sr-only`.** Acceptable for AT; `title` tooltips don't appear on touch or keyboard focus. Direction: Tooltip primitive.

**F-24 · LOW — Mixed `z-` scale.** Header `z-40`; panel and toast `z-50`; login `fixed inset-0 z-50` covers everything. Direction: named z-index tokens.

---

## 12. Navigation findings

**F-14 · HIGH — No mobile navigation.** `header.tsx`: nav is `hidden md:flex`; the `Menu` button (`md:hidden`) is rendered with no `onClick` and a comment "Mobile menu fallback for later". Impact: below 768px a student can only reach Progress and Field Visits through dashboard buttons; admin and faculty have a single link each, so they are less affected. Also the email/role block is `hidden sm:flex`, so on phones identity is not shown. Direction: a drawer/sheet nav with the same role-filtered links.

**F-25 · MEDIUM — Navigation per role does not answer the role's question.**

| Role | Question | Nav today | Gap |
|---|---|---|---|
| STUDENT | "What do I need to do next?" | Dashboard, Progress, Field Visits | Good coverage. No "next action" cue in nav; reports/notifications only via header bell. |
| FACULTY | "What requires my attention?" | One link: "My Teams" | The attention list lives on the dashboard but nav gives no count; the label "My Teams" hides it. |
| ADMIN | "What is the state of the program?" | One link: "Admin" | `Accounts` and `Create team` exist only as buttons inside the dashboard; no nav to cycles/periods/teams/users. |

Direction: role-specific primary nav; admin gets Overview / Cycles / Teams / Accounts; faculty gets Attention / Teams.

**F-26 · LOW — No breadcrumbs; every detail page has a hand-built "Back to Dashboard" ghost button** (7 copies, always back to dashboard, even from `visits/[id]` where the natural parent is `visits`—that page actually uses `/student/visits`, so behaviour varies). Direction: breadcrumb or `PageHeader` back slot.

**F-27 · LOW — Active-state logic is inline per link and inconsistent** (`===` for dashboard, `startsWith` for others) with no `aria-current="page"`. Direction: one `NavLink`.

**F-28 · MEDIUM — Clickable rows that are not interactive elements.** Admin dashboard team rows are `<div onClick=… className="cursor-pointer">` (`admin/dashboard/page.tsx:254`). Not focusable, no role, no keyboard activation. Student visit cards correctly use `<Link>`. Direction: `<Link>` rows.

---

## 13. Page-pattern findings

| Pattern | Pages | Consistency |
|---|---|---|
| Dashboard | student, faculty, admin | `PageHeader` + `StatCard` grid + cards. Stat grid is consistent (`sm:2 lg:4`). Student dashboard is not stat-led. |
| List | admin users, visits, team lists | Divide-y rows in a `p-0` card; real `<table>` only in team-create grid. |
| Detail | faculty team, visit, team edit | "Back" button + `PageHeader` + stacked Cards. |
| Form | team create/edit, cycle/period, visit, progress | Each builds its own grid, label classes (`text-foreground/80`, with or without `font-semibold`) and button placement. |
| Monitoring | faculty team page | Attention card, project, weekly updates, reviews. |
| Review | faculty team page | In-page form, native `<select>` for decision. |
| Report | `ReportPanel` on 3 pages | Consistent component. |
| Settings | — | None. |

**F-29 · CONSISTENCY · MEDIUM — Form chrome is duplicated.** Label class variants: `text-foreground/80`, `text-foreground/80 font-semibold`, `text-xs text-muted-foreground uppercase`, bare. Action placement varies: full-width submit in a card (team pages), inline right (visit), section-bottom (progress). Direction: `FormField`, `FormSection`, `FormActions`.

**F-30 · MEDIUM — Admin dashboard is overloaded.** One page hosts cycle creation, period creation, team list, "create team" and "manage accounts" with two stacked forms side-by-side (lg). Impact: high cognitive load, unclear primary task, long page on mobile. Direction: split into Overview + Cycles/Periods + Teams; forms in a Dialog or dedicated routes.

**F-31 · LOW — Page widths and gutters are global (`max-w-7xl`)** so forms and text pages stretch to 1280px; the login page opts out with `fixed inset-0`. Direction: width variants (narrow form / default / wide).

**F-32 · ENHANCEMENT — Reusable patterns to extract:** DashboardPage, ListPage (filters + rows + empty + pagination), DetailPage (breadcrumb + header + sections), FormPage.

---

## 14. Domain UX findings

### Student
| Workflow | Primary / secondary task | Findings |
|---|---|---|
| Dashboard | Propose or see project / next steps, reports | State-dependent (propose form vs. summary). Per-period weekly summaries added in M11. Does not surface a single "next action". (MEDIUM) |
| Project | Propose → resubmit after rejection | Rejected state lacks a destructive status (F-12). |
| Weekly progress | Fill one report per open period | Four long text areas, draft/submit; multi-period note exists (M11). Dense; no autosave indicator; no per-field limits shown (*verify*). |
| Field visits / evidence | Record visit, upload evidence | Native `datetime-local` and file input (F-15); coordinates are two raw number text inputs. Good: explicit "not verified" labelling for location. |
| Notifications / reports | Bell + panel; report panel | Bell has no overflow/“view all” page; panel only. |

### Faculty
| Workflow | Findings |
|---|---|
| Dashboard | Strongest page conceptually: attention list first, then teams. Undermined by F-10 (warning colour) and a one-link nav. |
| Team monitoring | 416-line page: attention, project, weekly updates, reviews, field work, evidence, report in one scroll; no tabs or section nav. (MEDIUM) |
| Review | Native `<select>` decision + remarks textarea; wording "Mark as Reviewed (Approved)" mixes two vocabularies (REVIEWED vs APPROVED). (LOW) |

### Admin
| Workflow | Findings |
|---|---|
| Dashboard | See F-30. Stat card "Cycles" is a total, not active; team badge shows the cycle's status (M11), which is accurate but may read as a team status. (LOW — add a label/tooltip) |
| Cycles / reporting periods | Create-only; no edit, close or status control (documented known gap). Date entry via native inputs. |
| Teams | Create grid (6 members/row) is the only table; edit page shows read-only name inputs beside editable reg numbers, which is confusing. (MEDIUM) |
| Users | List + deactivate only; no creation, no role change (documented gap); no confirmation (F-21). |
| Monitoring / reports | No admin monitoring UI (documented gap); team report panel exists. |

Terminology to unify: "Cycle" vs "Service Learning Cycle"; "Reg No" / "Registration No" / "roll number"; "Reviewed" vs "Approved"; "Coordinator Dashboard" (page title) vs "Admin" (nav) vs "Admin Access" (pill).

---

## 15. Responsive findings

Code-based. **No rendered viewport testing was done in N1** — recommended as the first step of N2 using Chrome tooling at 1440 / 1024 / 768 / 390.

| Area | Finding | Sev |
|---|---|---|
| Strategy | Mobile-first Tailwind with `sm:` (38) and `lg:` (22); `md:` nearly unused (3). Tablet (768–1023) is effectively the mobile layout plus the desktop nav. | LOW |
| Header nav | Dead on mobile (F-14). | HIGH |
| Header height | `h-16`, with notification bell, theme toggle, identity, logout, menu button in one row — 5+ controls at 390px is tight (*verify*). | MEDIUM |
| Team create grid | `min-w-max` table in `overflow-x-auto`: scrolls horizontally on mobile; acceptable but no mobile alternative. | MEDIUM |
| Forms | Two-column grids (`lg:grid-cols-2`) collapse to one; date pairs use `grid-cols-2` at all widths, narrow at 390px (*verify*). | LOW |
| Touch targets | `Button` default 36px, `sm` 32px, icon 36px, logout/bell 32–36px; below the 44px WCAG 2.5.5 (AAA) / 24px 2.5.8 (AA) guidance for some. AA 24px is met. | MEDIUM |
| Modals/drawers | None exist; notification panel is `w-[min(94vw,24rem)]` anchored right of a button that may be off-centre on mobile. | LOW |
| Login | Two-pane `lg:` split; branding pane hidden on mobile (OK). `fixed inset-0` login overlays the layout and could trap content on short landscape screens (*verify*). | LOW |

---

## 16. Accessibility findings

Not claiming WCAG compliance; below are likely issues with evidence.

| ID | Finding | Sev | WCAG |
|---|---|---|---|
| A-01 | `<Label>` with no `htmlFor` and `<Input>` with no `id`: `admin/teams/[id]` (name, cycle, faculty), `admin/teams/create` (cycle, faculty), cycle form fields on `admin/dashboard`. Programmatic label missing. (Reg-number inputs in `[id]` do have `aria-label`.) | **HIGH** | 1.3.1, 4.1.2, 3.3.2 |
| A-02 | Warning colour contrast (F-10); destructive/info small text likely under 4.5:1 (F-11). | **HIGH / MEDIUM** | 1.4.3 |
| A-03 | No mobile navigation (F-14). | HIGH | 2.1.1 (operable) |
| A-04 | Clickable `div` rows with no keyboard support (F-28). | MEDIUM | 2.1.1, 4.1.2 |
| A-05 | Duplicate `<h1>` and skipped heading levels (F-06). | MEDIUM | 1.3.1, 2.4.6 |
| A-06 | Focus indicator is `ring-1` with no offset on Button/Input (thin, low-contrast in light mode) and `focus:` on non-focusable Badge. `outline-none` is used throughout, so the ring is the only cue. | MEDIUM | 2.4.7, 1.4.11 |
| A-07 | No field-level `aria-invalid`/`aria-describedby`; errors are announced via `role="alert"` blocks only. | MEDIUM | 3.3.1, 3.3.3 |
| A-08 | Popover does not move or return focus (F-22). | MEDIUM | 2.4.3 |
| A-09 | `LoadingState`/`RoleGuard` spinner has no `role="status"`; `ErrorState` has no `role="alert"`. | LOW | 4.1.3 |
| A-10 | Decorative icons are not `aria-hidden` in `StatusBadge`, `EmptyState`, `ErrorState`. | LOW | 1.1.1 |
| A-11 | No skip link; header precedes main content on every page. | LOW | 2.4.1 |
| A-12 | `aria-current` missing on nav; status communicated by colour + text (text present, so acceptable). | LOW | 4.1.2 |
| A-13 | `prefers-reduced-motion` is not handled anywhere (`animate-spin`, `animate-pulse`, toast keyframes, icon transitions). | MEDIUM | 2.3.3 (AAA) / good practice |
| A-14 | Positive: `html lang="en"`; `role="alert"`/`status` used for inline feedback; toast region has `aria-live`; bell has count in its accessible name; field-work forms use `htmlFor`; evidence delete has an accessible name. | — | — |

---

## 17. Motion findings

**Framer Motion is not installed** (not in `package.json`, not in `node_modules`). The brief's premise is incorrect. Motion in the app today:

| What | Where | Duration/easing | Verdict |
|---|---|---|---|
| `animate-in fade-in duration-500` page wrapper | 11 pages | — | **Not defined.** No `tailwindcss-animate` plugin (`plugins: []`); Tailwind core has no `animate-in`. Only `duration-500` resolves and applies to nothing. Effectively **dead code that implies an animation that does not run**. *Verify in browser.* |
| Toast in/out | `toast-viewport` | 0.25s ease-out / ease-in, translateY 12px | Purposeful; keep |
| Toast progress bar | `scaleX` | toast lifetime | Purposeful (communicates remaining time) |
| `animate-spin` | login, report panel, loaders | continuous | Fine (state) |
| `animate-pulse` on loading text | `LoadingState` | continuous | Decorative; remove |
| Icon `translate-x-1` on hover | chevrons, 3 places | default 150ms | Decorative; consistent but optional |
| Theme icon rotate/scale | `theme-toggle` | `transition-all` | Decorative, small |
| `transition-colors` / `transition-all` | buttons, rows, nav | default | Fine; `transition-all` on nav links is broader than needed |
| Accordion keyframes | tailwind config | 0.2s | Unused |

No reduced-motion handling (A-13). Direction: a small motion token set (instant 100ms, fast 150ms, base 200ms, slow 300ms; one ease-out curve), used for popover/dialog/toast enter-exit and state changes only. Do **not** add Framer Motion for this; CSS suffices and avoids a dependency. Decide this in N2.

---

## 18. Visual consistency findings

| ID | Group | Finding | Sev |
|---|---|---|---|
| V-01 | Cards | Base `shadow`, overridden to `shadow-sm` at ~45 call sites; `border-border`, `border-border/60` mixed. The default is wrong, so every use patches it. | CONSISTENCY |
| V-02 | Radius | Cards `rounded-xl`, inputs/buttons `rounded-md`, badges `rounded-full`, empty state `rounded-xl`/`rounded-2xl`, logo `rounded`. Large rounded icon tiles (64px) on empty/error states read as consumer-app, not institutional. | CONSISTENCY |
| V-03 | Buttons | Same-weight actions mix `outline` and default; header actions `size=sm` vs default. "Back to Dashboard" uses a `-ml-3` hack to align the ghost button. | CONSISTENCY |
| V-04 | Empty states | 64px icon + `text-xl` title + `p-12` in a dense tool; some pages use plain dashed text boxes instead (`visits`, `visits/[id]`). | CONSISTENCY |
| V-05 | Lists vs tables | Tabular data (users, teams, periods) rendered as stacked divs; one real table. | MEDIUM |
| V-06 | Backgrounds | Inputs are `bg-transparent` in the primitive but nearly every page passes `bg-background` — the default is wrong. | CONSISTENCY |
| V-07 | Header | Sticky + `backdrop-blur` + `shadow-sm` + border: three separators doing one job. | LOW |
| V-08 | Icons | Consistent library and sizes; mixed icon-leading vs trailing patterns in buttons (`mr-1`, `mr-2`, `ml-1.5`). | LOW |

---

## 19. Design-system gap analysis

Statuses: EXISTS / PARTIAL / MISSING / NEEDS REDESIGN.

| Group | Item | Status |
|---|---|---|
| **Foundations** | Colour | EXISTS (fix warning, add text-grade) |
| | Typography | MISSING |
| | Spacing | MISSING |
| | Radius | PARTIAL |
| | Elevation | MISSING |
| | Motion | MISSING |
| | Icons | EXISTS |
| **Primitives** | Button | NEEDS REDESIGN |
| | Input | NEEDS REDESIGN |
| | Textarea | NEEDS REDESIGN |
| | Select | MISSING (native only) |
| | Checkbox / Radio / Switch | MISSING (unused today) |
| | Label | PARTIAL |
| | Separator | MISSING |
| | Tooltip | MISSING |
| **Feedback** | Alert | MISSING |
| | Toast | PARTIAL (notification-only) |
| | Banner | MISSING |
| | Inline / field error | MISSING |
| | Empty state | NEEDS REDESIGN |
| | Skeleton | MISSING |
| | Loading | NEEDS REDESIGN |
| | Success state | MISSING |
| **Overlays** | Dialog | MISSING |
| | Drawer | MISSING (needed for mobile nav) |
| | Popover | PARTIAL (hand-rolled) |
| | Dropdown menu | MISSING |
| | Confirmation dialog | PARTIAL (one inline pattern) |
| **Data** | Table | MISSING |
| | Badge | NEEDS REDESIGN |
| | Tabs | MISSING |
| | Progress | MISSING |
| | Timeline | MISSING |
| | Pagination | MISSING |
| **Scheduling** | Calendar / DatePicker / DateRangePicker / TimePicker | MISSING |
| **Domain** | Project | MISSING (inline per page) |
| | Team | MISSING |
| | Weekly update | MISSING (inline) |
| | Field visit | PARTIAL (`field-work/*`) |
| | Evidence | PARTIAL |
| | Review | MISSING |
| | Reporting period | MISSING |
| | Notification | PARTIAL |
| **Page patterns** | Dashboard / list / detail / form / monitoring / report | PARTIAL (header only); report EXISTS |

---

## 20. Proposed design-system taxonomy

```
foundations/   color  type  space  radius  elevation  motion  z-index  icon
primitives/    Button IconButton Input Textarea Select Checkbox Radio Switch Label Separator Tooltip
forms/         FormField FormSection FormActions FieldError (zod-driven)
feedback/      Alert Banner Toast Skeleton Spinner EmptyState ErrorState
overlays/      Popover Dialog ConfirmDialog Drawer DropdownMenu
data/          Table Badge StatusBadge(registry) Tabs Progress Timeline Pagination StatCard
scheduling/    Calendar DatePicker DateRangePicker DateTimePicker TimePicker
layout/        AppShell Sidebar/TopNav MobileNav Breadcrumb PageHeader SectionHeader
domain/        ProjectCard TeamCard WeeklyUpdateCard VisitCard EvidenceItem ReviewForm PeriodRow NotificationItem
patterns/      DashboardPage ListPage DetailPage FormPage MonitoringPage ReportPanel
```

Implementation note for N2 (a decision, not made here): Radix primitives (Dialog, Popover, Select, Tooltip, Tabs) are the standard foundation for shadcn "new-york", which `components.json` already declares. They would be a **dependency addition and need explicit approval**; hand-rolled focus management is the alternative and is riskier. A date library (e.g., `react-day-picker`) is likewise a new dependency.

---

## 21. Proposed design direction

**Character:** a quiet academic instrument panel — closer to a library catalogue or registrar's portal than a SaaS landing page.

- **Colour:** keep Academic Blue as the single brand colour and slate neutrals. Reserve semantic colours for status only. Raise text-grade contrast (§7). Light theme default surfaces: white cards on a very light slate page, 1px borders, no tinted fills except status.
- **Type:** keep Inter (neutral, excellent at small sizes, tabular figures for dates and counts). Two weights (400/500) plus 600 for titles. Scale: 12 caption / 14 body / 16 row-title / 20 section / 28 page. No sub-12px text, no wide-tracking uppercase except one overline style.
- **Shape and depth:** radius 6px on controls and 8px on cards; borders over shadows; one subtle shadow level for overlays only. No gradients, no glass, no oversized icon tiles.
- **Density:** 36px controls on desktop, 44px on touch; row-based tables with clear header; summary numbers shown inline, not as large cards where a line of text suffices.
- **Navigation:** persistent left rail or top nav with role-specific items; mobile drawer; breadcrumbs on detail pages.
- **Motion:** 150–200ms ease-out for overlays, toast and state changes; respect `prefers-reduced-motion`; no page-load animation.
- **Language:** sentence case; one vocabulary (Cycle, Reporting period, Registration number, Reviewed).

Rejected on purpose: the agency/marketing skills (GSAP, bento, glassmorphism) and warm editorial palettes that would clash with the existing blue identity.

---

## 22. Priority matrix

| Priority | ID | Item | Sev | Effort |
|---|---|---|---|---|
| 1 | F-14 / A-03 | Mobile navigation | HIGH | M |
| 2 | F-10 / A-02 | Warning (and small-text) contrast | HIGH | S |
| 3 | A-01 | Label/id association on admin forms | HIGH | S |
| 4 | F-12 | Status registry (+ REJECTED, INACTIVE, OPEN/CLOSED) | MEDIUM | S |
| 5 | F-28 / A-04 | Keyboard-reachable clickable rows | MEDIUM | S |
| 6 | F-16, F-17, F-18 | Alert + FieldError + Toast system | MEDIUM | M |
| 7 | F-15 | Select, DatePicker, DateTimePicker, FileUpload | MEDIUM | L |
| 8 | F-22 / A-08 | Popover/Dialog with focus management | MEDIUM | M |
| 9 | F-06 | Heading structure | MEDIUM | S |
| 10 | F-30 / F-25 | Admin IA split + role navigation | MEDIUM | L |
| 11 | F-20 | Skeleton loading | MEDIUM | M |
| 12 | A-06, A-13 | Focus ring, reduced motion | MEDIUM | S |
| 13 | F-01, F-04, F-05 | Type/space/elevation/control-height tokens | MEDIUM | M |
| 14 | F-29, F-32 | Form and page patterns | MEDIUM | M |
| 15 | rest | Capitalisation, z-index, dead `animate-in`, unused keyframes | LOW | S |

---

## 23. Recommended N2 implementation order

0. **Baseline (S).** Render all 15 pages at 1440/1024/768/390 in light and dark with Chrome tooling; run an automated axe pass; record before screenshots. Resolve the *verify* items above. Decide the dependency question (Radix, a calendar library) with the user.
1. **Foundations (M).** Type, spacing, radius, elevation, z-index and motion tokens; fix `warning` and text-grade contrast; remove dead `animate-in` and unused keyframes; reduced-motion rule; stronger focus ring. Keep existing variable names so nothing breaks.
2. **Primitives (M).** Button (loading, sizes), Input/Textarea (invalid, helper), Label (required), Select, Checkbox/Radio/Switch, Badge, StatusBadge registry, Separator, Tooltip.
3. **Feedback (M).** Alert, FieldError, Toast (generalising the notification toast), Skeleton, Empty/Error/Loading redesign with `role`s.
4. **Overlays (M).** Popover (move NotificationCenter onto it), Dialog, ConfirmDialog (use for account deactivation and evidence delete), Drawer (mobile nav).
5. **Shell and navigation (M).** AppShell, role-specific nav, MobileNav, breadcrumb, `aria-current`, skip link, single `<h1>` rule.
6. **Scheduling (L).** Calendar, DatePicker, DateRangePicker, DateTimePicker; replace the 4 + 2 native inputs; preserve the `YYYY-MM-DD` and ISO contracts and the visit `max=now` rule.
7. **Data and patterns (M).** Table (team grid, users, periods), Tabs (faculty team monitoring), FormField/FormSection/FormActions, Dashboard/List/Detail/Form page patterns.
8. **Page migration (L).** Order by risk: login → student → faculty → admin (admin last because of the IA split). Keep every `data-testid` and accessible name the existing Playwright tests rely on, and re-run the full suite after each role.
9. **Verification (S).** Playwright, axe, manual keyboard pass, responsive screenshots, dark mode.

Out of scope for N2 unless requested: new API endpoints for the documented product gaps (period close/edit, cycle status, user creation, role change, admin monitoring). The redesign should leave obvious places for them.

---

## Verification checklist

- Source files modified: none (only this report added, untracked).
- Dependencies: no change. Config: no change.
- Claude-specific files tracked: none created (`.claude/` is gitignored).
- Commit: none. Push: none.
- Graphify: queried first (limited TSX coverage noted).
- All three roles covered: §12, §14.
- Native controls searched: §9. Accessibility audited: §16. Responsive audited (code only, rendered check pending): §15.
