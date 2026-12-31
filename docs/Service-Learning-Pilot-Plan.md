# Service Learning Management Platform
**CHRIST (Deemed to be University) · Consolidated pilot implementation plan · 31 December 2026**

Start with one department. Expand within one school only after the department isolation tests pass. The pilot covers the entire journey from roster import to a recoverable academic archive for both software projects and field-based projects.

**How to use this plan.** Follow section 9 for build order and release gates. Sections 1–7 define behaviour. Section 8 assigns regression checks. Section 10 separates later work from the pilot. The plan defines delivery requirements and defaults. It does not certify implementation, test results or university approval.

**Operating defaults.** Use the reminder schedule, five-team reporting threshold, seven-day partner link and daily backup schedule specified below as configurable pilot settings. Changes require an audited configuration update.

**First engineering task.** Run the existing checks against a clean synthetic database, capture failures and reproduce the default-cycle team creation defect. Add its browser regression test before changing onboarding. Disable destructive evidence cleanup in any environment holding retained work until section 7 passes.

## 1. Confirmed academic practices and scope

| Decision | Product consequence |
|---|---|
| Faculty assess the team collectively and award marks. | Keep submissions, reviews and evaluation at team level. Exclude individual scoring, contribution tracking and productivity comparisons. |
| No universal minimum applies to service hours or field visits. | Let faculty judge what evidence fits the project. No completion block or overdue warning based on an hour or visit count. |
| A student normally undertakes one project during the degree. | Keep ordinary enrolment restricted. Handle a repeat year or comparable exception through the Department Head. |
| Departments may run service learning concurrently. | Support a limited pilot now and plan for independent departmental schedules. |
| Retain all programme documentation for now. | Preserve academic records, their history and underlying files. Revisit retention when the university provides guidance. |

For example, a team building a website may spend one week designing its architecture and another integrating the frontend and backend. A shared progress report can explain how those activities fit together. The identity of the person who uploaded it is useful for resolving edits and says little about who contributed most.

## 2. Academic workflow and correction policies

| Stage | Who acts | Required outcome |
|---|---|---|
| Set up | Department Head | Create the cycle, import the roster, assign supervisors and check for unassigned teams. |
| Propose | Student team | Describe the partner, problem, objectives and planned deliverables. Faculty approve or return the proposal with reasons. |
| Carry out the work | Student team | Submit one update per team per week. Record relevant visits and supporting material. Software projects can document milestones and deliverables without inventing visits. |
| Review | Assigned faculty | Review progress, request revisions and follow up on missing weekly submissions. |
| Collect partner feedback | Faculty and NGO | Faculty share an optional, project-specific link. The partner submits feedback without creating an account. |
| Prepare final documents | Student team | Preview the configured report, select supporting material and generate a dated PDF and presentation. |
| Evaluate | Assigned faculty | Review the final submission and award team marks according to the department's scheme. |
| Close and retain | Faculty and Department Head | Faculty confirm completion. The Department Head checks pending work before closing the cycle and preserves the full record. |

### 2.1 Submission and correction rules

Use one shared project per team. Any current member can act for the team during an active cycle. Keep the leader designation informational. Every submission creates a numbered version. Store the actor, time, previous version, decision and reason for corrections. Change state and write history atomically. Reject stale writes, retain the user's draft and show the latest version. Dispatch notifications once after commit.

| Action | Who and when | Result and acceptance test |
|---|---|---|
| Withdraw a proposal | Any team member while the proposal awaits a decision | Preserve the submitted version, return a copy to draft, cancel its review task and notify faculty. Resubmission creates a new version. Race withdrawal against approval. Only one may succeed. |
| Revise a rejected proposal | Team after faculty return it with reasons | Show the reasons and next actor. Resubmit for a fresh decision. Approved content remains locked. |
| Withdraw a weekly report | Team while submitted and before a faculty decision | Preserve the first submission, return to draft and notify faculty. Use the latest submission for lateness and show both times. A reviewed report stays locked. |
| Request revision | Assigned faculty reviewing a submitted version | Require remarks. Return that version to the team for correction. Clear the old task and create a new review task on resubmission. |
| Amend a review | Assigned primary faculty during active work | Require a reason, append a new decision linked to the exact submission and notify the team. Preserve prior remarks. Reopen the revision task if required. Never amend a superseded submission as the current one. |
| Withdraw a mistaken visit | A team member during active work | Require a reason. If already accepted, retain the current visit until faculty approve withdrawal. Preserve linked files, remove withdrawn items from future reports and log any faculty-authorised restoration. Historical snapshots remain intact. |
| Correct completed work | Assigned faculty request an exception. The Department Head decides with a recorded reason. | Use the narrow correction window below. Preserve original completion, assessment and report versions. Full project reopening is deferred. |
| Assign supervisors | Department Head | Maintain exactly one active primary supervisor before academic work begins. Keep historical assignments and support future co-supervisors in the data model. Reject duplicate active primaries. |

