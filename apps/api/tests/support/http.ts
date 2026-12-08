import { app } from '../../src/app';
import { FX } from './fixtures';
import { TEST_API_ORIGIN, TEST_APP_ORIGIN } from './test-url';

export const APP_ORIGIN = TEST_APP_ORIGIN;
export const API_ORIGIN = TEST_API_ORIGIN;
export const COOKIE_NAME = '__Host-sl_session';

export interface Session {
  cookie: string; // "name=value"
  token: string;
  csrf: string;
  setCookie: string;
}

type Init = {
  method?: string;
  session?: Pick<Session, 'cookie'> | null;
  csrf?: string | null;
  origin?: string | null;
  body?: unknown;
  headers?: Record<string, string>;
};

/** Issue a request against the Hono app exactly as a browser on the frontend origin would. */
export function call(path: string, init: Init = {}) {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (init.origin !== null) headers.Origin = init.origin ?? APP_ORIGIN;
  if (init.session) headers.Cookie = init.session.cookie;
  if (init.csrf) headers['X-CSRF-Token'] = init.csrf;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  return app.request(`${API_ORIGIN}${path}`, {
    method,
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

export async function login(email: string, password: string = FX.password): Promise<Session> {
  const res = await call('/api/auth/login', { method: 'POST', body: { email, password } });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status}`);
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  if (!match?.[1]) throw new Error('no session cookie set');
  const body = (await res.json()) as { csrfToken: string };
  return { cookie: `${COOKIE_NAME}=${match[1]}`, token: match[1], csrf: body.csrfToken, setCookie };
}

/** Authenticated mutation with a valid CSRF token and allowed Origin. */
export function mutate(path: string, s: Session, method: string, body?: unknown) {
  return call(path, { method, session: s, csrf: s.csrf, body });
}
