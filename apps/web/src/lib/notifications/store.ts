import type { NotificationItem, NotificationPage } from '@/lib/api/types';
import { reconnectDelay } from './backoff';
import {
  dismissActive, enqueueToast, finishExit, initialToastState, removeWaiting, type ToastState,
} from './toast-queue';

/**
 * Central notification store (Milestone K, docs/notifications.md). The server (PostgreSQL via REST) is the source of truth;
 * the WebSocket only delivers live pushes. After every (re)connect the store re-fetches the newest page, so anything missed
 * while offline appears without the server having to replay anything. Framework-free: React reads it via useSyncExternalStore.
 */
export interface NotificationsApi {
  listNotifications(opts?: { cursor?: string | null; limit?: number }): Promise<NotificationPage>;
  getUnreadNotificationCount(): Promise<{ unreadCount: number }>;
  markNotificationRead(id: string): Promise<{ id: string; unreadCount: number }>;
  bulkNotifications?(action: 'read' | 'delete', ids: string[]): Promise<{ unreadCount: number }>;
  markAllNotificationsRead(): Promise<{ updated: number; unreadCount: number }>;
}

export interface SocketLike {
  onopen: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  close(): void;
}

export interface StoreDeps {
  api: NotificationsApi;
  createSocket: () => SocketLike;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => Date;
  pageSize?: number;
}

export type ConnectionState = 'closed' | 'connecting' | 'live' | 'reconnecting';
export type LoadState = 'idle' | 'loading' | 'ready' | 'error';

export interface NotificationsState {
  items: NotificationItem[];
  unreadCount: number;
  nextCursor: string | null;
  load: LoadState;
  loadingMore: boolean;
  moreError: boolean;
  connection: ConnectionState;
  toasts: ToastState;
  /**
   * Bumped whenever notifications arrive after the first inbox load (live push or a recovery refresh), whatever their
   * position in the list. Consumers key side effects on it rather than on `items[0]`.
   */
  arrivals: number;
}

const initialState = (): NotificationsState => ({
  items: [], unreadCount: 0, nextCursor: null, load: 'idle', loadingMore: false, moreError: false,
  connection: 'closed', toasts: initialToastState(), arrivals: 0,
});

const descending = (a: string, b: string) => (a < b ? 1 : -1);

const newestFirst = (a: NotificationItem, b: NotificationItem) =>
  a.createdAt === b.createdAt ? descending(a.id, b.id) : descending(a.createdAt, b.createdAt);

/** Queues a toast for each unread notification not seen before, oldest first. */
function toastsForFresh(current: ReturnType<typeof enqueueToast>, fresh: readonly NotificationItem[]): ReturnType<typeof enqueueToast> {
  let toasts = current;
  for (const n of [...fresh].reverse()) {
    if (n.readAt === null) toasts = enqueueToast(toasts, { id: n.id, title: n.title, body: n.body });
  }
  return toasts;
}

export function mergeItems(existing: readonly NotificationItem[], incoming: readonly NotificationItem[]): NotificationItem[] {
  const byId = new Map<string, NotificationItem>();
  for (const n of existing) byId.set(n.id, n);
  // Incoming wins: it is the fresher view of read state.
  for (const n of incoming) byId.set(n.id, n);
  return Array.from(byId.values()).sort(newestFirst);
}

export class NotificationStore {
  private state: NotificationsState = initialState();
  private readonly listeners = new Set<() => void>();
  private socket: SocketLike | null = null;
  private started = false;
  private attempt = 0;
  private reconnectTimer: unknown = null;
  private refreshing: Promise<void> | null = null;
  private refreshAgain = false;
  private generation = 0;
  private inboxVersion = 0;
  private readonly known = new Set<string>();

  constructor(private readonly deps: StoreDeps) {}

  // ---- external-store contract ----
  getState = (): NotificationsState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  private set(patch: Partial<NotificationsState>) {
    this.state = { ...this.state, ...patch };
    for (const l of Array.from(this.listeners)) l();
  }

  // ---- lifecycle ----
  start(): void {
    if (this.started) return;
    this.started = true;
    this.set({ load: 'loading' });
    void this.refresh();
    this.connect();
  }

  /** Forget everything (logout, session end, unmount): the next user must never see this user's inbox or toasts. */
  stop(): void {
    this.started = false;
    this.generation++;
    this.clearReconnect();
    this.detachSocket();
    this.known.clear();
    this.refreshing = null;
    this.refreshAgain = false;
    this.attempt = 0;
    this.state = initialState();
    for (const l of Array.from(this.listeners)) l();
  }