**Weekly timing.** Start week 1 when faculty start the approved project. Use rolling seven-day intervals from that instant. Store timestamps in UTC and display campus-local time. A submission at or after the next interval starts is late. Prevent future submissions. Allow missed weeks to be filed during active work. Preserve offline capture time separately from the server submission time. A delayed sync can be explained to faculty.

### 2.2 Reminders and task completion

Use in-app notifications for the pilot. Schedule a team reminder 24 hours before each deadline, another when missed and an escalation to team and faculty 48 hours later. Send faculty a weekly pending-work digest and Department Heads one departmental summary each Monday at 09:00 India time. Email is used for invitation and recovery links. Email reminders are deferred.

Recheck status and recipients before delivery. Send once per team, week, trigger and recipient across retries. A submission clears missing-work alerts. Revisions have their own action item. Withdrawal restores the relevant task without replaying past notices. Stop routine reminders on completion or cycle closure. Show unread counts from the server and clear completed actions across tabs.

### 2.3 Faculty evaluation and closure

The assigned **SM faculty member** records official marks in the platform for the whole team. The pilot uses one primary supervisor as the SM evaluator. The Department Head can open the team's mark and optionally verify it within their unit. Verification is read-only with respect to marks and never blocks completion. The Department Head cannot award or edit marks through this appointment.

| Step | Rule |
|---|---|
| Configure | The Department Head sets a positive maximum for each cycle before the first assessment. Freeze that scale once a mark is finalised. |
| Draft | The assigned SM faculty member selects the final report version and enters one team score from zero through the maximum, inclusive. Reject missing or out-of-range scores. Drafts remain private to the evaluator. |
| Finalise | Confirm the roster snapshot, report version, score, maximum and remarks. Record evaluator and time. Permit one current final assessment per team and cycle. Prevent competing finalisations. |
| Verify | The Department Head may inspect the final score, maximum, evaluator, date and report identifier, mark that version verified or request a correction with reasons. Record the verifier and time. Prevent self-verification. No access to raw evidence follows from this permission. |
| Correct | Only assigned SM faculty can append a corrected mark with a reason. Preserve previous versions and verification history. Reset verification on the changed version. After closure use the scoped correction process below. |
| Publish later | Keep publication separate from finalisation and verification. Disable student mark access, release actions and grade notifications for the pilot. Exclude marks from student APIs, reports, exports, push events, cached views and shared PDFs. Reserve a version-specific release record and permission for a later rollout. |

Test zero, the maximum, an invalid score, cross-department access, a correction after verification and completion without verification. Confirm that no student can retrieve marks even by direct request. Department Heads can track completion without opening the marks screen.

**Closed assessment corrections.** The SM faculty member requests a limited correction window with a reason. A separate Department Head authorises the window without changing or approving the score. Only the assigned SM faculty member can finalise a replacement mark. Record both versions and notify the Department Head. This exception bypasses no publication restriction and creates no student-facing review task.

**Project completion.** Show unresolved reviews, missing weeks, pending visit decisions, the current report version and upload status. Require team confirmation that all devices have synced. The server cannot inspect unsent local files. Resolve outstanding work or record a faculty disposition for each outstanding item. Confirm final submission and evaluation before completion. Notify the team, freeze the original week count and stop routine edits. Neither partner feedback nor a minimum visit count blocks closure.

**Project content correction after completion.** A student may request a correction or faculty may initiate it. Record the affected object, reason and requested change. Require assigned faculty sponsorship and a separate Department Head decision. Prevent self-approval. If the same person holds both appointments, route to another authorised approver in the same unit. Keep the request pending while no eligible approver exists.

Restrict access to the named editor and target record for 15 or 30 minutes. Enforce expiry on the server. Permit a named pending upload to be attached to its original visit after rechecking membership. Leave all other records locked. Queue a separate review task limited to that amendment, including in a closed cycle. Keep the last approved version authoritative until acceptance. Return rejected amendments with reasons. Expiry closes unused access and preserves unsent drafts locally. Accepted changes mark affected reports stale, permit a replacement snapshot and require faculty reassessment when assessed content changed. Preserve the original decision and never create extra weeks.

**Cycle closure.** Department Heads explicitly close a cycle after all participating projects are completed or formally archived with reasons. Block closure for open correction tasks, missing evaluations on completed projects or unresolved roster requests. Show a linked checklist. Closing a cycle makes its records read-only except for approved corrections. Starting another cycle never silently closes this one.

### Evidence for projects with few or no visits

The current upload workflow ties evidence to field visits, and weekly reports have no attachments. This creates a gap for projects delivered remotely. For the pilot, add a **project deliverables** section with a title, date, description and file or link. Use it for design documents, screenshots, deployment links and handover materials. Preserve a copy of important deliverables when possible, since external links can change. Reuse the existing file access and validation rules.

## 3. Departmental scope and student membership

### 3.1 Department ownership and cycles

