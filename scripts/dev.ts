#!/usr/bin/env bun
/**
 * One-command local startup.
 *   bun run start:dev            plain http://localhost:3000 (no Caddy, no hosts file)
 *   bun run start:dev --https    starts Caddy and switches env to https://app.<LOCAL_DOMAIN>
 *                                (LOCAL_DOMAIN env var, default sl.localhost)
 *   (env vars are rewritten automatically, so the flag alone toggles modes; Caddy is left running
 *    when you go back to plain mode: `bun run stop:dev` stops it)
 *   bun run start:dev --tunnel=<url>  VS Code dev tunnel: forward ONLY port 3000, pass its public URL; /api is proxied
 *                                 through Next (no live notifications: rewrites can't proxy WebSockets)
 *   bun run start:dev --seed     also runs db:seed after migrating
 */
import { existsSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';

const args = new Set(process.argv.slice(2));
const https = args.has('--https');
const seed = args.has('--seed');
const tunnelArg = process.argv.find((a) => a.startsWith('--tunnel='));
const tunnel = tunnelArg ? new URL(tunnelArg.slice('--tunnel='.length)).origin : null;
if (tunnel && https) throw new Error('Use either --https or --tunnel=<url>, not both.');

const run = (cmd: string[], opts: { quiet?: boolean } = {}) =>
  Bun.spawnSync(cmd, { stdout: opts.quiet ? 'pipe' : 'inherit', stderr: opts.quiet ? 'pipe' : 'inherit' });

const step = (msg: string) => console.log(`\n==> ${msg}`);
const fail = (msg: string): never => {
  console.error(`\nERROR: ${msg}`);
  process.exit(1);
};

// 1. Docker
step('Checking Docker');
if (run(['docker', 'info'], { quiet: true }).exitCode !== 0) fail('Docker is not running. Start Docker Desktop and retry.');

// 2. Env files
step('Checking env files');
for (const [target, example] of [
  ['apps/api/.env', 'apps/api/.env.example'],
  ['apps/web/.env.local', 'apps/web/.env.example'],
] as const) {
  if (!existsSync(target)) {
    copyFileSync(example, target);
    console.log(`created ${target} from ${example}`);
  }
}
const localDomain = process.env.LOCAL_DOMAIN ?? 'sl.localhost';
const expectedWeb = tunnel ?? (https ? `https://app.${localDomain}` : 'http://localhost:3000');
const expectedApi = tunnel ? 'same-origin' : https ? `https://api.${localDomain}` : 'http://localhost:3001';
// Mode switch: rewrite the two origin vars so one flag toggles localhost <-> Caddy.
const setVar = (file: string, key: string, value: string) => {
  const text = readFileSync(file, 'utf8');
  const re = new RegExp(`^${key}=.*$`, 'm');
  const next = re.test(text) ? text.replace(re, `${key}=${value}`) : `${text.trimEnd()}
${key}=${value}
`;
  if (next !== text) {
    writeFileSync(file, next);
    console.log(`set ${key}=${value} in ${file}`);
  }
};
setVar('apps/api/.env', 'FRONTEND_URL', expectedWeb);
setVar('apps/web/.env.local', 'NEXT_PUBLIC_API_URL', expectedApi);
// Dev tunnels may reach the API with Origin rewritten to http://localhost:3000, so allow it in tunnel mode only
// (and clear it again in every other mode so it never lingers).
setVar('apps/api/.env', 'CORS_ORIGINS', tunnel ? 'http://localhost:3000' : '');

// 3. Infra
step('Starting Postgres + Redis' + (https ? ' + Caddy' : ''));
const services = ['db', 'redis'];
const upArgs = ['docker', 'compose', ...(https ? ['--profile', 'https'] : []), 'up', '-d', '--wait', ...services, ...(https ? ['caddy'] : [])];
if (run(upArgs).exitCode !== 0) fail('docker compose failed (is something else using port 5432/6379' + (https ? '/80/443' : '') + '?)');

// 4. Deps + DB
if (!existsSync('node_modules')) {
  step('Installing dependencies');
  if (run(['bun', 'install']).exitCode !== 0) fail('bun install failed');
}
step('Running migrations');
if (run(['bun', 'run', 'db:migrate']).exitCode !== 0) fail('Migration failed');
if (seed) {
  step('Seeding database');
  if (run(['bun', 'run', 'db:seed']).exitCode !== 0) fail('Seed failed');
}

// 5. Dev servers (foreground; Ctrl+C stops them, containers keep running)
step(`Starting API + web  ->  ${expectedWeb}`);
const dev = Bun.spawn(['bun', 'run', 'dev'], {
  stdout: 'inherit',
  stderr: 'inherit',
  stdin: 'inherit',
  env: { ...process.env, ...(tunnel ? { API_PROXY_TARGET: 'http://localhost:3001' } : {}) },
});
process.on('SIGINT', () => dev.kill());
process.exit(await dev.exited);
