import { describe, expect, it, vi } from 'vitest';
import type { NotificationItem, NotificationPage } from '@/lib/api/types';
import { mergeItems, NotificationStore, type NotificationsApi, type SocketLike } from '@/lib/notifications/store';
import { reconnectDelay } from '@/lib/notifications/backoff';
import {
  dismissActive, enqueueToast, finishExit, initialToastState, removeWaiting,
} from '@/lib/notifications/toast-queue';

function item(id: string, over: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id, type: 'WEEKLY_UPDATE_SUBMITTED' as NotificationItem['type'], title: `T${id}`, body: `B${id}`,
    actorUserId: 'u1', actorDisplayName: 'Actor', entityType: 'x', entityId: 'e', metadata: {},
    createdAt: `2030-01-0${id}T00:00:00.000Z`, readAt: null, ...over,
  };
}

const page = (notifications: NotificationItem[], nextCursor: string | null = null): NotificationPage => ({ notifications, nextCursor });

function fakeSocket() {
  const s: SocketLike & { closed: boolean } = {
    onopen: null, onmessage: null, onclose: null, onerror: null, closed: false,
    close() { s.closed = true; },
  };
  return s;
}

function setup(first: NotificationPage = page([]), unread = 0) {
  const api = {
    listNotifications: vi.fn().mockResolvedValue(first),
    getUnreadNotificationCount: vi.fn().mockResolvedValue({ unreadCount: unread }),
    bulkNotifications: vi.fn().mockResolvedValue({ unreadCount: 1 }),
    markNotificationRead: vi.fn().mockResolvedValue({ id: '1', unreadCount: 0 }),
    markAllNotificationsRead: vi.fn().mockResolvedValue({ updated: 1, unreadCount: 0 }),
  } satisfies NotificationsApi;
  const sockets: ReturnType<typeof fakeSocket>[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const clearTimer = vi.fn();
  const store = new NotificationStore({
    api,
    createSocket: () => { const s = fakeSocket(); sockets.push(s); return s; },
    random: () => 0,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer,
    now: () => new Date('2030-02-01T00:00:00.000Z'),
    pageSize: 2,
  });
  const send = (i: number, msg: unknown) => sockets[i].onmessage?.({ data: JSON.stringify(msg) });
  return { api, store, sockets, timers, clearTimer, send };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

it('keeps selected reads and live removals in sync and preserves rows on failure', async () => {
  const { store, api, send } = setup(page([item('1'), item('2')]), 2);
  store.start();
  await flush();
  await store.bulk('read', ['1']);
  expect(store.getState().items.find(n => n.id === '1')?.readAt).toBeTruthy();
  expect(store.getState().unreadCount).toBe(1);
  api.bulkNotifications.mockRejectedValueOnce(new Error('offline'));
  await expect(store.bulk('delete', ['2'])).rejects.toThrow();
  expect(store.getState().items).toHaveLength(2);
  send(0, { type: 'bulk', action: 'delete', ids: ['1'] });
  expect(store.getState().items.map(n => n.id)).toEqual(['2']);
  store.stop();
});

it('forgets notifications dismissed on another device while disconnected', async () => {
  const { store, api } = setup(page([item('1')]), 1);
  store.start();
  await flush();
  api.listNotifications.mockResolvedValue(page([]));
  api.getUnreadNotificationCount.mockResolvedValue({ unreadCount: 0 });
  await store.refresh();
  expect(store.getState().items).toEqual([]);
  store.stop();
});

describe('reconnectDelay', () => {
  it('doubles and caps with jitter', () => {
    expect(reconnectDelay(0, () => 0)).toBe(500);
    expect(reconnectDelay(0, () => 1)).toBe(1000);
    expect(reconnectDelay(3, () => 1)).toBe(8000);
    expect(reconnectDelay(99, () => 1)).toBe(30000);
    expect(reconnectDelay(-5, () => 0)).toBe(500);
  });
  it('defaults to Math.random', () => {
    const d = reconnectDelay(1);
    expect(d).toBeGreaterThanOrEqual(1000);
    expect(d).toBeLessThanOrEqual(2000);
  });
});

describe('toast queue', () => {
  const a = { id: 'a', title: 'A', body: '' };
  const b = { id: 'b', title: 'B', body: '' };
  it('shows one at a time and promotes after exit', () => {
    let s = enqueueToast(initialToastState(), a);
    s = enqueueToast(s, b);
    expect(s.active?.id).toBe('a');
    expect(s.waiting.map((t) => t.id)).toEqual(['b']);
    s = dismissActive(s);
    expect(s.phase).toBe('exiting');
    s = finishExit(s);
    expect(s.active?.id).toBe('b');
    s = finishExit(dismissActive(s));
    expect(s.active).toBeNull();
  });
  it('never toasts the same id twice', () => {
    const s = enqueueToast(initialToastState(), a);
    expect(enqueueToast(s, a)).toBe(s);
  });
  it('ignores dismiss and finish when they do not apply', () => {
    const empty = initialToastState();
    expect(dismissActive(empty)).toBe(empty);
    expect(finishExit(empty)).toBe(empty);
    const shown = enqueueToast(empty, a);
    expect(finishExit(shown)).toBe(shown);
    const exiting = dismissActive(shown);
    expect(dismissActive(exiting)).toBe(exiting);
  });
  it('removes a waiting toast by id', () => {
    const s = enqueueToast(enqueueToast(initialToastState(), a), b);
    expect(removeWaiting(s, 'b').waiting).toEqual([]);
  });
  it('bounds the seen list', () => {
    let s = initialToastState();
    for (let i = 0; i < 520; i++) s = enqueueToast(s, { id: `i${i}`, title: '', body: '' });
    expect(s.seen).toHaveLength(500);
  });
});

describe('mergeItems', () => {
  it('dedupes by id, newest first, incoming wins', () => {
    const old = item('1');
    const read = item('1', { readAt: '2030-01-05T00:00:00.000Z' });
    const out = mergeItems([old, item('2')], [read, item('3')]);
    expect(out.map((n) => n.id)).toEqual(['3', '2', '1']);
    expect(out[2].readAt).not.toBeNull();
  });
  it('orders equal timestamps by id descending', () => {
    const t = '2030-01-01T00:00:00.000Z';
    const out = mergeItems([item('1', { createdAt: t }), item('2', { createdAt: t })], []);
    expect(out.map((n) => n.id)).toEqual(['2', '1']);
  });
});

describe('NotificationStore', () => {
  it('loads the first page on start and opens a socket', async () => {
    const { store, api, sockets } = setup(page([item('2'), item('1')], 'cur'), 2);
    expect(store.getState().load).toBe('idle');
    store.start();
    store.start(); // second start is ignored
    expect(store.getState().load).toBe('loading');
    expect(store.getState().connection).toBe('connecting');
    await flush();
    const s = store.getState();
    expect(s.load).toBe('ready');
    expect(s.items.map((n) => n.id)).toEqual(['2', '1']);
    expect(s.unreadCount).toBe(2);
    expect(s.nextCursor).toBe('cur');
    expect(sockets).toHaveLength(1);
    expect(api.listNotifications).toHaveBeenCalledWith({ limit: 2 });
  });

  it('notifies subscribers and stops notifying after unsubscribe', async () => {
    const { store } = setup();
    const fn = vi.fn();
    const off = store.subscribe(fn);
    store.start();
    await flush();
    expect(fn).toHaveBeenCalled();
    fn.mockClear();
    off();
    store.retry();
    await flush();
    expect(fn).not.toHaveBeenCalled();
  });

  it('goes live on ready and refetches', async () => {
    const { store, api, send } = setup();
    store.start();
    await flush();
    send(0, { type: 'ready' });
    expect(store.getState().connection).toBe('live');
    await flush();
    expect(api.listNotifications).toHaveBeenCalledTimes(2);
  });

  it('receives a live notification once, toasts it, and counts it unread', async () => {
    const { store, send } = setup();
    store.start();
    await flush();
    send(0, { type: 'notification', notification: item('3') });
    send(0, { type: 'notification', notification: item('3') });
    const s = store.getState();
    expect(s.items).toHaveLength(1);
    expect(s.unreadCount).toBe(1);
    expect(s.toasts.active?.id).toBe('3');
  });

  it('does not count or toast an already read live notification', async () => {
    const { store, send } = setup();
    store.start();
    await flush();
    send(0, { type: 'notification', notification: item('3', { readAt: '2030-01-04T00:00:00.000Z' }) });
    expect(store.getState().unreadCount).toBe(0);
    expect(store.getState().toasts.active).toBeNull();
  });

  it('ignores garbage, unknown and incomplete messages', async () => {
    const { store, send, sockets } = setup();
    store.start();
    await flush();
    sockets[0].onmessage?.({ data: 'not json' });
    send(0, { type: 'mystery' });
    send(0, { type: 'notification' });
    send(0, { type: 'read' });
    expect(store.getState().items).toEqual([]);
  });

  it('applies a remote read and read-all', async () => {
    const { store, send } = setup(page([item('2'), item('1')]), 2);
    store.start();
    await flush();
    send(0, { type: 'read', id: '1' });
    expect(store.getState().unreadCount).toBe(1);
    expect(store.getState().items.find((n) => n.id === '1')?.readAt).toBe('2030-02-01T00:00:00.000Z');
    send(0, { type: 'read', id: '1' }); // already read: no change
    expect(store.getState().unreadCount).toBe(1);
    send(0, { type: 'read-all' });
    expect(store.getState().unreadCount).toBe(0);
    expect(store.getState().items.every((n) => n.readAt !== null)).toBe(true);
  });

  it('syncs the count when a remote read names an unknown item', async () => {
    const { store, send, api } = setup(page([]), 0);
    store.start();
    await flush();
    api.getUnreadNotificationCount.mockResolvedValue({ unreadCount: 7 });
    send(0, { type: 'read', id: 'zzz' });
    await flush();
    expect(store.getState().unreadCount).toBe(7);
  });

  it('keeps the old count when the sync fails', async () => {
    const { store, send, api } = setup(page([]), 3);
    store.start();
    await flush();
    api.getUnreadNotificationCount.mockRejectedValue(new Error('x'));
    send(0, { type: 'read', id: 'zzz' });
    await flush();
    expect(store.getState().unreadCount).toBe(3);
  });

  it('reconnects with backoff after a close, and resets on ready', async () => {
    const { store, sockets, timers, send } = setup();
    store.start();
    await flush();
    sockets[0].onclose?.();
    expect(store.getState().connection).toBe('reconnecting');
    expect(timers).toHaveLength(1);
    expect(timers[0].ms).toBe(500);
    timers[0].fn();
    expect(sockets).toHaveLength(2);
    sockets[1].onclose?.();
    expect(timers[1].ms).toBe(1000);
    timers[1].fn();
    send(2, { type: 'ready' });
    sockets[2].onclose?.();
    expect(timers[2].ms).toBe(500);
  });

  it('retries when the socket cannot be created', () => {
    const api = {
      listNotifications: vi.fn().mockResolvedValue(page([])),
      getUnreadNotificationCount: vi.fn().mockResolvedValue({ unreadCount: 0 }),
      markNotificationRead: vi.fn(), markAllNotificationsRead: vi.fn(),
    };
    const timers: (() => void)[] = [];
    let fail = true;
    const store = new NotificationStore({
      api, random: () => 0, setTimer: (fn) => { timers.push(fn); return 1; }, clearTimer: vi.fn(),
      createSocket: () => { if (fail) throw new Error('no ws'); return fakeSocket(); },
    });
    store.start();
    expect(store.getState().connection).toBe('reconnecting');
    fail = false;
    timers[0]();
    expect(store.getState().connection).toBe('reconnecting');
  });

  it('reconnectNow skips the wait only when disconnected', async () => {
    const { store, sockets, timers, clearTimer } = setup();
    store.reconnectNow(); // not started
    expect(sockets).toHaveLength(0);
    store.start();
    await flush();
    store.reconnectNow(); // connecting: ignored
    expect(sockets).toHaveLength(1);
    sockets[0].onclose?.();
    expect(timers).toHaveLength(1);
    store.reconnectNow();
    expect(clearTimer).toHaveBeenCalled();
    expect(sockets).toHaveLength(2);
  });

  it('ignores events from a replaced socket', async () => {
    const { store, sockets, timers } = setup();
    store.start();
    await flush();
    const first = sockets[0];
    first.onclose?.();
    timers[0].fn();
    first.onmessage?.({ data: JSON.stringify({ type: 'notification', notification: item('9') }) });
    first.onclose?.();
    expect(store.getState().items).toEqual([]);
    expect(timers).toHaveLength(1);
  });

  it('stop forgets everything and detaches the socket', async () => {
    const { store, sockets } = setup(page([item('1')]), 1);
    store.start();
    await flush();
    store.stop();
    expect(sockets[0].closed).toBe(true);
    expect(sockets[0].onmessage).toBeNull();
    expect(store.getState().items).toEqual([]);
    expect(store.getState().load).toBe('idle');
    store.start();
    await flush();
    expect(store.getState().items).toHaveLength(1);
  });

  it('shows an error then recovers on retry; keeps ready state when a later refresh fails', async () => {
    const { store, api } = setup(page([item('1')]), 1);
    api.listNotifications.mockRejectedValueOnce(new Error('down'));
    store.start();
    await flush();
    expect(store.getState().load).toBe('error');
    store.retry();
    await flush();
    expect(store.getState().load).toBe('ready');
    api.listNotifications.mockRejectedValueOnce(new Error('down'));
    await store.refresh();
    expect(store.getState().load).toBe('ready');
  });

  it('coalesces concurrent refreshes into one follow-up', async () => {
    const { store, api } = setup();
    store.start();
    await flush();
    api.listNotifications.mockClear();
    const a = store.refresh();
    const b = store.refresh();
    await Promise.all([a, b]);
    expect(api.listNotifications).toHaveBeenCalledTimes(2);
  });

  it('toasts only unseen unread items on later refreshes', async () => {
    const { store, api } = setup(page([item('1')]), 1);
    store.start();
    await flush();
    expect(store.getState().toasts.active).toBeNull(); // first load never toasts
    api.listNotifications.mockResolvedValue(page([item('2'), item('1')]));
    await store.refresh();
    expect(store.getState().toasts.active?.id).toBe('2');
  });

  it('does not toast read items found on refresh', async () => {
    const { store, api } = setup(page([item('1')]), 1);
    store.start();
    await flush();
    api.listNotifications.mockResolvedValue(page([item('2', { readAt: '2030-01-09T00:00:00.000Z' }), item('1')]));
    await store.refresh();
    expect(store.getState().toasts.active).toBeNull();
  });

  it('restarts the list when a full page of unknown items arrives', async () => {
    const { store, api } = setup(page([item('1')], null), 1);
    store.start();
    await flush();
    api.listNotifications.mockResolvedValue(page([item('9'), item('8')], 'more'));
    await store.refresh();
    expect(store.getState().items.map((n) => n.id)).toEqual(['9', '8']);
    expect(store.getState().nextCursor).toBe('more');
  });

  it('loads more pages and handles errors', async () => {
    const { store, api } = setup(page([item('3'), item('2')], 'c1'), 2);
    store.start();
    await flush();
    api.listNotifications.mockResolvedValueOnce(page([item('1')], null));
    await store.loadMore();
    expect(store.getState().items.map((n) => n.id)).toEqual(['3', '2', '1']);
    expect(store.getState().nextCursor).toBeNull();
    await store.loadMore(); // no cursor: no-op
    expect(api.listNotifications).toHaveBeenLastCalledWith({ cursor: 'c1', limit: 2 });

    const second = setup(page([item('3')], 'c1'), 1);
    second.store.start();
    await flush();
    second.api.listNotifications.mockRejectedValueOnce(new Error('x'));
    await second.store.loadMore();
    expect(second.store.getState().moreError).toBe(true);
    expect(second.store.getState().loadingMore).toBe(false);
  });

  it('markRead is optimistic and takes the server count', async () => {
    const { store, api } = setup(page([item('2'), item('1')]), 2);
    store.start();
    await flush();
    api.markNotificationRead.mockResolvedValue({ id: '1', unreadCount: 5 });
    await store.markRead('1');
    expect(store.getState().items.find((n) => n.id === '1')?.readAt).not.toBeNull();
    expect(store.getState().unreadCount).toBe(5);
    await store.markRead('1'); // already read
    expect(api.markNotificationRead).toHaveBeenCalledTimes(1);
  });

  it('markRead rolls back on failure', async () => {
    const { store, api } = setup(page([item('1')]), 1);
    store.start();
    await flush();
    api.markNotificationRead.mockRejectedValue(new Error('x'));
    api.getUnreadNotificationCount.mockResolvedValue({ unreadCount: 1 });
    await store.markRead('1');
    await flush();
    expect(store.getState().items[0].readAt).toBeNull();
    expect(store.getState().unreadCount).toBe(1);
  });

  it('markAllRead is optimistic, rolls back on failure, and skips when nothing is unread', async () => {
    const { store, api } = setup(page([item('2'), item('1')]), 2);
    store.start();
    await flush();
    await store.markAllRead();
    expect(store.getState().unreadCount).toBe(0);
    await store.markAllRead();
    expect(api.markAllNotificationsRead).toHaveBeenCalledTimes(1);

    const bad = setup(page([item('1')]), 1);
    bad.store.start();
    await flush();
    bad.api.markAllNotificationsRead.mockRejectedValue(new Error('x'));
    bad.api.getUnreadNotificationCount.mockResolvedValue({ unreadCount: 1 });
    await bad.store.markAllRead();
    await flush();
    expect(bad.store.getState().items[0].readAt).toBeNull();
    expect(bad.store.getState().unreadCount).toBe(1);
  });

  it('drops late results after stop', async () => {
    const { store, api } = setup(page([item('1')]), 1);
    let release: (p: NotificationPage) => void = () => {};
    api.listNotifications.mockReturnValue(new Promise<NotificationPage>((r) => { release = r; }));
    store.start();
    store.stop();
    release(page([item('1')]));
    await flush();
    expect(store.getState().items).toEqual([]);
  });

  it('dismisses toasts and finishes the exit', async () => {
    const { store, send } = setup();
    store.start();
    await flush();
    send(0, { type: 'notification', notification: item('3') });
    store.dismissToast();
    expect(store.getState().toasts.phase).toBe('exiting');
    store.toastExitDone();
    expect(store.getState().toasts.active).toBeNull();
  });
});