Identity is university-wide. Associate a student's enrolment with a department unit and cycle. Support multiple faculty affiliations. Derive authority from scoped appointments and current team relationships. A department label on an account never grants access.

Migrate existing teams and enrolments to validated units before enabling the new access model. Resolve ambiguous mappings with the Department Head and keep unresolved accounts out of operational access. Reconcile counts, roster history and faculty assignments against the backup.

Replace the current global active-cycle constraint with one active cycle per department unit. Require explicit activation and closure. Reject activation while the unit already has an active cycle. Support draft preparation, audited name and date corrections, and explicit selection for multi-unit users. Calendar changes leave existing project start times and historical deadlines intact. For a school rollout, use separate departmental cycles even when dates match.

**Acceptance test for independent cycles:** Activating a new cycle in Department B leaves Department A's project status, student write access, faculty queues and reports unchanged.

### 3.2 Onboarding and roster changes

**Exceptional reassignment.** If a student repeats a year, show the authorised Department Head the prior enrolment summary and require a reason and confirmation. Preserve the old roster and project history, record the administrator and timestamp, and allow a new active membership. End-date the old membership, preserve its roster and enforce one active team per student. Require an override after prior participation even if no active membership remains. A routine move within a cycle keeps work with the original team.

1. **Create or import.** Support individual accounts, independent student and faculty lists, and the existing combined team import. Derive the department from the authorised workspace. Keep unassigned students in a searchable pool without project access. Faculty affiliation alone grants no team access.
2. **Preview.** Validate register numbers as text, email conflicts, inactive faculty, existing identities, unit ownership and capacity. Link the first invalid cell and provide per-row errors. Reuse an existing verified identity without overwriting its affiliations. Reject ambiguous matches. For combined imports, commit valid teams independently and retry failed rows without duplicates.
3. **Allocate.** Display class-level unassigned counts. Assign members, optional leader and one active supervisor. Class allotment supplies suggestions only. Check current capacity and membership again on approval of a transfer. Notify the requester and affected team. Clear removed leaders.
4. **Correct.** Provide a scoped account form and API for name, email, register number and class corrections. Audit old and new values with restricted visibility. Require IT verification for shared identity or login email changes. A Department Head cannot deactivate a university-wide identity through a local roster action.
5. **Test.** Import an unassigned student and a faculty member with an existing affiliation elsewhere. Allocate both, reimport and verify one identity each. Test a repeat-year override and a normal move. Ensure historical reports retain the original roster.

## 4. Access control and administrative dashboards

**Design decision.** Use scoped role-based access control (RBAC). A role bundles permissions. An assignment gives a person that role within an organisational boundary for a period of time. The application checks the specific action, the requested record and any required team relationship together. Seniority alone grants no access to underlying records.

### 4.1 How campuses and schools overlap

CHRIST has two ways of grouping the same activity. Campus heads oversee work at one location across schools. School heads oversee one school across locations. Store each school once and associate it with every campus where it operates.

| Assignment scope | Included activity |
|---|---|
| University | All participating units across CHRIST |
| Campus | All schools and departments at the selected campus |
| School | That school across all its campuses |
| Campus and school | Only that school's activity at the selected campus |
| Department unit | One department operating within a specific campus and school |
| Team relationship | Teams the faculty member supervises or the student belongs to, subject to cycle rules |

**Example.** The School of Business and Management head can compare the school's four campuses. A campus head can compare schools at their own campus. A coordinator for that school at that campus sees only the intersection. The same project contributes once to each relevant view. University totals count distinct projects directly, avoiding double counting across the two views.

Each team belongs to a department unit and a cycle. Projects, reports and evidence follow the team's recorded unit. Preserve this association for historical reports when people transfer or organisational structures change.

### 4.2 What each person sees and can do

Use four workspaces for management, IT, faculty and students. The management workspace shares widgets across four role templates. The selected assignment controls its filters, actions and permitted level of detail.

| Default role | Dashboard and decisions | Access boundary |
|---|---|---|
| University Service Learning Centre Head | Compare participation, completion, evaluation coverage, documentation and partner feedback by year, campus, school and department. Identify units needing support. | University aggregates and consolidated exports. Drill-down ends at department summaries. |
| Campus Head | Compare schools and departments on campus. Identify approval delays, overdue work and evaluation backlogs. | Aggregates for the assigned campus. |
| School Head | Compare departments and campuses within the school. Review workload distribution, documentation and community outcomes. | School aggregates across campuses, or a single campus when explicitly limited. |
| Department Head | Resolve unassigned students, teams without supervisors, pending transfers, overdue submissions and missing reports. Manage cycles, classes, accounts, team leaders, faculty assignments and authorised exceptions. | Named operational records and departmental reports within the assigned unit. Evaluation status plus optional read-only verification of final team marks. |
| Faculty | Review proposals, weekly work, visits, deliverables and partner feedback. Request revisions, complete projects and evaluate teams. | Assigned teams only. Existing draft privacy and past-cycle restrictions still apply. |
| Student | Check the team, supervisor, deadlines and revision requests. Submit shared work, upload evidence and generate reports. | Own team and authorised history. Team marks remain hidden throughout the pilot. |
| IT Administrator | Manage organisational records, identities, role templates, assignments and expiry. Monitor failed jobs, backups, storage, authentication and access events. | Platform operations and access history. No academic content or marks by default. |

