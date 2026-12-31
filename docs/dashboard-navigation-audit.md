# Dashboard navigation audit

Reviewed the 19 existing role routes and three notification routes. Priorities reflect the risk of losing work, missing a deadline or losing one's place. They are recommendations, not usage analytics. P1 is the next release candidate, P2 is follow-up work.

## Student

| Route under /student | Current path and finding | Next improvement and acceptance check |
|---|---|---|
| dashboard | Current week opens its report. Reports filed opens submission history. The summary now takes two rows on phones. Progress and visits depend on approval. | P1 Show an approval checklist while those links are hidden. A student waiting for approval can identify who acts next. |
| progress | Jump to a week appears after two weeks. View submissions bypasses the forms. A long semester still needs scanning. | P1 Add a Needs revision shortcut with a count. Opening a flagged week should focus its feedback without losing unsaved text. |
| visits | Project context, visit cards and pending uploads share one list. Older visits take longer to find as the list grows. | P2 Filter by date and missing evidence. Preserve results when returning from a visit. |
| visits/[id] | Breadcrumbs return to the list. The evidence and capture workflow is local to the visit. | P1 Surface queued uploads and retry status beside saved evidence. Verify returning online never presents a pending photo as uploaded. *Done: queued photos are counted beside the evidence list and the upload form says a queued file is saved on the device, not uploaded.* |
| reports | Generation and saved files share a page. A saved export captures an earlier point in time. | P2 Show the last included update alongside each file. A student can identify a stale export before downloading it. |
| notifications | All, Unread and Action needed lead to related work. Results apply to loaded pages. | P1 Make Unread a server filter so one old unread item can be reached without paging through read items. |

## Faculty

| Route under /faculty | Current path and finding | Next improvement and acceptance check |
|---|---|---|
| dashboard | Total teams and pending reviews open their full lists. Teams needing attention opens all queue items. A team can have multiple items. | P1 Group queue items by team with an item count so the dashboard team count reconciles with the list. *Done: the header reads "N items need attention across M teams".* |
| reviews | Faculty action and follow-up are distinct filters. The team page has a generic queue return link. | P1 Preserve queue, position and focused item through a review. Offer Next pending after a successful decision. *Next pending offered after a decision (queue position is not yet kept).* |
| teams | Team and project search is local to the directory. | P1 Keep the search in the URL. Reload and browser Back should reproduce the filtered list. |
| teams/[id] | A return link leads to Teams and the existing queue link leads to Reviews. Tabs separate project, weeks, evidence and roster. | P2 Add pending counts to tabs. Opening a notification must select the right tab and focus its target. |
| reports | Find a team leads to the directory. Downloads belong to assigned teams. | P2 Let a reviewer open the relevant team directly from a report and return to the same results. |
| notifications | Action needed groups workflow messages, including historical messages. | P1 Resolve completed items against the live review queue. A completed review should leave Action needed and stay in history. |

## Admin

| Route under /admin | Current path and finding | Next improvement and acceptance check |
|---|---|---|
| dashboard | Counts open cycles, teams or role-filtered accounts. Review team requests and Create team are directly available. | P1 Show the pending request count and refresh it after a decision. *Done: count badge on the link; it is read on each dashboard load.* |
| teams | Filters and pagination support browsing. A generic return link can lose a filtered view. | P1 Preserve cycle, search, archive and page when returning from a team. |
| teams/[id] | Roster editing and lifecycle actions share a page. | P1 Move archive and delete to a distinct management section with their current confirmations. Keep routine roster edits first. |
| teams/new | Single-team creation starts from Teams or Dashboard. | P2 Carry the selected cycle into the form and show its name before saving. |
| teams/create | Cycle, spreadsheet entry and preview form a long workflow. Sticky actions now clear the mobile tabs. | P1 Add a first-error shortcut from preview to the exact invalid cell. Verify edits survive that jump. |
| team-requests | Pending and decided tabs link to both teams. | P1 Add a side-by-side capacity summary before approval. Preserve the active tab when following a team link. *Done: destination fill and after-approval fill are shown; the active tab is kept in the URL and the team page links back to it. The source team has no fill in the API response, so only the destination is summarised.* |
| classes | Class grouping and faculty assignments can span many sections. | P2 Add a class picker with unassigned counts. Selecting one should focus that class in the current cycle. |
| users | Dashboard links open role-filtered accounts. Status and search narrow results further. | P2 Link a student to their team from the account detail when available. Keep account filters on return. |
| settings | Team size limits affect all cycles. | P1 Preview the number of teams outside proposed limits before saving and link to the affected list. |
| notifications | History is accessible through the rail, mobile drawer and bell. | P2 Add a request-specific filter when request notifications are available. Test that it never exposes another recipient's messages. |

## Shared checks before release

1. Apply migration 0019 before deploying the API. It adds one dismissal per notification and leaves event history immutable.
2. On a disposable database, run the notification integration suite. Verify mixed ownership, duplicate requests, unread totals, and removal after reload.
3. Repeat with populated accounts on a phone and desktop. Check dark mode, keyboard focus, long names, offline recovery and the return path after opening an older notification.

## Browser coverage

Chromium rendered all 22 routes at 390 x 844 and 1366 x 830 with simulated API responses. Each route displayed a page heading with zero document-level horizontal overflow. The student history flow exercised selection, marking as read, confirmation and removal. This check used small lists and empty states. It did not verify database persistence, live accounts, full rosters or device camera behaviour.
