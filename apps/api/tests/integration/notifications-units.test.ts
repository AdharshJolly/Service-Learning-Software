import { describe, it, expect, vi } from 'vitest';
import {
  DOMAIN_EVENT_TYPES, dedupeKeyFor, describeNotification, selectRecipients,
} from '../../src/notifications/events';
import { NotificationHub, type HubConnection } from '../../src/notifications/hub';
import {
  authenticateUpgrade, onSocketClose, onSocketMessage, onSocketOpen, readSessionCookie, type SocketLike,
} from '../../src/notifications/ws';

describe('selectRecipients', () => {
  const c = (userId: string, role: 'STUDENT' | 'FACULTY' = 'STUDENT') => ({ userId, role });
  it('never includes the actor and removes duplicates', () => {
    expect(selectRecipients('a', [c('a'), c('b'), c('b'), c('f', 'FACULTY')]).map((r) => r.userId)).toEqual(['b', 'f']);
  });
  it('is empty when the actor is the only candidate', () => {
    expect(selectRecipients('a', [c('a')])).toEqual([]);
  });
});

describe('describeNotification', () => {
  const ctx = { actor: 'Asha', teamName: 'Team A', payload: { weekNumber: '3', projectTitle: 'Clean Water' } };
  it('covers every event type with a non-empty title and body', () => {
    for (const t of DOMAIN_EVENT_TYPES) {
      const text = describeNotification(t, ctx, 'STUDENT');
      expect(text.title.length).toBeGreaterThan(0);
      expect(text.body).toContain('Asha');
    }
  });
  it('adds the team name for faculty only', () => {
    expect(describeNotification('WEEKLY_UPDATE_SUBMITTED', ctx, 'FACULTY').body).toBe('Asha submitted the weekly report for Week 3 (Team A).');
    expect(describeNotification('WEEKLY_UPDATE_SUBMITTED', ctx, 'STUDENT').body).toBe('Asha submitted the weekly report for Week 3.');
  });
});

describe('dedupeKeyFor', () => {
  it('distinguishes occurrences of the same event type', () => {
    expect(dedupeKeyFor('WEEKLY_UPDATE_REVISION_REQUESTED', 'review-1')).not.toBe(dedupeKeyFor('WEEKLY_UPDATE_REVISION_REQUESTED', 'review-2'));
    expect(dedupeKeyFor('PROJECT_APPROVED', 'x')).not.toBe(dedupeKeyFor('PROJECT_REJECTED', 'x'));
  });
});

function conn(userId: string, sink: string[] = [], overrides: Partial<HubConnection> = {}): HubConnection & { closed: number[] } {
  const closed: number[] = [];
  return {
    userId, sessionId: `s-${userId}`, sessionExpiresAt: new Date('2030-01-01'),
    send: (d) => { sink.push(d); }, close: (code) => { closed.push(code ?? 0); }, closed, ...overrides,
  };
}

describe('NotificationHub', () => {
  const msg = { type: 'read-all' } as const;

  it('delivers only to the target user, across multiple connections', () => {
    const hub = new NotificationHub();
    const a1: string[] = [], a2: string[] = [], b: string[] = [];
    hub.subscribe(conn('a', a1)); hub.subscribe(conn('a', a2)); hub.subscribe(conn('b', b));
    hub.publish('a', msg);
    expect(a1).toHaveLength(1);
    expect(a2).toHaveLength(1);
    expect(b).toEqual([]);
  });

  it('unsubscribe stops delivery and frees the slot', () => {
    const hub = new NotificationHub();
    const sink: string[] = [];
    const off = hub.subscribe(conn('a', sink));
    expect(hub.connectionCount('a')).toBe(1);
    off();
    hub.publish('a', msg);
    expect(sink).toEqual([]);
    expect(hub.connectionCount('a')).toBe(0);
  });

  it('a throwing connection does not stop delivery to the others', () => {
    const hub = new NotificationHub();
    const ok: string[] = [];
    hub.subscribe(conn('a', [], { send: () => { throw new Error('broken pipe'); } }));
    hub.subscribe(conn('a', ok));
    expect(() => hub.publish('a', msg)).not.toThrow();
    expect(ok).toHaveLength(1);
  });

  it('closes and drops a connection whose session has expired instead of sending', () => {
    let now = new Date('2029-12-31');
    const hub = new NotificationHub(() => now);
    const sink: string[] = [];
    const c = conn('a', sink);
    hub.subscribe(c);
    now = new Date('2030-01-02');
    hub.publish('a', msg);
    expect(sink).toEqual([]);
    expect(c.closed).toHaveLength(1);
    expect(hub.connectionCount('a')).toBe(0);
  });

  it('disconnectSession and disconnectUser close the right sockets', () => {
    const hub = new NotificationHub();
    const a = conn('a'), b = conn('b');
    hub.subscribe(a); hub.subscribe(b);
    hub.disconnectSession('s-a');
    expect(a.closed).toHaveLength(1);
    expect(b.closed).toHaveLength(0);
    hub.disconnectUser('b');
    expect(b.closed).toHaveLength(1);
  });
});