**One overdue report, three different views.** A school head sees the department's overdue count. A department head sees which team needs a reminder and who supervises it. The assigned faculty member can open a submitted report, request a revision and record remarks. A saved student draft remains private.

### 4.3 Permission catalogue and data boundaries

Use stable permission keys in the API. IT can create new role templates from supported actions without a software release. A new action still needs an implementation and tests. Seed these permissions and enforce the workflow restrictions in section 2.

| Area | Permissions | Default allocation |
|---|---|---|
| Oversight | `analytics.view`, `analytics.compare`, `reports.generate_consolidated`, `reports.export_aggregate` | Management within the active scope |
| Department setup | `cycles.manage`, `students.create`, `students.update`, `faculty.create`, `users.import` | Department Head within the unit |
| Team administration | `teams.manage_members`, `teams.assign_faculty`, `teams.override_membership`, `edit_requests.decide` | Department Head. Require a reason for exceptional reassignment. |
| Progress | `projects.view_summary`, `weekly.view_status`, `evaluation.view_status` | Department operations and assigned faculty. Senior managers receive counts only. |
| Academic review | `projects.approve`, `projects.complete`, `weekly.view_content`, `weekly.review`, `evidence.view`, `feedback.request` | Assigned faculty for review. Students retain their own permitted reads and submissions. |
| Evaluation | `evaluation.view_marks`, `evaluation.award_marks`, `evaluation.correct_marks` | Assigned SM faculty only. Corrections require a recorded reason. |
| Mark verification | `evaluation.view_final_marks`, `evaluation.verify`, `evaluation.request_correction` | Department Head within the assigned unit. No score editing. |
| Corrections | `proposals.withdraw`, `weekly.withdraw`, `visits.withdraw`, `weekly.amend_review`, `amendments.review` | Team members withdraw eligible items. Assigned faculty amend reviews and assess authorised changes. |
| Reports | `reports.view_team`, `reports.manage_templates`, `reports.export_identifiable` | Team reports for members and supervisors. Separate departmental template and export grants. |
| Access administration | `organization.manage`, `roles.create`, `roles.update`, `roles.assign`, `roles.revoke`, `system.monitor` | Authorised IT staff within their grant limits |
| Audit | `audit.view` | Departmental actions for Department Heads, system and access events for IT |

**Reports must respect the underlying content restrictions.** A department head can check submission status and download a departmental summary. Offer a filtered team report for operational review. If an existing PDF or presentation contains private weekly text, photographs or marks, withhold the original unless the viewer has all required permissions. Apply the same rule to previews and exports.

**Aggregate privacy.** Calculate totals on the server. Return only the grouped statistics needed by the dashboard. Combine or suppress small groups and restrict filters that could reveal an individual's result by subtraction. Suppress groups below five teams by default, including complementary totals that reveal suppressed cells. Disable unsafe breakdowns. Show the reporting period, eligible population, numerator and denominator for each rate. Keep project completion separate from evaluation completion.

### 4.4 IT workflow and multiple appointments

1. IT registers the organisational units and selects a standard role or creates a template from existing permissions. The editor shows allowed scope types and affected accounts before saving a change.
2. IT assigns a user, role, scope, start date and optional expiry. Record the grantor and reason. The Department Head can onboard students and faculty into the unit without gaining general administrative role-assignment rights.
3. A person with multiple appointments selects a workspace and scope. Show the active appointment in the header. Switching it refreshes data, filters and notifications.
4. On expiry or revocation, close affected live subscriptions and invalidate cached access. Record grants, edits, revocations and exceptional access with actor, time, scope and before/after values.

**Example custom role.** A School Service Learning Coordinator may compare department statistics, view team submission status and export aggregates for one school. Leave weekly text, student exports, marks and account administration disabled.

**Pilot delegation rules.** Department Heads may run cycles within approved periods and delegate only pre-approved coordinator duties within their unit. School roles may span campuses or cover one campus. Raw academic access for department heads and exceptional access for senior managers require a separate, independently approved, time-limited grant for the specific records. IT manages permission bundles. Prevent self-elevation, grants beyond delegated authority and removal of the last authorised IT administrator. Keep exceptional content access disabled during the pilot. The explicit final-mark verification grant remains available.

### 4.5 Implementation and acceptance tests

Add campus, school, campus–school association and department-unit records. Store role templates, permissions, role–permission links and scoped assignments separately from user identity. Link each assignment to a validated scope, validity period and audit trail. Retain faculty assignments and student memberships as the source of team relationships.

