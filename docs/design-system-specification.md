# Service Learning Design System Specification

Status: implemented. This is the source of truth for the design system rules. Sections marked RESOLVED record decisions already applied in the code.

> Visual layer superseded: colour, type, layout, cards, shadows and charts are now defined in `/DESIGN.md` (navy rail in both themes with a blue active pill, rounded shadowed cards, icon KPI tiles, SVG charts, Source Serif 4 display type, amber Pending and green Submitted badges). Where this document disagrees on those (including "borders before shadows", "no cards", Inter and the themed rail), `DESIGN.md` and `apps/web/src/app/globals.css` win.

Conventions: **MUST / MUST NOT** are binding. **PROPOSED** marks a value not backed by authoritative evidence. Contrast ratios marked *measured* were computed (WCAG 2.x relative luminance) from the HSL values shown; everything else is a target. Pixel values assume `1rem = 16px`.

---

## 1. Executive Summary

The product keeps what already works and replaces what does not.

**Keep:** HSL CSS-variable tokens, Tailwind, Inter, lucide-react, `class` dark mode, `PageHeader`/`SectionHeader`/`StatCard`, the notification store, all existing routes and business logic.

**Change:**
1. Colour: one semantic token set with a `-subtle` / `-text` / `-border` / `-icon` trio per status. Fixes the warning failure (measured 1.11:1 today).
2. Type: 8 text styles on a fixed scale; no text below 13px (body 15px, caption 13px).
3. Shape and depth: 6px controls, 8px containers, borders instead of shadows, pills only for status.
4. Navigation: left sidebar on desktop, off-canvas drawer on mobile, role-specific items.
5. Components: Select, Dialog, Popover, Tooltip, Toast, Alert, Skeleton, Table, Tabs, Calendar/DatePicker family, FileUpload added; Badge/StatusBadge/Input/Button/States redesigned.
6. Forms: every control has an associated label. Mandatory.

**Direction in one line:** a quiet registrar's-office instrument: white surfaces, slate text, one blue, 1px borders, tabular numbers, no gradients, no glass, no decorative motion.

**Not decided here** (see §32): final brand colour, logo, calendar dependency, whether the sidebar is persistent-expanded or icon-collapsed on laptop, upload progress.

---

## 2. Repository Evidence

Graphify was run (`graphify query`) first. Its TS/TSX coverage of `apps/web` is poor (it returned docs and `components.json` nodes), so all conclusions below come from reading source directly.

| Area | Verified fact | Source |
|---|---|---|
| Stack | Next 14 app router, React 18, Tailwind 3.4.17, `next-themes` (`attribute="class"`, `defaultTheme="system"`) | `layout.tsx`, `tailwind.config.ts` |
| UI deps | `lucide-react`, `clsx`, `tailwind-merge` only. No Radix, no motion lib, no date lib, no form lib, no `tailwindcss-animate` | `package.json` (per N1) |
| Tokens | HSL variables, light + `.dark`: background, foreground, card, popover, primary, secondary, muted, accent, border, input, ring; status quartets `success/warning/destructive/info` × (DEFAULT, foreground, muted, muted-foreground); `--radius: 0.5rem` | `globals.css` |
| Brand | **No authoritative brand evidence.** No logo file (`public/` holds only Next.js starter SVGs: `file`, `globe`, `next`, `vercel`, `window`), no brand tokens, no brand doc. "CHRIST" / "CHRIST University" appears as text in `header.tsx:51`, `login/page.tsx:52`; email placeholder `name@christuniversity.in`. Primary "Academic Blue" `217 91% 33%` is a code comment, not a documented brand colour | grep, `public/` listing |
| Favicon | Default `app/favicon.ico` | `src/app` |
| Font | `Inter` (`latin`) via `next/font/google`, no `variable`, no weights listed (variable font) | `layout.tsx` |
| Icons | `lucide-react` exclusively; `w-4 h-4` / `w-5 h-5` | all components |
| Components | `ui/`: badge, button, card, empty-state, input, label, stat-card, states, status-badge, textarea. `layout/`: header, page-header. Others: `auth/role-guard`, `field-work/{community-card,evidence-list,evidence-upload-form,visit-form}`, `notifications/{notification-center,toast-viewport}`, `reports/report-panel`, `theme-provider`, `theme-toggle` | tree |
| Button | 6 variants × 4 sizes (`h-9` default, `h-8` sm, `h-10` lg, `h-9 w-9` icon); `focus-visible:ring-1`; `disabled:opacity-50` | `button.tsx` |
| Motion | Keyframes `toast-in/out/progress` (used), `accordion-*` (unused, Radix var); `plugins: []` so `animate-in fade-in` on ~11 pages is undefined. Toast code already has a reduced-motion-safe fallback timer (`ENTER_FALLBACK_MS`) | config, `toast-viewport.tsx` |
| Toasts | Notification-only store; portaled to `body`; one toast at a time; pause on hover/focus; `aria-live="polite"`; `w-[min(92vw,22rem)]` bottom-right | `toast-viewport.tsx` |
| Forms | Mixed label wiring. `evidence-upload-form` and login wire `htmlFor`; `admin/teams/[id]`, `admin/teams/create`, cycle form do not | N1 A-01; verified `admin/teams/[id]/page.tsx:115,124,138` |
| Native controls | 6 `select`, 4 `date`, 2 `datetime-local`, 1 `file` (accept = `EVIDENCE_ACCEPT_ATTRIBUTE`: photo, PDF, audio, video; per-kind max 5/15/50 MB, `lib/api/limits.ts`) | N1 §9 |
| Upload transport | `fetch` (`lib/api/client.ts`). `fetch` exposes no upload-progress events | `client.ts:37` |
| Validation | HTML `required`, server messages, inline `<p role="alert">`; zod schemas exist in `@service-learning/validation` | N1 §10 |
| Navigation | Global sticky `Header`; nav `hidden md:flex`; dead `Menu` button; ADMIN 1 link, FACULTY 1 link, STUDENT 3 links | `header.tsx` |
| Roles / routes | `/student/{dashboard,progress,visits,visits/[id]}`, `/faculty/{dashboard,teams/[id]}`, `/admin/{dashboard,users,teams/create,teams/[id]}`, `/login`, `/` | `src/app` |

**Implication of the brand finding:** colours in this document are PROPOSED. Do not describe any of them as CHRIST's official palette.

---

## 3. Design Principles

Nine principles derived from this product's real tasks.

| # | Principle | Meaning | Consequence | Do | Do not |
|---|---|---|---|---|---|
| 1 | **Next action first** | Every page answers its role's question before anything else (§23) | Primary content block and primary CTA sit above the fold at 1280×720 | Student dashboard leads with "Submit week 4 update — due Fri" | Open a student page with four equal stat cards |
| 2 | **Hierarchy from type and space** | Size, weight and whitespace rank information; colour does not | Eight text styles only; at most 2 weights per view region | Section title 18/600 above 14/400 body | Rank by making things bold, coloured and boxed |
| 3 | **Colour means status** | Hue is reserved for state (success, warning, danger, info) and the single brand action | Decorative tints are neutral | Amber only for "needs revision / needs attention" | Use blue or green as ornament |
| 4 | **Tables are tables** | Comparable records use rows and columns | Card only when an item is a self-contained unit with its own actions (§19) | Users and teams as a table | Wrap each user row in a rounded shadowed card |
| 5 | **Borders before shadows** | Structure is drawn with 1px lines; elevation only for things that float | Only overlays get shadow | `border` on a panel | `shadow-sm` on every card |
| 6 | **Every control is named** | Visible label, programmatic association, description and error wiring | Form primitives make the unlabelled case impossible to write | `<Field label="Cycle">` | `<Label>` next to an `<input>` with no `id` |
| 7 | **Motion explains state** | Animate only entry/exit of things that appear, and state change feedback | ≤200 ms, opacity/transform only, reduced-motion safe | Dialog fades in | Page-load fade, hover lifts, looping pulses |
| 8 | **Honest data** | The UI never implies certainty the system does not have | Unverified location stays labelled unverified; draft vs submitted always visible | Keep "location is not verified" copy | Show a green check for self-reported data |
| 9 | **One product** | The same job has the same component in all three roles | Status, empty, error, loading and form patterns are shared | One `StatusBadge` registry | Faculty and student pages each styling "needs revision" |

---

## 4. Brand Direction

**Evidence:** none authoritative (§2). The institution's name appears as text only.

| Item | Decision |
|---|---|
| Wordmark | Text: "CHRIST University" (as today) + product name "Service Learning". No logo asset is invented. A slot is reserved: a 32×32 mark at the sidebar head (see §32 D1) |
| Brand palette | **PROPOSED**, kept equal to the existing code value so nothing changes visually until the university supplies an official colour |
| Brand tokens | `brand-primary`, `brand-primary-strong`, `brand-subtle` (below) |
| Rule | Components MUST consume semantic tokens (§5), never brand tokens or raw HSL. Semantic `primary` maps to `brand-primary`. Swapping the brand colour is then a three-line change |
| Tone of voice | Plain, sentence case, institutional; second person for students ("Your next report is due…") |
| Imagery | None required. No illustrations, photos or stock art. Empty states use a single 20px lucide icon |

| Brand token | Light (PROPOSED) | Dark (PROPOSED) | Note |
|---|---|---|---|
| `brand-primary` | `217 91% 33%` `#0842a1` | `217 91% 66%` `#5996f7` | = existing `--primary` light; dark adjusted for 6.0:1 on surface *measured* |
| `brand-primary-strong` | `217 91% 26%` | `217 91% 74%` | hover/pressed |
| `brand-subtle` | `214 100% 96%` | `217 60% 17%` | selected nav item, selected calendar day background |

---

## 5. Color System

### 5.1 Neutral ramp (slate, PROPOSED = existing slate)

| Step | Light | Dark |
|---|---|---|
| `neutral-0` | `0 0% 100%` | `222 40% 11%` |
| `neutral-50` | `210 40% 98%` | `222 40% 9%` |
| `neutral-100` | `210 40% 96%` | `222 32% 15%` |
| `neutral-200` | `214 32% 91%` | `217 25% 20%` |
| `neutral-500` | `215 16% 47%` | `215 16% 60%` |
| `neutral-700` | `215 19% 35%` | `215 20% 68%` |
| `neutral-950` | `222 84% 5%` | `210 40% 98%` |

### 5.2 Semantic tokens

Naming: kebab-case CSS variables, HSL triplets without `hsl()` (as today). Existing names are kept where the meaning is unchanged to ease migration (`background`, `foreground`, `card`→`surface`, etc. — mapping in §25).

| Token | Purpose | Light | Dark | Foreground pair / contrast | Use | Must NOT |
|---|---|---|---|---|---|---|
| `background` | Page canvas | `210 40% 98%` | `222 40% 9%` | `foreground` 16:1+ | `<body>`, app shell behind panels | Fill of cards or controls |
| `surface` | Panels, tables, forms | `0 0% 100%` | `222 40% 11%` | `foreground` | Card, table, dialog body, input fill | Page canvas |
| `surface-raised` | Floating layers | `0 0% 100%` | `222 36% 14%` | `foreground` | Popover, dropdown, dialog, toast, tooltip (with shadow, §10) | In-page panels |
| `surface-sunken` | Recessed areas | `210 40% 96%` | `222 32% 15%` | `foreground` | Table header row, code/ID chips, upload drop zone, read-only fields | Interactive hover (use `hover`) |
| `hover` | Hover/pressed wash for rows, ghost buttons | `210 40% 94%` | `217 25% 20%` | `foreground` | Row hover, ghost hover, menu item hover | Selection (use `selected`) |
| `selected` | Selected row / nav item / day | `214 100% 96%` | `217 60% 17%` | `primary-text` | Active nav, selected list item, selected date | Hover |
| `foreground` | Primary text | `222 84% 5%` | `210 40% 98%` | on `background`/`surface` ≥ 16:1 | Body, titles | Placeholder |
| `foreground-muted` | Secondary text, labels, captions | `215 19% 35%` | `215 20% 68%` | **7.1:1 on `background`, 7.4:1 on `surface`** light; **7.6:1** dark *measured* | Descriptions, helper text, metadata | Disabled (use `disabled-foreground`) |
| `border` | Structural dividers, card edges | `214 32% 88%` | `217 25% 28%` | decorative (non-text) | Card edges, row dividers, separators | Control boundary (use `border-strong`) |
| `border-strong` | Boundary of interactive controls | `215 16% 56%` | `215 15% 45%` | **3.43:1** on white light; **3.52:1** dark *measured* (WCAG 1.4.11 ≥ 3:1) | Input, select, checkbox, radio outline | Dividers |
| `primary` | Brand action fill | `217 91% 33%` | `217 91% 66%` | `primary-foreground`: white on `#0842a1` **9.10:1** *measured*; dark: `222 40% 9%` on `#5996f7` ≥ 6:1 | Primary button, links, focus accents | Status |
| `primary-foreground` | Text on `primary` | `0 0% 100%` | `222 40% 9%` | see above | Primary button label | Body text |
| `primary-text` | Brand-coloured text and icons on light surfaces | `217 91% 33%` | `217 91% 72%` | 8.7:1 on `background` *measured* (light) | Links, selected nav label | Large fills |
| `secondary` | Quiet button fill | `210 40% 96%` | `222 32% 15%` | `secondary-foreground` `222 47% 11%` **16.3:1** *measured* | Secondary button | Selection |
| `secondary-foreground` | Text on `secondary` | `222 47% 11%` | `210 40% 98%` | | | |
| `focus` | Focus ring | `217 91% 33%` | `217 91% 66%` | **9.1:1** on white; 6.0:1 on dark surface *measured* | Ring on every focusable element (§24) | Hover |
| `disabled` | Disabled fill | `210 40% 96%` | `222 30% 15%` | | Disabled control background | |
| `disabled-foreground` | Disabled text/icon | `215 14% 52%` (3.57:1 on `disabled` — intentionally exempt, WCAG 1.4.3 inactive components) | `215 12% 55%` (4.55:1) | | Disabled label | Any enabled content |
| `overlay` | Dialog / drawer backdrop | `222 47% 11% / 0.5` | `0 0% 0% / 0.6` | | Behind dialogs and drawers | Popovers (no backdrop) |

