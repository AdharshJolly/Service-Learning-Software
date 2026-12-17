"use client";

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { DateTimePicker } from '@/components/ui/date-picker';
import type { CreateFieldVisitInput } from '@service-learning/validation';
import type { FieldVisit } from '@/lib/api';

/** `datetime-local` value (local time, no zone) for a Date. */
export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Create/edit form for a visit. Errors from the API are shown inline (no alert()). */
export function VisitForm({ initial, submitLabel, onSubmit, onCancel }: Readonly<{
  initial?: FieldVisit;
  submitLabel: string;
  onSubmit: (body: CreateFieldVisitInput) => Promise<void>;
  onCancel?: () => void;
}>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [visitedAt, setVisitedAt] = useState<string | null>(() => initial?.visitedAt ?? new Date().toISOString());

  async function handle(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    if (!visitedAt) { setError('Choose the date and time of the visit.'); return; }
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        title: String(fd.get('title') ?? ''),
        purpose: String(fd.get('purpose') ?? ''),
        outcome: String(fd.get('outcome') ?? ''),
        visitedAt,
      });
      if (!initial) { form.reset(); setVisitedAt(new Date().toISOString()); }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the visit');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handle} className="space-y-4" aria-label={initial ? 'Edit field visit' : 'Record field visit'}>
      <div className="grid min-w-0 gap-4 md:grid-cols-2 md:items-end">
        <Field label="Title">
          <Input className="h-11" name="title" required maxLength={255} defaultValue={initial?.title} disabled={busy} placeholder="e.g. Baseline survey" />
        </Field>
        <Field className="min-w-0" label="Date and time of visit">
          <DateTimePicker value={visitedAt} onChange={setVisitedAt} maxInstant="now" disabled={busy} required />
        </Field>
      </div>
      <Field label="Purpose">
        <Textarea name="purpose" required rows={3} maxLength={2000} defaultValue={initial?.purpose} disabled={busy} placeholder="Why did the team visit?" />
      </Field>
      <Field label="Notes / outcome" optional>
        <Textarea name="outcome" rows={3} maxLength={5000} defaultValue={initial?.outcome ?? ''} disabled={busy} placeholder="What happened, what was agreed?" />
      </Field>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      <div className="flex gap-2">
        <Button type="submit" loading={busy}>{busy ? 'Saving...' : submitLabel}</Button>
        {onCancel && <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>}
      </div>
    </form>
  );
}