Migrate existing faculty and student relationships first. Review each legacy admin account individually and map it to the narrowest appropriate assignment. Replace broad admin checks on existing API routes, including project decisions and evidence deletion. Disable legacy bypasses before enabling pilot accounts.

For every request, resolve the signed-in user and target resource on the server. Require **one valid assignment** to cover both the action and its scope, then enforce team relationships, workflow state and field visibility. Deny unmatched requests. Apply this to lists, direct links, files, exports, notifications and background jobs. Recheck access when a queued report runs and when someone downloads it.

| Pilot test | Expected result |
|---|---|
| A Department Head supervises Team Alpha and tries to grade Team Beta in the same department. | Denied. The department-wide scope cannot extend the faculty grant. |
| A campus head requests another campus's statistics. A school head requests their own school across both campuses. | Deny the first request. Return only that school's aggregates for the second. |
| A campus-specific school coordinator changes either filter beyond the assignment. | Neither the other campus nor the other school is accessible. |
| A senior manager requests a student's evidence URL or an identifiable export directly. | Deny the request even if the identifier is valid. |
| A department head imports faculty and then tries to create an IT administrator. | Permit scoped onboarding only. Deny the elevated role. |
| An assignment expires with a report queued and a live dashboard open. | Stop further delivery under that assignment and deny subsequent downloads. |
| A student or supervisor opens a past cycle. | Allow only the approved amendment window or assigned faculty review task. Keep other records read-only. |

## 5. Reports and NGO feedback

### Configurable academic reports

Ship one versioned PDF template and one PPTX template. The Department Head approves reference outputs before the pilot. Students preview and generate both from a consistent snapshot. Exclude drafts, withdrawn material, private assessment data and unapproved partner comments. Queue work independently of the browser and show retryable errors.

| Template owner | Controls |
|---|---|
| Department or authorised administrator | Branding, cover page, required sections, formatting and template version |
| Student team | Optional sections, selected weeks, deliverables, photographs, captions, outcomes and reflections |
| Faculty | Review comments and the version used for assessment |

The default sections cover the team and partner profile, objectives, method, weekly milestones, deliverables, applicable visits, community outcomes, reflections, feedback and annexures. Omit empty optional sections. Test Kannada and Hindi text, embedded photographs, page breaks and slide readability. Display the generation time and mark older versions out of date after a source change. Preserve each generated version. Link faculty directly to the relevant team. Never replace an assessed version automatically.

### Accountless NGO feedback

Faculty generate a single-use seven-day link for one project and share it with the intended representative. Show only the project summary and feedback form. Ask about the delivered work, its usefulness, unmet needs and suggestions. Let faculty see whether a response is pending, submitted, expired or revoked.

Allow one submission per link, support revocation and reissue, and keep submitted feedback with the project. A link alone cannot establish the respondent's identity. Keep feedback advisory and allow faculty to finish evaluation without a response. Include comments in student reports only with partner permission and faculty approval. Keep contact details private. Test expired, revoked, duplicate and concurrent submissions.

## 6. Field evidence and location verification

**Pilot objective.** Give faculty enough context to assess a field visit while protecting precise locations. The current camera prints a time and place, but device readings and manually entered coordinates are unverified (overview §§4.10–4.11). A matching location is supporting evidence. It cannot establish who attended or guarantee where a photograph was taken. Keep remote projects and visits without location permission eligible for review.

### 6.1 Capture and synchronisation

1. **Agree on the visit site.** Faculty can approve an NGO location, several field sites or a one-time alternative. Record the site, radius, approver and version. Do not assume the registered office is the activity site.
2. **Choose a source.** Offer in-app camera capture and external upload. Explain why location is requested and who can see it. Request a fresh reading at capture only. Never attach the upload device's current location to an older gallery photo as its capture location. Label manually supplied locations separately. Treat existing evidence of unknown origin as unverified.
3. **Show the reading.** Display the accuracy radius and age of the fix. As trial settings, aim for 20 m or better, suggest waiting above 50 m and warn above 100 m. Permit retry or submission with an explanation if location is unavailable. Keep device readings read-only and preserve any correction as a separate note.
4. **Record provenance.** Associate the file with an evidence ID, visit, project, team, uploader, source, capture time, fix time, accuracy, coordinates if available and sync mode. Online captures use a short-lived server session bound to the visit and user. Record server receipt time independently. Validate relationships, coordinate ranges and time consistency on the server.
5. **Handle field connectivity.** Queue the file and metadata together in IndexedDB under the capturing account. Show pending, failed and confirmed states. An offline capture retains its original device time and syncs once using a stable item ID. The current app needs an open page before losing connectivity. Warn that clearing browser storage loses pending work. Recheck access at sync and offer a recovery path for rejected items.
6. **Process and retain.** Validate file type and size, scan before distribution and quarantine failures. Preserve the restricted original and its file hash. Generate the stamped view on the server from the stored record. Include evidence ID, capture source, reported time, locality, accuracy if available and sync status. Label the receipt time separately. A hash can detect subsequent file changes. It cannot authenticate the scene.

