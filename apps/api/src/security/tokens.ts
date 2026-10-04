import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256-bit cryptographically random token, URL-safe. This is what lives in the cookie. */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 hex digest. Only this is ever stored in the database. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Per-session CSRF token: HMAC-SHA256(SESSION_SECRET, "csrf:" + rawSessionToken).
 * It is bound to exactly one session (the session token has 256 bits of entropy),
 * cannot be computed without the server secret, is never the session token itself,
 * and can be re-issued to the legitimate client via /api/me without storing it.
 */
export function deriveCsrfToken(sessionToken: string, secret: string): string {
  return createHmac('sha256', secret).update(`csrf:${sessionToken}`).digest('base64url');
}

export function verifyCsrfToken(provided: string | undefined, sessionToken: string, secret: string): boolean {
  if (!provided) return false;
  const expected = Buffer.from(deriveCsrfToken(sessionToken, secret));
  const actual = Buffer.from(provided);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
