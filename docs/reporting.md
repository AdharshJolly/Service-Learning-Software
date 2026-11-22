# Reporting and Presentation Generation (Milestone I)

A **report** is an immutable, authorized, versioned snapshot of structured application data. Every rendered format (PDF, PPTX) is derived from that one snapshot. Reporting is a read-side capability: it creates no copies of teams, users, projects or updates, and it never scrapes the dashboards, uses the frontend, or involves AI. Decisions: ADR 19-21 in [architecture-decisions.md](architecture-decisions.md).

```
PostgreSQL ─▶ authorized read model ─▶ immutable ReportSnapshot (jsonb, schema-versioned)
                                              │
                                       ReportDocument (neutral model: sections/blocks, one place for wording)
                                              │
                                       shared layout engine (pagination, wrapping, bounds)
                                       ┌──────┴──────┐
                                      PDF           PPTX      ──▶ ArtifactStorage (server-generated keys)
```

## Report types and scopes

| Type | Scope | Content |
|------|-------|---------|
| `TEAM` | one team | team, members, faculty, project + lifecycle + history, community/NGO, weekly progress, review summary, field visits, evidence metadata, report details |
| `FACULTY` | one faculty member, or every team (admin only) | overview counts, one row per team, open items, report details |

A team belongs to exactly one cycle, so a `TEAM` report already **is** the team + reporting-cycle report; the cycle is recorded in the snapshot scope (`cycleId`, `cycleName`) rather than inventing a third scope type. Reporting periods are the weekly rows inside it.

## API

| Route | Purpose |
|-------|---------|
| `POST /api/reports` | create a snapshot and its artifacts. Body: `{ reportType: 'TEAM', teamId }` or `{ reportType: 'FACULTY', facultyId? }`, optional `formats` (`['PDF','PPTX']`, default both), optional `idempotencyKey`. `201`, or `200` with `idempotentReplay: true` when a key replays |
| `GET /api/reports/:id` | metadata only: id, type, scope, generatedAt, generatedBy, dataCutoff, schemaVersion, rendererVersion, artifacts (format, mime, size, sha256). Never the payload, never storage paths |
| `GET /api/reports/:id/file?format=PDF\|PPTX` | one artifact as an attachment (`no-store`, `nosniff`) |

There is no `PATCH`, `PUT` or `DELETE`. A newer state means a new report. Error codes: `VALIDATION_FAILED`, `REPORT_ACCESS_DENIED` (403), `REPORT_NOT_FOUND` / `REPORT_SCOPE_INVALID` (404, admins only), `REPORT_FORMAT_UNSUPPORTED` (400), `REPORT_ARTIFACT_NOT_FOUND` (404), `IDEMPOTENCY_KEY_REUSED` (409), `REPORT_GENERATION_FAILED` (500, or 422 when over the page cap). Messages never contain paths, stack traces, SQL or storage details.

## Authorization

Role middleware first: `FACULTY` and `ADMIN` only, so anonymous callers get 401 and students 403 on every route. Then, server-side:

- **Generate TEAM**: the team must exist and `isRelatedToTeam` (assigned faculty / admin) must hold. Missing and unrelated are one identical 403 for faculty; admins get a real 404.
- **Generate FACULTY**: faculty may only report their own scope (omitted `facultyId` = mine, any other value is denied). Only admins may omit it for "every team" or name a faculty member.
- **Read metadata / file**: re-evaluated on every request against the caller's *current* relationships. A faculty member unassigned from a team loses that team's old reports; a "every team" report is admin-only. Unknown id and someone else's id are indistinguishable to non-admins.
- Scope ids in a request are requests, never proof. The request schema is `.strict()`: a `TEAM` request cannot carry a `facultyId`, and nothing path-like (`storageKey`, `path`) is accepted anywhere.

## Snapshot semantics