### 6.2 Site comparison and faculty review

Use the distance from the reported point to the approved site, the site's radius and the reported accuracy. A 200 m radius is an example for testing. Faculty can adjust it to the activity. Retain the site version used for each assessment.

| Example for a 200 m site | Suggested result | Faculty action |
|---|---|---|
| 90 m away, accuracy 15 m | Consistent with site | Review normally |
| 195 m away, accuracy 40 m | Uncertain boundary | Check context or request clarification |
| 350 m away, accuracy 20 m | Outside expected area | Check for an alternative site |
| Missing or stale fix, no approved site or external upload without a reliable reading | Cannot compare | Review supporting material |

Mark a reading consistent only when distance plus accuracy fits inside the radius. Flag it outside when distance minus accuracy exceeds the radius. Treat overlap as uncertain. Display poor accuracy separately. No location status automatically accepts or rejects work.

Keep **source**, **online/offline capture**, **site comparison**, **duplicate flags** and **faculty decision** separate. The faculty viewer shows all visits, the approved site and reported point on a restricted map, both radii, timestamps and prior review history. Faculty can accept, request clarification or reject with a reason. Flag matching file hashes across visits within the project for review without exposing unrelated teams. Keep existing retry deduplication.

### 6.3 Location privacy and permissions

| Capability | Default access |
|---|---|
| `evidence.capture`, `evidence.upload_external` | Team members during eligible project work |
| `evidence.view_location`, `evidence.view_map` | Own team and assigned faculty within authorised visits |
| `evidence.approve_location`, `evidence.review_location` | Assigned faculty |
| `evidence.view_original`, `evidence.export_location` | Separate explicit grants. A normal report download grants neither. |

Department Heads see operational flags. Senior dashboards receive aggregate counts only. IT sees processing errors without images or coordinates. Apply these rules to thumbnails, cached files, notifications, report snapshots and downloads.

Keep exact coordinates out of standard exports and shared photographs. Generate shareable copies from a clean image before applying any stamp. Inspect older images for location text already printed into the pixels. Redact or omit those images from shared reports. Remove embedded location metadata from distribution copies of photos, PDFs, audio and video. If a safe copy cannot be produced, withhold it from distribution and flag it for review. Archive the protected original under section 7.

### 6.4 Field trial checks

- Test one permitted capture, one denied location request, a weak reading and an approved alternative site. The team can submit each case and the faculty decision remains separate.
- Capture offline, reconnect twice and confirm a single record with separate capture and receipt times. Repeat after a roster change to confirm the original user cannot sync into a different team.
- Upload a gallery photograph from another location. Confirm the current phone location is never presented as evidence of where that photo was taken.
- Inspect a PDF, presentation, thumbnail and phone video as an ordinary report recipient. Check embedded metadata and visible text for precise coordinates. Confirm direct access to the original is denied.
- Test duplicate submissions and confirm that matching evidence is flagged for review without automatically rejecting a legitimate image.

## 7. Retention and operational readiness

### 7.1 Evidence storage and recovery

Store the restricted submitted bytes and the sanitised copy as separate objects, each with its own hash and processing status. Generate stamped and report-ready variants from the sanitised copy on demand. Keep storage keys independent of user filenames. Default downloads return only authorised, cleared copies. Label older files with unavailable originals as legacy processed copies. Never represent a processed copy as the original.

Replace destructive removal with withdrawal across API, interface and workers. Treat all retained versions, withdrawn objects, snapshots and quarantined items as referenced in cleanup. Run storage reconciliation in dry-run mode first. In an isolated test environment withdraw a file, run `storage:reconcile -- --delete-orphans` and verify both stored hashes, the record and its access restrictions. Block destructive cleanup in live environments until that test passes.

### 7.2 Archive and access

**Retaining everything changes the current deletion workflow.** The existing evidence deletion process erases the file while preserving a database record. For the pilot, withdraw incorrect evidence from normal views while retaining the original privately, together with the reason, actor and timestamp. Keep corrections as versions and restrict access to withdrawn material.

- Preserve rosters, proposals, decisions, weekly submissions, reviews, visits, original evidence, deliverables, feedback, assessments, generated reports and audit history. Archive accounts or teams with academic history.
- Back up the database and file storage. Restore a sample project into an isolated environment and verify its roster, evidence, reports and evaluation history together. Backups alone cannot substitute for accessible historical records.
- Limit access by role and assignment. Keep invitation links, reset tokens and sessions on their normal expiry schedules. The interim retention decision covers programme records.
- Before onboarding, explain what is retained and who can access it. Review storage growth, sensitive media and any university-directed removal requests with the pilot owner.

### 7.3 Account recovery and audit

