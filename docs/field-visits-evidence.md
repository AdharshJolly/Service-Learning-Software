# Community/NGO, Field Visits & Evidence (Milestone F)

This is the F0 design decision record plus the reference for what was built. Source of truth for behaviour is the code
(`apps/api/src/modules/field-work/routes.ts` (transport), `apps/api/src/modules/field-work/service.ts` (authorization, locking, transactions, evidence pipeline), `apps/api/src/domain/field-work.ts`, `apps/api/src/domain/evidence-files.ts`,
`apps/api/src/storage/`) and its tests; the PRD names Field Visit and Evidence only as MVP features
("record visits, upload evidence", "geotagged"), so the model below is a **design decision**, not a PRD quote.

```
Team ──1:1── Project ──1:1── Community/NGO
                │
                └──1:N── Field Visit ──1:N── Evidence ──(bytes)──> storage
```

## Decisions

### A. Community / NGO — per-project partner details (not a reusable entity)
* The schema already modelled it (`communities.project_id` unique, 1:1). Kept; **no new concept**.
* Not reusable across projects: sharing an NGO would need an owner, de-duplication and an approval model nobody asked for.
  It can be introduced later by adding a `partners` table and a nullable FK without breaking this one (ADR 14).
* Attached to the **project** only (the team is reached through the project). Required: `name`. Optional: `contact_info`, `location`.
* The only write is `PUT /api/projects/:id/community` (upsert). The project is in the URL and the community is *derived* from it;
  the contract accepts no `projectId`/`communityId`, so "Project A + Community B" cannot be expressed (a strict schema rejects them with 400).
* "Changing community" = editing that record, and it is gated by project state (below); there is no delete (ADR 8: audit trail),
  and no history table (deferred; admin corrections are logged as `[audit] community.write`).
* Who: team members (students) and admins write; faculty read.
* Where students enter it: the project proposal form on the student dashboard asks for the NGO name (required), location and
  contact (optional). Submitting or resubmitting a proposal saves the project first, then the NGO through the same `PUT` route,
  so faculty see the partner when they review. After submitting, the dashboard shows the NGO card under the project, editable
  while the API allows it (`fieldWork.canEditCommunity`). A proposal with no NGO shows a "NGO partner missing" notice above it.
* Before approval: the side menu hides Progress and Field visits until the project is `APPROVED`, `IN_PROGRESS` or
  `COMPLETED`, and the dashboard hides "Log a field visit" until `IN_PROGRESS`. Typing those URLs still shows a locked state;
  the API refuses visits, evidence and weekly reports until the project has started.

| Actor | PROPOSED / REJECTED | APPROVED / IN_PROGRESS | COMPLETED |
| --- | --- | --- | --- |
| Student (team member) | create + edit | create only if none exists; **cannot change** an existing one | no |
| Admin | any | any | any (administrative correction) |
| Faculty | read | read | read |

Rationale: the partner is part of what faculty approved. Once approved it must not be swapped by the team; but a team that forgot
to register one must not be stuck, and visits require one.

