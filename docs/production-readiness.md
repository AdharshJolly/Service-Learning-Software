# Production readiness and operational hardening (Milestone J)

Scope: make the platform safe to run for real **without** any cloud dependency. Everything here runs locally with Docker Compose; every infrastructure dependency sits behind an internal interface selected by environment variables. No cloud provider implementation exists in this repository.

## 1. Audit findings (J0)

| P | Finding | Resolution |
| --- | --- | --- |
| P0 | No brute-force protection on login | IP bucket + account bucket, 429 + `Retry-After`, fail closed |
| P0 | No throttling on uploads (malware scan + disk) or report generation | `upload`, `report` buckets, fail closed |
| P1 | Rate limiting would have been per-process | Redis token bucket (atomic Lua, Redis server time), shared across instances |
| P1 | Local-disk storage was the only adapter and was selected implicitly | Explicit `STORAGE_PROVIDER=local\|s3`, no silent fallback, one contract test over both |
| P1 | No malware boundary | `MalwareScanner` interface, ClamAV (local Docker), mandatory mode that never treats an error as clean |
| P1 | No readiness, no request IDs, ad-hoc `console` logging | `/health/live`, `/health/ready`, `X-Request-ID`, structured redacting logger |
| P1 | Security events scattered or absent | `emitSecurityEvent` with pluggable sinks (structured logs today) |
| P1 | Config read in several places; DB pool unconfigured | One parsed, fail-fast `AppConfig`; pool and statement timeout configurable |
| P2 | Local writes not atomic; untyped storage errors | temp file + rename, typed `StorageError`, size + SHA-256 verification |
| P2 | Uploaded image metadata (EXIF/GPS) stored verbatim | Lossless sanitizer for JPEG/PNG/WebP before persisting |
| P2 | DB/blob divergence invisible | `storage:reconcile` (report-only) |
| P2 | Proxy: no body/timeout limits; client IP unspecified | Caddy limits and timeouts; `TRUST_PROXY` + last-`X-Forwarded-For` rule |
| P3 (deferred) | Email/push notification delivery (in-app notifications shipped in Milestone K; single-instance hub), retention/lifecycle policies, PDF metadata rewriting | See "Known limitations" |

Report generation: `POST /api/reports/jobs` (202) + `GET /api/reports/jobs/:id` run the same `createReport` through a database-backed queue that is safe across several API instances: each instance polls every 2 s and claims one job at a time with `FOR UPDATE SKIP LOCKED`, holding a 60 s lease renewed every 15 s (`locked_by`, `lease_expires_at`). If an instance dies the lease lapses and another instance takes the job over; after 3 attempts the job is failed. Per instance concurrency is `REPORT_JOB_CONCURRENCY` (default 2); max 5 active jobs per user; idempotency key `job:<id>`. The web UI queues a job and polls it (back-off up to 4 s, 5 min cap) instead of holding one long request. Output is bounded (`maxPages: 400` raises `ReportTooLargeError`), idempotent per user and key, written blob-first, and now limited to 10 reports per 5 minutes per user. Under Bun each render runs in a Worker that is terminated after `REPORT_RENDER_TIMEOUT_MS` (default 60000), which interrupts even a synchronous loop, and fails with `REPORT_GENERATION_TIMEOUT` (other runtimes fall back to a non-interrupting timeout); jobs are not subject to Caddy's 30 s limit. Finished jobs are purged with `bun run --cwd apps/api jobs:purge [-- --days=30]`.

## 2. Topology

```
browser -> Caddy (TLS, HSTS, body cap, timeouts, overwrites X-Forwarded-For)
        -> Next.js (web)
        -> Hono API --> PostgreSQL            (always)
                    --> Redis                 (RATE_LIMIT_PROVIDER=redis)
                    --> local disk | MinIO    (STORAGE_PROVIDER)
                    --> ClamAV                (MALWARE_SCANNER=clamav)
```

### Docker Compose profiles
| Stack | Command | Services |
| --- | --- | --- |
| Minimal | `docker compose up -d db redis` (+ `--profile https up -d caddy`) | Postgres, Redis, Caddy |
| Full | `docker compose --profile full up -d` | + MinIO, ClamAV |
| Single extras | `--profile s3` (MinIO), `--profile scan` (ClamAV) | |

Local-only credentials in `docker-compose.yml` (`minioadmin` / `minioadmin-local-only`) are development values bound to `127.0.0.1`. Production secrets are never committed; production config rejects placeholders.

MinIO first run: `docker compose --profile s3 up -d minio`, set the `S3_*` variables (see `apps/api/.env.example`), then `bun run --cwd apps/api storage:init-bucket`.

ClamAV needs up to ~2 minutes on first start to download signatures (the compose healthcheck allows for it).

## 3. Configuration

