# Admin guide

How to set up a cycle's people and teams, and keep rosters right during the term. Technical details (mail providers, token lifetime) are in [operations.md](operations.md).

## 1. Set team size first

Admin > Settings.

- **Minimum** (default 2): a team below it is shown as "Incomplete". Nothing is blocked.
- **Maximum** (default 6): a hard limit. Creating, adding, moving or approving a request into a full team is refused with "Team is full".
- Allowed range: 1 <= minimum <= maximum <= 50.
- Lowering the maximum never removes anyone. Teams above it show "Over limit".

## 2. Create teams in bulk

Admin > Teams > Create teams (bulk). One row per team: the team name, then Member 1, Member 2 and so on, each with register number, name and email. The number of member slots follows the maximum team size (change it with **Members per row**).

| Column | Required | Notes |
| --- | --- | --- |
| Team | yes | One team per row |
| Member N Register no | Member 1 yes | Unique per student |
| Member N Name, Email | new students | Not needed for a student who already has an account |

Faculty and group are not in the rows. You choose them once for the whole batch.

1. Fill the grid, paste from Excel into any cell, or click **Upload Excel** (.xlsx or .csv, up to 100 rows and 5 MB). **Download template** gives the expected headers.
2. Click **Preview**. A **Batch details** pop-up asks for one faculty and one group: pick an existing one or create a new one. Nothing is saved yet.
3. Fix any rows marked as errors, then click **Preview** again. **Create** only works on a preview of the current grid.
4. Click **Create** and confirm the same batch details. Saved teams leave the grid; failed rows stay so you can fix and retry.

Rules:

- A team with any bad row is skipped as a whole. Its faculty row shows `SKIPPED`. Other teams are still saved.
- Existing accounts are checked, never overwritten. A register number that already exists is matched by register number and email only (the name is ignored): if you type an email it must match the account, otherwise the row fails (`EMAIL_MISMATCH`). An email that belongs to another account fails (`EMAIL_TAKEN`). A student cannot use the batch faculty's email. Repeats inside one batch are flagged before anything is saved.
- A student already in another team fails the row. Nobody is moved silently.
- Up to 100 teams and 300 students per run. Spreadsheet imports read at most 100 rows. Format register numbers as Text in Excel, or leading zeros are lost. A new faculty or group is created once and reused by every team in the batch.
- Invites that could not be sent are listed in the result with a **Copy link** button. Send those links yourself.

## 3. Accounts and invites

Admin > Users.

- **Create user**: student, faculty or admin. A student needs name, email, register number, class and a team with room.
- Every new user gets a single-use link to set their own password. It expires after 48 hours by default.
- **Resend invite** issues a new link and cancels the old one.
- **Reset password** sends a reset link. When the user sets the new password, all their sessions are signed out.
- **Copy link** is shown whenever email delivery is off or failed.
- **Deactivate** is the account archive: the person can no longer sign in, and all their work stays. Use it for anyone who has submitted anything.
- **Delete** removes an account permanently, and only works for an account with no history (a typo, a test user). If the account has any reports, updates, requests or other records, you get "has recorded work" and should deactivate instead. You cannot delete your own account.

## 3a. Archive or delete a team

Admin > Teams > open a team.

- **Archive team** hides the team from lists and the faculty overview and makes it read-only (no adding, moving or removing people, no bulk setup, no change requests). The project, reports and history are kept.
- To see archived teams, use the archive filter on the team list ("Archived only" or "Active and archived"). Open one and choose **Restore team** to bring it back.
- **Delete team** removes the team for good and only works for a team with no project, reports, updates or requests. Otherwise it fails with "has recorded work"; archive it instead.

## 4. Classes and faculty allotment

Admin > Classes, per cycle.

1. Create groups inside a class.
2. Put students into groups.
3. Allot faculty to a whole class or to specific groups. One faculty member can cover many classes and groups.

Faculty who cover a team's class are listed first in that team's faculty picker. Nothing is assigned automatically.

## 5. Team change requests

Faculty cannot change rosters. They request a move; you decide in Admin > Requests.

- Each request shows the student, the current team, the target team and the faculty member's reason.
- **Approve and move**: optionally add a note to the faculty member first. Approval re-checks team size; if the target is full, the request stays pending and you see "Team is full".
- **Reject**: a reason of at least 3 characters is required.
- The faculty member is notified of the decision and sees your note under "My requests".

## 6. Audit

Account, membership, settings and request changes are recorded in the audit log, as are changes to a team's leader made from the team page. Entries cannot be edited or deleted.

Not every change writes an entry. Replacing a whole roster from the team edit form writes none. Removing or moving the current leader records the membership change but not a separate leader change.