### 5.3 Status tokens (four per status)

Every status provides **five** values so no component has to guess: `solid` (filled indicator / destructive button), `solid-foreground`, `subtle` (background), `text` (readable on `subtle` and `surface`), `border`, `icon`.

| Status | Token | Light | Dark | Contrast *measured* |
|---|---|---|---|---|
| **Warning** | `warning-subtle` | `48 96% 92%` `#fef6d7` | `38 70% 14%` | — |
| | `warning-text` | `32 95% 22%` `#6d3c03` | `45 93% 72%` | **8.46:1** on subtle; 9.15:1 on white; dark **9.90:1** |
| | `warning-icon` | `32 90% 36%` `#ae6109` | `45 93% 65%` | **4.28:1** on subtle (UI ≥ 3:1 ✔) |
| | `warning-border` | `36 85% 42%` `#c67d10` | `38 70% 38%` | **3.05:1** on subtle (UI ≥ 3:1 ✔) |
| | `warning-solid` | `38 92% 50%` | `45 93% 65%` | **2.14:1 vs white — NOT usable as text or as the only indicator** |
| | `warning-solid-foreground` | `32 95% 12%` | `38 92% 10%` | dark text on amber fill |
| **Danger** | `danger-subtle` | `0 86% 97%` | `0 55% 16%` | — |
| | `danger-text` | `0 72% 40%` `#af1d1d` | `0 90% 78%` | **6.30:1** on subtle; 6.95:1 on white; dark **7.43:1** |
| | `danger-icon` / `danger-border` | `0 72% 45%` / `0 65% 55%` | `0 80% 70%` / `0 55% 40%` | icon ≥ 4.5:1 |
| | `danger-solid` / `-foreground` | `0 72% 42%` / `0 0% 100%` | `0 62% 50%` / `0 0% 100%` | Destructive button; ≥ 5.5:1 |
| **Success** | `success-subtle` | `138 76% 95%` | `142 50% 13%` | — |
| | `success-text` | `142 72% 24%` `#116931` | `142 65% 72%` | **6.32:1** on subtle; dark **9.37:1** |
| | `success-icon` / `success-border` | `142 72% 30%` / `142 55% 40%` | `142 60% 60%` / `142 45% 32%` | icon ≥ 4.5:1 |
| | `success-solid` | `142 72% 28%` | `142 70% 45%` | White on solid ≥ 5:1 |
| **Info** | `info-subtle` | `214 100% 96%` | `217 60% 17%` | — |
| | `info-text` | `217 91% 36%` `#0848af` | `214 95% 78%` | **7.34:1** on subtle; dark **8.08:1** |
| | `info-icon` / `info-border` | `217 91% 40%` / `217 70% 55%` | `214 90% 70%` / `217 55% 40%` | |

**Measured failures in the current palette (justification for replacement):**
`text-warning-foreground` on white **1.11:1**; `warning-muted-foreground` on `warning-muted` **3.76:1** (fails AA for text — so even the "correct" existing token is not enough); `text-destructive` on white **3.76:1**; `text-info` **3.63:1**; `text-success` **3.35:1**.

### 5.4 Warning — concrete rules (resolves N1 F-10)

| Element | Token | Rule |
|---|---|---|
| Warning badge | bg `warning-subtle`, text `warning-text`, 1px border `warning-border`, leading icon `warning-icon` | Text **8.46:1** |
| Inline warning / alert | bg `warning-subtle`, 1px `warning-border`, icon `warning-icon`, title and body `warning-text` | |
| Faculty "needs attention" row marker | 2px left bar `warning-border` + icon `warning-icon` + text label "Needs attention" in `foreground` | Never colour alone |
| Attention count | `warning-subtle` pill with `warning-text` digits | |
| Warning as a button fill | Not allowed. Use `primary` or `secondary` | |
| Text on `warning-solid` | `warning-solid-foreground` only; `warning-solid` is for ≤ 8px dots and chart marks, never the sole carrier of meaning | |

**Use warning for:** NEEDS_REVISION, overdue/closing-soon periods, missing evidence, data needing attention. **Never for:** generic emphasis, "new", decorative highlights.

### 5.5 Decorative vs status colour

Decorative surfaces are neutral (`surface-sunken`, `border`). The brand blue is used for the single primary action per view region, links and selection. Green/amber/red/blue-info hues MUST NOT appear without a status meaning and an accompanying text label or icon.

### 5.6 Chart / data colours

Not needed now. If added (`dataviz`), derive from neutral + `primary` + status tokens only; open decision D9.

---

## 6. Typography

| Item | Decision |
|---|---|
| Family | `Inter` (kept). Stack: `Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` |
| Loading | `next/font/google` with `display: 'swap'`, `subsets: ['latin']`, exposed as a CSS variable `--font-sans`. Variable font, so no per-weight requests. Adjust-font-fallback (Next default) prevents layout shift |
| Mono | System mono stack, used only for registration numbers, IDs, coordinates: `ui-monospace, "SF Mono", Menlo, Consolas, monospace`, with `tabular-nums` |
| Numerals | `font-variant-numeric: tabular-nums` on all Data styles, table numeric columns, dates and counts |
| Weights | 400 regular, 500 medium, 600 semibold. 700 is not used |
| Case | Sentence case everywhere. `uppercase` only for Overline |
| Minimum size | 13px (`text-xs`, `text-caption`). `text-[10px]`/`[11px]` MUST NOT be used |

| Style | Size / line-height | Weight | Tracking | Usage |
|---|---|---|---|---|
| Display | 36 / 44 (`2.25rem/2.75rem`) | 600 | −0.02em | Login brand panel only |
| H1 | 28 / 36 | 600 | −0.015em | Page title (exactly one per page) |
| H2 | 20 / 28 | 600 | −0.01em | Section title |
| H3 | 16 / 24 | 600 | 0 | Card/panel title, dialog title |
| H4 | 14 / 20 | 600 | 0 | Sub-group title inside a panel |
| Body Large | 16 / 24 | 400 | 0 | Lead paragraph, empty-state message |
| Body | 14 / 20 | 400 | 0 | Default text, table cells, form values (16px on touch inputs, see §14) |
| Body Small | 13 / 18 | 400 | 0 | Secondary descriptions |
| Label | 14 / 20 | 500 | 0 | Form labels, button text, nav items, table headers |
| Label Small | 12 / 16 | 500 | 0.01em | Badges, chips, small buttons |
| Caption | 12 / 16 | 400 | 0 | Helper text, timestamps, field descriptions |
| Overline | 12 / 16 | 600 | 0.06em, uppercase | Section eyebrow, **max one per page** |
| Data Large | 28 / 32 | 600 | −0.01em, tabular | Single headline number (stat) |
| Data Medium | 20 / 28 | 600, tabular | 0 | Secondary numbers |
| Data Small | 14 / 20 | 500, tabular | 0 | Table numerics, counts |

Heading rules: levels are semantic and independent of style. A `Heading` component takes `level` and `size` separately. Never skip levels. The header/brand text is not a heading.

---

## 7. Spacing

Base unit **4px**. Allowed scale (Tailwind steps): `1 (4)`, `2 (8)`, `3 (12)`, `4 (16)`, `5 (20)`, `6 (24)`, `8 (32)`, `10 (40)`, `12 (48)`, `16 (64)`. Values outside the scale (e.g. `p-7`, `gap-[13px]`) MUST NOT be used; exceptions: borders (1/2px), icon optical alignment ≤ 1px, `min-h` for touch targets.

| Context | Value |
|---|---|
| Control internal padding | x `12` (input/select), `16` (button md); y per height |
| Control height | sm 32 · md 36 · lg 40 · touch 44 (§14) |
| Label → control | 6 (`1.5`)… use `2` (8) for consistency |
| Control → helper/error | 4 |
| Field → field | 20 (`5`) in forms; 12 (`3`) in dense forms |
| Form section → section | 32 |
| Card/panel padding | 20 desktop, 16 mobile; dense 12 |
| Panel header → body | 16 |
| Section → section (page) | 32 |
| Page gutter | 16 (mobile) · 24 (≥ 640) · 32 (≥ 1024) |
| Page title block bottom | 24 |
| Dashboard grid gap | 16 mobile, 24 desktop |
| Table cell | y 10→ use 12, x 16; dense: y 8, x 12 |
| Inline icon ↔ text | 8 (6 in Label Small) |
| Action group gap | 8 |
| Toolbar/filters gap | 12 |

Dense data contexts (tables ≥ 20 rows, admin lists) may use the dense row (8/12). Nothing else may be denser.

---

## 8. Shape / Radius

Scale (replaces mixed `rounded-md/lg/xl/2xl`):

| Token | px | Components |
|---|---|---|
| `radius-none` | 0 | Table cells, dividers, full-bleed page headers |
| `radius-sm` | 4 | Checkbox, small chips, tooltip, calendar day cell hover |
| `radius-md` | 6 | Button, input, select, textarea, nav item, dropdown item, tab trigger |
| `radius-lg` | 8 | Card/panel, popover, dropdown, alert, toast, upload zone |
| `radius-xl` | 12 | Dialog, drawer (inner edge on bottom sheet), mobile bottom sheet top corners |
| `radius-full` | 9999 | Radio, switch, avatar, status badge, count pill, spinner, progress bar track |

Rules: sharp/subtle = tables and dividers; moderately rounded = controls and containers; strongly rounded = dialogs only; pills = **status badges, count pills, radios/switches, avatars only**. Buttons are never pills. `--radius` stays `0.5rem` to retain existing `lg/md/sm` aliases; `rounded-xl`/`2xl` on cards is removed.

---

## 9. Borders

| Use | Width | Colour |
|---|---|---|
| Panel, card, table container, divider | 1px | `border` |
| Control boundary (input, select, textarea, checkbox, radio, switch off-state) | 1px | `border-strong` |
| Control hover | 1px | `foreground-muted` |
| Focus | 2px ring (§24), border colour becomes `focus` | `focus` |
| Error | 1px border + 1px inner ring, `danger-border` | `danger-border` |
| Disabled | 1px | `border` (control fill `disabled`) |
| Status alert/banner | 1px `*-border` | status |
| Row divider | 1px, between rows only (`divide-y`), no outer double border | `border` |
| Left accent bar (attention) | 2px | `warning-border` / `danger-border` |

Borders replace shadows for every in-page container. Never combine border + shadow on in-page containers.

---

## 10. Elevation

| Level | Name | CSS (PROPOSED) | Used by |
|---|---|---|---|
| 0 | none | none | Page, panels, cards, tables, inputs, buttons, sticky header (border-bottom only) |
| 1 | low | `0 1px 2px hsl(222 47% 11% / 0.08)` | Dropdown, popover, tooltip |
| 2 | medium | `0 4px 12px hsl(222 47% 11% / 0.12)` | Toast |
| 3 | high | `0 12px 32px hsl(222 47% 11% / 0.18)` | Dialog, drawer |