  /** The network came back or the tab became active: skip the backoff wait. */
  reconnectNow(): void {
    if (!this.started || this.state.connection === 'live' || this.state.connection === 'connecting') return;
    this.clearReconnect();
    this.attempt = 0;
    this.connect();
  }

  // ---- socket ----
  private connect(): void {
    this.set({ connection: this.attempt === 0 && this.state.connection === 'closed' ? 'connecting' : 'reconnecting' });
    const gen = this.generation;
    let socket: SocketLike;
    try {
      socket = this.deps.createSocket();
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onmessage = (ev) => { if (gen === this.generation && this.socket === socket) this.handleMessage(ev.data); };
    socket.onclose = () => {
      if (gen !== this.generation || this.socket !== socket) return;
      this.socket = null;
      this.scheduleReconnect();
    };
    socket.onerror = () => { /* onclose follows */ };
  }

  private detachSocket(): void {
    const s = this.socket;
    this.socket = null;
    if (!s) return;
    s.onopen = s.onmessage = s.onclose = s.onerror = null;
    try { s.close(); } catch { /* already closed */ }
  }

  private scheduleReconnect(): void {
    if (!this.started) return;
    this.set({ connection: 'reconnecting' });
    const delay = reconnectDelay(this.attempt++, this.deps.random);
    this.reconnectTimer = (this.deps.setTimer ?? setTimeout)(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) (this.deps.clearTimer ?? clearTimeout)(this.reconnectTimer as never);
    this.reconnectTimer = null;
  }

  private handleMessage(raw: unknown): void {
    let msg: { type?: string; notification?: NotificationItem; id?: string; ids?: string[]; action?: 'read' | 'delete' };
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    switch (msg.type) {
      case 'ready':
        this.attempt = 0;
        this.set({ connection: 'live' });
        void this.refresh(); // recovers anything created while the socket was down
        break;
      case 'notification':
        if (msg.notification) this.receive(msg.notification);
        break;
      case 'read':
        if (msg.id) this.applyRead(msg.id);
        break;
      case 'bulk':
        if (Array.isArray(msg.ids) && (msg.action === 'delete' || msg.action === 'read')) {
          this.applyBulk(msg.action, msg.ids);
          void this.syncUnreadCount();
        }
        break;
      case 'read-all':
        this.applyReadAll();
        break;
    }
  }

  // ---- state transitions ----
  private receive(n: NotificationItem): void {
    if (this.known.has(n.id)) return;
    this.known.add(n.id);
    this.set({
      items: mergeItems(this.state.items, [n]),
      unreadCount: this.state.unreadCount + (n.readAt === null ? 1 : 0),
      toasts: n.readAt === null ? enqueueToast(this.state.toasts, { id: n.id, title: n.title, body: n.body }) : this.state.toasts,
      arrivals: this.state.arrivals + 1,
    });
  }

  private applyRead(id: string): void {
    const item = this.state.items.find((n) => n.id === id);
    if (!item) { void this.syncUnreadCount(); return; }
    if (item.readAt !== null) return;
    this.set({
      items: this.state.items.map((n) => (n.id === id ? { ...n, readAt: (this.deps.now?.() ?? new Date()).toISOString() } : n)),
      unreadCount: Math.max(0, this.state.unreadCount - 1),
      toasts: removeWaiting(this.state.toasts, id),
    });
  }

  private applyReadAll(): void {
    const at = (this.deps.now?.() ?? new Date()).toISOString();
    this.set({
      items: this.state.items.map((n) => (n.readAt === null ? { ...n, readAt: at } : n)),
      unreadCount: 0,
      toasts: { ...this.state.toasts, waiting: [] },
    });
  }

  private async syncUnreadCount(): Promise<void> {
    const gen = this.generation;
    try {
      const { unreadCount } = await this.deps.api.getUnreadNotificationCount();
      if (gen === this.generation) this.set({ unreadCount });
    } catch { /* the next refresh corrects it */ }
  }

  /** Fetch the newest page + the authoritative unread count. Concurrent calls coalesce into one follow-up run. */
  refresh(): Promise<void> {
    if (this.refreshing) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    const gen = this.generation;
    const run = (async () => {
      do {
        this.refreshAgain = false;
        await this.refreshOnce(gen);
      } while (this.refreshAgain && gen === this.generation);
    })().finally(() => { if (gen === this.generation) this.refreshing = null; });
    this.refreshing = run;
    return run;
  }

  private async refreshOnce(gen: number): Promise<void> {
    const version = this.inboxVersion;
    try {
      const [page, count] = await Promise.all([
        this.deps.api.listNotifications({ limit: this.deps.pageSize }),
        this.deps.api.getUnreadNotificationCount(),
      ]);
      if (gen !== this.generation) return;
      if (version !== this.inboxVersion) {
        this.refreshAgain = true;
        return;
      }
      const wasReady = this.state.load === 'ready';
      // A reconnect may have missed deletions on any page. Restart at the
      // server's newest cursor instead of retaining stale older records.
      const fresh = page.notifications.filter((n) => !this.known.has(n.id));
      const toasts = wasReady ? toastsForFresh(this.state.toasts, fresh) : this.state.toasts;
      for (const n of page.notifications) this.known.add(n.id);
      this.inboxVersion++;
      this.set({
        items: mergeItems([], page.notifications),
        nextCursor: page.nextCursor,
        loadingMore: false,
        moreError: false,
        unreadCount: count.unreadCount,
        load: 'ready',
        toasts,
        arrivals: wasReady && fresh.length > 0 ? this.state.arrivals + 1 : this.state.arrivals,
      });
    } catch {
      if (gen === this.generation && this.state.load !== 'ready') this.set({ load: 'error' });
    }
  }

  retry(): void {
    this.set({ load: 'loading' });
    void this.refresh();
  }

  async loadMore(): Promise<void> {
    const { nextCursor, loadingMore } = this.state;
    if (!nextCursor || loadingMore) return;
    const gen = this.generation;
    const version = this.inboxVersion;
    this.set({ loadingMore: true, moreError: false });
    try {
      const page = await this.deps.api.listNotifications({ cursor: nextCursor, limit: this.deps.pageSize });
      if (gen !== this.generation || version !== this.inboxVersion) return;
      for (const n of page.notifications) this.known.add(n.id);
      this.set({ items: mergeItems(this.state.items, page.notifications), nextCursor: page.nextCursor, loadingMore: false });
    } catch {
      if (gen === this.generation && version === this.inboxVersion) this.set({ loadingMore: false, moreError: true });
    }
  }

  private applyBulk(action: 'read' | 'delete', ids: string[]) {
    this.inboxVersion++;
    const selected = new Set(ids);
    const at = new Date().toISOString();
    const { items, toasts } = this.state;
    const remaining = action === 'delete'
      ? items.filter(item => !selected.has(item.id))
      : items.map(item => selected.has(item.id) && !item.readAt ? { ...item, readAt: at } : item);
    const queue = { ...toasts, waiting: toasts.waiting.filter(item => !selected.has(item.id)) };
    this.set({
      items: remaining,
      loadingMore: false,
      toasts: queue.active && selected.has(queue.active.id) ? dismissActive(queue) : queue,
    });
    if (!remaining.length && this.state.nextCursor) void this.loadMore();
  }

  async bulk(action: 'read' | 'delete', ids: string[]) {
    const gen = this.generation;
    if (!this.deps.api.bulkNotifications) throw new Error('Bulk operations unavailable');
    const result = await this.deps.api.bulkNotifications(action, ids);
    if (gen !== this.generation) return;
    this.applyBulk(action, ids);
    this.set({ unreadCount: result.unreadCount });
  }

  async markRead(id: string): Promise<void> {
    const item = this.state.items.find((n) => n.id === id);
    if (item?.readAt !== null) return;
    const gen = this.generation;
    this.applyRead(id);
    try {
      const res = await this.deps.api.markNotificationRead(id);
      if (gen === this.generation) this.set({ unreadCount: res.unreadCount });
    } catch {
      if (gen !== this.generation) return;
      this.set({ items: this.state.items.map((n) => (n.id === id ? { ...n, readAt: null } : n)) });
      void this.syncUnreadCount();
    }
  }

  async markAllRead() {
    if (this.state.unreadCount === 0 && this.state.items.every((n) => n.readAt !== null)) return;
    const gen = this.generation;
    const before = this.state.items;
    this.applyReadAll();
    try {
      await this.deps.api.markAllNotificationsRead();
    } catch {
      if (gen !== this.generation) return;
      const unread = new Set(before.filter(item => !item.readAt).map(item => item.id));
      this.set({ items: this.state.items.map(item => unread.has(item.id) ? { ...item, readAt: null } : item) });
      void this.syncUnreadCount();
      return false;
    }
    return true;
  }

  // ---- toast view callbacks ----
  dismissToast(): void { this.set({ toasts: dismissActive(this.state.toasts) }); }
  toastExitDone(): void { this.set({ toasts: finishExit(this.state.toasts) }); }
}
