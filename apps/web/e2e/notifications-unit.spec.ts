import { expect, test } from '@playwright/test';
import { reconnectDelay } from '../src/lib/notifications/backoff';
import { notificationHref } from '../src/lib/notifications/navigation';
import { NotificationStore, mergeItems, type NotificationsApi, type SocketLike } from '../src/lib/notifications/store';
import { streamUrl } from '../src/lib/notifications/stream-url';
import {
  dismissActive, enqueueToast, finishExit, initialToastState, removeWaiting,
} from '../src/lib/notifications/toast-queue';

/** Pure-module tests (no browser): the web workspace has no unit runner, so they run under Playwright's TS loader. */

const t = (id: string) => ({ id, title: `T${id}`, body: `B${id}` });

test.describe('toast queue', () => {
  test('first toast is shown, the rest wait in arrival order', () => {
    let s = initialToastState();
    for (const id of ['1', '2', '3']) s = enqueueToast(s, t(id));
    expect(s.active?.id).toBe('1');
    expect(s.waiting.map((x) => x.id)).toEqual(['2', '3']);
  });

  test('next toast is promoted only after the exit animation finishes', () => {
    let s = enqueueToast(enqueueToast(initialToastState(), t('1')), t('2'));
    s = dismissActive(s);
    expect(s.phase).toBe('exiting');
    expect(s.active?.id).toBe('1');
    s = finishExit(s);
    expect(s.active?.id).toBe('2');
    expect(s.phase).toBe('visible');
    s = finishExit(s); // not exiting: no-op
    expect(s.active?.id).toBe('2');
  });

  test('double dismiss and late finishExit are no-ops; queue empties cleanly', () => {
    let s = enqueueToast(initialToastState(), t('1'));
    s = dismissActive(dismissActive(s));
    s = finishExit(s);
    expect(s.active).toBeNull();
    expect(dismissActive(s)).toBe(s);
    expect(finishExit(s)).toBe(s);
  });

  test('an id never toasts twice, even after it was shown and dismissed', () => {
    let s = enqueueToast(initialToastState(), t('1'));
    s = finishExit(dismissActive(s));
    const again = enqueueToast(s, t('1'));
    expect(again.active).toBeNull();
    expect(again.waiting).toEqual([]);
  });

  test('burst of 100 shows sequentially, once each', () => {
    let s = initialToastState();
    for (let i = 0; i < 100; i++) s = enqueueToast(s, t(String(i)));
    const shown: string[] = [];
    while (s.active) {
      shown.push(s.active.id);
      s = finishExit(dismissActive(s));
    }
    expect(shown).toEqual(Array.from({ length: 100 }, (_, i) => String(i)));
  });

  test('removeWaiting drops only waiting toasts', () => {
    const s = enqueueToast(enqueueToast(initialToastState(), t('1')), t('2'));
    const r = removeWaiting(s, '2');
    expect(r.waiting).toEqual([]);
    expect(r.active?.id).toBe('1');
  });
});

test.describe('reconnect backoff', () => {
  test('grows exponentially, is bounded, and jitters within [ceiling/2, ceiling]', () => {
    expect(reconnectDelay(0, () => 1)).toBe(1000);
    expect(reconnectDelay(0, () => 0)).toBe(500);
    expect(reconnectDelay(1, () => 1)).toBe(2000);
    expect(reconnectDelay(3, () => 1)).toBe(8000);
    for (const attempt of [5, 10, 50, 1000]) {
      expect(reconnectDelay(attempt, () => 1)).toBe(30000);
      expect(reconnectDelay(attempt, () => 0)).toBe(15000);
    }
  });
});

test.describe('helpers', () => {
  test('streamUrl maps http(s) to ws(s)', () => {
    expect(streamUrl('https://api.service-learning.test')).toBe('wss://api.service-learning.test/api/notifications/stream');
    expect(streamUrl('http://localhost:3001')).toBe('ws://localhost:3001/api/notifications/stream');
  });

  test('notificationHref routes by role and type', () => {
    expect(notificationHref('WEEKLY_UPDATE_REVIEWED', 'STUDENT')).toBe('/student/progress');
    expect(notificationHref('EVIDENCE_UPLOADED', 'STUDENT')).toBe('/student/visits');
    expect(notificationHref('PROJECT_APPROVED', 'STUDENT')).toBe('/student/dashboard');
    expect(notificationHref('WEEKLY_UPDATE_SUBMITTED', 'FACULTY')).toMatch(/^\/faculty/);
  });
});