All configuration is parsed once in `apps/api/src/config.ts` (`loadConfig`) and the process refuses to start with a list of problems (never values). Production is strict: explicit `STORAGE_PROVIDER`, `RATE_LIMIT_PROVIDER=redis` with `REDIS_URL`, persistent storage paths or S3 settings, non-placeholder `SESSION_SECRET`, and `MALWARE_SCANNER=clamav` unless `MALWARE_SCAN_REQUIRED=false` is set deliberately. Client-visible configuration lives only in `apps/web` (`NEXT_PUBLIC_*`); server secrets never cross over.

Startup (`src/index.ts`) additionally probes every dependency the selected config needs, retrying for ~5 s, and aborts with `Startup aborted: required dependencies unavailable: <names>`. Cause details are logged with secrets redacted.

## 4. Storage

`ArtifactStorage` (`put/get/delete/exists`) is the domain interface; `ManagedArtifactStorage` adds `ping/stat/list` for operations. Providers: `LocalDiskStorage` and `S3Storage` (hand-written SigV4 over `fetch`, path-style, tested against MinIO). Namespaces `evidence/` and `reports/` are isolated by key validation in both providers. Keys are server-generated UUIDs; anything else is rejected before touching disk or network.

Write order stays **blob first, then DB row, then delete the blob if the row fails**. Reads verify size and SHA-256. A crash between steps leaves at worst an orphan blob, never a row pointing at nothing.

### Reconciliation
```bash
bun run --cwd apps/api storage:reconcile            # keys only (fast)
bun run --cwd apps/api storage:reconcile -- --verify # also re-hash every referenced blob
```
Report-only. Exit 0 consistent, 1 findings, 2 could not run. Findings: `MISSING_BLOB` (restore from backup), `ORPHAN_BLOB` (may be an upload in flight; review before deleting), `DELETED_BLOB_PRESENT` (soft-deleted evidence whose cleanup did not run), `SIZE_MISMATCH`, `CHECKSUM_MISMATCH`. Nothing is deleted automatically because an unreferenced blob cannot be proven abandoned without a timestamp and a grace period.

## 5. Upload pipeline

`authenticate -> role (STUDENT) -> rate limit (upload) -> body cap -> sniff bytes -> declared-MIME check -> malware scan -> metadata sanitize -> sha256/size of the stored bytes -> storage.put -> DB insert`.

- Scanner `ERROR` with scanning mandatory rejects the upload; with scanning optional it proceeds and logs `malware_scan_skipped`. It is never reported as clean.
- Infected files return 422 `MALWARE_DETECTED`, store nothing, raise a `MALWARE_DETECTED` security event, and the content is never logged.
- Files are served only as attachments through an authorized endpoint with `X-Content-Type-Options: nosniff`; deleted evidence returns 404.

### Metadata sanitization (`domain/metadata-sanitizer.ts`)
Lossless: segments/chunks are dropped, pixels are never re-encoded. JPEG: APP1 EXIF/XMP, APP13, COM removed (orientation-only EXIF is kept so photos stay upright). PNG: `eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME` removed. WebP: `EXIF`, `XMP ` chunks removed and the VP8X flags cleared. Malformed input is stored unchanged rather than corrupted.

Limitations: data appended after the JPEG end-of-image marker is not stripped; ICC profiles are kept; **PDF metadata (Info dictionary, XMP) is not rewritten**: it would require re-serializing the document, which is the heavy pipeline this milestone deliberately avoids. Client-asserted coordinates remain unverified (ADR 15).

## 6. Rate limiting

`RateLimiter.consume({ key, policy, cost })` -> `{ allowed, remaining, retryAfterSeconds }`. Redis implementation: one Lua script per consume, hash `{tokens, ts}`, time from `redis.call('TIME')` (client clocks are never used), refill = `elapsed * capacity / window` capped at capacity, rejections do not consume, `PEXPIRE` expires idle buckets, `EVALSHA` with `NOSCRIPT` reload.

| Policy | Default (capacity/seconds) | Subject | If Redis is down |
| --- | --- | --- | --- |
| `loginIp` | 20/300 | client IP | **closed** (503) |
| `loginAccount` | 8/300 | hash of lower-cased email | **closed** |
| `upload` | 20/300 | user | **closed** |
| `report` | 10/300 | user | **closed** |
| `mutation` | 120/60 | user (authenticated POST/PUT/PATCH/DELETE) | open, logged |
| `expensiveRead` | 60/60 | user (report download, monitoring, faculty overview) | open, logged |

Rationale: an unthrottled credential attempt, upload or render is itself the risk, so those refuse service when the limiter cannot answer; ordinary requests already need a valid session and CSRF token and should survive a Redis outage. Login answers identically for unknown and known accounts, and a correct password does not bypass an exhausted bucket (no enumeration). Keys are `rl:<policy>:<subject>`; no raw e-mail reaches Redis. Override with `RATE_LIMIT_<NAME>=capacity/seconds`.

`TRUST_PROXY=true` takes the **last** `X-Forwarded-For` entry (Caddy overwrites the header, so that is the address Caddy saw). Never enable it without such a proxy: clients could then pick their own bucket.

## 7. Observability

