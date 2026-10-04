"use client";

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import type { CreateFieldVisitInput } from '@service-learning/validation';
import type { FieldVisit } from '@/lib/api';

/** `datetime-local` value (local time, no zone) for a Date. */
export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Create/edit form for a visit. Errors from the API are shown inline (no alert()). */
export function VisitForm({ initial, submitLabel, onSubmit, onCancel }: {
  initial?: FieldVisit;
  submitLabel: string;
  onSubmit: (body: CreateFieldVisitInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handle(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        title: String(fd.get('title') ?? ''),
        purpose: String(fd.get('purpose') ?? ''),
        outcome: String(fd.get('outcome') ?? ''),
        visitedAt: new Date(String(fd.get('visitedAt'))).toISOString(),
      });
      if (!initial) form.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the visit');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handle} className="space-y-4" aria-label={initial ? 'Edit field visit' : 'Record field visit'}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="visit-title">Title</Label>
          <Input id="visit-title" name="title" required maxLength={255} defaultValue={initial?.title} disabled={busy} placeholder="e.g. Baseline survey" className="bg-background" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="visit-date">Date and time of visit</Label>
          <Input id="visit-date" name="visitedAt" type="datetime-local" required max={toLocalInput(new Date())}
            defaultValue={toLocalInput(initial ? new Date(initial.visitedAt) : new Date())} disabled={busy} className="bg-background" />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="visit-purpose">Purpose</Label>
        <Textarea id="visit-purpose" name="purpose" required rows={3} maxLength={2000} defaultValue={initial?.purpose} disabled={busy} placeholder="Why did the team visit?" className="bg-background resize-none" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="visit-outcome">Notes / outcome (optional)</Label>
        <Textarea id="visit-outcome" name="outcome" rows={3} maxLength={5000} defaultValue={initial?.outcome ?? ''} disabled={busy} placeholder="What happened, what was agreed?" className="bg-background resize-none" />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{busy ? 'Saving...' : submitLabel}</Button>
        {onCancel && <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>}
      </div>
    </form>
  );
}