describe('readSessionCookie', () => {
  it('extracts the session cookie among others', () => {
    expect(readSessionCookie('a=1; __Host-sl_session=tok%2Fen; b=2')).toBe('tok/en');
  });
  it('returns null when absent, empty or malformed', () => {
    expect(readSessionCookie(null)).toBeNull();
    expect(readSessionCookie('a=1')).toBeNull();
    expect(readSessionCookie('__Host-sl_session=')).toBeNull();
    expect(readSessionCookie('__Host-sl_session=%E0%A4%A')).toBeNull();
  });
});

describe('authenticateUpgrade', () => {
  const allowedOrigins = ['https://app.test'];
  const req = (headers: Record<string, string>) => new Request('https://api.test/api/notifications/stream', { headers });
  const session = { user: { id: 'u1' }, session: { id: 's1', expiresAt: new Date('2030-01-01') } };
  const resolve = vi.fn(async (t: string) => (t === 'good' ? session : null)) as never;

  it('rejects a missing or foreign Origin with 403 before looking at the session', async () => {
    const spy = vi.fn(async () => session) as never;
    expect(await authenticateUpgrade(req({ Cookie: '__Host-sl_session=good' }), { allowedOrigins, resolve: spy })).toEqual({ ok: false, status: 403 });
    expect(await authenticateUpgrade(req({ Origin: 'https://evil.test', Cookie: '__Host-sl_session=good' }), { allowedOrigins, resolve: spy })).toEqual({ ok: false, status: 403 });
    expect(spy).not.toHaveBeenCalled();
  });
  it('rejects a missing, unknown or expired session with 401', async () => {
    expect(await authenticateUpgrade(req({ Origin: 'https://app.test' }), { allowedOrigins, resolve })).toEqual({ ok: false, status: 401 });
    expect(await authenticateUpgrade(req({ Origin: 'https://app.test', Cookie: '__Host-sl_session=bad' }), { allowedOrigins, resolve })).toEqual({ ok: false, status: 401 });
  });
  it('accepts an allowed origin with a valid session', async () => {
    const d = await authenticateUpgrade(req({ Origin: 'https://app.test', Cookie: '__Host-sl_session=good' }), { allowedOrigins, resolve });
    expect(d).toEqual({ ok: true, data: { userId: 'u1', sessionId: 's1', sessionExpiresAt: new Date('2030-01-01') } });
  });
});

describe('socket handlers', () => {
  const socket = (userId: string): SocketLike & { sent: string[] } => {
    const sent: string[] = [];
    return { sent, data: { userId, sessionId: 's', sessionExpiresAt: new Date(Date.now() + 60_000) }, send: (d) => { sent.push(d); }, close: () => undefined };
  };
  it('open sends ready; close unsubscribes; ping gets pong', () => {
    const ws = socket('socket-test-user');
    onSocketOpen(ws);
    expect(JSON.parse(ws.sent[0]!)).toEqual({ type: 'ready' });
    onSocketMessage(ws, 'ping');
    onSocketMessage(ws, 'anything else');
    expect(ws.sent.map((s) => JSON.parse(s).type)).toEqual(['ready', 'pong']);
    onSocketClose(ws);
    expect(ws.data.unsubscribe).toBeUndefined();
  });
});