- `X-Request-ID`: accepted if it matches `[A-Za-z0-9._-]{8,64}`, otherwise replaced by a UUID; echoed on every response including errors, exposed to browsers via CORS, present in every log line.
- Access log per request: `method`, matched route pattern (not the raw URL, so no query strings or ids leak), `status`, `durationMs`, `userId`.
- The logger redacts by key (`password`, `token`, `cookie`, `authorization`, `secret`, `csrf`, ...) and tests assert that no password, session token, CSRF token or cookie appears in log output. File contents and report snapshots are never passed to the logger.
- Unhandled errors return `{ error: 'Internal server error', code: 'INTERNAL', requestId }`; the cause is logged only.
- Security events: `LOGIN_SUCCESS`, `LOGIN_FAILURE`, `LOGIN_RATE_LIMITED`, `LOGOUT`, `SESSION_REVOKED`, `FORBIDDEN_ACCESS`, `CSRF_FAILURE`, `INVALID_ORIGIN`, `MALWARE_DETECTED`, `RATE_LIMITED`. Emission never throws; sinks are pluggable (`setSecurityEventSinks`) for a future SIEM. There is intentionally no database event table.

## 8. Health

| Endpoint | Meaning | Response |
| --- | --- | --- |
| `GET /health`, `GET /health/live` | process is serving | `200 {"status":"ok"}` |
| `GET /health/ready` | selected dependencies reachable | `200 {"status":"ready"}` or `503 {"status":"unavailable"}`, `Cache-Control: no-store` |

Readiness probes Postgres, the selected storage (both namespaces), Redis only when `RATE_LIMIT_PROVIDER=redis`, and the scanner only when one is selected or mandatory. Each probe has a 2 s timeout. Which check failed is logged (`readiness_check_failed`), never returned.

## 9. Database

Pool: `DB_POOL_MAX` (10), `DB_IDLE_TIMEOUT_SECONDS` (30), `DB_CONNECT_TIMEOUT_SECONDS` (10), `DB_STATEMENT_TIMEOUT_MS` (30000, 0 disables). No new indexes were added: every foreign key that is queried by list endpoints is already indexed or covered by a unique index, and no slow query was found that would justify one.

Migrations: `bun run db:migrate` applies tracked SQL from `packages/db/drizzle`. Change the schema in `packages/db/src/schema.ts`, run `drizzle-kit generate`, review the SQL, commit it. Never edit a migration that has already been applied; add a new one. `tests/infra/migrations.test.ts` proves a fresh database builds, a re-run is a no-op, and a database at an older migration (with data) upgrades.

## 10. Caddy

`infra/caddy/Caddyfile` (dev/E2E topology, production-shaped): 60 MB request cap (app enforces per-kind evidence caps of 5 MB photo/PDF, 15 MB audio, 50 MB video, and 1 MB JSON precisely), dial/response/read/write timeouts, HSTS, `Server` header removed, forwarded headers overwritten. No active upstream health check: with a single upstream it only adds a window where a freshly started API is answered with 503; orchestrators should probe `/health/ready` directly. CORS, CSRF, cookies (`__Host-`, Secure, HttpOnly, SameSite) and the Origin allowlist are enforced by the API and unchanged. API responses already carry `Cache-Control: no-store`; file downloads are attachments.

## 11. Known limitations and deferred work

- Redis outage: fail-open endpoints (`mutation`, `expensiveRead`) are unthrottled until it returns (logged).
- Orphan blobs are deleted only on request: `storage:reconcile -- --delete-orphans [--dry-run] [--min-age-hours=24]` removes unreferenced blobs older than the grace period and blobs of soft-deleted evidence. With `NODE_ENV=production` it refuses to delete and only the `--dry-run` preview works. Reports are immutable by trigger, so there is no report retention; only finished report jobs are purged. S3 writes above 8 MiB use multipart upload with abort on failure (verified against MinIO); evidence uploads (up to 50 MB for video) are buffered in memory, not streamed. Memory is bounded by an in-flight byte budget (150 MiB, then 503 with `Retry-After`), so a burst cannot exhaust the API. True streaming would need a streaming multipart parser plus stream-capable scanner and storage interfaces (the scanner, sniffing, sanitizer and `put` all take whole byte arrays today); it is deferred. Video and audio container metadata is not stripped (only images are sanitized).
- PDF metadata is not stripped; JPEG trailing data and ICC profiles are not stripped.
- ClamAV detects known signatures only and is bypassable by novel malware; it is defence in depth, not a guarantee.
- Job claiming across multiple API instances is covered by tests of the lease and takeover logic, not by a multi-process load test. The worker-isolated render timeout is verified under Bun scripts only; vitest runs on Node and uses the fallback.
- `TRUST_PROXY` correctness depends on the proxy overwriting `X-Forwarded-For`.
- The security event sink is the log stream; shipping, alerting and retention are the operator's job.
- The S3 client is a minimal SigV4 implementation tested against MinIO only; other S3-compatible services are untested.