Dark mode: same geometry, opacity ×1.5, plus the `surface-raised` lightness step carries the layer. No coloured shadows, no inner shadows, no `shadow-xl`. Sticky header and sidebar use a 1px border, not a shadow, and **no `backdrop-blur`** (removes the compositing cost and the `fixed` containing-block pitfall that forced the toast portal).

---

## 11. Iconography

| Item | Decision |
|---|---|
| Library | `lucide-react` stays. One library only |
| Sizes | 14 (inside Label Small/badges), 16 (default, buttons, inputs, nav), 20 (alert/feedback, empty state), 24 (rare: page-level empty/error) |
| Stroke | Lucide default 2; 1.75 allowed at 20+. Do not mix |
| Icon + text gap | 8px (6 in badges) |
| Icon-only button | Visible control 36 (desktop) / 44 (touch) with accessible name and Tooltip |
| Colour | `currentColor`. Status icons use `*-icon` tokens |
| Decorative | `aria-hidden="true"` unless the icon is the only content, then the button has an accessible name |

| Group | Icons |
|---|---|
| Navigation | `LayoutDashboard`, `FolderKanban` (projects), `ClipboardList` (progress), `MapPinned` (visits), `Users` (teams/accounts), `CalendarRange` (cycles/periods), `FileText` (reports), `Bell` |
| Actions | `Plus`, `Pencil`, `Trash2`, `Download`, `Upload`, `Save`, `Search`, `X`, `ChevronLeft/Right/Down` |
| Status | `Clock` (pending/proposed), `PlayCircle`→`CircleDot` (active), `CheckCircle2` (approved/completed/success), `AlertTriangle` (warning/needs revision), `XCircle` (rejected/danger), `Info`, `Lock` (closed), `FileEdit` (draft), `CircleSlash` (inactive) |
| Feedback | `CheckCircle2`, `AlertTriangle`, `XCircle`, `Info` |
| Empty state | one 20/24px neutral icon, no tile |

Do **not** use icons: as sole signal of status; before every nav label of a list that has > 6 items; decoratively in headings; on every table cell; for the primary CTA when the verb is clear ("Submit report" needs none).

---

## 12. Motion System

Technology-independent. All values are tokens; implementation may be CSS transitions/keyframes.

| Token | Value |
|---|---|
| `duration-instant` | 0 ms |
| `duration-fast` | 120 ms |
| `duration-normal` | 180 ms |
| `duration-slow` | 280 ms (drawer, toast only) |
| `ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` (enter, state change) |
| `ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` (exit, 0.8× the enter duration) |
| `ease-linear` | spinners/progress only |

| Motion | Class | Spec |
|---|---|---|
| Hover/active colour change (button, row, nav, link) | REQUIRED | `background-color, color, border-color` · `fast` · `ease-standard` |
| Focus ring | REQUIRED | Appears immediately (`instant`). No fade |
| Tooltip | REQUIRED | Opacity 0→1 · `fast` · open delay 400 ms, close delay 0 · no movement |
| Popover / dropdown | REQUIRED | opacity + `translateY(−4px→0)` · `fast` · origin by placement |
| Dialog | REQUIRED | Backdrop opacity · `normal`; panel opacity + `scale(0.98→1)` · `normal` |
| Drawer / mobile nav | REQUIRED | `translateX(−100%→0)` · `slow` enter, `normal` exit; backdrop opacity · `normal` |
| Toast | REQUIRED | Keep existing `toast-in/out` (0.25 s, 12px translateY), progress bar `toast-progress`. Retime to `normal`/`exit` |
| Loading spinner | REQUIRED | Rotate · linear · 800 ms. In reduced motion: static icon + text "Loading…" |
| Skeleton | OPTIONAL | Static `surface-sunken` blocks. A shimmer is PROHIBITED; one low-amplitude opacity pulse (1 → 0.6, 1.4 s) is allowed only when not reduced-motion |
| Accordion / disclosure | OPTIONAL | height · `normal`; skip if content is short |
| List item enter/exit (notifications) | OPTIONAL | opacity · `fast` |
| Calendar month change | OPTIONAL | none by default (instant content swap) |
| Progress bar value change | OPTIONAL | width · `normal` |
| Page transitions | PROHIBITED | No route fade/slide. Remove all `animate-in fade-in` |
| Hover lift/scale/shadow growth | PROHIBITED | |
| Chevron slide on hover (`translate-x-1`) | PROHIBITED (remove) | |
| Looping decorative animation, parallax, scroll-triggered reveal, number count-up, `animate-pulse` on text | PROHIBITED | |
| Theme-toggle icon rotate | PROHIBITED (instant swap) | |

**Reduced motion** (`@media (prefers-reduced-motion: reduce)`): all `transform` and `height` animation → `duration-instant`; opacity transitions reduced to `fast` or instant; spinners replaced by static icon + text; toast uses opacity only; skeleton static; no auto-scrolling smooth behaviour. The existing toast fallback timers already tolerate animation events that never fire and MUST be kept.

---

## 13. Responsive System

| Tier | Width | Tailwind | Layout |
|---|---|---|---|
| Mobile | < 640 | default | Single column; drawer nav; 16px gutter |
| Tablet | 640-1023 | `sm`/`md` | Single main column with 2-col grids for stats and forms; drawer nav (rail not shown) |
| Laptop | 1024-1535 | `lg`/`xl` | Rail visible (232px); content fills the remaining width, no max-width |
| Wide | >= 1536 | `2xl` | Content still fills the width; pages with a main body plus a secondary list switch to two columns |

Content is never capped. Readable line length is kept on the text itself (`max-w-prose` on paragraphs and descriptions), not on the page or on tables and forms.

Navigation switches at **`lg` (1024px)**, not `md` (the current `md` break leaves tablets with a cramped top nav). The existing `md:`-only usage is replaced.

| Element | Mobile | Tablet | Laptop+ |
|---|---|---|---|
| Sidebar | Hidden; drawer | Hidden; drawer | Persistent 232px, sticky full height |
| Header | 56px: menu button, product name, bell, avatar menu | 56px, same | 56px: breadcrumb/page context left; bell, theme, avatar menu right (no brand; brand lives in sidebar) |
| Page header | Stacked: title, description, actions below as full-width primary + overflow menu | Title left, actions right | same |
| Tables | Convert to stacked rows ("row cards") under 640: key columns shown, others in a disclosure; **wide tables (team create grid) scroll horizontally inside a bordered container with a sticky first column** | Table with horizontal scroll fallback | Full table |
| Cards / stat grids | 1 col (stats 2×2) | 2 cols | 3–4 cols |
| Forms | Single column; labels above; 16px input text; full-width actions in sticky bottom bar when form > 1 screen | Single column max-w 640 | One or two columns; max-w 720 for single forms |
| Dialogs | Become bottom sheets (full width, `radius-xl` top, max-h 90dvh) | Centered, width 480–560 | Centered, 480 (confirm) / 560 (form) / 720 (wide) |
| Calendars | DatePicker opens as bottom sheet with 44px day cells | Popover | Popover, 36px cells |
| Filters | Collapsed behind one "Filters" button into a sheet; active filters as chips | Inline row, wrap | Inline row |
| Action groups | Primary full-width; secondary in "More" menu; destructive never first | Inline | Inline, primary rightmost |
| Tabs | Horizontal scroll, no wrapping, active tab scrolled into view | Same | Same |
| Breadcrumbs | Show parent only ("‹ Teams") | Full trail, collapse middle | Full trail |
| Notifications | Panel is a full-screen sheet; toast spans width above the safe area | Popover 384px | Popover 384px |

Touch targets: ≥ 44×44 CSS px for any control on screens < 1024 (achieved via padding/hit-area, visuals may stay 36). Desktop minimum 32×32 (WCAG 2.5.8 AA 24px satisfied).

### 13.1 Mobile navigation — decision

**Pattern: off-canvas left drawer** (the same sidebar content), below `lg`.

| Property | Specification |
|---|---|
| Trigger | `IconButton` "Open navigation" (`Menu` icon) at the left of the 56px header; `aria-expanded`, `aria-controls="app-drawer"`; 44×44 |
| Opening | Slides in from the left, width `min(86vw, 320px)`, `surface-raised`, elevation 3, `duration-slow` + `ease-standard`; backdrop `overlay` fades in. Body scroll locked |
| Contents | Product name, role label, grouped nav links (§20), user block with Sign out at the bottom. Same items and order as desktop |
| Semantics | `role="dialog"` `aria-modal="true"` `aria-label="Main navigation"`; contains `<nav aria-label="Main">` |
| Focus | On open, focus moves to the first nav link (or the close button). Tab/Shift-Tab trapped inside. On close, focus returns to the trigger |
| Closing | Close button (top right, 44×44), Escape, backdrop tap, **selecting a link** (closes then navigates), route change, resize to ≥ 1024. Edge swipe is optional, not required |
| Selection | Current page link has `aria-current="page"` + `selected` background + 2px `primary` left bar |
| Scroll | Drawer content scrolls independently (`overflow-y-auto`); page behind does not |
| Notifications/theme | Remain in the header, not the drawer |
| Reduced motion | Appears without slide (instant), backdrop instant |
| Desktop | The drawer unmounts at `lg` and the persistent sidebar renders the same item list from one config |

---

## 14. Core Primitives

Common rules: all form primitives accept an `id`, are rendered through `Field` (§14.0), expose `invalid`, and forward refs. Heights: sm 32, md 36 (default), lg 40; at < 1024 all interactive controls present at ≥ 44 hit area. Focus: 2px ring `focus` with 2px offset on `background` (replaces `ring-1`). Disabled: `disabled` fill, `disabled-foreground`, `cursor-not-allowed`, **no opacity hack**; disabled controls remain in tab order only if they carry explanation (use `aria-disabled` + tooltip-less reason text instead of silently disabling submit).

### 14.0 Field (new, mandatory wrapper)

| Anatomy | Label (Label style) · optional "(optional)" or required marker · control · description (Caption) · error (Caption `danger-text` + icon) |
|---|---|
| Behaviour | Generates a stable `id` (`useId`), sets `htmlFor`, `aria-describedby` (description + error ids), `aria-invalid`, `aria-required`. The label MUST always be visible (no placeholder-as-label). A control rendered outside `Field` MUST carry `aria-label` |
| Required | Mark **optional** fields with "(optional)" text; required is the default and gets no asterisk. Native `required` retained; `noValidate` on the form with our own validation summary (§15) |
| Group | `FieldGroup`/`fieldset` + `legend` for radios, checkboxes, date ranges, location pairs |

### 14.1 Button

| Variant | Fill / text / border | Use |
|---|---|---|
| `primary` | `primary` / `primary-foreground` / none | One per view region: the main task |
| `secondary` | `secondary` / `secondary-foreground` / `border` | Standard secondary |
| `outline` | `surface` / `foreground` / `border-strong` | Alternatives next to primary |
| `ghost` | transparent / `foreground` / none; hover `hover` | Toolbars, "Back" |
| `destructive` | `danger-solid` / white | Irreversible actions, only inside ConfirmDialog or clearly separated |
| `link` | none / `primary-text`, underline on hover | Inline in prose |

Sizes `sm 32 · md 36 · lg 40`; `icon` square equals height. States: default, hover (`primary` → strong), focus, active (darker one step), `loading` (spinner replaces leading icon, label stays, width fixed, `aria-busy="true"`, click ignored but focus kept), disabled. No shadow in any variant. Radius `md`. Label style, no uppercase. Never two `primary` buttons adjacent.

### 14.2 IconButton
Ghost by default, square. REQUIRES `aria-label` (type-enforced) and a Tooltip. 36 desktop / 44 touch.

### 14.3 Link
`primary-text`, underlined on hover and focus, always underlined within running text. External: trailing `ExternalLink` icon 14px and `rel="noopener"`.

### 14.4 Input
Height 36; padding-x 12; fill `surface`; border `border-strong`; text Body (16px at < 1024 to prevent iOS zoom); placeholder `foreground-muted` at 60% max (placeholder is a hint only, never the label). States: hover (border `foreground-muted`), focus, invalid (`danger-border` + icon at right), disabled, read-only (`surface-sunken`, no border-strong, still focusable). Adornments: leading icon, trailing unit/clear. Numeric/ID: `inputMode`, `autoComplete` set deliberately.

### 14.5 Textarea
As Input; min 3 rows; vertical resize only; character counter in Caption when `maxLength` is set ("120 / 1000", turns `warning-text` at 90%).

