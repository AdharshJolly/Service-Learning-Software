# Design system: Service Learning web app

Mode: Operate, with a public landing page in Persuade mode. Students, faculty and admins complete tasks; the look follows the CHRIST University Service Learning Portal references (light and dark).

## Layout
- Rail: 232px wide, fixed flush with the left edge from the top to the bottom of the viewport. Navy in both themes (`--rail`), white text, muted rail text (`--rail-muted`), a solid blue active pill (`--rail-active`) and a gold marker. Sign out sits at the bottom. The rail becomes a drawer below `lg`.
- Top bar: transparent, on the page background, not sticky. It holds one rounded pill with the theme toggle, notification bell, and the signed-in name, email and role. The page title lives in `PageHeader` (the single h1, with an optional description); the bar shows it only on mobile.
- Content is fluid and full width. No page-level max-width.
- Page structure: `PageHeader` (the only `h1`) then `Section`s. Content sits on rounded cards with soft shadows (`shadow-elev-1`, `-2`, `-3`).
- Dashboards: a KPI grid of icon tiles (`StatGrid`), charts, a quick-actions block and a recent-activity table.
- Mobile: drawer navigation, tables become stacked rows, every control is at least 44px.

## Type
- Instrument Sans for UI (`--font-sans`), DM Mono for figures (`--font-mono`), Source Serif 4 for display headings on the landing and login pages (`--font-display`), all through `next/font`.
- Sentence case. Scale: `text-h1`, `text-h2`, `text-h3`, `text-body-sm`, `text-caption` (13px), `text-overline`. Nothing below 13px.
- Icons: lucide, `aria-hidden` when decorative.

## Colour
- Tokens are HSL variables in `apps/web/src/app/globals.css` (`:root` and `.dark`), mapped in `tailwind.config.ts`. Theme comes from next-themes (`class`, default `system`).
- Palette: white, CHRIST blue (primary 220 72% 31%, dark theme 215 92% 68%), gold marker, navy rail. Light background 214 38% 97%; dark background 222 42% 8%.
- Status: amber for Pending, green for Submitted and Approved, plus danger and info. Each has subtle, text, icon, border and solid steps. Status is never colour alone: badges carry text.
- Base radius 0.875rem. Controls use smaller radii and cards use larger radii. Shadows only on cards and overlays.

## Components
- `AppShell`, `PageHeader`, `Section`, `StatGrid`, `Card`, `Table` (focusable scroll region, stacked on mobile), `StatusBadge`, `Badge`, `Field`, `Select`, `EmptyState`, `InlineAlert`, `ConfirmDialog`, `buttonClasses(variant, size)`.
- Charts (`ui/charts.tsx`): `ProgressDonut`, `BarChart`, `LineChart`. Plain SVG, no dependency. They show an honest empty state when the API returns no data.
- Notifications: a bell with `aria-expanded` and `aria-controls`; the panel takes focus on open and Escape returns focus to the bell.
- Destructive actions (deactivate user, delete class group) use `ConfirmDialog`. Row actions carry row-specific `aria-label`s.
- Every route has a title through the root template plus per-route `metadata`, and the app has `error.tsx`, `global-error.tsx` and `not-found.tsx`.
- Links styled as buttons use `buttonClasses`; they have the `link` role in tests, not `button`.

## Accessibility
- WCAG 2.2 AA: contrast in both themes, visible focus rings, 44px targets below `lg`, reflow at 320px, one `h1` per page.
- The landing hero image slot is `public/campus-hero.jpg`; a gradient shows until a real photo is added.

## Do not
- Put a second `h1` on a page, convey status by colour alone, use ALL-CAPS eyebrows, or add a page-wide width cap.

## Verification
- `bunx playwright test` in `apps/web` (112 tests, including `accessibility.spec.ts`: contrast, overflow and 44px targets in light and dark at several widths). Needs Docker Postgres, Redis, MinIO and the Caddy proxy running.
- `bun run typecheck` and `npx next lint`.
