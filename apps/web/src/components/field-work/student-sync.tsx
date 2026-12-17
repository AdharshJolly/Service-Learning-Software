'use client';

import { PortalIcon } from '@/components/ui/portal-icon';
import { useEffect, useState } from 'react';
import { QUEUE_CHANGED, syncStudentWork } from '@/lib/offline-student';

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
        const sync = () => syncStudentWork(userId);
        const { count, error } = navigator.locks
          ? await navigator.locks.request('sl-sync-' + userId, sync)
          : await sync();
        if (stopped) return;
        if (count) {
          setMessage(error || `Saved on this device. ${count} pending. Uploads resume automatically when connected.`);
          if (navigator.onLine && !error) timer = window.setTimeout(refresh, 15000);
        } else if (!navigator.onLine) {
          setMessage('Offline. You can still save visits, evidence and weekly reports here.');
        } else {
          setMessage(pending ? 'All pending work synced.' : '');
          if (pending) timer = window.setTimeout(() => setMessage(''), 4000);
        }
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
  return message ? <p role="status" className="mb-4 flex items-center gap-3 rounded-lg bg-selected px-4 py-3 text-sm text-primary-text">
    <PortalIcon name="requests" />{message}
  </p> : null;
}