Provide forgot-password and authenticated password-change flows. Return the same recovery response for known and unknown addresses, rate-limit requests, expire and invalidate single-use links after use, and revoke other sessions after a change. A reset ends all prior sessions. Never log live links. Test replay, expiry and account deactivation.

Provide a read-only audit view filtered by actor, unit, action and date. Enforce scope on every page and export. Mask sensitive values for unauthorised viewers. Store assessment changes in the restricted academic history and keep scores out of technical logs.

Automate daily database backups and protection of corresponding file versions. Record the last successful recovery point. Rehearse a restore before launch, after storage changes and at the end of the pilot. Compare counts, hashes, historical associations and access restrictions. Send failures to IT.

## 8. Release risks and regression checks

These findings come from the 31 December overview. The checks below are required for the pilot. They do not represent reproduced failures or completed fixes. References point to sections of the original overview.

### Before real accounts or student evidence

| Risk and source | Required change and acceptance check | Lead |
|---|---|---|
| Invitation and reset links appear in server logs with the log mail provider. One failed bulk invitation stops later sends (§§4.3, 11). | Use real delivery, redact links and disable bulk exports of live invite links in the pilot. Simulate a delivery failure in the middle of a batch. Verify later invites continue, failed accounts can be retried and no usable token appears in logs. | IT |
| A shared campus IP has 20 login attempts per five minutes. Redis failure blocks logins, uploads and reports (§9, bug 4). | Rehearse a full class on campus Wi-Fi, tune limits while retaining account protection and show a retry time. Simulate Redis downtime and verify queued evidence survives. | IT |
| Staging ran out of disk, has no database backups and does not reverse migrations on application rollback (§14, bug 11). | Retain a known rollback image, clean older releases and alert on disk pressure. Test the previous application against the migrated schema. Restore a database and matching object files in isolation before launch. | IT |
| Malware scanning is disabled on staging and alerting is missing (§§11, 14). | Enable required scanning in the pilot. Simulate scanner unavailability and verify files remain inaccessible until cleared. Alert IT without logging private data. | IT |
| Inactive supervisors, teams in completed cycles and leaders outside rosters can be accepted (§15, bugs 7–9). | Apply the same rules to forms, imports and API calls. Reject inactive supervisors and closed-cycle creation. Clear a removed leader and preserve membership history. | API team |
| Administrative changes leave incomplete audit records (§10, bugs 6 and 10). | Record account status, faculty changes, cycle and team creation and roster replacements. Verify actor, scope, previous value and new value through every entry path. | API team |

### Before fieldwork, evaluation and closure

| Risk and source | Required change and acceptance check | Lead |
|---|---|---|
| Visit edits use the last save, so a delayed offline change can overwrite a teammate's work (§§4.10–4.11). | Add visit revision numbers and conflict recovery. Edit one visit on two devices and sync the older edit last. Preserve both versions for reconciliation. | Web and API teams |
| Faculty see only the ten most recent visits (§5.4). | Add paginated access to complete visit history. With eleven visits, confirm faculty can retrieve and review the oldest evidence. | Web team |
| Completion is irreversible, locks visits and has no confirmation. Late weekly submissions remain possible (§§4.7–4.8). | Confirm closure, show pending reviews and ask teams to confirm sync. A server cannot see unsubmitted local files. Test a late sync and preserve blocked work for an authorised correction. Notify the team and flag reports made stale by later changes. | Faculty and project team |
| Temporary student edits in past cycles leave faculty unable to review the amendment (§4.14). | Pair each amendment with the scoped review task in section 2.3. Verify that all unrelated past records remain locked and the previously assessed version remains accessible. | Department Head and API team |
| Move requests lack a working team badge and new-request alerts (§4.6, bug 2). | Notify the responsible department, show the pending count and recheck capacity and current membership on approval. | Web and API teams |
| A default cycle blocks the new-team form. Concurrent weekly submissions can produce a generic error (§15, bugs 1 and 3). | Test team creation with the displayed default and simultaneous weekly submissions. Preserve the second writer's draft and show a clear conflict. | Web and API teams |

**Remaining release checks.** Correct the hour-logging promise and inconsistent request errors (bugs 5 and 12). Check the dependency upgrade separately from the pilot release (§14). Test Indian-language PDFs, embedded photographs and report freshness (§4.12). Keep one notification server until cross-instance delivery is tested (§4.13). Track owner, evidence of the test and disposition for each finding before its affected workflow goes live.

## 9. Implementation sequence and launch criteria

Each stage ends with a demonstration against synthetic records. Keep the test result, responsible person, build identifier and date in the release record. A stage passes only when its exit checks succeed. Work on independent tasks can proceed concurrently.