// ---- store with a fake socket + fake api ----
class FakeSocket implements SocketLike {
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  closed = false;
  close() { this.closed = true; }
  push(msg: unknown) { this.onmessage?.({ data: JSON.stringify(msg) }); }
  drop() { this.onclose?.(); }
}

const note = (n: number, readAt: string | null = null) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  type: 'WEEKLY_UPDATE_SUBMITTED' as const,
  title: `Title ${n}`,
  body: `Body ${n}`,
  actorUserId: '00000000-0000-4000-8000-000000000004',
  actorDisplayName: 'Student A',
  entityType: 'weekly_update',
  entityId: '00000000-0000-4000-8000-000000000131',
  metadata: {},
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(),
  readAt,
});

function harness(initial = [note(1, '2026-01-01T00:00:00.000Z'), note(2)]) {
  const server = [...initial];
  const calls = { list: 0, count: 0, read: [] as string[], readAll: 0 };
  let failList = false;
  const api: NotificationsApi = {
    async listNotifications(opts) {
      calls.list++;
      if (failList) throw new Error('down');
      const sorted = [...server].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      const start = opts?.cursor ? sorted.findIndex((n) => n.id === opts.cursor) + 1 : 0;
      const limit = opts?.limit ?? 20;
      const slice = sorted.slice(start, start + limit);
      return { notifications: slice, nextCursor: start + limit < sorted.length ? slice[slice.length - 1]!.id : null };
    },
    async getUnreadNotificationCount() { calls.count++; return { unreadCount: server.filter((n) => n.readAt === null).length }; },
    async markNotificationRead(id) {
      calls.read.push(id);
      const n = server.find((x) => x.id === id);
      if (n) n.readAt = new Date().toISOString();
      return { id, unreadCount: server.filter((x) => x.readAt === null).length };
    },
    async markAllNotificationsRead() {
      calls.readAll++;
      server.forEach((n) => { n.readAt ??= new Date().toISOString(); });
      return { updated: 0, unreadCount: 0 };
    },
  };
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const store = new NotificationStore({
    api,
    createSocket: () => { const s = new FakeSocket(); sockets.push(s); return s; },
    random: () => 1,
    setTimer: (fn, ms) => { const h = { fn, ms, cancelled: false }; timers.push(h); return h; },
    clearTimer: (h) => { (h as { cancelled: boolean }).cancelled = true; },
    pageSize: 2,
  });
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
  const fireTimer = () => { const h = timers.filter((x) => !x.cancelled).pop(); if (h) { h.cancelled = true; h.fn(); } return h; };
  return { store, server, calls, sockets, timers, flush, fireTimer, setFailList: (v: boolean) => { failList = v; } };
}