### B. Field Visit — the team's record of one visit for its project
* Belongs to the **project** (FK, required); team via the project; community derived via the project (a visit stores no community id,
  so a visit cannot reference another project's community). Creating a visit **requires the project to have a community** (409 `COMMUNITY_REQUIRED`).
* Fields: `title` (≤255), `purpose` (≤2000, required), `outcome` (≤5000, optional notes/outcome), `visited_at` (required, **not in the future**,
  5-minute clock-skew allowance), `created_by_id` (the session student's profile, **never** from the body), `created_at`, `updated_at`.
* **No status.** A visit is a record of something that happened; there is no submit/approve step, so no workflow was invented.
* **Participants: not modelled.** The team is the actor and `created_by_id` records who entered it. A participants table can be
  added later; the PRD does not require attendance tracking.
* Editable by any member of the owning team while field work is open (`updated_at` changes; **last-write-wins**, serialized by a row lock —
  no version history yet, P2). **No delete endpoint** for visits.
* Read by team members, assigned faculty and admins (any project state).

### C. Geolocation — optional, client-asserted, unverified
* Location lives on **Evidence** (the PRD says "geotagged evidence"), not on the visit. Optional everywhere.
* Stored as `latitude`/`longitude` `double precision` (≈ cm precision, no rounding) with `location_source` (`DEVICE` | `MANUAL`) and an
  optional `captured_at` (not in the future). Database CHECKs: both coordinates present or both absent, ranges (−90..90, −180..180),
  and a source iff coordinates exist.
* **Manual entry is allowed** (not every device has location, and desk review of an offline photo is legitimate); it is recorded as `MANUAL`.
* Browser geolocation only **pre-fills** the fields (`DEVICE`). **It is a convenience, not a trust signal**: a client can send any
  value, and a device reading is not proof of presence. The UI labels it "Reported location … not verified". EXIF is neither read nor trusted.

### D. Evidence — belongs to exactly one Field Visit
* Explicit FK `evidence.visit_id` (NOT NULL). **No polymorphic parent**; weekly-update evidence is out of scope (add a separate nullable FK/table
  if ever needed). "Evidence A + Visit B" is not expressible: the upload URL carries the visit, the file carries no parent.
* Metadata: `type` (`PHOTO` | `DOCUMENT` | `VIDEO` | `AUDIO`, **derived from the file's bytes**; migration `0016`), `file_name` (display only, sanitized), `mime_type` (server-detected),
  `size_bytes`, `content_sha256`, `storage_key` (server-generated), `caption` (≤1000), `captured_at`, location (above), `uploaded_by_id`, `created_at`.
* Allowed: photos (JPEG, PNG, WebP) and PDF up to **5 MiB**; audio (WebM, Ogg, MP3, M4A, WAV) up to **15 MiB**; video (WebM, MP4, MOV) up to
  **50 MiB**; **max 20 live files per visit**; the same file (SHA-256) cannot be attached twice to a visit.
* The container is sniffed from the bytes. For containers that hold either audio or video (WebM, MP4/ISO-BMFF) the declared type picks audio or
  video, but only within the detected container; a declared type from another container is a mismatch (415). The per-kind cap applies after sniffing.
* **In-app capture**: the upload form offers "Add geotag photo" (camera, location required) and "Record audio" (max 10 min), using
  `MediaRecorder` (WebM, or MP4 on Safari/iOS). Recordings are uploaded through the same endpoint with `captured_at` set to the recording
  start. Picking an existing file stays available for all types; only the geotag photo requires in-app capture.
* **Video is upload only.** There is no in-app video recording: a phone camera passes 50 MiB within about a minute. When a chosen file is over
  its kind's cap the form says so as soon as the file is picked; for video it tells the user to compress it (a compressor app, or export at
  720p) or trim it, then upload the smaller file.
* **Privacy caveat**: image metadata is stripped on upload, but **video and audio files are stored as uploaded**; their container metadata
  (device model, creation time, sometimes GPS from phone camera apps) is not removed. In-app recordings carry no GPS metadata.
* **Delete = soft delete + blob removal.** The row stays (audit; `deleted_at`, `deleted_by_user_id`), the bytes are removed, the file disappears from every
  API response. **No replacement**: delete then upload again (the duplicate rule allows re-uploading a deleted file).

### E. Storage — interface now, local-disk adapter now, object storage later
* `apps/api/src/storage/index.ts`: `EvidenceStorage { put, get, delete }`. The database stores metadata and a stable key, never bytes.
* The only adapter is `LocalDiskStorage` (development/single-instance), rooted at `EVIDENCE_STORAGE_DIR` (**required in production**, default
  `.storage/evidence`, git-ignored). It refuses overwrites, validates every key against `evidence/<uuid>` **and** checks the resolved path stays under the root.
* Keys are generated by the server (`evidence/<random uuid>`); **no client value ever reaches a path**. Order is blob-first, row-second; a failed insert
  deletes the blob; a crash between the two leaves an unreferenced file, never a dangling row (orphan sweeper: P2).
* An S3/MinIO adapter implements the same three methods; nothing else changes (ADR 6/15).
* Files are served only through `GET /api/evidence/:id/file`, authorized per request, as `Content-Disposition: attachment` with the server-detected type and `nosniff`.
  The web UI fetches the bytes with the session cookie and previews images from a blob URL.

### F. Authorization (every lookup verifies the relationship in the database)
Resolution is always `resource → project → team`, then the standard relation (member / assigned faculty / admin). Non-admins get one uniform `403 FORBIDDEN`
for "missing" and "not yours"; admins get a real `404`.

| Operation | Student | Faculty | Admin |
| --- | --- | --- | --- |
| `PUT /api/projects/:id/community` | own team (see table A) | no | yes |
| `GET /api/projects/:id/field-visits` (visits + evidence metadata) | own team | assigned teams | all |
| `POST /api/projects/:id/field-visits` | own team | no | no |
| `GET /api/field-visits/:id` | own team | assigned | all |
| `PATCH /api/field-visits/:id` | own team | no | no |
| `POST /api/field-visits/:id/evidence` (multipart) | own team | no | no |
| `GET /api/evidence/:id/file` | own team | assigned | all |
| `DELETE /api/evidence/:id` | **only the uploader** | no | yes (moderation, any state) |

Admins are read/moderate-only for field work (it is the team's record); this mirrors the project workflow, where admins follow the same rules rather than override them.
Deactivated users are rejected by session resolution (401) like everywhere else; CSRF and Origin checks apply to every mutation including uploads.

### G. Lifecycle (integrated with the project workflow)
Field work is recorded **only while the project is `IN_PROGRESS`** (`canRecordFieldWork`): approved *and* started by faculty. Visits can be created/edited,
evidence added and (by students) deleted only then. `PROPOSED`, `REJECTED`, `APPROVED` have nothing to visit yet; `COMPLETED` freezes the record.
Reading is allowed in every state. Each mutating transaction takes a **shared row lock on the project** and re-reads its status, so a concurrent transition
(e.g. completing the project) cannot interleave: the write either commits first or is refused with 409 `FIELD_WORK_NOT_ALLOWED`.
Admin evidence deletion is exempt (moderation). There is no new project state and no new transition.

## API summary and error codes
Success bodies: `{ community }`, `{ visits }`, `{ visit }`, `{ visit, project, community, canRecord }`, `{ evidence }`, `{ success: true }`. `GET /api/teams/:id` also returns
`fieldWork: { canRecordVisits, canEditCommunity }` — UI hints only; the routes enforce the rules themselves. Evidence DTOs never contain `storageKey` or `contentSha256`.

| Code | HTTP | When |
| --- | --- | --- |
| `VALIDATION_FAILED` | 400 | malformed/missing/out-of-range fields, unknown or relationship-carrying fields (strict schemas), bad coordinates, future dates, bad UUIDs |
| `FILE_REQUIRED` | 400 | no/empty `file` part or not multipart |
| `FILE_TOO_LARGE` | 413 | > 50 MiB (streaming cap + exact check), or above the detected kind's cap (5 MiB photo/PDF, 15 MiB audio) |
| `UNSUPPORTED_FILE_TYPE` | 415 | bytes are not an allowed photo, PDF, audio or video format, or the declared type contradicts the bytes |
| `FIELD_WORK_NOT_ALLOWED` | 409 | project is not `IN_PROGRESS` |
| `COMMUNITY_REQUIRED` | 409 | creating a visit before a community exists |
| `COMMUNITY_NOT_EDITABLE` | 409 | student changing an approved/frozen community |
| `COMMUNITY_CONFLICT` | 409 | concurrent first registration lost the race |
| `EVIDENCE_LIMIT_REACHED` | 409 | 20 live files already on the visit |
| `EVIDENCE_DUPLICATE` | 409 | same content already attached to the visit |
| `FORBIDDEN` / `NOT_FOUND` | 403 / 404 | uniform non-admin denial / admin or deleted-evidence not found |

## Database constraints
* `communities.project_id` unique (1:1); `communities.updated_at` added (migration `0007`).
* `field_visits`: FK `project_id`, FK `created_by_id`; index `(project_id, visited_at)`. No cascade anywhere (ADR 8).
* `evidence`: FK `visit_id`, `uploaded_by_id`, `deleted_by_user_id`; unique `storage_key`; **partial unique `(visit_id, content_sha256) WHERE deleted_at IS NULL`**;
  CHECK `evidence_coordinates_valid`, CHECK `evidence_size_valid`; index `(visit_id, created_at)`.
* The partial index predicate and the CHECKs are **hand-written in migration `0007`** (drizzle-kit 0.20 does not emit them); `schema.ts` documents them.
* Not database-enforced (API, transactional): project IN_PROGRESS, per-visit cap (visit row lock), visit/project/team relationship.

## Known gaps (deferred)
* P2: orphan blobs are found by `storage:reconcile`, uploads are scanned with ClamAV and images get a lossless EXIF sanitizer (see `docs/production-readiness.md`); there is no full image re-encoding (EXIF is neither read nor trusted).
* P2: visit edits are last-write-wins with no history; no visit participants; no visit delete.
* P2: community has no change history; no reusable partner directory.
* P2: storage adapters are local disk and S3/MinIO (`STORAGE_PROVIDER=local|s3`); TLS/CDN decisions for production are still open.
* P2: `visited_at`/`captured_at` use `timestamp without time zone` like the rest of the schema.
* P2: no admin UI for visits/evidence (API supports admin read/moderate); faculty see them on the team page (the full monitoring dashboard is Milestone G).
