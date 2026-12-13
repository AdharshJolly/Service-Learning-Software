# Student offline workspace

While connected, sign in as a student with a team and choose **Open offline workspace** in Weekly progress or Field visits. This downloads the workspace and the editable weekly reports available to the current student. If the connection drops, reopen the workspace or return to the student dashboard, Weekly progress, or Field visits on the same browser.

Weekly text is saved on the device as the student types. **Save team draft** updates the shared draft after the connection returns. If the team’s report has changed, the device keeps the student’s text so they can compare it with the current report online. Submission takes place in Weekly progress.

**Save visit on this device** queues the visit and up to five JPEG, PNG or WebP photos, each up to 5 MB. **Sync visit** sends the visit and any pending photos. If a connection drops after the server writes a record, retrying the same item reuses its ID. Successful sync removes that item from the device queue.

Prepare the workspace on a trusted device. Use the same browser to reopen it. Clearing browser storage can remove unsynced work. Signing out hides the workspace. The original student can sign in again and prepare the workspace to reopen their retained visits.

## Verification

From `apps/web`, start a local Next server with `NEXT_PUBLIC_API_URL=same-origin` on port `3456` and run `node tests/browser/student-offline.cjs`. This test uses intercepted API responses and offline Chromium networking to check reopening after the tab closes, draft conflicts, lost visit and photo responses, and account isolation. The API integration suites for `field-visits`, `weekly-updates` and `evidence` cover replay and conflict behavior against PostgreSQL.