test.describe('notification store', () => {
  test('start loads the newest page and the unread count', async () => {
    const h = harness();
    h.store.start();
    await h.flush();
    const s = h.store.getState();
    expect(s.load).toBe('ready');
    expect(s.items.map((n) => n.title)).toEqual(['Title 2', 'Title 1']);
    expect(s.unreadCount).toBe(1);
    expect(s.toasts.active).toBeNull(); // initial load never toasts
  });

  test('a live push prepends, bumps the counter, toasts once and dedupes by id', async () => {
    const h = harness();
    h.store.start();
    await h.flush();
    h.sockets[0]!.push({ type: 'ready' });
    await h.flush();
    expect(h.store.getState().connection).toBe('live');
    const n = note(3);
    h.sockets[0]!.push({ type: 'notification', notification: n });
    h.sockets[0]!.push({ type: 'notification', notification: n });
    const s = h.store.getState();
    expect(s.items[0]!.id).toBe(n.id);
    expect(s.items.filter((x) => x.id === n.id)).toHaveLength(1);
    expect(s.unreadCount).toBe(2);
    expect(s.toasts.active?.id).toBe(n.id);
    expect(s.toasts.waiting).toEqual([]);
  });

  test('rapid pushes queue sequentially', async () => {
    const h = harness([]);
    h.store.start();
    await h.flush();
    for (let i = 1; i <= 5; i++) h.sockets[0]!.push({ type: 'notification', notification: note(i) });
    expect(h.store.getState().toasts.active?.title).toBe('Title 1');
    expect(h.store.getState().toasts.waiting).toHaveLength(4);
    h.store.dismissToast();
    expect(h.store.getState().toasts.active?.title).toBe('Title 1'); // still exiting
    h.store.toastExitDone();
    expect(h.store.getState().toasts.active?.title).toBe('Title 2');
  });

  test('disconnect schedules a backoff reconnect; reconnect recovers missed notifications and toasts them', async () => {
    const h = harness();
    h.store.start();
    await h.flush();
    h.sockets[0]!.push({ type: 'ready' });
    await h.flush();
    h.sockets[0]!.drop();
    expect(h.store.getState().connection).toBe('reconnecting');
    expect(h.timers.at(-1)!.ms).toBe(1000);
    h.server.push(note(3)); // created while offline
    h.fireTimer();
    expect(h.sockets).toHaveLength(2);
    h.sockets[1]!.push({ type: 'ready' });
    await h.flush();
    const s = h.store.getState();
    expect(s.connection).toBe('live');
    expect(s.items[0]!.title).toBe('Title 3');
    expect(s.unreadCount).toBe(2);
    expect(s.toasts.active?.title).toBe('Title 3');
  });

  test('repeated failures back off; a successful ready resets the attempt counter', async () => {
    const h = harness();
    h.store.start();
    await h.flush();
    h.sockets[0]!.drop();
    expect(h.timers.at(-1)!.ms).toBe(1000);
    h.fireTimer(); h.sockets[1]!.drop();
    expect(h.timers.at(-1)!.ms).toBe(2000);
    h.fireTimer(); h.sockets[2]!.push({ type: 'ready' }); h.sockets[2]!.drop();
    expect(h.timers.at(-1)!.ms).toBe(1000);
  });

  test('read and read-all pushes from another tab update state', async () => {
    const h = harness([note(1), note(2), note(3)]);
    h.store.start();
    await h.flush();
    expect(h.store.getState().unreadCount).toBe(3);
    h.sockets[0]!.push({ type: 'read', id: note(3).id });
    expect(h.store.getState().unreadCount).toBe(2);
    h.sockets[0]!.push({ type: 'read-all' });
    expect(h.store.getState().unreadCount).toBe(0);
    expect(h.store.getState().items.every((n) => n.readAt !== null)).toBe(true);
  });

  test('markRead is optimistic and calls the api once; markAllRead clears', async () => {
    const h = harness([note(1), note(2)]);
    h.store.start();
    await h.flush();
    const p = h.store.markRead(note(2).id);
    expect(h.store.getState().unreadCount).toBe(1);
    await p;
    await h.store.markRead(note(2).id);
    expect(h.calls.read).toEqual([note(2).id]);
    await h.store.markAllRead();
    expect(h.store.getState().unreadCount).toBe(0);
    expect(h.calls.readAll).toBe(1);
  });

  test('pagination appends older pages and ends with a null cursor', async () => {
    const h = harness([note(1), note(2), note(3), note(4), note(5)]);
    h.store.start();
    await h.flush();
    expect(h.store.getState().items).toHaveLength(2);
    expect(h.store.getState().nextCursor).not.toBeNull();
    await h.store.loadMore();
    await h.store.loadMore();
    const s = h.store.getState();
    expect(s.items.map((n) => n.title)).toEqual(['Title 5', 'Title 4', 'Title 3', 'Title 2', 'Title 1']);
    expect(s.nextCursor).toBeNull();
  });

  test('initial load failure shows error; retry recovers', async () => {
    const h = harness();
    h.setFailList(true);
    h.store.start();
    await h.flush();
    expect(h.store.getState().load).toBe('error');
    h.setFailList(false);
    h.store.retry();
    await h.flush();
    expect(h.store.getState().load).toBe('ready');
  });

  test('stop wipes state, closes the socket and ignores late events', async () => {
    const h = harness();
    h.store.start();
    await h.flush();
    const sock = h.sockets[0]!;
    h.store.stop();
    expect(sock.closed).toBe(true);
    sock.push({ type: 'notification', notification: note(9) });
    const s = h.store.getState();
    expect(s.items).toEqual([]);
    expect(s.unreadCount).toBe(0);
    expect(s.toasts.active).toBeNull();
  });

  test('mergeItems de-duplicates and sorts newest first', () => {
    const merged = mergeItems([note(1), note(2)], [note(2, 'x'), note(3)]);
    expect(merged.map((n) => n.title)).toEqual(['Title 3', 'Title 2', 'Title 1']);
    expect(merged[1]!.readAt).toBe('x');
  });
});
