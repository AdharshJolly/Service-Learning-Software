# Real-Time In-App Notifications (Milestone K)

PostgreSQL is the source of truth. The WebSocket is live delivery only: if it is down, nothing is lost, because the client re-fetches over REST on every (re)connect.

```
user action -> authoritative mutation (one DB transaction)
            -> domain event row  -> notification policy -> recipient resolution -> notification rows
            -> COMMIT
            -> hub publishes to the recipients' open sockets -> client store -> bell badge + toast queue
```

No Kafka, Redis Streams, email, push, polling or background workers.

## Events and recipients

13 events: `PROJECT_SUBMITTED/APPROVED/REJECTED/STARTED`, `WEEKLY_UPDATE_SUBMITTED/REVIEWED/REVISION_REQUESTED/RESUBMITTED`, `FIELD_VISIT_RECORDED`, `EVIDENCE_UPLOADED/DELETED`, `COMMUNITY_ADDED/UPDATED`.

`notifications/events.ts` is the only policy (pure, unit-tested):

- Candidates are the team's active members plus the team's assigned faculty. Student actions notify the faculty and the other members; faculty actions notify the team.
- The actor is never a recipient. Recipients are de-duplicated and sorted. Deactivated users get nothing. Unrelated users get nothing.
- Faculty text includes the team name; student text does not.
- Dedupe key: `${type}:${occurrenceKey}`, unique per recipient. Occurrence keys include the weekly-update id **and** its revision stamp, so a second revision request on the same update is a new notification, not a duplicate.

## Server

| Piece | File |
|---|---|
| Policy, text, dedupe keys | `apps/api/src/notifications/events.ts` |
| `transactionWithEvents(fn(tx, emit))`: records event + notifications inside the caller's transaction, publishes after commit | `recorder.ts` |
| In-process connection registry | `hub.ts` |
| REST | `routes.ts` |
| WebSocket upgrade, auth, handlers | `ws.ts` (wired in `src/index.ts`) |

Rules the code enforces:

- Publishing happens only after commit and never throws into the request. A rolled-back mutation leaves no rows and pushes nothing.
- `domain_events` is immutable (trigger). `notifications` cannot be deleted; `read_at` can change once (NULL to a timestamp).
- A request that fails (validation, 403, 409) emits nothing.

### REST (session cookie; mutations also need the CSRF token)

| Route | Notes |
|---|---|
| `GET /api/notifications?cursor&limit&unreadOnly` | Keyset pagination, newest first. Default limit 20, max 50. Cursor is opaque (base64url of `created_at|id`). Bad cursor/limit gives 400. |
| `GET /api/notifications/unread-count` | Authoritative badge value. |
| `POST /api/notifications/:id/read` | Idempotent. Not yours, missing or malformed id: uniform 404 (no IDOR oracle). |
| `POST /api/notifications/read-all` | Own notifications only. |

### WebSocket: `GET /api/notifications/stream`

- Browser handshake carries the session cookie; the Origin must be on the allowlist (blocks cross-site WebSocket hijacking). Missing or invalid session: 401. Bad origin: 403.
- A connection receives only its own user's notifications. A user can have many connections (tabs); read and read-all are pushed to the others so tabs stay in sync.
- Messages server to client: `ready`, `notification`, `read`, `read-all`. Client to server: `ping` (answered with `pong`).
- A session that expires or is revoked has its sockets closed on the next push or on `disconnectSession/User`.

### Known limitation: single instance

The hub is in process memory. With one API instance this is exact. With several, a push reaches only the sockets on the instance that handled the mutation. Persistence and the REST recovery path stay correct, so other instances' clients see the notification on their next reconnect or refresh, not instantly. Scaling out needs a shared fan-out (for example Redis pub/sub) behind the same `NotificationHub` interface. Not built, on purpose.

## Client

`apps/web/src/lib/notifications/`:

- `store.ts`: framework-free central store (items, unread count, cursor, load/error states, connection state, toast queue). Read in React through `useSyncExternalStore` (`use-notifications.ts`). Dependencies are injected, so it is tested with a fake socket and API.
- `backoff.ts`: reconnect delay `min(30s, 1s * 2^attempt)` with jitter in [50%, 100%]. `reconnectNow` on `online` and tab-visible skips the wait. `ready` resets the attempt counter.
- Recovery: after each `ready`, the store fetches the newest page and the unread count. Newly seen unread items are added and toasted. If a whole page is unknown (more missed than one page), the list restarts from that page and older pages load on scroll.
- `toast-queue.ts`: pure queue. One toast visible at a time; the next is promoted only after the exit animation finishes; an id never toasts twice (bounded `seen` set); the initial inbox load never toasts.
- `stop()` (unmount, logout, session end) wipes the store so the next user never sees the previous inbox.

Components (`components/notifications/`): `NotificationCenter` (bell, live badge, panel with loading/empty/error/retry, unread/read styling, infinite scroll plus Load more, mark one/all read, click-to-navigate, Escape and outside-click close) and `ToastViewport` (portalled to `<body>` because the header's backdrop filter would otherwise become the containing block of `position: fixed`). Toast timer starts after the enter animation, pauses on hover/focus, shows a progress bar, can be dismissed manually, and respects the exit animation.

Navigation targets are presentation only: students go to `/student/progress`, `/student/visits` or `/student/dashboard`; other roles to their dashboard. The destination pages enforce authorization themselves.

## Tests

- API integration: `notifications.test.ts` (events, recipients, rollback, dedupe, REST, IDOR, immutability, cursor) and `notifications-units.test.ts` (policy, hub, upgrade auth, socket handlers).
- Web pure modules: `e2e/notifications-unit.spec.ts` (toast queue, backoff, store with fake socket, stream URL, navigation). They run under Playwright's TypeScript loader because the web workspace has no unit runner and no new packages were added.
- Browser E2E: `e2e/notifications.spec.ts` (live badge and toast for a teammate and for the assigned faculty, no self-notification, no leak to an unrelated student, sequential queue, hover pause, refresh/offline/reconnect recovery, unread/read and navigation, multi-tab sync).

## Inbox history and removal

Apply 0019_notification_dismissals before running this API version. Each role has a notifications route under its own dashboard prefix. The bell and history share one store. POST /api/notifications/bulk takes an action of read or delete and 1 to 100 UUIDs in ids. The server ignores inaccessible IDs, publishes changed IDs only to the recipient and returns the current unread count.

Delete removes the item from that recipient's inbox by inserting a dismissal. The original notification remains immutable and its deduplication key remains reserved. Listing, counts and read operations all exclude dismissed items. A successful reconnect refresh starts at the newest page to reconcile missed removals. Older pages remain available via Load older notifications.
