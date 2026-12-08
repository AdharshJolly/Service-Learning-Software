/**
 * The three local HTTPS origins the E2E suite drives (served by Caddy, see infra/caddy/Caddyfile).
 * They derive from LOCAL_DOMAIN (default `sl.localhost`): app.<domain>, api.<domain>, evil.<domain>.
 * `*.localhost` resolves to loopback in Chromium without a hosts-file entry, and all three hosts share
 * the registrable domain <domain>, so they stay same-site, which the cookie and CSRF tests rely on.
 * Override a single origin with E2E_APP_URL, E2E_API_URL or E2E_EVIL_URL.
 */
export const LOCAL_DOMAIN = process.env.LOCAL_DOMAIN ?? 'sl.localhost';

const origin = (value: string | undefined, fallback: string) => new URL(value ?? fallback).origin;

export const APP = origin(process.env.E2E_APP_URL, `https://app.${LOCAL_DOMAIN}`);
export const API = origin(process.env.E2E_API_URL, `https://api.${LOCAL_DOMAIN}`);
export const EVIL = origin(process.env.E2E_EVIL_URL, `https://evil.${LOCAL_DOMAIN}`);

/** Chromium `--host-resolver-rules` value that maps every E2E host to loopback. */
export const HOST_RESOLVER_RULES = [APP, API, EVIL].map((o) => `MAP ${new URL(o).hostname} 127.0.0.1`).join(',');
