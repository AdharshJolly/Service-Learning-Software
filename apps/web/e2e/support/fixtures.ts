import postgres from 'postgres';
import { expect, type Page } from '@playwright/test';

/**
 * Keep in sync with apps/api/tests/support/fixtures.ts (deterministic, test-only data).
 * Duplicated deliberately: the frontend workspace must not import API or database code.
 */
const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
export const PASSWORD = 'Test-Password-1!';
export const USERS = {
  admin: { id: id(1), email: 'admin@e2e.test' },
  faculty1: { id: id(2), email: 'faculty1@e2e.test' },
  faculty2: { id: id(3), email: 'faculty2@e2e.test' },
  studentA: { id: id(4), email: 'student-a@e2e.test' },
  studentB: { id: id(5), email: 'student-b@e2e.test' },
  inactive: { id: id(6), email: 'inactive@e2e.test' },
  spare: { id: id(7), email: 'spare@e2e.test' },
} as const;
export const IDS = {
  cycle: id(100), teamA: id(101), teamB: id(102), projectA: id(111), projectB: id(112),
  updateA: id(131), updateB: id(132),
};

export const APP = 'https://app.service-learning.test';
export const API = 'https://api.service-learning.test';
export const COOKIE = '__Host-sl_session';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/service_learning_test';

/** Direct database access for arranging/inspecting server-side state. Test database only. */
export function testSql() {
  if (!new URL(TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Not a test database');
  return postgres(TEST_DATABASE_URL, { max: 1 });
}

export interface ApiResult {
  status: number;
  body: any;
  headers: Record<string, string>;
}

/** Perform an HTTP call to the API from inside the browser, as the page's origin would. */
export async function apiFetch(
  page: Page,
  path: string,
  opts: { method?: string; body?: unknown; csrf?: string | null } = {},
): Promise<ApiResult> {
  return page.evaluate(
    async ({ API, path, opts }) => {
      const headers: Record<string, string> = {};
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      if (opts.csrf) headers['X-CSRF-Token'] = opts.csrf;
      try {
        const res = await fetch(`${API}${path}`, {
          method: opts.method ?? 'GET',
          headers,
          credentials: 'include',
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        });
        const text = await res.text();
        let body: unknown = null;
        try { body = JSON.parse(text); } catch { body = text; }
        const h: Record<string, string> = {};
        res.headers.forEach((v, k) => { h[k] = v; });
        return { status: res.status, body, headers: h };
      } catch (e) {
        return { status: 0, body: String(e), headers: {} };
      }
    },
    { API, path, opts },
  );
}


export interface NetResult {
  status: number;
  body: any;
  headers: Record<string, string>; // ALL response headers as seen on the wire (not subject to CORS filtering)
  readable: boolean; // false when the browser blocked the page from reading the response
}

export const EVIL = 'https://evil.service-learning.test';

/**
 * Navigate `page` to a real page on a *different, same-site* origin that is not on the API's
 * allowlist (served by Caddy, see infra/caddy/Caddyfile) - e.g. a compromised sibling subdomain.
 * Everything the page sends to the API is a real browser request with a real Origin header.
 */
export async function openEvilPage(page: Page): Promise<void> {
  await page.goto(`${EVIL}/`);
}

/**
 * Fire a request from the current page and report what the *server* answered on the wire (read from
 * the browser's network stack via CDP), independent of whether CORS let the page read the response.
 *  - mode "json":      credentialed JSON request (triggers a CORS preflight when cross-origin)
 *  - mode "simple":    credentialed text/plain POST: a CORS "simple request", sent without preflight
 *                      (the classic cross-site form-post CSRF vector)
 *  - mode "preflight": the OPTIONS preflight a browser sends for the JSON POST
 */
export async function netFetch(
  page: Page,
  path: string,
  opts: { method?: string; body?: unknown; csrf?: string | null; mode?: 'json' | 'simple' | 'preflight' } = {},
): Promise<NetResult> {
  const mode = opts.mode ?? 'json';
  const method = opts.method ?? 'GET';
  const url = `${API}${path}`;
  const wantMethod = mode === 'preflight' ? 'OPTIONS' : method;

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const sent = new Map<string, { url: string; method: string }>();
  let found: { status: number; headers: Record<string, string> } | undefined;
  cdp.on('Network.requestWillBeSent', (e) => sent.set(e.requestId, { url: e.request.url, method: e.request.method }));
  cdp.on('Network.responseReceivedExtraInfo', (e) => {
    const req = sent.get(e.requestId);
    if (req && req.url === url && req.method === wantMethod && !found) {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(e.headers)) headers[k.toLowerCase()] = String(v);
      found = { status: e.statusCode, headers };
    }
  });

  try {
    const result = await page.evaluate(
      async ({ url, method, mode, body, csrf }) => {
        const headers: Record<string, string> = {};
        if (mode === 'simple') headers['Content-Type'] = 'text/plain';
        else if (body !== undefined || mode === 'preflight') headers['Content-Type'] = 'application/json';
        if (csrf || mode === 'preflight') headers['X-CSRF-Token'] = csrf ?? 'x';
        try {
          const res = await fetch(url, {
            method: mode === 'preflight' ? 'POST' : method,
            headers,
            credentials: 'include',
            body: body === undefined ? (mode === 'preflight' ? '{}' : undefined) : JSON.stringify(body),
          });
          const text = await res.text();
          let parsed: unknown = null;
          try { parsed = JSON.parse(text); } catch { parsed = text; }
          return { readable: true, status: res.status, body: parsed };
        } catch {
          return { readable: false, status: 0, body: null as unknown }; // blocked by CORS in the browser
        }
      },
      { url, method, mode, body: opts.body, csrf: opts.csrf ?? null },
    );
    for (let i = 0; i < 50 && !found; i++) await page.waitForTimeout(100);
    if (!found) throw new Error(`no ${wantMethod} response observed on the wire for ${url}`);
    return { status: found.status, body: result.body, headers: found.headers, readable: result.readable };
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/** Real login through the real API from the app origin; returns the CSRF token. */
export async function apiLogin(page: Page, email: string, password = PASSWORD): Promise<string> {
  await page.goto('/login');
  const res = await apiFetch(page, '/api/auth/login', { method: 'POST', body: { email, password } });
  expect(res.status, `login ${email}`).toBe(200);
  return res.body.csrfToken as string;
}

/** Real login through the UI form. */
export async function uiLogin(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('University email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
}

/**
 * Put both fixture projects in progress, started `daysAgo` days ago, so their weeks exist.
 * Weeks are derived from started_at (week 1 = the first 7 days); nothing else is stored.
 */
export async function startProjects(sql: ReturnType<typeof testSql>, daysAgo = 3) {
  await sql`UPDATE projects SET status = 'IN_PROGRESS', completed_at = NULL,
    started_at = now() - make_interval(days => ${daysAgo}) WHERE id IN (${IDS.projectA}, ${IDS.projectB})`;
}

export async function resetAccountState() {
  const sql = testSql();
  try {
    await sql`UPDATE users SET status = 'ACTIVE', role = 'STUDENT' WHERE id = ${USERS.spare.id}`;
    await sql`DELETE FROM sessions`;
  } finally {
    await sql.end();
  }
}
