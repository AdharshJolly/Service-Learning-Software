# Design system: Service Learning web app

Mode: Operate. Students, faculty and admins complete tasks; scanning and consistency beat expression.

## Layout
- Rail: 232px, themed: light blue tint with a hairline edge in the light theme, deep navy in the dark theme (`--rail`). Gold active marker, fixed from `lg`. Below `lg` it becomes a drawer. A thin context bar sits above the content.
- Content is fluid and full width. No page-level max-width. Two columns from `2xl` where a page has a main body plus a secondary list.
- Page structure: `PageHeader` then `Section`s. A `Section` is a 220px label column (title, description) beside the content, separated by hairlines. Section actions sit above the content, right-aligned. No wrapper cards. Content padding is 40px on `lg`.
- Mobile: drawer navigation, tables become stacked rows, every control is at least 44px.

## Type
- Instrument Sans (400, 500, 600) for UI and DM Mono (400, 500) for stat figures, both through `next/font`.
- Sentence case everywhere. No ALL-CAPS eyebrows, no middot-joined meta strings.
- Scale: body `text-sm` 15px, `text-body-sm` 14px, `text-caption` 13px, h1 30px, h2 22px, h3 17px, `text-data-lg` 32px (stat figures, DM Mono, tabular numerals). Nothing below 13px.
- Icons: lucide, 18px, 1.75 stroke, in nav and controls. Nav rows are 44px high.
- Tables and stat strips are hairline (top and bottom borders only), header text 15px medium muted, no grey header fill. Badges are soft tinted, 24px high, `rounded-md`, no border.

## Colour
- Tokens are HSL variables in `globals.css`, light and dark. CHRIST University palette: white, blue and gold, black for text. Primary blue 220 72% 31% (dark theme 215 92% 68%); gold 42 92% 48% is used only as a marker, rule or fill, never as text on white. Rail 216 55% 96% (dark 222 45% 8%).
- Status colours (success, warning, danger, info) each have subtle, text, icon, border and solid steps. Status is never colour alone: badges carry text.
- No gradients, no shadows on content, radius 0.5rem.

## Components
- `AppShell`, `PageHeader`, `Section`, `StatRow` (up to four figures on one strip), `Table` (hairline, stacked on mobile), `EmptyState`, `InlineAlert`, `Field`, `Select`, `Badge`, `StatusBadge`, `buttonClasses(variant, size)` (rounded-lg, 40px, 44px below `lg`, press scales to 0.98).
- Login: navy brand panel with a gold rule, the headline and logo beside the sign-in form. No sample data (students sign in here too).
- Lifecycle stepper for team and project progress; inline alerts instead of toasts for page errors.
- Links styled as buttons use `buttonClasses`; they are `link` role in tests, not `button`.

## Do not
- Identical bordered cards in a grid, decorative icons, gradient washes, hover lift, ALL-CAPS labels, a page-wide width cap.

## Verification
- `bunx playwright test` in `apps/web` (112 tests, includes `accessibility.spec.ts`: contrast, overflow and 44px targets in light and dark at 390 and 1440).
- `impeccable detect --json` returns `[]`.