`generatedAt` is when generation started. The snapshot is read in **one `REPEATABLE READ`, `READ ONLY` transaction**. Its first statement (`SELECT clock_timestamp()`) establishes the PostgreSQL snapshot and yields `dataCutoff`. Every query then sees exactly the data committed before that snapshot, so the payload is internally consistent even while writers keep committing (counts match the rows listed). Choosing `REPEATABLE READ` is deliberate: `READ COMMITTED` would let each query see a different moment.

What this does and does not guarantee:

- It guarantees one consistent database view per report and that the stored report never changes afterwards (stored snapshot, rendered artifacts and their sha-256 are fixed; a trigger forbids `UPDATE`/`DELETE`).
- `dataCutoff` is the database clock read by the snapshot-establishing statement; it is accurate to that statement, not to a transaction ID. It is not a promise about data that was uncommitted at that moment.
- Weekly progress ("missing", "not started") is judged **as of `dataCutoff`**, not the wall clock when the PDF is opened or re-rendered.
- Metadata that is not data (team renames, user deletion) after generation does not affect an existing report, because the snapshot carries the names it needs.

Example: 10:00 five updates; 10:02 generate (snapshot has 5); 10:05 a sixth is submitted. The existing report still says 5; a new report says 6. Tested in `reports.test.ts` and E2E 64.

## Schema versioning

`reports.schema_version` and `snapshot.schemaVersion` identify the payload shape; `renderer_version` identifies layout/wording. Renderers are registered per schema version (`reporting/renderers.ts`). A future v2 adds a payload type and a `2:` renderer entry; v1 snapshots keep rendering through `1:`, and stored artifacts are never rewritten. An unknown version fails loudly rather than guessing.

## Persistence

- `reports`: id, type, `team_id` / `faculty_id` (scope; `faculty_id` NULL for "every team"), `generated_by_user_id`, `generated_at`, `data_cutoff`, `schema_version`, `renderer_version`, `snapshot` (jsonb, the complete source), `snapshot_sha256` (of canonical key-sorted JSON, so it can be re-verified from what the database stores), `idempotency_key`, `request_fingerprint`.
- `report_artifacts`: one row per (report, format): mime, size, `content_sha256`, `storage_key` (unique). Bytes are **not** in PostgreSQL.
- Migration `0008` also adds CHECK constraints (scope shape, size > 0) and immutability triggers on both tables. TRUNCATE is exempt, which is how test databases are reset. No cascade: history outlives accounts being deactivated.
- A stored PDF is reproducible from the stored snapshot alone (tested byte-for-byte).

## Report content rules

- **Drafts**: a `DRAFT` weekly update is listed as a draft with **no content and no submitted date**; its text never enters the snapshot. Submitted, reviewed and revision-requested updates include their text. This mirrors the monitoring/overview confidentiality rule.
- **Reviews**: the newest review of the *current* submission is shown (outcome, reviewer, date, remarks). After a resubmission the older remarks are not attached to the new text.
- **Deleted evidence**: soft-deleted evidence is excluded in SQL and again in the pure builder, from lists and counts.
- **Evidence** is metadata only: file name, type, mime, size, caption, upload date, captured-at, visit, and coordinates labelled as asserted by the uploader. No bytes, storage keys or hashes. Embedding images is a possible later addition.
- **Missing data**: key/value facts say `Not provided`; empty lists say `None recorded.`. Sections are always present in a fixed order. Nothing is invented.
- **Admin identity**: admin accounts have no profile name, so the report shows `Administrator`; the user id is in the database row.
- Ordering is explicit everywhere (members, faculty, periods by start date, visits, evidence, history) using plain code-unit comparison, with ids as the last tiebreak.

## Rendering

`domain/report-document.ts` turns a snapshot into a neutral `ReportDocument` (the only place wording and section order live). `reporting/layout.ts` paginates it once (word wrap, long-word breaking, tables with truncated cells, keep-with-next, page cap) into drawing operations; `pdf.ts` and `pptx.ts` only paint them. So both artifacts contain the same facts by construction, and no text can leave the page.

