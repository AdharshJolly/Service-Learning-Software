# Service Learning UI and UX audit

## Scope

The audit covered the public entry and account setup, shared navigation and notifications, student project and fieldwork flows, faculty review and reporting, and admin cycle, team and account operations. Staging sign-in succeeded for seeded accounts in all three roles. Browser observations on staging were read-only after sign-in. The source review also covered invitation and reset states, visit and team detail, and shared loading, error and empty states.

The redesign keeps the supplied CHRIST University identity, the full-height desktop rail, and the light and dark themes. The page hierarchy follows what each role needs to do first. Student routes prioritise phone use. Faculty and admin routes make desktop review and data entry easier while reflowing on narrow screens.

## Findings and changes

| Priority | Area | Finding | Change |
| --- | --- | --- | --- |
| High | Student navigation and dashboard | At 390px on staging, Dashboard, Progress and Field visits had no persistent navigation. Proposal-stage and active-project dashboards gave weekly work the same placement regardless of whether a report was possible. | Added bottom navigation for eligible student projects. Kept the due week and its action prominent once work opens. Put the proposal and its review status first during setup. |
| High | Field visits and evidence | The community card appeared before the visit task on phones. File size limits crowded the upload label, and the location form compressed the coordinate fields at intermediate widths. | Put visit recording and history first. Moved file limits into helper text and gave capture, upload and location controls consistent space. |
| High | Faculty review | Summary totals came before the queue. Team detail required scrolling through proposal, roster, review, evidence and reports to find a specific part of the record. | Put Needs attention first and kept direct links to the relevant review. Added section links and a dashboard return path on team detail. Kept exact review counts visible on the chart. |
| High | Admin operations | The dashboard placed navigation to common tasks far below the overview. Request tabs lacked arrow-key navigation. At narrow widths, pagination and the wide team setup grid competed for space. | Placed team requests, bulk setup and account management at the top. Used keyboard-operable tabs for the request inbox. Kept bulk entry inside a labelled, focusable grid with persistent column headers and grouped list filters. |
| Medium | Public entry and shared hierarchy | On desktop, the page title rendered outside the main landmark and apart from its actions. Fixed-position sign-in and setup layouts limited room on short screens. Bar labels were cramped and exact counts were hidden from sight. | Moved titles and actions into the page. Added an ordered programme infographic, scrollable onboarding forms and a show-password control. Reworked bar charts into rows with visible labels and counts. |

## Verification boundaries

Browser checks exercised the redesigned app locally and used authenticated staging reads for role data. They covered the role dashboards, weekly progress, field visits, faculty and admin team details, the admin inbox, classes, accounts, settings and team setup. The keyboard check moved between the inbox tabs with the arrow keys. The local app can also render invitation and reset link states without issuing a new credential.

The browser measured 78 layouts across light and dark themes at 320px, 390px and 1440px. The checks covered text contrast, editable control boundaries, touch targets and horizontal reflow.

Physical-device camera and microphone permissions, assistive-technology behaviour and usability with actual students and faculty still need direct observation. Tables in administration deliberately keep horizontal scrolling inside the data region where the columns are needed for record comparison. Bulk entry is most practical on a desktop.

## Page-by-page review

### Student

| Page | Content reviewed | Changes |
| --- | --- | --- |
| Dashboard | Team assignment, proposal and review, weekly deadlines, project lifecycle and visit actions | Explained who starts approved projects. Grouped proposal questions into project plan and community partner. Made recent weeks open their reports directly and respected the server’s permission to record a visit. |
| Weekly progress | Report order, drafts, submissions, revision and feedback | Opens a requested revision first unless the student followed a specific week link. Submission history contains submitted work, links to the full week and indicates when feedback is available. |
| Field visits | Recording permissions, visit cards and evidence after saving | Explained blocked states explicitly, linked to community setup when editable, and clarified what can be attached after saving. History rows show date, author when available and evidence count. |
| Visit detail | Visit purpose, notes, evidence and inaccessible states | Added a link to the evidence section with its file count and a direct return to field visits when a record is unavailable. |

### Faculty

| Page | Content reviewed | Changes |
| --- | --- | --- |
| Dashboard | Review queue, project and weekly metrics, team directory and report entry | Distinguished faculty decisions from team follow-up, kept counts visible in the filter and added a direct link to reports. |
| Team record | Proposal, roster, weekly feedback, visits, activity and reporting | Gave each attention item a link to the relevant section or week. Report results show the generation time and data cutoff separately. |

### Admin

| Page | Content reviewed | Changes |
| --- | --- | --- |
| Dashboard | Cycle table, team activity and programme actions | Cycle names open filtered rosters. Recent teams are sorted by creation time before the list is shortened. |
| Teams and team detail | Filters, team size, roster actions, reporting and archive or delete | Kept search and roster actions in the main work area. Moved archive, restore and delete to a dedicated section below routine team work. |
| Single and bulk team setup | Form prerequisites, pasted rows, validation, preview and saving | Kept the single-team form focused on its prerequisites. In bulk setup, gave keyboard scrolling room below sticky headers and announced preview or save summaries. |
| Team change requests | Source, destination, capacity, reasons and decision history | Labelled source and destination explicitly and arranged each request so its decision controls follow its context. |
| Classes | Cycle context, student group placement and faculty assignments | Removed the previous roster while a new cycle loads, kept the cycle picker visible, and grouped each class in a separate panel. |
| Accounts and settings | Account identity, access actions and programme limits | Made account actions wrap and deletion visually distinct. Clarified how changing team limits affects future roster changes and existing assignments. |

The follow-up pass checked 96 distinct browser layouts across the three widths and both themes using read-only staging data for signed-in screens. Focused browser checks also exercised the student report and evidence links and switched cycles against a delayed class response.

## Weekly reporting and faculty navigation

Student weekly progress opens a week linked from a notification first, then prioritises an outstanding revision. Each report groups the work completed, challenges and next steps, and keeps draft, submission and feedback controls with the report. Unsent text can be restored from the same browser when the server draft has the same version. An interrupted file upload keeps the file and metadata selected for a retry in the open form.

Faculty attention items link directly to the relevant project or weekly report in the team record. Links to a week, update or visit focus the linked record. Opening a review focuses the remarks field. Cancelling or finishing the review returns focus to the week.

The faculty navigation links to separate Reviews, Teams and Reports pages. Reviews opens with items that need a faculty decision. Teams supports search by team or project name. Reports leads directly to generation controls. The four faculty destinations are available in the desktop rail and on the mobile bottom bar.

The faculty dashboard puts decisions first in a four-item queue preview and previews the three most recently active teams. The sidebar shows counts across all assignments, weekly review status and a link to Reports. Faculty with larger rosters can open a directory within the team panel to search, filter, sort and browse 10 teams at a time. The full review queue keeps the dashboard's selected filter when opened from the preview.

Bulk team setup marks invalid entries and gives each flagged row a shortcut to its first issue. Editing a row invalidates the preview and leaves the other entries in place. Saving distinguishes newly created teams, existing teams updated and skipped teams. The correction grid retains rows from skipped teams, and the last save remains available while those rows are edited.
