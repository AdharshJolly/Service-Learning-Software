# Automatic saving during connection loss

Use the regular Field visits and Weekly progress pages. No setup is required. Start signed in and open the page while online. If the connection drops, use the normal controls.

| Action | What happens without a connection |
| --- | --- |
| Record visit or save visit changes | The visit is queued in localStorage. A new visit gets its own ID before the first upload attempt. |
| Attach evidence, upload a geotagged photo or upload audio | The file and its metadata are stored in IndexedDB. Evidence waits for its visit to be confirmed. Existing camera and permission requirements still apply. |
| Type a weekly report | Text stays in a private local draft for this account, team and week. Typing alone does not share it. |
| Save draft or Submit for review | The requested action is queued in localStorage. A later offline save for that week replaces the pending action. The API checks the original week start and report version. |

The student app retries when it reconnects, regains focus or opens again. Keep using the same browser and sign in with the same account. Closing the tab pauses uploads. Loading a new page or checking an expired session requires connectivity. Previously queued visits and photos remain compatible. The old workspace URL redirects to the dashboard.

If the team report changed, review the saved text against the latest report before saving again. A local save is not a server confirmation. Clearing site data can erase unsent work. Use a trusted device because browser storage is accessible to people with access to that browser profile.

## Verification

From apps/web run `node tests/browser/student-offline.cjs` with OFFLINE_TEST_ORIGIN set to the local web origin. The test uses Chromium offline mode and simulated API responses. It checks normal forms, automatic reconnection, persistence across tabs, account separation, lost acknowledgements, conflicts and submission. No account or project data is changed on the server.
