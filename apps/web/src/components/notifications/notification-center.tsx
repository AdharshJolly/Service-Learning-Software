"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck } from 'lucide-react';
import type { NotificationItem, Role } from '@/lib/api';
import { notificationStore } from '@/lib/notifications/runtime';
import { notificationHref } from '@/lib/notifications/navigation';
import { useNotifications } from '@/lib/notifications/use-notifications';
import { ToastViewport } from './toast-viewport';

function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Bell + unread badge + notification center + toast queue. Mounted only for a signed-in user; owns the store lifecycle. */
export function NotificationCenter({ role }: { role: Role }) {
  const router = useRouter();
  const state = useNotifications();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    notificationStore.start();
    return () => notificationStore.stop();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const { unreadCount } = state;
  const badge = unreadCount > 99 ? '99+' : String(unreadCount);

  const openItem = (n: NotificationItem) => {
    void notificationStore.markRead(n.id);
    setOpen(false);
    router.push(notificationHref(n.type, role));
  };

  return (
    <>
      <div ref={rootRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-testid="notification-bell"
          className="relative flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Bell className="h-5 w-5" />
          {unreadCount > 0 && (
            <span
              data-testid="notification-badge"
              className="absolute -right-0.5 -top-0.5 flex min-h-[1.1rem] min-w-[1.1rem] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground"
            >
              {badge}
            </span>
          )}
        </button>

        {open && (
          <div
            role="dialog"
            aria-label="Notifications"
            data-testid="notification-panel"
            className="absolute right-0 z-50 mt-2 w-[min(94vw,24rem)] overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold">Notifications</h2>
                <p className="text-[11px] text-muted-foreground" data-testid="notification-connection">
                  {state.connection === 'live' ? 'Live' : state.connection === 'closed' ? 'Offline' : 'Reconnecting…'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void notificationStore.markAllRead()}
                disabled={unreadCount === 0}
                data-testid="notification-mark-all"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-secondary disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-transparent"
              >
                <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
              </button>
            </div>
            <PanelBody state={state} onOpen={openItem} />
          </div>
        )}
      </div>
      <ToastViewport role={role} />
    </>
  );
}

function PanelBody({ state, onOpen }: { state: ReturnType<typeof useNotifications>; onOpen: (n: NotificationItem) => void }) {
  const sentinel = useRef<HTMLDivElement>(null);
  const loadMore = useCallback(() => { void notificationStore.loadMore(); }, []);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !state.nextCursor || state.moreError || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) loadMore(); }, { rootMargin: '80px' });
    io.observe(el);
    return () => io.disconnect();
  }, [state.nextCursor, state.moreError, state.items.length, loadMore]);

  if (state.load === 'idle' || state.load === 'loading') {
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground" data-testid="notification-loading">Loading notifications…</p>;
  }
  if (state.load === 'error') {
    return (
      <div className="px-4 py-8 text-center" role="alert" data-testid="notification-error">
        <p className="text-sm text-danger-text">Could not load notifications.</p>
        <button type="button" onClick={() => notificationStore.retry()} className="mt-2 rounded-md border border-border px-3 py-1 text-sm hover:bg-secondary">Retry</button>
      </div>
    );
  }
  if (state.items.length === 0) {
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground" data-testid="notification-empty">You&apos;re all caught up. No notifications yet.</p>;
  }
  return (
    <ul className="max-h-[26rem] divide-y divide-border overflow-y-auto" data-testid="notification-list">
      {state.items.map((n) => {
        const unread = n.readAt === null;
        return (
          <li key={n.id} data-testid="notification-item" data-unread={unread ? 'true' : 'false'} data-notification-id={n.id}>
            <button
              type="button"
              onClick={() => onOpen(n)}
              className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-secondary/60 focus:outline-none focus-visible:bg-secondary/60 ${unread ? 'bg-primary/5' : ''}`}
            >
              <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${unread ? 'bg-primary' : 'bg-transparent'}`} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={`truncate text-sm ${unread ? 'font-semibold' : 'font-medium text-muted-foreground'}`}>{n.title}</span>
                  <time dateTime={n.createdAt} className="shrink-0 text-[11px] text-muted-foreground">{timeAgo(n.createdAt)}</time>
                </span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{n.body}</span>
                <span className="sr-only">{unread ? 'Unread' : 'Read'}</span>
              </span>
            </button>
          </li>
        );
      })}
      {state.nextCursor && (
        <li ref={sentinel as never} className="px-4 py-3 text-center">
          {state.moreError ? (
            <button type="button" onClick={loadMore} className="rounded-md border border-border px-3 py-1 text-sm hover:bg-secondary">Could not load more. Retry</button>
          ) : (
            <button type="button" onClick={loadMore} disabled={state.loadingMore} data-testid="notification-load-more" className="text-sm text-primary hover:underline disabled:text-muted-foreground">
              {state.loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
        </li>
      )}
    </ul>
  );
}
