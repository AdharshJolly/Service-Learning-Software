"use client";

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, ME_CHANGED_EVENT } from '@/lib/api';
import type { CycleAccess } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { InlineAlert } from '@/components/ui/alert';
import { Dialog, DialogTrigger, DialogContent, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { formatDateTimeLocal } from '@/lib/datetime';

/** "12:04" style countdown; empty once the window has passed. */
export function remainingLabel(expiresAt: string, now: number): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const total = Math.ceil(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function RequestDialog({ onSent }: Readonly<{ onSent: () => void }>) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api.requestEditAccess(reason.trim());
      setOpen(false);
      setReason('');
      onSent();
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : 'Could not send the request.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setError(''); }}>
      <DialogTrigger asChild><Button size="sm" variant="outline">Request edit access</Button></DialogTrigger>
      <DialogContent title="Request edit access" description="An administrator can open a short editing window (15 or 30 minutes) for your past cycle.">
        <form onSubmit={submit} className="space-y-4" data-testid="edit-access-form">
          <Field label="Why do you need to edit?">
            <Textarea name="reason" value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} maxLength={500} required rows={4} />
          </Field>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline" disabled={saving}>Cancel</Button></DialogClose>
            <Button type="submit" loading={saving} disabled={reason.trim().length < 5}>Send request</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Shown to a student whose team is not in the current cycle. The account stays readable; edits need
 * an admin-approved window, shown here with a live countdown until it closes by itself.
 */
export function CycleAccessBanner() {
  const [access, setAccess] = useState<CycleAccess | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setAccess(await api.getCycleAccess());
    } catch {
      setAccess(null);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // A notification arriving (e.g. an admin approving a request) re-checks access right away.
  useEffect(() => {
    const onChange = () => { void load(); };
    window.addEventListener(ME_CHANGED_EVENT, onChange);
    window.addEventListener('focus', onChange); // also recovers from a failed earlier load
    return () => { window.removeEventListener(ME_CHANGED_EVENT, onChange); window.removeEventListener('focus', onChange); };
  }, [load]);

  const expiresAt = access?.editWindow?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    let lastCheck = 0;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      // The browser clock can run ahead of the server: once our timer says the window ended,
      // keep asking (every 5s) until the server agrees, instead of trusting the local clock.
      if (new Date(expiresAt).getTime() <= t && t - lastCheck >= 5000) { lastCheck = t; void load(); }
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAt, load]);

  if (!access || access.isCurrent || !access.teamId) return null;
  const cycle = access.cycleName ?? 'a past cycle';

  if (access.editWindow && expiresAt) {
    const left = remainingLabel(expiresAt, now);
    if (!left) {
      return (
        <InlineAlert tone="warning" title="Checking your edit window" className="mb-4" data-testid="cycle-banner-window">
          Your editing window has reached its end time. Confirming with the server...
        </InlineAlert>
      );
    }
    return (
      <InlineAlert tone="success" title="Editing is open" className="mb-4" data-testid="cycle-banner-window">
        You can edit {cycle} until {formatDateTimeLocal(expiresAt)}{left ? ` (${left} left)` : ''}. It becomes read-only again after that.
      </InlineAlert>
    );
  }

  const cancel = async () => {
    if (!access.pendingRequest) return;
    setError('');
    try {
      await api.cancelEditAccess(access.pendingRequest.id);
      await load();
    } catch (e: unknown) {
      setError(e instanceof ApiError ? e.message : 'Could not cancel the request.');
    }
  };

  return (
    <InlineAlert
      tone="warning"
      title="This cycle is read-only"
      className="mb-4"
      data-testid="cycle-banner-readonly"
      action={access.pendingRequest
        ? <Button size="sm" variant="ghost" onClick={cancel}>Cancel request</Button>
        : <RequestDialog onSent={load} />}
    >
      {cycle} is no longer the current cycle, so you can view your work but not change it.
      {access.pendingRequest ? ' Your request is waiting for an administrator.' : ' Need to fix something? Ask for a short edit window.'}
      {error ? ` ${error}` : ''}
    </InlineAlert>
  );
}
