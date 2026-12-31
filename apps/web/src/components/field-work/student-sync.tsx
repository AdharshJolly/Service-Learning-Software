'use client';

import { PortalIcon } from '@/components/ui/portal-icon';
import { useEffect, useState } from 'react';
import { QUEUE_CHANGED, syncStudentWork } from '@/lib/offline-student';

function runSync(userId: string) {
  const sync = () => syncStudentWork(userId);
  return navigator.locks ? navigator.locks.request('sl-sync-' + userId, sync) : sync();
}

function syncMessage(count: number, error: string, online: boolean, pending: boolean): string {
  if (count) return error || `Saved on this device. ${count} pending. Uploads resume automatically when connected.`;
  if (!online) return 'Offline. You can still save visits, evidence and weekly reports here.';
  return pending ? 'All pending work synced.' : '';
}

export function StudentSync({ userId }: Readonly<{ userId: string }>) {
  const [message, setMessage] = useState('');
  useEffect(() => {
    let stopped = false;
    let running = false;
    let repeat = false;
    let pending = false;
    let timer: number | undefined;
    async function refresh() {
      if (running) { repeat = true; return; }
      running = true;
      window.clearTimeout(timer);
      try {
        const { count, error } = await runSync(userId);
        if (stopped) return;
        const online = navigator.onLine;
        setMessage(syncMessage(count, error, online, pending));
        if (count && online && !error) timer = window.setTimeout(refresh, 15000);
        else if (!count && online && pending) timer = window.setTimeout(() => setMessage(''), 4000);
        pending = count > 0;
      } catch {
        if (stopped) return;
        setMessage('Cannot check pending uploads. Keep this browser open and check your connection or storage.');
        timer = window.setTimeout(refresh, 15000);
      } finally {
        running = false;
        if (repeat && !stopped) { repeat = false; void refresh(); }
      }
    }
    const storage = (event: StorageEvent) => {
      if (event.key?.startsWith('sl-pending:')) void refresh();
    };
    void refresh();
    window.addEventListener('storage', storage);
    const events = ['online', 'offline', 'focus', QUEUE_CHANGED];
    events.forEach(name => window.addEventListener(name, refresh));
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener('storage', storage);
      events.forEach(name => window.removeEventListener(name, refresh));
    };
  }, [userId]);
  return message ? <output className="mb-4 flex items-center gap-3 rounded-lg bg-selected px-4 py-3 text-sm text-primary-text">
    <PortalIcon name="requests" />{message}
  </output> : null;
}
