"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PortalIcon } from '@/components/ui/portal-icon';
import { CheckCheck } from 'lucide-react';
import { notifyMeChanged, type NotificationItem, type Role } from '@/lib/api';
import { notificationStore } from '@/lib/notifications/runtime';
import { notificationHref, notificationNeedsAction } from '@/lib/notifications/navigation';
import { useNotifications } from '@/lib/notifications/use-notifications';
import { ToastViewport } from './toast-viewport';

const CONNECTION_LABEL: Record<string, string> = { live: 'Live', closed: 'Offline' };

function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Bell + unread badge + notification center + toast queue. Mounted only for a signed-in user; owns the store lifecycle. */
export function NotificationCenter({ role }: Readonly<{ role: Role }>) {
  const router = useRouter();
  const state = useNotifications();
  const [open, setOpen] = useState(false);
  const [actionOnly, setActionOnly] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const returnPoint = useRef<{ href: string; item: string; scroll: number } | null>(null);
  const restorePoint = useRef<{ item: string; scroll: number } | null>(null);
  const panelId = 'notification-panel';

  useEffect(() => {
    notificationStore.start();
    return () => notificationStore.stop();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); bellRef.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const restore = restorePoint.current;
    if (!restore) {
      panelRef.current?.focus();
      return;
    }
    // History traversal also dispatches hashchange. Restore focus after the destination has handled its anchor.
    const frame = requestAnimationFrame(() => {
      restorePoint.current = null;
      const list = panelRef.current?.querySelector<HTMLElement>('[data-inbox-list]');
      const item = Array.from(list?.querySelectorAll<HTMLElement>('[data-notification-id]') ?? []).find((node) => node.dataset.notificationId === restore.item);
      if (list) list.scrollTop = restore.scroll;
      (item?.querySelector('button') ?? panelRef.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    const restoreInbox = () => {
      const point = returnPoint.current;
      if (point?.href !== window.location.href) return;
      returnPoint.current = null;
      restorePoint.current = point;
      setOpen(true);
    };
    window.addEventListener('popstate', restoreInbox);
    return () => window.removeEventListener('popstate', restoreInbox);
  }, []);

  // A fresh notification (e.g. "proposal approved") may change what /api/me reports, so the shell re-reads it.
  // Keyed on the store's arrival counter, not on the top item or on toasts: a recovered notification can sort below
  // the current top, and one can arrive without a toast. One refresh per arriving batch, none for the first inbox load.
  const { arrivals } = state;
  useEffect(() => {
    if (arrivals > 0) notifyMeChanged();
  }, [arrivals]);

  const { unreadCount } = state;
  const badge = unreadCount > 99 ? '99+' : String(unreadCount);

  const openItem = (n: NotificationItem) => {
    void notificationStore.markRead(n.id);
    setOpen(false);
    const href = notificationHref(n, role);
    const target = new URL(href, window.location.origin);
    returnPoint.current = target.href === window.location.href ? null : {
      href: window.location.href,
      item: n.id,
      scroll: panelRef.current?.querySelector('[data-inbox-list]')?.scrollTop ?? 0,
    };
    if (target.pathname === window.location.pathname && target.hash) {
      if (target.hash === window.location.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
      else window.location.hash = target.hash;
    } else router.push(href);
  };

  return (
    <>
      <div ref={rootRef} className="relative">
        <button
          ref={bellRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          data-testid="notification-bell"
          className="relative flex h-9 w-9 max-lg:h-11 max-lg:w-11 items-center justify-center rounded-md text-foreground-muted transition-colors hover:bg-hover hover:text-foreground"
        >
          <PortalIcon name="bell" className="size-5" inheritColor />
          {unreadCount > 0 && (
            <span
              data-testid="notification-badge"
              className="absolute -right-0.5 -top-0.5 flex min-h-[1.1rem] min-w-[1.1rem] items-center justify-center rounded-full bg-danger-solid px-1 text-label-sm leading-none text-danger-solid-foreground"
            >
              {badge}
            </span>
          )}
        </button>

        {open && (
          <div
            ref={panelRef}
            id={panelId}
            tabIndex={-1}
            role="dialog"
            aria-label="Notifications"
            data-testid="notification-panel"
            className="absolute right-0 z-50 mt-2 w-[min(94vw,24rem)] max-h-[75dvh] overflow-y-auto max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:mt-0 max-sm:w-auto rounded-lg border border-border bg-surface-raised text-foreground shadow-elev-2"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold">Notifications</h2>
                <p className="text-caption text-foreground-muted" data-testid="notification-connection">
                  {CONNECTION_LABEL[state.connection] ?? 'Reconnecting…'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void notificationStore.markAllRead()}
                disabled={unreadCount === 0}
                data-testid="notification-mark-all"
                className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium max-lg:min-h-11 text-primary-text hover:bg-hover disabled:cursor-not-allowed disabled:text-foreground-muted disabled:hover:bg-transparent"
              >
                <CheckCheck className="size-4 text-success-icon" aria-hidden="true" /> Mark all as read
              </button>
            </div>
            <Link href={`/${role.toLowerCase()}/notifications`} onClick={() => setOpen(false)}
              className="flex min-h-11 items-center justify-center border-b border-border bg-selected text-sm font-semibold text-primary-text hover:underline">
              View all notifications
            </Link>
            {role !== 'ADMIN' && (
              <fieldset aria-label="Notification filter" className="m-0 flex min-w-0 gap-2 border-0 border-b border-border px-3 py-1.5">
                {([{ only: false, label: 'All' }, { only: true, label: 'Action needed' }]).map(({ only, label }) => (
                  <button key={label} type="button" aria-pressed={actionOnly === only} onClick={() => setActionOnly(only)}
                    className="min-h-11 rounded-md px-3 text-sm font-medium text-foreground-muted hover:bg-hover aria-pressed:bg-selected aria-pressed:text-primary-text">
                    {label}
                  </button>
                ))}
              </fieldset>
            )}
            <PanelBody state={state} onOpen={openItem} actionOnly={actionOnly && role !== 'ADMIN'} role={role} />
          </div>
        )}
      </div>
      <ToastViewport role={role} />
    </>
  );
}

function PanelBody({ state, onOpen, actionOnly, role }: Readonly<{
  state: ReturnType<typeof useNotifications>;
  onOpen: (n: NotificationItem) => void;
  actionOnly: boolean;
  role: Role;
}>) {
  const sentinel = useRef<HTMLLIElement>(null);
  const loadMore = useCallback(() => { void notificationStore.loadMore(); }, []);
  const items = actionOnly ? state.items.filter((item) => notificationNeedsAction(item.type, role)) : state.items;

  useEffect(() => {
    const el = sentinel.current;
    if (!el || actionOnly || !state.nextCursor || state.moreError || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) loadMore(); }, { rootMargin: '80px' });
    io.observe(el);
    return () => io.disconnect();
  }, [actionOnly, state.nextCursor, state.moreError, state.items.length, loadMore]);

  if (state.load === 'idle' || state.load === 'loading') {
    return <p className="px-4 py-8 text-center text-sm text-foreground-muted" data-testid="notification-loading">Loading notifications…</p>;
  }
  if (state.load === 'error') {
    return (
      <div className="px-4 py-8 text-center" role="alert" data-testid="notification-error">
        <p className="text-sm text-danger-text">Could not load notifications.</p>
        <button type="button" onClick={() => notificationStore.retry()} className="mt-2 rounded-md border border-border px-3 py-1 text-sm hover:bg-hover">Retry</button>
      </div>
    );
  }
  if (state.items.length === 0 && !state.nextCursor) {
    return <p className="px-4 py-8 text-center text-sm text-foreground-muted" data-testid="notification-empty">You&apos;re all caught up. No notifications yet.</p>;
  }
  return (
    <ul className="max-h-[min(26rem,60dvh)] divide-y divide-border overflow-y-auto" data-inbox-list data-testid="notification-list">
      {items.length === 0 && <li className="px-4 py-6 text-center text-sm text-foreground-muted">{state.nextCursor ? 'No actions in the notifications loaded so far.' : 'No action notifications.'}</li>}
      {items.map((n) => {
        const unread = n.readAt === null;
        return (
          <li key={n.id} data-testid="notification-item" data-unread={unread ? 'true' : 'false'} data-notification-id={n.id}>
            <button
              type="button"
              onClick={() => onOpen(n)}
              className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-hover focus:outline-none focus-visible:bg-hover ${unread ? 'bg-selected' : ''}`}
            >
              <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${unread ? 'bg-primary' : 'bg-transparent'}`} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={`truncate text-sm ${unread ? 'font-semibold' : 'font-medium text-foreground-muted'}`}>{n.title}</span>
                  <time dateTime={n.createdAt} className="shrink-0 text-caption text-foreground-muted">{timeAgo(n.createdAt)}</time>
                </span>
                <span className="mt-0.5 block text-sm text-foreground-muted">{n.body}</span>
                <span className="sr-only">{unread ? 'Unread' : 'Read'}</span>
              </span>
            </button>
          </li>
        );
      })}
      {state.nextCursor && (
        <li ref={sentinel} className="px-4 py-3 text-center">
          {state.moreError ? (
            <button type="button" onClick={loadMore} className="rounded-md border border-border px-3 py-1 text-sm hover:bg-hover">Could not load more. Retry</button>
          ) : (
            <button type="button" onClick={loadMore} disabled={state.loadingMore} data-testid="notification-load-more" className="text-sm text-primary hover:underline disabled:text-foreground-muted">
              {state.loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
        </li>
      )}
    </ul>
  );
}