| Stage and owner | Deliverables | Exit check |
|---|---|---|
| 1. Baseline and stability · Engineering and IT | Record current checks, reproduce section 8 defects, fix team creation, storage pressure and deployment recovery. Separate dependency upgrades from feature work. | A clean build and migration pass. The default-cycle browser test succeeds. A rollback rehearsal preserves data. |
| 2. Identity and permissions · API and IT | Add units, affiliations, cycles and scoped roles. Migrate legacy users. Implement IT assignments, department operations and workspace switching. | All section 4.5 scenarios pass with two synthetic campuses, overlapping schools and dual appointments. No account retains unintended global rights. |
| 3. Record protection · API and IT | Implement version history, protected originals, withdrawal, audit views, backup and restore. | A withdrawn file survives cleanup and restoration. Ordinary users cannot retrieve it. Audit history identifies each change. |
| 4. Onboarding · Department Head and engineering | Implement both roster workflows, account corrections, password recovery, class allocation and cycle controls. | Import a class, resolve errors, retry invitations and demonstrate independent cycles and historical reassignment. |
| 5. Academic corrections · Faculty and engineering | Implement versioned submissions, faculty amendments, timers, reminders and correction windows. | Competing edits preserve work. No double reminders. A closed-cycle amendment receives review while unrelated work stays locked. |
| 6. Fieldwork and deliverables · Faculty and engineering | Deliver remote project files, camera capture, site checks, offline recovery, safe derivatives and full faculty visit history. | Run section 6.4 and all relevant section 8 checks. Demonstrate a project with zero visits and another with eleven. |
| 7. Reporting and marks · SM faculty and Department Head | Approve template outputs, generate PDF and PPTX, finalise marks and demonstrate optional verification and correction. | Test both projects end to end. One completes without verification. A corrected score preserves its previous version. Student-facing outputs contain no marks. |
| 8. Engagement and navigation · Web and API teams | Deploy optional NGO feedback, notification handling and the interface checks below. | Successful, expired and revoked feedback links behave correctly. Both projects can close without partner responses. |
| 9. Live readiness · IT and pilot owner | Deploy an isolated pilot environment with separate secrets, domain and storage. Enable mail, scanning, monitoring and alerts. Rehearse the full class on campus Wi-Fi. | Complete all section 8 checks, restore a full project and pass mobile, keyboard, screen-reader and interrupted-network tests. |

### 9.1 Interface acceptance checklist

- **Students** see the team, supervisor, next actor, revision count, sync queue and report freshness. An offline save remains visibly pending until the server confirms it.
- **Faculty** retain review queue position when returning from a team. Tabs show pending counts and report links open the correct team.
- **Department Heads** retain team filters, navigate from a student to their team, see unassigned counts in the class picker and jump to the first invalid import cell.
- **Everyone** sees server-filtered unread notifications and accurate action counts. Empty, loading, conflict, access-denied and retry states explain the next available action.

### 9.2 Engineering checks and release decision

Run type checking, lint, build, unit and database integration tests on every pull request. Include section 4.5 access tests and the default-cycle browser test in required checks. Run the full browser and offline suites nightly and against the release candidate. Use synthetic data for rehearsals and exclude destructive seed and cleanup operations from live deployment.

IT records the recovery result and deployment identifier. The Department Head checks the roster and marking scale. SM faculty confirm both academic walkthroughs. The pilot owner records the launch decision. Hold live onboarding on failed required checks, unresolved access leaks, data loss, incorrect grading or failed recovery. Keep a tested prior release and migration-compatible rollback procedure. If an incident occurs, pause affected writes, preserve pending work and audit history, restore safely and rerun affected checks before resuming.

### 9.3 Pilot operation and closeout

Provide short guides for students, faculty, Department Heads and IT. IT monitors availability, storage, invitation failures, job queues, sync errors and backups daily. Department Heads review outstanding work weekly. Route academic errors to assigned faculty, roster issues to the department and access incidents to IT.

At cycle end reconcile enrolments, final assessments, outstanding requests, report versions and stored evidence. Complete the archive recovery test and record completion rates, sync failures, support requests, faculty feedback and report corrections. Keep aggregate summaries free of identifiable student data. Expand within one school only after the school dashboard, overlapping scope tests, departmental isolation and all launch checks pass. Record the decision and outstanding improvements.

## 10. Release boundaries

| Later release | Included work |
|---|---|
| Academic extensions | Full project reopening with faculty request and Department Head approval, co-supervision with one accountable primary evaluator, and separately authorised publication of marks. |
| Institutional expansion | Campus and university dashboards, advanced role editing, periodic access reviews, a shared NGO directory and broader analytics. University SSO follows institutional approval and identity-provider access. |
| Evidence and reporting | Authenticated QR lookup without embedded location, visual similarity matching, native device attestation, certificates and AI-assisted reporting. |
| Usability and administration | Advanced visit filters, search parameters in URLs, team-size impact previews, group renaming, saving incomplete import grids, bulk deactivation, identifiable user exports and email reminders. |

**Outside the agreed academic model.** Exclude individual contribution scoring, individual grades, ordinary repeat participation, compulsory NGO accounts, mandatory partner feedback, universal service-hour or visit quotas and automated grading.
