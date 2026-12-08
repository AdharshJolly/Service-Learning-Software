# Local two-origin HTTPS environment

Cookie, CORS, CSRF and Origin bugs only appear when the frontend and API are on **different origins over HTTPS**, so local development mirrors that:

| URL | Proxied to |
| --- | --- |
| https://app.sl.localhost | Next.js on `:3000` |
| https://api.sl.localhost | Hono API on `:3001` |
| https://evil.sl.localhost | static page; **E2E only** — a sibling origin that is deliberately *not* allowlisted |

Caddy (config: `infra/caddy/Caddyfile`) terminates TLS with `tls internal` (its own local CA). The hosts are `app.`, `api.` and `evil.` under `LOCAL_DOMAIN` (default `sl.localhost`). Set `LOCAL_DOMAIN` in your shell before starting Caddy, `bun run start:dev --https` or Playwright to use another domain; all three read it. The app's own env files do not: with a custom domain, either start through `bun run start:dev --https` (it sets both for you, and starts the Docker Caddy itself, so stop any native Caddy from step 2 first or ports 80/443 clash) or set `FRONTEND_URL=https://app.<LOCAL_DOMAIN>` in `apps/api/.env` and `NEXT_PUBLIC_API_URL=https://api.<LOCAL_DOMAIN>` in `apps/web/.env.local` (step 4), or the API rejects the frontend's origin. `.localhost` is reserved and never resolves publicly, and the three hosts share the registrable domain `sl.localhost`, so they are same-site.

## One-time setup

### 1. Host names
Chrome, Edge and Firefox resolve every `*.localhost` name to loopback, so no hosts-file entry is needed. Other clients (curl, some OS resolvers) may not; if so, add `127.0.0.1 app.sl.localhost` (and `api.`, `evil.`) to your hosts file. With a custom `LOCAL_DOMAIN` that is not under `.localhost` (e.g. `demo.test`), every client needs the three entries: `127.0.0.1 app.demo.test`, `127.0.0.1 api.demo.test` and `127.0.0.1 evil.demo.test`. Playwright's Chromium maps the names itself via `--host-resolver-rules`.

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
`apps/api/.env`: `FRONTEND_URL=https://app.sl.localhost` (+ `DATABASE_URL`, `SESSION_SECRET`).
`apps/web/.env.local`: `NEXT_PUBLIC_API_URL=https://api.sl.localhost`.

### 5. Run
```bash
docker compose up -d db && bun run db:migrate
bun run dev
```
Open https://app.sl.localhost (with a custom domain: `https://app.<LOCAL_DOMAIN>`).

## Troubleshooting
* Certificate warnings → step 3 was skipped (or Firefox/another profile). Do not "fix" it by loosening cookie/CORS settings.
* Login works but `/api/me` is 401 → the API cookie is `Secure`; make sure you use the https URL, not `http://localhost:3000`.
* CORS error in the console → `FRONTEND_URL`/`CORS_ORIGINS` on the API must contain the exact web origin.
* Next.js dev warns about `allowedDevOrigins` → harmless; the dev server is being reached through the proxy host.