### 14.6 Select
Replaces the 6 native selects. Trigger looks like Input with a trailing `ChevronDown`; options in a popover listbox (`surface-raised`, radius lg, max-h 288, scroll). Keyboard: Enter/Space/↓ opens, type-ahead, ↑↓ Home End, Esc closes returning focus, Enter selects. Selected option shows a leading check. **Mobile:** ≤ 7 options → popover; otherwise bottom sheet. **Native `<select>` fallback is allowed on touch devices** only if the visual open state is unreachable to style (decision D7). Empty option is explicit ("Select a cycle…" placeholder in muted). Searchable variant only for faculty lists > 15 (defer, D7).

### 14.7 Checkbox / 14.8 Radio / 14.9 Switch
16px box (radius sm), radio 16px circle, switch 36×20 track. Hit area ≥ 44 on touch via label padding. Label to the right, clickable. Checkbox supports indeterminate. Switch means an immediate effect (no Save); otherwise use Checkbox. Currently unused in the app; build only when a screen needs them (account active toggle is the first candidate — D8).

### 14.10 Label
Label style. Always associated with its control. No uppercase labels except Overline.

### 14.11 Badge
Non-interactive `span`, Label Small, height 24, padding-x 10, `rounded-md`. Variants only: `neutral`, `info`, `success`, `warning`, `danger`, plus `outline` for plain tags. Subtle fill + `*-text` + transparent border + optional leading 12px icon.

### 14.12 StatusBadge (one registry)
Single table maps domain status → tone, icon, label. Replaces the string `switch`. **Text label is always shown.**

| Status | Label | Tone | Icon |
|---|---|---|---|
| DRAFT | Draft | neutral | `FileEdit` |
| PROPOSED | Proposed | neutral | `Clock` |
| PENDING | Pending | neutral | `Clock` |
| SUBMITTED | Submitted | info | `Send` |
| IN_PROGRESS / ACTIVE | In progress / Active | info | `CircleDot` |
| NEEDS_REVISION | Needs revision | **warning** | `AlertTriangle` |
| APPROVED | Approved | success | `CheckCircle2` |
| REVIEWED | Reviewed | success | `CheckCircle2` |
| COMPLETED | Completed | success | `CheckCircle2` |
| REJECTED | Rejected | **danger** | `XCircle` |
| OPEN (period) | Open | info | `CircleDot` |
| CLOSED (period/cycle) | Closed | neutral | `Lock` |
| INACTIVE (account) | Inactive | neutral | `CircleSlash` |

An unknown status MUST render neutral with the raw label, not silently an unrelated icon. Do not pass one domain's status as another's (N1: INACTIVE → `'PENDING'`).

### 14.13 Card
Radius lg, 1px `border`, `surface`, no shadow, padding 20 (16 mobile). Parts: Header (H3 + optional description + optional action), Content, Footer (border-top, right-aligned actions). `as` and heading level are props. See card rules §19.

### 14.14 Separator
1px `border`, horizontal/vertical, `role="separator"` only when meaningful, else `aria-hidden`.

### 14.15 Progress
Linear 8px track `surface-sunken` radius full, fill `primary` (or `success-solid` at 100%). `role="progressbar"`, `aria-valuenow/min/max`, label and "n of m" text always visible. Indeterminate for unknown (static bar in reduced motion).

### 14.16 Skeleton
Rect/line blocks `surface-sunken`, radius md, sized to the final content so layout does not shift. Container `aria-busy="true"`, plus a single visually hidden "Loading…" `role="status"`. Used for: page first load, table rows, cards. Not for buttons or < 300 ms operations.

### 14.17 EmptyState
Neutral 20px icon, H3, Body (`foreground-muted`) one sentence explaining the state and what to do, optional one action. Inside a bordered dashed container only on full-page empties; in lists, just text + action, `py-12` max. No 64px icon tile.

### 14.18 ErrorState
`XCircle`/`AlertTriangle` icon with `*-icon`, H3 "Couldn't load teams", Body with cause in plain words, `Try again` button; `role="alert"` on the title region; keep the page header visible above it. `min-h` 240 not 400.

### 14.19 SuccessState
For terminal completion only (submitted report, uploaded evidence batch): `CheckCircle2` `success-icon`, H3, Body, next action. Transient success is a Toast or inline `role="status"`, not this.

---

## 15. Feedback System

| Type | Severity | Icon | Surface | Text | Placement | Dismiss | Duration / persistence | A11y | Mobile |
|---|---|---|---|---|---|---|---|---|---|
| Inline error (field) | danger | `XCircle` 14px | none | `danger-text`, Caption | under control, 4px | none (clears on fix) | until corrected | `aria-describedby`, control `aria-invalid="true"` | same |
| Inline success | success | `CheckCircle2` 14px | none | `success-text`, Caption | under control or beside button | auto-hide 4 s or on next edit | transient | `role="status"` | same |
| Form error summary | danger | `XCircle` | `danger-subtle` + 1px `danger-border`, radius lg | `danger-text` title + list of links to fields | top of form | none | until resubmit | `role="alert"`, focus moved to it on failed submit | same |
| Alert (inline block) | info / success / warning / danger | per status 20px | `*-subtle` + 1px `*-border` | title `*-text` 600, body `foreground` | inside content, above affected region | optional `X` for info/success | persistent while condition holds | `role="alert"` for danger/warning that arrive after load; `role="status"` otherwise; static alerts present at load have no live role | full width |
| Warning | warning | `AlertTriangle` | as Alert | `warning-text` | | | persistent | as Alert | |
| Info | info | `Info` | as Alert | `info-text` | | optional | | `role="status"` | |
| Banner | danger / warning / info | status | full-width strip under the header, 1px bottom border, no radius | | page top | dismiss for info only | persistent (e.g. "Connection lost — reconnecting", "Your session expires in 5 min") | `role="status"` (`alert` for danger) | single line + action, wraps |
| Toast | info / success / danger | status | `surface-raised`, 1px `border`, left 3px status bar, elevation 2, radius lg | title Label, body Body Small | bottom-right desktop (24px inset), bottom-center on mobile above safe area, width `min(92vw, 384px)` | `X` button (44px touch), swipe optional | success/info **5 s**, danger **8 s** or until dismissed when it carries an action; pause on hover/focus (as today); queue one at a time (as today) | container `aria-live="polite"` `role="region"`; danger toasts use `assertive`; never the only place an error appears; focus not stolen | does not cover the primary bottom action bar |

Rules:
- A server/validation error MUST appear inline next to its cause. A toast may duplicate but never replace it.
- Success after a navigation-causing save (e.g. team saved) is a Toast on the destination page.
- Same condition → same component in every role.
- **Prohibited:** `window.alert()`, `window.confirm()`, `window.prompt()`. Confirmations use ConfirmDialog (§16). The existing inline "Confirm delete / Cancel" pattern for evidence is replaced by the ConfirmDialog for consistency.
- Messages: say what happened and what to do, in sentence case, no "Oops", no exclamation marks.

---

## 16. Overlay System

Common: `surface-raised`; portaled to `body`; z-index tokens `z-sticky 40 · z-overlay 50 · z-popover 60 · z-toast 70 · z-tooltip 80`; open/close per §12.

| Overlay | Trigger | Placement / size | Padding · radius · elevation | Backdrop | Focus | Escape | Click-away | Keyboard | Mobile |
|---|---|---|---|---|---|---|---|---|---|
| **Tooltip** | hover (400 ms) and **keyboard focus**; not touch | above, auto-flip, 8px gap; max-w 240 | 6×8 · sm · 1 | none | stays on trigger; tooltip is `role="tooltip"` linked by `aria-describedby` | closes | n/a | no focusable content | Not shown on touch. Anything essential has a visible label instead |
| **Popover** (notification panel, date pickers, filter) | click/Enter on trigger | bottom-start, collision-aware, 8px gap; width by content (notification 384) | 16 · lg · 1 | none | Moves into popover on open (first focusable or container); returns to trigger on close; not trapped (Tab leaves and closes) | closes + returns focus | closes | Tab order natural | Full-screen sheet for notification panel; bottom sheet for pickers |
| **Dropdown menu** (user menu, row "More") | click/Enter/↓ on button | bottom-end, min-w 192 | 4 · lg · 1; items 36 high, 8×12, radius md | none | `role="menu"`, roving focus, first item focused | closes, focus to trigger | closes | ↑↓ Home End, type-ahead, Enter/Space activates | Bottom sheet list, items 44 high |
| **Dialog** | explicit button | centered; sm 400 / md 560 / lg 720; max-h 85dvh; body scrolls | 24 · xl · 3; header/footer 16–24 | `overlay` | Trapped; initial focus on first field or, for destructive, on **Cancel**; return focus to trigger; page behind `inert`, scroll locked | closes unless dirty form (then confirm) | closes only for non-form dialogs | Tab cycle; Enter submits form | Bottom sheet, full width, top corners xl, drag handle optional |
| **ConfirmDialog** | destructive/irreversible action | sm 400, centered | 24 · xl · 3 | `overlay` | Initial focus **Cancel**; title states the action and object | = Cancel | = Cancel (disabled while submitting) | Enter on focused button | Bottom sheet, buttons stacked, destructive last |
| **Drawer / Sheet** | nav button, "Filters", mobile pickers | left (nav, 320), right (details, 420), bottom (mobile pickers) | 0 content padding managed by parts · none (edge) · 3 | `overlay` | Trapped like Dialog | closes | closes | | |

ConfirmDialog copy: title "Delete this evidence file?", body names the consequence ("This can't be undone."), buttons "Cancel" and a verb ("Delete file"), never "OK/Yes". Required for: delete evidence, deactivate account, discard unsaved changes, and any action that signs someone out or removes data. **Tooltips MUST NOT hold task-critical information**; they name icon-only controls or add non-essential hints; essential text stays visible (e.g. a disabled "Submit" shows the reason in Caption beside it).

---

## 17. Date / Time System

Replaces: 4 `type="date"` (cycle and period start/end), 2 `type="datetime-local"` (visit date, evidence captured-at). Needs verification in implementation (D2): the exact API date shape. The UI value contract MUST stay: dates `YYYY-MM-DD`; date-times as ISO via `new Date(local).toISOString()`; visit date `≤ now`.

### 17.1 Shared principle
The control is a **segmented text input + calendar popover**, never a bare native input and never calendar-only. Users can always type. Calendar is an assistive view.

### 17.2 DatePicker

| Item | Spec |
|---|---|
| Trigger | Input-styled field, height 36/44, value as `12 Mar 2026`, placeholder `DD Mon YYYY`, trailing `CalendarDays` IconButton (the whole field also opens on click). Label via `Field` |
| Input representation | Typed entry accepted as `DD/MM/YYYY`, `D Mon YYYY` or ISO; normalised on blur to `D Mon YYYY`. Display is locale `en-IN`. Stored value `YYYY-MM-DD` |
| Popover | 336 wide, padding 12, radius lg, elevation 1, beneath the associated field (D3, resolved N2.7; was 296 in the N2.5 draft) |
| Header | `‹` previous month, **month + year as a button** (opens month/year grid), `›` next month. Prev/next 32×32 (44 touch) with labels "Previous month" |
| Year navigation | Month/year button toggles a 12-month grid, then a decade year grid; or `PageUp/PageDown` (month) and `Shift+PageUp/Down` (year) |
| Week | Monday-first (D3 RESOLVED). Labels `Mo Tu We Th Fr Sa Su`, Label Small, `foreground-muted`; `<th abbr>` full names |
| Day cell | 36×36 (44 touch), Data Small, radius sm. `role="grid"`, cells `role="gridcell"` with `aria-label="Thursday 12 March 2026"` |
| Today | 1px `border-strong` ring + `aria-current="date"` |
| Hover | `hover` fill |
| Selected | `primary` fill, `primary-foreground` text, `aria-selected="true"` |
| Focus | 2px `focus` ring (roving tabindex; one tab stop for the grid) |
| Disabled | `disabled-foreground`, no hover, `aria-disabled`; reason shown in field Caption ("Dates after today aren't allowed") |
| Outside month | Visible, `foreground-muted`, selectable; picking one moves the view to that month (D3 RESOLVED; hidden was rejected because it breaks ranges across a month boundary) |
| Footer | "Today" link-button, "Clear" if optional |
| Keyboard | Arrows ±1 day/±1 week, Home/End week start/end, PageUp/Down months, Shift+PageUp/Down years, Enter/Space select, Esc close and return focus |
| Validation | Min/max enforced in the grid and on typed input. Error text inline: "Enter a date like 12 Mar 2026", "End date must be on or after the start date" |
| Timezone | Dates are calendar dates, no zone. Show nothing. *N2.6 note: on the wire a date-only value is a UTC-midnight instant (`new Date('YYYY-MM-DD').toISOString()`), so display MUST format it with `timeZone: 'UTC'`; browser-zone formatting shifts the day in zones behind UTC. No server timezone policy exists.* |
| Mobile | Modal bottom sheet with scrim and close control, minimum 44px targets, month/year at top, Cancel and Apply (D3 RESOLVED; replaces the earlier "Done" button), input remains typeable with numeric keyboard |
| Apply model (D3) | Single DatePicker: picking a day applies immediately and closes the popover on desktop. DateRangePicker and DateTimePicker use Cancel and Apply. Mobile sheets always use Cancel and Apply |
| State encoding (D3) | Not by colour alone: selected is a filled block, today is an outline plus bold, unavailable is strikethrough. Range ends are filled with a rounded outer edge; the range interior is a tint with top and bottom rules. Focus is a 2px ring with a 1px gap. Day labels are full dates plus state, for example "Wed 18 Mar 2026, selected". Errors use an alert icon plus text. Colour changes are 120ms and off under reduced motion |

