/**
 * The one authoritative session cookie name. `__Host-` prefix: browsers only accept the cookie if it is Secure, has Path=/
 * and has no Domain attribute, i.e. it is host-only and cannot be set/overwritten by sibling subdomains.
 */
export const SESSION_COOKIE = 'sl_session';
/** Name as it appears on the wire (Hono adds the prefix for `prefix: 'host'`; the WebSocket handshake reads the raw header). */
export const SESSION_COOKIE_WIRE_NAME = `__Host-${SESSION_COOKIE}`;
