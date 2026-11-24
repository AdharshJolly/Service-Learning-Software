# Design system: Service Learning web app

Mode: Operate. Students, faculty and admins complete tasks; scanning and consistency beat expression.

## Layout
- Rail: 232px deep blue (`--rail`), fixed from `lg`. Below `lg` it becomes a drawer. A thin context bar sits above the content.
- Content is fluid and full width. No page-level max-width. Two columns from `2xl` where a page has a main body plus a secondary list.
- Page structure: `PageHeader` then `Section`s. A `Section` is a 180px label column (title, description, actions) beside the content, separated by hairlines. No wrapper cards.
- Mobile: drawer navigation, tables become stacked rows, every control is at least 44px.

## Type
- IBM Plex Sans (400, 500, 600), loaded through `next/font`.
- Sentence case everywhere. No ALL-CAPS eyebrows, no middot-joined meta strings.
- Scale tokens: `text-h1`, `text-h2`, `text-h3`, `text-sm`, `text-caption`, `text-data-lg` (stat figures, tabular numerals).

## Colour
- Tokens are HSL variables in `globals.css`, light and dark. Primary blue 217 91% 33%; rail 218 82% 21%.
- Status colours (success, warning, danger, info) each have subtle, text, icon, border and solid steps. Status is never colour alone: badges carry text.
- No gradients, no shadows on content, radius 0.375rem.

## Components
- `AppShell`, `PageHeader`, `Section`, `StatRow` (up to four figures on one strip), `Table` (hairline, stacked on mobile), `EmptyState`, `InlineAlert`, `Field`, `Select`, `Badge`, `StatusBadge`, `buttonClasses(variant, size)`.
- Lifecycle stepper for team and project progress; inline alerts instead of toasts for page errors.
- Links styled as buttons use `buttonClasses`; they are `link` role in tests, not `button`.

## Do not
- Identical bordered cards in a grid, decorative icons, gradient washes, hover lift, ALL-CAPS labels, a page-wide width cap.

## Verification
- `bunx playwright test` in `apps/web` (112 tests, includes `accessibility.spec.ts`: contrast, overflow and 44px targets in light and dark at 390 and 1440).
- `impeccable detect --json` returns `[]`.