### 17.3 DateRangePicker
Two linked fields ("Start date", "End date" — each fully labelled and individually typeable) plus **one** shared calendar showing two months on ≥ 1024, one month below. Selecting start then end; a tap before the start begins again. Endpoints are `primary` filled with rounded outer ends; the interior is a tinted middle with structural top and bottom rules (D3 RESOLVED). Cancel and Apply on desktop and mobile; a summary row shows Start, End and day count. End < start → error on End. Presets: none (D3: no presets, recurrence, all-day, agenda, drag select). Mobile: two stacked fields, modal bottom sheet shows one month. Both inputs are individually reachable by keyboard; range wiring is `aria-describedby` "Start date must be before end date".

### 17.4 DateTimePicker
DatePicker field + adjacent TimePicker field, bound to one value, labelled as one group (`fieldset` + legend "Visit date and time"). Display `12 Mar 2026, 14:30`. Visit rule: future dates and times disabled; time list limited when date is today. Timezone: display in the user's browser zone and show the zone abbreviation as Caption ("IST") beside the time; store ISO UTC. Locale `en-IN`. Time is displayed in 24-hour form (`14:30`) with separate hour and minute fields and no AM/PM control (D3 RESOLVED; supersedes the earlier 12-hour proposal). The zone is shown explicitly beside the time, for example "IST (UTC+5:30)". Desktop: 336px popover with Cancel and Apply, date stacked above time. Mobile: modal bottom sheet, step 1 Date above step 2 Time, never side by side, 44px targets. Serialisation is unchanged: the picked local date and time becomes an ISO UTC instant; display uses browser-local time with the zone label.

### 17.5 TimePicker
Two separate fields, hour (`00`–`23`) and minute (`00`–`59`), no AM/PM (D3 RESOLVED; supersedes `hh:mm AM/PM`). Arrow keys step (±1; ±15 min with Shift), typing digits advances segments. Popover list in 15-minute steps (scrollable listbox, selected centred) for pointer users. Disabled times as in 17.4. Mobile: native-style wheel is NOT used; the list sheet with 44px rows. No seconds.

### 17.6 Calendar (standalone)
The grid in 17.2 as a primitive (`Calendar`), also used inline (non-popover) if a schedule view is added. It owns the keyboard model. No event dots in scope (D3).

All pickers: labelled via `Field`; `invalid` state; `readOnly` and `disabled`; value announced on selection via `aria-live="polite"` ("Selected 12 March 2026").

---

## 18. File Upload System

Must keep the evidence flow as simple as today (one file, optional caption/time/location). Limits from `lib/api/limits.ts`: photos (JPEG, PNG, WebP) and PDF 5 MB, audio (WebM, Ogg, MP3, M4A, WAV) 15 MB, video (WebM, MP4, MOV) 50 MB. In-app capture: "Add geotag photo" and "Record audio" (10 min). Video is upload only; a video over 50 MB shows a message, on pick and on submit, telling the user to compress or trim it and upload the smaller file.

| Item | Spec |
|---|---|
| Component | `FileUpload` (single file; multi later) |
| Zone | Bordered dashed `border-strong` area, `surface-sunken`, radius lg, min-h 112: icon `Upload` 20, **"Choose a file"** (button, real `<input type="file">` kept visually hidden but in the label) and "or drag it here" (desktop only). Helper: "Photo or PDF up to 5 MB, audio up to 15 MB, video up to 50 MB" |
| Picker | The visible "Choose a file" is a real `<button>`/label activating the input; keyboard operable; `accept` set from `EVIDENCE_ACCEPT_ATTRIBUTE` |
| Drag/drop | Drag-over: border `primary`, fill `brand-subtle`, text "Drop to upload". Not the only route |
| Selected | File row: type icon (`Image`/`FileText`), name (truncate with title-less full name in `aria-label`), size, `X` "Remove file" (44 touch). Image: 48px thumbnail preview (object URL, revoked on remove); PDF: icon only |
| Upload state | `uploading` → Progress bar if determinate, else indeterminate bar with "Uploading…" `role="status"`. **Current transport is `fetch`, which gives no upload progress** → ship indeterminate; determinate requires XHR/streams (D6) |
| Success | Row turns `success-subtle` with `CheckCircle2` and "Uploaded"; Toast "Evidence attached"; zone resets |
| Error | Row `danger-subtle`, message inline, `Retry` (keeps the file) and `Remove` |
| Invalid type | "Only photos (JPEG, PNG, WebP), PDF, video (WebM, MP4, MOV) or audio (WebM, Ogg, MP3, M4A, WAV) files are accepted." before upload |
| Size | "That file is 7.2 MB. The limit for photos is 5 MB." (per-kind limit) before upload |
| Mobile | Zone is a full-width button "Take photo or choose file" (`accept` + `capture` not forced); no drag text; 44px |
| Accessibility | Label via `Field`; errors in `aria-describedby`; selected-file change announced via `aria-live="polite"` ("report.pdf, 1.2 MB selected"); progress `role="progressbar"`; drop zone is not the only control; client checks remain convenience-only (server validates) |
| Location fields | Remain a `fieldset` with two inputs + "Use my location" button; the "not verified" notice stays visible (principle 8) |

---

## 19. Data Display

### When to use a card
Use a card (bordered panel) when the content is: (1) a **self-contained unit** with its own title and primary action (a team, a visit, a weekly update); (2) a **form section**; (3) a **grouped read-only summary** (project details). Use one level only — no cards inside cards.

### When NOT to use a card
Do not use a card for: rows of comparable records (use Table or List); a single number with a label unless it is part of a stat row; page sections that only need a heading and spacing; every item of a list; wrapping a table that already has a border; decoration. Prefer a heading + whitespace + `Separator`.

| Component | Spec |
|---|---|
| **Table** | Real `<table>`, `thead` sticky inside scroll containers, header Label on `surface-sunken`, row height 44 (dense 36), 1px row divider, hover `hover`, selected `selected`. Numeric columns right-aligned, `tabular-nums`. Text truncate with title only if non-essential. Caption/`aria-label` required. Row actions in the last column (IconButton "More"). Clickable rows: first cell contains a real `<a>`; whole row hit area via `::after`; no `div onClick` |
| **Responsive table** | < 640: each row becomes a labelled stack (primary field as title, 2–3 key fields, rest in disclosure). Wide input grids (team create) keep the table, scroll horizontally in a bordered region with `tabindex="0"` and a visible scroll hint, first column sticky |
| **List** | `ul` with 1px dividers, 56–72 high rows: title (Label), meta (Caption), trailing status badge/action. For ≤ 10 heterogeneous items |
| **Data card** | Card whose header has the entity name + StatusBadge and a footer action (team card, visit card) |
| **Stat card** | Replaced by a **stat row**: one panel with up to 4 stats separated by vertical dividers: Caption label, Data Large number, optional Caption delta. Max 4. No icon tile. Each stat that is actionable is a link |
| **Timeline** | Vertical, 1px `border` line, 8px dot (`*-icon` colour by status), entries: time (Caption), title (Label), detail (Body Small). Used for team activity and reviews |
| **Activity item** | Avatar/icon 32, sentence, relative time; timestamps use `<time datetime>` and full date on title |
| **Progress indicator** | §14.15; step indicator for multi-stage project lifecycle (Proposed → Approved → In progress → Completed): text steps, current marked `aria-current="step"` |
| **Pagination** | Prev/Next + "Page 2 of 7" + page-size select; shown when > 25 rows; announces results change via `aria-live`. Cursor/offset shape follows the API (D10) |
| **Filters** | Toolbar above the table: search (Input with `Search`), up to 3 Selects, "Clear filters"; active filters as removable chips; result count `aria-live="polite"` |
| **Sorting** | Sortable header is a button with `aria-sort`; arrow icon shown only on the sorted column; default sort stated in Caption |
| **Empty data** | EmptyState inside the table region with the filters-aware message ("No teams match these filters" + Clear) |
| **Loading data** | Skeleton rows matching column layout; header stays |
| **Error data** | ErrorState in the table region with retry; stale data (if any) stays visible beneath a Banner |

---

## 20. Navigation / Application Shell

Route structure is unchanged. Only the shell and link grouping change.

### 20.1 Shell
Desktop (`≥ lg`): fixed sidebar 240px (`surface`, right 1px border) + header 56px (`background`, bottom 1px border, sticky) + main (`background`). Sidebar head: wordmark "CHRIST University" (Label 600) over "Service Learning" (Caption). Mobile: header with menu trigger; drawer per §13.1. The single `<h1>` per page belongs to the page header only. A "Skip to main content" link is the first focusable element.

### 20.2 Sidebar
Groups separated by Overline-free spacing (16px); item height 36 (44 touch); icon 16 + Label; hover `hover`; current `selected` background, `primary-text`, 2px left `primary` bar, `aria-current="page"`; focus ring inset. Optional count badge on items. Icon-collapsed mode is not provided (D4).

### 20.3 Header
Left: breadcrumb (laptop+) or title context. Right: Notifications bell (§22), Theme toggle (`Sun/Moon`, instant swap), User menu (avatar initials 32 + name hidden < 640; dropdown shows name, email, role, "Sign out"). Sign out moves from an icon-only button into the user menu (resolves A-12/F-23).

### 20.4 Role-aware navigation (existing routes only)

| Role | Question | Items (route) |
|---|---|---|
| STUDENT | What do I need to do next? | **Today** `Dashboard` (`/student/dashboard`) · **Weekly progress** (`/student/progress`) · **Field visits** (`/student/visits`) |
| FACULTY | What requires my attention? | **Attention** `Dashboard` (`/faculty/dashboard`) — contains attention list and teams. (Only one route exists today; the sidebar shows this plus a count badge of teams needing attention. No new routes are invented in N2) |
| ADMIN | What is the state of the programme? | **Overview** (`/admin/dashboard`) · **Create team** (`/admin/teams/create`) · **Accounts** (`/admin/users`). Cycles, periods and teams remain sections of Overview; promoting them to routes is D5 |

Sidebar footer (all roles): theme not here; "Help" not in scope.

### 20.5 Page header, breadcrumbs, tabs, contextual navigation
- **PageHeader:** H1, optional description (Body, `foreground-muted`, max-w 65ch), status badges, actions right. Back navigation is a breadcrumb or a `‹ Parent` ghost link, never a repeated "Back to Dashboard" button.
- **Breadcrumbs:** `nav aria-label="Breadcrumb"`, `ol`, last item `aria-current="page"` not a link; separator `ChevronRight` decorative; truncated middle on narrow. Only on detail pages (depth ≥ 2).
- **Tabs:** underline style, 40 high, Label; `role="tablist"`; arrow-key roving; panels keep their own headings; used inside the faculty team page (Overview, Weekly updates, Reviews, Field work). Tabs are same-page; route-level navigation uses links.
- **Contextual navigation:** a sticky in-page section list is not provided (YAGNI).

### 20.6 Notification entry point
Bell `IconButton` with a count badge (max "9+"; digits Label Small); accessible name "Notifications, 3 unread". Opens the Popover (desktop) / full-screen sheet (mobile). Panel: header ("Notifications", "Mark all as read"), list with unread dot + text indicator "Unread", item = icon, title, time, whole item is a link, footer none. Connection status ("Live" / "Reconnecting") is shown as text with a status dot, ≥ 12px.

---

## 21. Page Patterns

Common: page gutter §7; content max-width is capped per pattern and centred; one H1; sections separated by 32px; sections use H2.