- **PDF** (`pdf-lib`, A4, Helvetica base-14 fonts): cover, then flowing sections with page numbers. Metadata dates come from the snapshot; the same snapshot renders to the same bytes. The base fonts cannot draw other scripts: unsupported characters appear as `?` in the PDF (the snapshot keeps the original text).
- **PPTX** (`pptxgenjs`, 16:9): title slide, one slide per section, continuation slides repeat the heading ("(continued)"), slide numbers. Text is hard-wrapped in tight text boxes with exact line spacing (Arial is metric-compatible with the Helvetica metrics used for wrapping), so nothing overflows; the cost is that slide text does not re-wrap when edited. Slide *content* is a pure function of the snapshot; the package's internal timestamps are written by the library.
- The page cap (400 PDF pages / 200 slides) turns an absurdly large report into `REPORT_GENERATION_FAILED` instead of an unusable file.

## Artifact storage

`EvidenceStorage` was generalised into `ArtifactStorage` (`put`, `get`, `delete`, `exists`; `EvidenceStorage` remains an alias). Evidence and reports use their own key namespace (`evidence/<uuid>`, `reports/<uuid>`) and, locally, their own root directory (`EVIDENCE_STORAGE_DIR`, `REPORT_STORAGE_DIR`; both required in production). Keys are server-generated and validated by an exact pattern plus a resolved-path containment check, on every operation. `put` never overwrites. Nothing about keys or paths is returned to clients.

Generation is **blob first, row second**: files are stored, then the report and artifact rows are inserted in one transaction; any failure removes the blobs written so far. On download the size and sha-256 are verified; a missing or altered file is `REPORT_ARTIFACT_NOT_FOUND`.

## Idempotency and concurrency

`idempotencyKey` (8-128 chars of `A-Za-z0-9_-`) is scoped per user. Same key + same request returns the original report (200, `idempotentReplay: true`) without regenerating, even if the data changed since. The same key with a different request is `409 IDEMPOTENCY_KEY_REUSED`. A partial unique index `(generated_by_user_id, idempotency_key)` makes concurrent duplicates safe: the loser deletes its blobs and returns the winner's report (tested with six simultaneous requests and an orphan-file check). Requests without a key are always new reports. The UI sends one key per click and reuses it for retries and double clicks.

## Queries

TEAM: 1 team row, then three concurrent rounds (6, 4, 1 queries) keyed only by that team. FACULTY: 1 scope query, then 6 queries keyed by the scoped team ids (no weekly update text). The count does not grow with the number of teams, visits or evidence.

## Frontend

A `ReportPanel` (states Ready → Generating → Generated | Failed; no `alert()`) appears on the faculty team monitoring page, the faculty dashboard (faculty report) and the admin team page. Downloads are fetched with the session cookie and saved from a blob; the page never sees a path.

## Future work (explicitly not done)

- **Asynchronous generation**: available via `POST /api/reports/jobs` (see below); the synchronous endpoint remains. The queue is database-backed (`SKIP LOCKED` lease claims), so several API instances can share it.
- **Retention / archival / deletion**: nothing is deleted; reports stay until a lifecycle policy exists. Deletion would be an explicit decision (relaxing the trigger in a migration), not a CRUD endpoint.
- Not built: listing past reports, student-facing reports, evidence image embedding, AI-written content, email delivery, share links, cloud storage.

## Asynchronous generation

`POST /api/reports/jobs` takes the same body as `POST /api/reports`, authorizes the scope immediately and answers `202` with `{ job }`. Poll `GET /api/reports/jobs/:id` (owner only) until `status` is `SUCCEEDED` (`reportId` set) or `FAILED` (stable `errorCode`). The worker calls `createReport` with idempotency key `job:<id>`, so a crash-and-retry yields exactly one report.
