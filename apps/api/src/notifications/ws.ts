import { resolveSession } from '../sessions';
import { getConfig } from '../config';
import { logger } from '../observability/logger';
import { SESSION_COOKIE_WIRE_NAME } from '../shared/session-cookie';
import { notificationHub, type HubConnection } from './hub';

/**
 * WebSocket delivery endpoint (Milestone K, ADR 25). Live delivery only: the database stays the source of truth and the client
 * recovers anything it missed through REST after every (re)connect.
 *
 * Auth reuses the session cookie. Browsers attach cookies to a WebSocket handshake automatically, which makes the handshake
 * cross-site-hijackable (CSWSH), so unlike plain GETs the upgrade REQUIRES an Origin on the allowlist.
 */
export const NOTIFICATION_STREAM_PATH = '/api/notifications/stream';


export interface SocketData {
  userId: string;
  sessionId: string;
  sessionExpiresAt: Date;
  unsubscribe?: () => void;
}

export type UpgradeDecision =
  | { ok: true; data: SocketData }
  | { ok: false; status: 401 | 403 };

export interface UpgradeDeps {
  allowedOrigins: readonly string[];
  resolve: typeof resolveSession;
}

export function readSessionCookie(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== SESSION_COOKIE_WIRE_NAME) continue;
    const value = part.slice(i + 1).trim();
    try {
      return decodeURIComponent(value) || null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Pure decision function (testable without a server): Origin allowlist first, then a live session for an ACTIVE user. */
export async function authenticateUpgrade(req: Request, deps?: Partial<UpgradeDeps>): Promise<UpgradeDecision> {
  const allowedOrigins = deps?.allowedOrigins ?? getConfig().allowedOrigins;
  const resolve = deps?.resolve ?? resolveSession;
  const origin = req.headers.get('Origin');
  if (!origin || !allowedOrigins.includes(origin)) return { ok: false, status: 403 };
  const token = readSessionCookie(req.headers.get('Cookie'));
  if (!token) return { ok: false, status: 401 };
  const resolved = await resolve(token);
  if (!resolved) return { ok: false, status: 401 };
  return {
    ok: true,
    data: { userId: resolved.user.id, sessionId: resolved.session.id, sessionExpiresAt: resolved.session.expiresAt },
  };
}

/** Minimal slice of Bun's ServerWebSocket that the handlers use (keeps this file testable with fakes). */
export interface SocketLike {
  data: SocketData;
  send(data: string): unknown;
  close(code?: number, reason?: string): void;
}

export function onSocketOpen(ws: SocketLike): void {
  const conn: HubConnection = {
    userId: ws.data.userId,
    sessionId: ws.data.sessionId,
    sessionExpiresAt: ws.data.sessionExpiresAt,
    send: (data) => { ws.send(data); },
    close: (code, reason) => ws.close(code, reason),
  };
  ws.data.unsubscribe = notificationHub.subscribe(conn);
  // `ready` tells the client the subscription is live; it then fetches anything created before that moment, which closes
  // the gap between "connection dropped" and "subscription active" without ever replaying from memory.
  ws.send(JSON.stringify({ type: 'ready' }));
}

export function onSocketClose(ws: SocketLike): void {
  ws.data.unsubscribe?.();
  ws.data.unsubscribe = undefined;
}

/** Clients never send anything meaningful; reply to an application-level ping and ignore the rest. */
export function onSocketMessage(ws: SocketLike, message: string | Buffer): void {
  if (typeof message === 'string' && message === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
}

export const websocketHandler = {
  open: onSocketOpen,
  close: onSocketClose,
  message: onSocketMessage,
  maxPayloadLength: 1024,
  idleTimeout: 120,
  sendPings: true,
};

/** Returns a Response when the request was handled here (rejection or successful upgrade), otherwise null. */
export async function handleStreamRequest(
  req: Request,
  server: { upgrade(req: Request, opts: { data: SocketData }): boolean },
): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.pathname !== NOTIFICATION_STREAM_PATH) return null;
  if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return new Response(JSON.stringify({ error: 'Upgrade required', code: 'UPGRADE_REQUIRED' }), {
      status: 426,
      headers: { 'Content-Type': 'application/json', Upgrade: 'websocket' },
    });
  }
  const decision = await authenticateUpgrade(req);
  if (!decision.ok) {
    logger.info('notification_stream_rejected', { status: decision.status });
    return new Response(JSON.stringify({ error: decision.status === 401 ? 'Unauthorized' : 'Forbidden' }), {
      status: decision.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (server.upgrade(req, { data: decision.data })) return new Response(null);
  return new Response(JSON.stringify({ error: 'Upgrade failed' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
}