| Pattern | Max width | Title / actions | Density & sections | Responsive | Loading | Empty | Error |
|---|---|---|---|---|---|---|---|
| **Dashboard** | 1120 | H1 + one-line description; one primary CTA top-right | Lead block "next action / attention / status" first, then supporting panels; stat row ≤ 4; ≤ 5 panels | 1→2→(2–3) columns | Skeleton for lead block + panels | Per-panel EmptyState | Per-panel ErrorState; page stays usable |
| **List** | 1120 | H1; primary "Create" top-right | Toolbar (search/filters) + Table; pagination | Table → stacked rows | Skeleton rows | Filter-aware empty | ErrorState in table region |
| **Detail** | 960 (1120 with sidebar panel) | Breadcrumb; H1 = entity name + StatusBadge; actions right (max 1 primary + menu) | Summary panel; Tabs or stacked sections; right column ≤ 320 for metadata at ≥ 1280 | Single column; metadata moves above content | Skeleton header + sections | Section-level empties | Page ErrorState replacing content, breadcrumb retained |
| **Form** | 640 single / 960 two-column | H1; description; actions in a footer bar | Sections with H2 + description; fields 20px apart; sticky action bar on mobile | One column below `lg` | Skeleton fields | n/a | Error summary at top + inline field errors; focus moves to summary |
| **Monitoring** (faculty team) | 1120 | Breadcrumb; H1 team + status; "Generate report" | Tabs; attention strip first; timeline for activity | Tabs scroll | Skeleton | Tab-level empties | Tab-level errors |
| **Review** | 960 | Breadcrumb; H1 "Review: Week 3"; Submit review primary | Read-only submission left (or above), review form right (or below), decision as RadioGroup (not a native select) + remarks Textarea | Stacked | Skeleton | n/a | Inline; keep draft remarks on failure |
| **Report** | 960 | H1; "Generate" primary | Parameters, generation status (Progress/StatusBadge), history list of artifacts with download | Stacked | Status skeleton | "No reports yet" | Failure Alert with retry; previous artifacts remain |
| **Empty** | — | within the host pattern | §14.17 | — | — | — | — |
| **Error** | 640 | H1 not repeated; ErrorState | Retry + "Go to dashboard" | — | — | — | — |
| **Loading** | same as host | Keep PageHeader visible (static), skeleton body | No full-page spinner except RoleGuard session check (compact spinner with `role="status"`) | | | | |

---

## 22. Domain Components

All compose primitives; none re-implement button, badge or field behaviour. Statuses via the registry (§14.12).

| Component | Information hierarchy | Primary action | Secondary | Status | Empty | Loading | Error | Responsive |
|---|---|---|---|---|---|---|---|---|
| **Team** (`TeamCard`/row) | Team name (H3) → cycle · faculty (Caption) → members count → cycle status badge (labelled "Cycle: Active", resolves audit ambiguity) | Open team | Edit (admin), More menu | StatusBadge | "No teams in this cycle" + Create team | Skeleton card/row | Inline row error | Row → card < 640 |
| **Project** | Title (H2) → status badge → description (Body) → metadata (team, dates) → review comments | Submit / Resubmit (student) | Edit | StatusBadge incl. REJECTED danger and NEEDS_REVISION warning | "Propose your project" form | Skeleton | Alert | Single column |
| **Weekly update** | Week label + period dates (H3, Caption) → state (Draft / Submitted / Reviewed) → four text sections → faculty feedback | Save draft / Submit | Discard | StatusBadge + Late/Overdue badge when `submittedAt` is past the week's end | "Your project hasn't started yet" | Skeleton fields | Inline + summary | Fields stack; sticky action bar |
| **Field visit** | Community/location name (H3) → date-time → purpose → evidence count → verification note | Add evidence | View | Evidence count badge; location "Reported by device / typed" label | "No visits recorded" + Record a visit | Skeleton | Inline | Card list |
| **Evidence** | Thumbnail/icon → file name → caption → captured time → location (labelled unverified) | Download / view | Delete (ConfirmDialog) | Uploaded / failed | "No evidence yet" | Skeleton thumbnails | Retry | 2-col grid on mobile, list on desktop |
| **Review** | Reviewer → decision StatusBadge → date → remarks | Submit review (faculty) | Edit before locking | Reviewed `success`, Needs revision `warning` | "No reviews yet" | Skeleton | Inline; remarks preserved | Stacked |
| **Notification** | Icon → title (Label) → body (Body Small, 2 lines) → time (Caption) → unread dot + sr text "Unread" | Open (navigates) | Mark read | Unread vs read weight | "You're all caught up" | Skeleton rows | "Couldn't load notifications. Retry" Banner | Full-screen sheet |
| **Report** | Type + scope → generation status → timestamps → file formats | Generate | Download PDF / PPTX | Pending info / Ready success / Failed danger | "No reports generated yet" | Progress/spinner with status text | Alert + retry | Stacked buttons |

---

## 23. Role-Specific UX

| | STUDENT | FACULTY | ADMIN |
|---|---|---|---|
| **Optimise for** | Doing the next thing | Spotting who needs help | Knowing programme health and fixing exceptions |
| **Dashboard structure** | 1. **Next action** panel (single sentence + one primary button + deadline). 2. Project status (stepper). 3. Current-period progress. 4. Recent feedback. 5. Field visits & evidence summary | 1. **Needs attention** list (teams ranked: overdue update, revision requested, no recent activity), each with reason text and "Open". 2. Pending reviews count (stat row ≤ 3). 3. All teams table with last-activity and health badge | 1. **Programme status** stat row (active cycle, teams, open periods, accounts). 2. **Exceptions** (teams without faculty, periods closing, unassigned students). 3. Cycles/periods management. 4. Teams table. 5. Reports |
| **Navigation priority** | Dashboard, Progress, Visits | Dashboard (attention) | Overview, Create team, Accounts |
| **CTA priority** | One primary per page: "Submit weekly update" / "Propose project" / "Add evidence" | "Review" on the first attention item; bulk actions absent | "Create team" / "Open period" / "Generate report"; destructive actions hidden in menus |
| **Density** | Low–medium; generous forms, large touch targets | Medium–high; tables and lists scan quickly | High; tables with dense rows (36px) allowed |
| **Status visibility** | Own submission state, deadline countdown in words, reviewer feedback shown inline with `warning` for revision requests | Health per team via StatusBadge + reason text; warning/danger reserved for items requiring action | Counts of exceptions in `warning`; closed/open states neutral/info; no red unless failure |
| **Tone** | Encouraging, plain | Neutral, specific | Neutral, operational |
| **Mobile priority** | Primary role on phones: weekly update, evidence camera upload, visit recording | Triage and review on tablet/phone | Desktop-first; mobile read-mostly |

---

## 24. Accessibility

Target: WCAG 2.2 AA. Not a compliance claim; it is the acceptance standard for N-implementation QA.

| Requirement | Rule |
|---|---|
| Contrast | Text ≥ 4.5:1 (large ≥ 3:1); non-text UI and control boundaries ≥ 3:1; all status text uses `*-text`. Token pairs in §5 are the only permitted combinations |
| Keyboard | Everything operable by keyboard in a logical order; no keyboard traps except intended modal traps; no `div onClick` — use `a`/`button`; roving tabindex in grids/menus/tabs |
| Focus | 2px `focus` ring, 2px offset, never removed without replacement; on dark and light; inset variant for edge-flush items; `:focus-visible` only; focus not obscured by sticky header (`scroll-padding-top`) |
| Semantic HTML | One `h1`; no skipped levels; `header`, `nav aria-label`, `main`, `aside`; lists as `ul`; tables as `table`; buttons for actions, links for navigation |
| Names | Every interactive element has an accessible name; icon-only buttons `aria-label`; landmark labels unique |
| **Form labels (MANDATORY)** | Every control has (1) a visible `<label>` with matching `htmlFor`/`id` generated by `Field`, or `aria-labelledby`; (2) an `aria-describedby` for description and error; (3) `aria-invalid` when invalid; (4) `autoComplete`/`inputMode` where applicable. Groups use `fieldset/legend`. **A review blocker:** any `<Label>` without an associated control, or any control without a name. Table-embedded inputs (roster grids) use `aria-label` including the row ("Student 3 registration number") |
| Validation | Errors identified in text (not colour alone), adjacent to the field, linked by `aria-describedby`; on failed submit, focus moves to the error summary which links to each field; preserve entered values |
| Announcements | `role="status"` (polite) for success/progress/list updates; `role="alert"` for new errors; toast region `aria-live`; loading states `role="status"`; route change focuses the H1 (`tabindex="-1"`) |
| Dialogs | `role="dialog"`/`alertdialog`, `aria-modal`, labelled by title, described by body; trap, restore, Esc, background `inert` |
| Tooltips | Appear on focus as well as hover, dismissible with Esc, hoverable, never hold essential info (§16) |
| Reduced motion | §12 |
| Touch | ≥ 44×44 at < 1024; ≥ 24×24 spacing-excluded everywhere |
| Disabled vs unavailable | Disabled = control not currently applicable and not interactive; **unavailable** (cannot perform now but user needs to know why) = keep enabled-looking with `aria-disabled="true"` and visible reason text; never leave a disabled submit with no explanation |
| Status not by colour alone | Every status has text; icons supplement |
| Zoom/reflow | Usable at 200% zoom and 320px width without two-axis scroll (except data tables) |
| Language / title | `lang="en"`; unique `<title>` per page ("Weekly progress · Service Learning") |
| Skip link | First focusable: "Skip to main content" |
| Charts/images | Meaningful images have alt; uploaded evidence images get alt from caption |

---

## 25. Component Taxonomy

Classification: KEEP / REDESIGN / CONSOLIDATE / REPLACE / NEW. Priority P0 (foundation) … P4. Paths relative to `apps/web/src/components/`.

### Foundations & tokens

| Item | Current | Proposed | Class | Priority | Reason |
|---|---|---|---|---|---|
| Colour tokens | `app/globals.css` | same file; add `-subtle/-text/-icon/-border/-solid`, `surface*`, `hover`, `selected`, `border-strong`, `focus`, `overlay` | REDESIGN | P0 | §5; keep existing names as aliases during migration |
| Type scale | none | Tailwind `fontSize` set + `Heading`/`Text` helpers | NEW | P0 | §6 |
| Spacing / radius / elevation / motion / z-index tokens | partial / none | tokens in config + CSS vars | NEW | P0 | §7–12 |
| Font loading | `app/layout.tsx` | add `variable`, `display` | REDESIGN | P0 | §6 |
| Dead `animate-in`, `accordion-*` | pages / config | remove | REPLACE | P0 | audit §17 |

### Primitives (`ui/`)

| Existing | Class | Future location | Priority | Reason / dependencies |
|---|---|---|---|---|
| `ui/button.tsx` | REDESIGN | `ui/button.tsx` (+ `icon-button.tsx`) | P1 | Ring, loading, heights, no shadow; tokens |
| `ui/input.tsx`, `textarea.tsx` | REDESIGN | `ui/input.tsx`, `ui/textarea.tsx` | P1 | invalid, background, heights; used via Field |
| `ui/label.tsx` | CONSOLIDATE | folded into `forms/field.tsx` (Label stays exported) | P1 | enforces association |
| `ui/badge.tsx` | REDESIGN | `ui/badge.tsx` | P1 | `span`, five tones, new tokens |
| `ui/status-badge.tsx` | REPLACE | `ui/status-badge.tsx` driven by `lib/status.ts` registry | P1 | audit F-12 |
| `ui/card.tsx` | REDESIGN | `ui/card.tsx` | P1 | border-only, heading level prop |
| `ui/stat-card.tsx` | CONSOLIDATE | `data/stat-row.tsx` | P3 | stat row replaces cards |
| `ui/empty-state.tsx`, `ui/states.tsx` | REDESIGN / CONSOLIDATE | `feedback/empty-state.tsx`, `error-state.tsx`, `loading.tsx`, `skeleton.tsx` | P2 | split by role; add aria roles |
| Select, Checkbox, Radio, Switch, Separator, Progress, Tooltip | — | `ui/*` | NEW | P1–P2 | §14 (build when first used) |

### Feedback / overlays

| Existing | Class | Future location | Priority | Reason |
|---|---|---|---|---|
| Inline `<p role=alert>` ×~15 | CONSOLIDATE | `feedback/field-error.tsx`, `alert.tsx` | P2 | one pattern |
| `notifications/toast-viewport.tsx` | KEEP logic, REDESIGN visuals | `feedback/toast.tsx` (keep store in `lib/notifications`) | P2 | Reuse queue; generalise to non-notification toasts |
| `notifications/notification-center.tsx` | REDESIGN | `overlay/` Popover + `domain/notification-*` | P2 | focus management |
| Evidence inline confirm | REPLACE | `overlay/confirm-dialog.tsx` | P2 | §16 |
| Popover, Dialog, ConfirmDialog, Drawer, Dropdown, Tooltip | — | `overlay/*` | NEW | P2 | §16 |

