'use client';

import { useState } from 'react';
import Link from 'next/link';
import { PortalIcon } from '@/components/ui/portal-icon';
import { CheckCheck, Trash2 } from 'lucide-react';
import type { Role } from '@/lib/api';
import { notificationHref, notificationNeedsAction } from '@/lib/notifications/navigation';
import { notificationStore as inbox } from '@/lib/notifications/runtime';
import { useNotifications } from '@/lib/notifications/use-notifications';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';

function notificationIcon(type: string) {
  if (type.startsWith('WEEKLY_')) return 'progress';
  if (type.startsWith('FIELD_')) return 'visits';
  if (type.startsWith('EVIDENCE_')) return 'camera';
  if (type.startsWith('TEAM_')) return 'requests';
  if (type.startsWith('COMMUNITY_')) return 'teams';
  return 'project';
}

const limit = 100;
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

function matchesFilter(n: { readAt?: string | null; type: Parameters<typeof notificationNeedsAction>[0] }, filter: string, role: Role): boolean {
  if (filter === 'All') return true;
  return filter === 'Unread' ? !n.readAt : notificationNeedsAction(n.type, role);
}

function emptyText(hasMore: boolean, filter: string): string {
  if (hasMore) return 'No matches in the loaded history.';
  if (filter === 'Unread') return 'All caught up.';
  return filter === 'All' ? 'No notifications yet.' : 'No actions needed.';
}

function selectLabel(count: number, total: number): string {
  if (count) return 'Clear selection';
  return total > limit ? 'Select first 100' : 'Select all shown';
}

function moreLabel(moreError: boolean, loadingMore: boolean): string {
  if (moreError) return 'Retry older notifications';
  return loadingMore ? 'Loading...' : 'Load older notifications';
}

export function NotificationHistory({ role }: Readonly<{ role: Role }>) {
  const state = useNotifications();
  const [filter, setFilter] = useState('All');
  const [selection, setSelection] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const filters = role === 'ADMIN' ? ['All', 'Unread'] : ['All', 'Unread', 'Action needed'];
  const rows = state.items.filter(n => matchesFilter(n, filter, role));
  const selected = rows.filter(n => selection.includes(n.id));
  const count = selected.length;
  const ready = state.load === 'ready';

  async function change(action: 'all' | 'read' | 'delete') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (action === 'all') {
        if (await inbox.markAllRead() === false) throw new Error('Could not mark all notifications as read.');
      } else {
        await inbox.bulk(action, selected.map(n => n.id));
      }
      setNotice(action === 'delete' ? 'Selection deleted.' : 'Marked as read.');
      setSelection([]);
      setConfirm(false);
    } catch {
      setError('Could not update notifications. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title="Notifications" description={ready ? `${state.unreadCount} unread. Open a notification to see the related work.` : undefined} />
      <section aria-label="Notification history" className="rounded-2xl border border-border bg-surface shadow-elev-1">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
          <div className="flex flex-wrap gap-1">
            {filters.map(label => (
              <button key={label} disabled={busy} aria-pressed={filter === label}
                className="min-h-11 rounded-lg px-3 font-medium text-foreground-muted hover:bg-hover aria-pressed:bg-selected aria-pressed:text-primary-text"
                onClick={() => { setFilter(label); setSelection([]); setNotice(''); setError(''); }}>{label}</button>
            ))}
          </div>
          <Button variant="ghost" disabled={!state.unreadCount || busy} onClick={() => change('all')}>
            <CheckCheck className="text-success-icon" aria-hidden="true" size={18} /> Mark all as read
          </Button>
        </div>
        {ready && rows.length > 0 && (
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-b-lg border-b border-border bg-surface px-3 py-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setSelection(count ? [] : rows.slice(0, limit).map(n => n.id))}>
              {selectLabel(count, rows.length)}
            </Button>
            <span className="mr-auto text-caption text-foreground-muted">{count ? `${count} selected` : `${rows.length} shown`}</span>
            {!!count && <>
              <Button size="sm" disabled={busy || !selected.some(n => !n.readAt)} onClick={() => change('read')}>Mark as read</Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => { setError(''); setConfirm(true); }}>
                <Trash2 size={16} aria-hidden="true" /> Delete
              </Button>
            </>}
          </div>
        )}
        <output className="block text-center text-foreground-muted empty:hidden p-3">{notice}</output>
        {error && !confirm && <p role="alert" className="p-3 text-danger-text">{error}</p>}
        {!ready && <div className="p-6 text-center">{state.load === 'error'
          ? <Button variant="outline" onClick={() => inbox.retry()}>Could not load notifications. Retry</Button>
          : 'Loading notifications...'}</div>}
        {ready && !rows.length && <div className="p-8 text-center text-foreground-muted">
          <PortalIcon name="bell" className="mx-auto mb-3 size-8" />
          {emptyText(Boolean(state.nextCursor), filter)}
        </div>}
        <ul className="divide-y divide-border">
          {rows.map(n => {
            const checked = selection.includes(n.id);
            return (
              <li key={n.id} className={`flex items-start px-2 hover:bg-hover ${checked ? 'bg-selected' : ''}`}>
                <label className="mt-2 grid size-11 shrink-0 cursor-pointer place-items-center">
                  <input type="checkbox" className="size-4 accent-primary" aria-label={`Select ${n.title}`} checked={checked}
                    disabled={busy || (!checked && count >= limit)}
                    onChange={() => setSelection(checked ? selection.filter(id => id !== n.id) : [...selection, n.id])} />
                </label>
                <PortalIcon name={notificationIcon(n.type)} className="mr-3 mt-4" />
                <Link href={notificationHref(n, role)} onClick={() => void inbox.markRead(n.id)}
                  className="min-w-0 flex-1 break-words py-4 pr-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <span className={n.readAt ? 'font-medium' : 'font-semibold'}>
                      {!n.readAt && <span className="mr-2 rounded bg-selected px-2 py-1 text-caption text-primary-text">Unread</span>}
                      {n.title}
                    </span>
                    <time className="tabular text-caption text-foreground-muted" dateTime={n.createdAt}>{date.format(new Date(n.createdAt))}</time>
                  </div>
                  <p className="mt-1 max-w-prose text-foreground-muted">{n.body}</p>
                </Link>
              </li>
            );
          })}
        </ul>
        {state.nextCursor && <div className="p-4 text-center">
          <Button variant="outline" disabled={busy || state.loadingMore} onClick={() => inbox.loadMore()}>
            {moreLabel(Boolean(state.moreError), Boolean(state.loadingMore))}
          </Button>
        </div>}
      </section>
      <ConfirmDialog open={confirm && count > 0} onOpenChange={open => { if (!busy) { setConfirm(open); setError(''); } }}
        title={`Delete ${count} notification${count === 1 ? '' : 's'}?`} description="This permanently removes the selected notifications from your inbox. Related work stays unchanged."
        destructive confirmLabel="Delete" loading={busy} error={error} onConfirm={() => change('delete')} />
    </div>
  );
}
