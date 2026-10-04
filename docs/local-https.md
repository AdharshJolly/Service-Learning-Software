# Local two-origin HTTPS environment

Cookie, CORS, CSRF and Origin bugs only appear when the frontend and API are on **different origins over HTTPS**, so local development mirrors that:

| URL | Proxied to |
| --- | --- |
| https://app.service-learning.test | Next.js on `:3000` |
| https://api.service-learning.test | Hono API on `:3001` |
| https://evil.service-learning.test | static page; **E2E only** — a sibling origin that is deliberately *not* allowlisted |

Caddy (config: `infra/caddy/Caddyfile`) terminates TLS with `tls internal` (its own local CA). The `.test` TLD is reserved and never resolves publicly.

## One-time setup

### 1. Hosts file
Add (admin/root required) to `C:\Windows\System32\drivers\etc\hosts` (Windows) or `/etc/hosts`:
```
127.0.0.1 app.service-learning.test
127.0.0.1 api.service-learning.test
127.0.0.1 evil.service-learning.test
```
(Playwright's Chromium maps these names itself via `--host-resolver-rules`, so the E2E suite works even without the hosts entries; your normal browser needs them.)

### 2. Run Caddy
Either in Docker (nothing to install; also starts nothing else):
```bash
docker compose --profile https up -d caddy      # uses host.docker.internal to reach the dev servers
```
or a native Caddy install:
```bash
caddy run --config infra/caddy/Caddyfile
```
Ports 80/443 must be free.

### 3. Trust Caddy's local CA (so browsers accept the certificates)
*Docker:* export the root and install it:
```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-local-root.crt   # git-ignored
```
Windows: `certutil -addstore -f Root caddy-local-root.crt` (elevated) · macOS: `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain caddy-local-root.crt` · Linux: copy to `/usr/local/share/ca-certificates/` + `update-ca-certificates` (Firefox keeps its own store). *Native Caddy:* `caddy trust`.

Only the **public** root certificate is exported; the CA private key stays in Caddy's data directory/volume (`caddy_data`), which is git-ignored/outside the repo. Never commit certificates, keys or Caddy state.

### 4. Environment files
`apps/api/.env`: `FRONTEND_URL=https://app.service-learning.test` (+ `DATABASE_URL`, `SESSION_SECRET`).
`apps/web/.env.local`: `NEXT_PUBLIC_API_URL=https://api.service-learning.test`.

### 5. Run
```bash
docker compose up -d db && bun run db:migrate
bun run dev
```
Open https://app.service-learning.test.

## Troubleshooting
* Certificate warnings → step 3 was skipped (or Firefox/another profile). Do not "fix" it by loosening cookie/CORS settings.
* Login works but `/api/me` is 401 → the API cookie is `Secure`; make sure you use the https URL, not `http://localhost:3000`.
* CORS error in the console → `FRONTEND_URL`/`CORS_ORIGINS` on the API must contain the exact web origin.
* Next.js dev warns about `allowedDevOrigins` → harmless; the dev server is being reached through the proxy host.