### Scheduling / forms / data / navigation

| Item | Class | Future location | Priority |
|---|---|---|---|
| Native `date`, `datetime-local` (6 sites) | REPLACE | `scheduling/{calendar,date-picker,date-range-picker,date-time-picker,time-picker}.tsx` | P3 (NEW) |
| Native `file` input | REPLACE | `forms/file-upload.tsx` | P3 |
| `Field`, `FieldGroup`, `FormActions`, `FormError` summary | NEW | `forms/` | P1 |
| Table, Tabs, Pagination, Timeline, StepIndicator | NEW | `data/` | P3 |
| `layout/header.tsx` | REPLACE | `layout/app-shell.tsx`, `sidebar.tsx`, `topbar.tsx`, `mobile-nav.tsx`, `user-menu.tsx` + `lib/navigation.ts` config | P4 |
| `layout/page-header.tsx` | KEEP + extend | `layout/page-header.tsx` (+ `breadcrumbs.tsx`) | P4 |
| `theme-toggle.tsx`, `theme-provider.tsx` | KEEP | same | — |
| `auth/role-guard.tsx` | KEEP (spinner → `role=status`) | same | P4 |

### Domain / patterns

| Existing | Class | Future location | Priority |
|---|---|---|---|
| `field-work/community-card.tsx` | REDESIGN | `domain/field-visit/` | P4 |
| `field-work/visit-form.tsx` | REDESIGN | `domain/field-visit/visit-form.tsx` (Field + DateTimePicker) | P4 |
| `field-work/evidence-upload-form.tsx`, `evidence-list.tsx` | REDESIGN | `domain/evidence/*` using FileUpload + ConfirmDialog | P4 |
| `reports/report-panel.tsx` | REDESIGN | `domain/report/report-panel.tsx` | P4 |
| Team, Project, Weekly update, Review rows (inline in pages) | NEW (extract) | `domain/{team,project,weekly-update,review}/` | P4 |
| Page patterns | NEW | `patterns/{dashboard,list,detail,form,monitoring}-page.tsx` | P5 |

---

## 26. Implementation Architecture

Respect the current layout; **do not create directories until a component needs one**. Proposed end state:

```
components/
  ui/          primitives (existing folder; add select, checkbox, radio, switch, tooltip, progress, separator, icon-button)
  forms/       field, field-group, form-error-summary, file-upload     (new: only needed for the mandatory label rule and the 2 complex controls)
  feedback/    alert, banner, toast, skeleton, empty/error/loading states, field-error
  overlay/     popover, dialog, confirm-dialog, drawer, dropdown-menu
  scheduling/  calendar, date-picker, date-range-picker, date-time-picker, time-picker
  data/        table, tabs, pagination, timeline, stat-row, step-indicator
  layout/      app-shell, sidebar, topbar, mobile-nav, user-menu, page-header, breadcrumbs   (existing folder)
  domain/      team/ project/ weekly-update/ field-visit/ evidence/ review/ notification/ report/
  patterns/    optional, last (page patterns only if ≥ 3 pages truly share them)
lib/
  navigation.ts   role → nav items (single source for sidebar and drawer)
  status.ts       status registry
  format.ts       date/time formatting (en-IN, zone)
```

Why each change is needed: `forms/` enforces the mandatory label rule in one place; `feedback/` and `overlay/` replace six error patterns and one hand-built popover; `lib/navigation.ts` removes five copied link strings and keeps drawer and sidebar identical; `lib/status.ts` ends the string `switch`; `domain/` removes duplicated markup in the largest pages (416/334/320 lines). `patterns/` is deliberately last and optional. No barrel files, no generic "design-system" package, no Storybook (D11).

---

## 27. Dependency Strategy

**Nothing is installed or changed by N2.** Evaluation for the implementation milestone.

| Need | Options | Classification | Rationale |
|---|---|---|---|
| Dialog, Popover, Dropdown, Tooltip, Select, Tabs | Radix UI primitives (`components.json` is already shadcn *new-york*); or hand-written | **USE ACCESSIBLE PRIMITIVE → ADD EXTERNAL DEPENDENCY** (recommended: Radix, per-package) | Focus trap, `inert`, roving focus, collision handling are the highest-risk parts to hand-roll. Small per-package size, unstyled so visual control is total, compatible with Next 14/React 18. Decision needs user approval (D12) |
| Calendar / DatePicker / RangePicker | `react-day-picker` v8/9; fully custom | **ADD EXTERNAL DEPENDENCY (react-day-picker) vs BUILD IN-HOUSE** | Calendar grid keyboard model, ranges, localisation are non-trivial; RDP is headless-ish, a11y-tested, tree-shakeable, styleable with our tokens, date-fns peer. Custom is feasible (month grid is small) but time/range/keyboard QA cost is high. Recommend RDP; confirm in D2 |
| TimePicker | custom | **BUILD IN-HOUSE** | A segmented input + listbox, no library fits well |
| Date maths/format | `date-fns` (RDP peer) or `Intl.DateTimeFormat` | **USE EXISTING (`Intl`)** for formatting; accept `date-fns` only if RDP brings it | Avoid a second date library |
| Toast | existing store + viewport | **USE EXISTING** | Already handles queue, pause, a11y; generalise instead of adding `sonner` |
| Command menu | cmdk | **DEFER** | No screen needs it |
| Animation | Framer Motion / CSS | **USE EXISTING (CSS)**; Framer **DEFER/NOT NEEDED** | All specified motion is opacity/transform ≤ 280 ms; CSS handles it and reduced-motion is simple |
| Tailwind animation helpers | `tailwindcss-animate` | **DEFER** | Radix enter/exit data-state animations can be written as 6 CSS keyframes in config |
| Form/validation | zod already in monorepo | **USE EXISTING** | No react-hook-form needed (forms are small) |
| Icons | lucide | **USE EXISTING** | |
| Utility | `clsx`, `tailwind-merge` | **USE EXISTING** | |
| Class variants | `class-variance-authority` | **DEFER** | Only if variant logic grows |

---

## 28. Claude Design Visual Exploration Brief

Purpose: validate the direction before coding. Claude Design explores **composition and hierarchy** within the constraints of this document; it must not change tokens, scales, or component rules without flagging it back (so the spec stays authoritative). Provide light **and** dark for screens 1–3 and 10.

| # | Screen | Purpose / primary question | Required information | Primary action | Secondary | Key states | Responsive | Components to demonstrate |
|---|---|---|---|---|---|---|---|---|
| 1 | **Application shell** | Orientation in all 3 roles | Wordmark, role nav, current page, notifications, user menu | — | Theme toggle | Active/hover/focus nav, unread count, collapsed breadcrumb | Laptop + tablet | Sidebar, header, breadcrumb, user menu, bell badge |
| 2 | **Student dashboard** | "What do I need to do next?" | Next action + deadline, project status, current-period state, recent feedback, visits/evidence count | Submit weekly update | Open project, Add evidence | Needs revision (warning), no project yet, no open period, all done, loading | 1280 and 390 | Lead panel, stepper, StatusBadge, progress, list |
| 3 | **Faculty dashboard** | "What requires my attention?" | Ranked attention list with reasons, pending reviews, all teams table | Open first team / Review | Filter teams | Nothing needs attention, many items, overdue (danger vs warning), loading | 1280 and 768 | Attention list, stat row, Table, filters, badges |
| 4 | **Admin dashboard** | "What is the state of the programme?" | Active cycle, team/period/account counts, exceptions, teams table, cycles & periods | Create team / Open period | Create cycle, Accounts, Generate report | No cycles, closed period, exceptions present, error loading | 1440 and 1024 | Stat row, Tabs or sections, Table, DateRangePicker |
| 5 | **Representative form** (admin team create/edit) | Fill accurately, know what is wrong | Team name, cycle Select, faculty Select, roster grid (6 rows) | Create team | Cancel | Error summary + inline errors, saving, duplicate reg no. | 1280 and 390 | Field, Select, Input, roster Table/grid, error summary, sticky actions |
| 6 | **Representative detail page** (faculty team) | Understand one team quickly | Team, project, status, weekly updates, reviews, field work, report | Submit review | Generate report | Tabs, revision requested, no updates, loading | 1280 and 768 | Breadcrumb, header with badge, Tabs, Timeline, Card, review RadioGroup |
| 7 | **Project weeks** (student progress) | File each week's update | Week number, dates, Late/Overdue, status | Save draft / Submit | None | Project not started, late filing | 1280 and 390 | Details, Alert, StatusBadge |
| 8 | **Weekly update / evidence UI** (student) | Report progress and attach proof | Period dates, four sections, deadline, visits, evidence list | Submit update | Save draft, Add evidence | Draft saved, submitted, upload progress, wrong type, too big, delete confirm | 1280 and 390 | Textarea + counter, FileUpload, DateTimePicker, ConfirmDialog, Toast |
| 9 | **Notification UI** | Notice and act on events | Title, time, unread, link | Open item | Mark all read | Empty, unread, live toast, reconnecting | popover + mobile sheet | Bell badge, Popover, Toast, Banner |
| 10 | **Mobile shell** | Navigate on a phone | Drawer with role nav, user block | — | Close, sign out | Drawer open/closed, current page | 390 | Drawer, header, focus ring |
| 11 | **Mobile student dashboard** | Next action on a phone | Same as 2 compressed | Submit weekly update | — | as 2 | 390 | Lead panel, stacked list, bottom action |
| 12 | **Mobile form** | Add field visit | Date-time, purpose, community, location | Save visit | Cancel | DatePicker as bottom sheet, error, keyboard open | 390 | Field, DateTimePicker sheet, sticky action bar |

Constraints to hold constant while exploring: tokens in §5–10, type scale §6, radius §8, no gradients/glass, motion limited to §12, nav structure §20. Exploration freedom: layout composition, density within §7 limits, how the lead panel is expressed, table vs list balance, empty-state wording.

---

## 29. Claude Design Review Criteria

Score each 0–2 (reject any score 0 on the first five).

| Criterion | Pass looks like | Fail looks like |
|---|---|---|
| Institutional appropriateness | Calm, neutral, academic; reads as a university tool | Startup/crypto/portfolio aesthetic |
| Visual consistency | The same status/empty/form patterns across roles | Each screen invents its own |
| Information hierarchy | Primary content and action identifiable in 3 s | Equal-weight panels |
| Usability | Task completes with fewest steps; clear errors | Hidden actions, ambiguous labels |
| Accessibility | All pairs from §5; focus visible; labels present | Colour-only status, low-contrast text |
| Responsive behaviour | Drawer nav, stacked tables, bottom-sheet pickers shown | Desktop mock only |
| Role clarity | Each dashboard answers its question first | Identical dashboard for each role |
| Density | Admin dense, student airy, within §7 | Everything padded or everything cramped |
| Semantic colour | Hue only for status/brand action | Decorative colour |
| Component reuse | Only specified components appear | New one-off widgets |
| Motion restraint | Only §12 REQUIRED/OPTIONAL | Page transitions, hover lifts |
| Distinctiveness | Recognisable as this product without being generic | Indistinguishable from a template |

**Reject** designs relying on: gradients (backgrounds, buttons, text); glassmorphism or backdrop blur; heavily rounded cards (> 8px) or pill buttons; shadows on in-page containers; decorative or looping animation; colours outside the token set; more than two weights or more than eight text styles; dashboards of ≥ 6 equal cards; icon tiles/illustrations as decoration; uppercase tracking-wide labels beyond one Overline per page.

---

## 30. Migration Strategy

Order refined from the repository: `globals.css` and `tailwind.config.ts` are the single choke point; pages use primitives by import, so primitives can change in place first. Each phase keeps the Playwright suite green and every `data-testid`/accessible name unchanged unless the test is deliberately updated in the same phase.

