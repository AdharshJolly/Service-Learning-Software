'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { InlineAlert } from '@/components/ui/alert';
import { hasOfflineAccess, prepareOfflineStudent } from '@/lib/offline-student';

export function OfflineStudentButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function open() {
    setBusy(true);
    setError('');
    try {
      if (navigator.onLine || !hasOfflineAccess()) await prepareOfflineStudent();
      window.location.assign('/student-offline.html');
    } catch (err) {
      if (err instanceof TypeError && hasOfflineAccess()) {
        window.location.assign('/student-offline.html');
        return;
      }
      setError(err instanceof Error ? err.message : 'Could not prepare offline work.');
      setBusy(false);
    }
  }
  return (
    <div className="min-w-0 space-y-2">
      <Button variant="outline" disabled={busy} onClick={open}>{busy ? 'Preparing offline access…' : 'Open offline workspace'}</Button>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    </div>
  );
}