| Phase | Objective | Affected | Depends on | Validation | Done when |
|---|---|---|---|---|---|
| 0 Approval | Resolve D1, D2, D12; Claude Design approves §28 screens | spec | — | Written sign-off | Open decisions closed |
| 1 Foundations + tokens | New tokens (additive aliases), type/space/radius/elevation/motion/z, font variable, reduced-motion, remove dead `animate-in`/`accordion-*` | `globals.css`, `tailwind.config.ts`, `layout.tsx` | 0 | Build, e2e, contrast script re-run on tokens | Old names still resolve; warning pairs ≥ AA |
| 2 Primitives + Field | Button, Input, Textarea, Badge, StatusBadge registry, Card, Label→Field; fix all label associations | `ui/*`, `forms/field` | 1 | e2e, axe on forms, keyboard pass | No unlabelled control (grep + axe) |
| 3 Feedback / overlays | Alert, FieldError, Skeleton, states, Toast generalisation, Popover, Dialog, ConfirmDialog, Dropdown, Tooltip | `feedback/*`, `overlay/*` | 2 | Focus-trap tests, SR spot-check | Notification panel and evidence delete migrated |
| 4 Scheduling + upload | Calendar, pickers, FileUpload, Select | `scheduling/*`, `forms/file-upload`, `ui/select` | 2,3 | Keyboard matrix, ISO value contract tests, e2e date flows updated | No native date/datetime/select/file left |
| 5 Data | Table, Tabs, Pagination, Timeline, stat row | `data/*` | 2 | Overflow/responsive checks | Users/teams use Table |
| 6 Domain | Extract team/project/update/period/visit/evidence/review/report components | `domain/*` | 2–5 | Page parity screenshots | Big pages shrink; no duplicated primitives |
| 7 App shell | Sidebar, topbar, mobile drawer, breadcrumbs, skip link, `lib/navigation.ts`; single `h1` | `layout/*` | 3 | Mobile nav e2e (open/close/focus/esc/route), keyboard | Dead menu button gone |
| 8 Student | Migrate student pages | `app/student/*` | 6,7 | Student e2e | |
| 9 Faculty | Migrate faculty pages | `app/faculty/*` | 6,7 | Faculty e2e | |
| 10 Admin | Migrate admin pages (last: heaviest) | `app/admin/*`, `login` | 6,7 | Admin e2e | |
| 11 Responsive | Verify 5 tiers across roles | all | 8–10 | Browser matrix §31 | No overflow, touch targets pass |
| 12 Accessibility | axe + manual keyboard + SR on key flows | all | 11 | Report | No serious/critical issues |
| 13 Visual QA | Full checklist, light + dark | all | 12 | §31 sign-off | Spec compliance signed |

---

## 31. Visual QA Strategy

Not performed in N2. Performed per component in phases 2–5 and per page in phases 8–13.

**States per component (where applicable):** default · hover · focus-visible · active · disabled · loading · success · warning · error · empty · read-only.
**Viewports per page:** 390 · 768 · 1024 · 1440 · 1920, light and dark; plus 200% zoom at 1280.
**Tools:** browser automation for screenshots and resizing; Playwright for flows; an axe pass; manual keyboard pass; contrast script against tokens.

| Checklist item | Check |
|---|---|
| Spacing | Only scale values; section rhythm matches §7 |
| Typography | Only the 15 styles; one H1; no < 12px; tabular numbers on data |
| Alignment | Labels, inputs and actions on shared edges; baseline in rows |
| Hierarchy | Primary action and content identifiable; one primary button per region |
| Contrast | All text/UI pairs ≥ thresholds in light and dark; warning pair verified |
| Focus | Visible on every control, not clipped, not hidden by sticky header |
| Interaction states | Each state of each primitive matches spec |
| Overflow | No horizontal page scroll; long names truncate or wrap; tables scroll in container |
| Responsive | Drawer, stacked tables, bottom sheets, sticky actions behave per §13 |
| Touch targets | ≥ 44 on < 1024 |
| Loading | Skeleton matches final layout, no shift |
| Errors | Inline + summary + focus move; messages specific |
| Empty | Every list/table/panel has a purposeful empty |
| Motion | Only §12; reduced-motion verified |
| Consistency | Same status badge / empty / error / form across the three roles |

---

## 32. Open Decisions

| ID | Question | Why it matters | Evidence | Recommended default | Decide in | Impact |
|---|---|---|---|---|---|---|
| D1 | Official CHRIST brand colour(s), logo, wordmark | Primary colour and identity currently come from a code comment | No assets or tokens in repo; only text "CHRIST University" | Keep `217 91% 33%` (PROPOSED); text wordmark | Before phase 1, with the institution | Three token values + one logo slot |
| D2 | Exact API date/time shapes (date-only vs timestamp for periods, cycle dates, visit time) and timezone policy | Picker output must match contracts without backend changes | Native inputs submit `YYYY-MM-DD` and local datetime → ISO (`evidence-upload-form`); backend not re-read in N2 | Preserve current formats | Phase 4 start (read `lib/api/types.ts`) | Pickers' serialisation |
| D3 | Week start (Mon vs Sun), 12 vs 24 hour, outside-month days shown or hidden | Cultural defaults | None | Monday, 12-hour display + 24-hour accepted, outside days shown muted | Exploration of screens 7, 8, 12 | Calendar config |
| D4 | Sidebar: expanded only vs collapsible to icons at laptop | Space on 1024–1279 | Current top nav only | Expanded only | Exploration of screen 1 | Shell complexity |
| D5 | Promote admin sections (cycles, periods, teams) to their own routes | Admin overview is overloaded (N1 F-30) | Routes fixed; N2 forbids route change | Keep routes; split visually with Tabs | After Claude Design screen 4; separate milestone | Nav items, route work |
| D6 | Upload progress | `fetch` has no upload progress | `client.ts` uses `fetch` | Indeterminate progress | Implementation phase 4 | Transport change (XHR) would touch API client |
| D7 | Replace native `<select>` on touch devices with the custom Select or keep native | iOS/Android native pickers are usually better | 6 selects | Custom Select everywhere ≤ 7 options, sheet beyond | Exploration of screens 5, 12 | Select complexity |
| D8 | Need for Checkbox/Radio/Switch now | Currently 0 usages | N1 | Radio for review decision; Switch for account active (if added) | During page design | Scope |
| D9 | Data visualisation | None existing | | Defer | Later | |
| D10 | Pagination model (API support) | Table spec depends on it | Not inspected in N2 | Client-side until API supports paging | Phase 5 | Data layer |
| D11 | Component documentation (Storybook or `docs/`) | Maintainability vs dependency | None | Markdown `docs/` only; no Storybook | After phase 6 | Dependency |
| D12 | Approve Radix primitives and react-day-picker | Biggest dependency decision | None installed | Approve, per package | Before phase 3. **RESOLVED / APPROVED in N2.9, §32.3** | `package.json` + bundle |
| D13 | Dark mode scope | Tokens exist; QA cost doubles | `.dark` set exists | Keep supported, verify | Phase 13 | QA |

### 32.1 N2.6 resolution status

Rows above are unchanged history. Status after the cross-role freeze.

| ID | N2.6 status | Resolution |
|---|---|---|
| D1 | STILL OPEN | Needs the institution; keep PROPOSED |
| D2 | RESOLVED | Contract verified in code: API accepts `Date.parse` strings and returns ISO UTC; web sends `YYYY-MM-DD` → `toISOString()` (date-only) and `datetime-local` → `toISOString()`; DB `timestamp without time zone`; no server timezone policy. Date-only display uses UTC parts |
| D3 | N2.6: STILL OPEN. **N2.7: RESOLVED** | N2.6 text, kept as history: no board explored calendar/time pickers; defaults stood; a scheduling exploration was to run before the picker phase. That exploration is now complete and accepted; final decisions in §32.2 |
| D4 | RESOLVED | Expanded sidebar at `lg`, drawer below; no collapse (all three roles) |
| D5 | DEFERRED TO IMPLEMENTATION | Routes stay; board nav items without a route are omitted or mapped to existing sections |
| D6 | DEFERRED TO IMPLEMENTATION | Indeterminate progress |
| D7 | DEFERRED TO IMPLEMENTATION | No board; default stands |
| D8 | DEFERRED TO IMPLEMENTATION | No board; default stands |
| D9 | DEFERRED | No chart in any board |
| D10 | RESOLVED | No list endpoint paginates (only `/api/notifications` has a cursor); client-side |
| D11 | DEFERRED TO IMPLEMENTATION | `docs/` markdown only |
| D12 | N2.6: STILL OPEN. **N2.9: RESOLVED / APPROVED** | N2.6 text, kept as history: required explicit user approval per package; nothing installed. Approval recorded in §32.3 |
| D13 | RESOLVED | Light and dark verified for all three roles |

### 32.2 D3 resolution (N2.7): RESOLVED

Scheduling exploration is COMPLETE: 13 boards (decision board, plus DatePicker, DateRangePicker and DateTimePicker each in desktop and mobile, light and dark), reviewed and accepted. The D3 row in §32 and the N2.6 status in §32.1 are kept as history.

| # | Decision | Final |
|---|---|---|
| 1 | Week start | Monday-first |
| 2 | Time display | 24-hour |
| 3 | Time input | Separate hour and minute fields; no AM/PM control |
| 4 | Timezone | Date-time UI shows the zone explicitly, for example IST (UTC+5:30) |
| 5 | Outside-month days | Visible, muted, selectable |
| 6 | Desktop | 336px popover beneath the associated field |
| 7 | Single DatePicker | Selecting a date applies immediately and closes the popover |
| 8 | DateRangePicker | Cancel and Apply |
| 9 | DateTimePicker | Cancel and Apply |
| 10 | Mobile | Modal bottom sheet with scrim, close control, Cancel and Apply |
| 11 | Mobile target size | Minimum 44px |
| 12 | DateTimePicker mobile | Date stacked above time; never side by side |
| 13 | Range presentation | Start and end filled with rounded ends; interior tinted with structural rules |
| 14 | Accessibility | Visible 2px focus ring with 1px gap; keyboard navigation; full-date accessible labels; selected, today and unavailable states; errors as icon plus text; state never by colour alone; reduced-motion support |

Serialisation contract (unchanged, no API change):
- Date-only values remain UTC-midnight ISO instants, displayed with UTC date parts.
- Date-time values are converted to ISO UTC instants, displayed in browser-local time with the zone label.
- No date library (date-fns, dayjs, Luxon) is introduced. Calendar grid logic is the `Calendar` primitive in §17.6, plus `react-day-picker` only if D12 approves it.

D3 is no longer an open decision. D12 was resolved in N2.9 (§32.3).

### 32.3 D12 resolution (N2.9): RESOLVED / APPROVED

**N2.9: D12 RESOLVED / APPROVED.** Approved packages (install only when the stage needs them): `@radix-ui/react-dialog`, `@radix-ui/react-popover`, `@radix-ui/react-tooltip`, `@radix-ui/react-tabs`, `@radix-ui/react-select`, `@radix-ui/react-dropdown-menu`, `react-day-picker`. Rejected: Framer Motion, react-hook-form, a toast library (sonner etc.), Storybook, date-fns, dayjs, Luxon. Retained: `clsx`, `tailwind-merge`, `lucide-react`, `next-themes`, `@service-learning/validation`, the existing notification store, `Intl.DateTimeFormat`.

The source has 11 page routes plus the `/` redirect.

---

## 33. Definition of Done

N2 acceptance, with where each is met.

| Criterion | Section |
|---|---|
| Design principles | §3 |
| Brand direction documented (no authoritative evidence, PROPOSED labelled) | §2, §4 |
| Semantic colour tokens | §5 |
| Warning contrast resolved concretely (values + measured ratios) | §5.3–5.4 |
| Typography | §6 |
| Spacing | §7 |
| Shape | §8 |
| Borders | §9 |
| Elevation | §10 |
| Iconography | §11 |
| Motion independent of Framer Motion | §12, §27 |
| Reduced motion | §12 |
| Responsive system | §13 |
| Mobile navigation explicitly designed | §13.1 |
| Core primitives | §14 |
| Feedback system (alert/confirm/prompt prohibited) | §15 |
| Overlays (tooltip rule) | §16 |
| Date/time components | §17 |
| File upload | §18 |
| Data display (card rules) | §19 |
| Navigation / shell | §20 |
| Page patterns | §21 |
| Domain components | §22 |
| Role-specific UX | §23 |
| Accessibility; label association mandatory | §24, §14.0 |
| Component taxonomy | §25 |
| Implementation architecture | §26 |
| Dependency strategy | §27 |
| Migration strategy | §30 |
| Claude Design brief and review criteria | §28, §29 |
| Visual QA strategy | §31 |
| Open decisions | §32 |
| Implementable without further major visual decisions | Tokens, scales, component specs and screen set above; remaining choices are listed in §32 |

**Honest limits of this specification:** colours are PROPOSED; contrast was computed from HSL values, not from rendered pixels; no browser pass, screenshot or implementation was done; the backend date/pagination contracts were not re-read in N2 (re-read and resolved in N2.6, D2/D10); Graphify gave little frontend structure, so conclusions rest on direct source reads of `globals.css`, `tailwind.config.ts`, `layout.tsx`, `button.tsx`, `toast-viewport.tsx`, `evidence-upload-form.tsx`, `header.tsx`, `admin/teams/[id]/page.tsx`, the N1 audit and the e2e specs.
