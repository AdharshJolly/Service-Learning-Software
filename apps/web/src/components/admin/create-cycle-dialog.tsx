"use client";

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { DateRangePicker, type DateRangeValue } from '@/components/ui/date-picker';
import { Dialog, DialogTrigger, DialogContent, DialogFooter, DialogClose } from '@/components/ui/dialog';

/** Cycles are created a few times a year, so the form lives behind a button instead of taking dashboard space. */
export function CreateCycleDialog({ onCreated }: { onCreated: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dates, setDates] = useState<DateRangeValue>({ start: null, end: null });

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) { setError(null); setDates({ start: null, end: null }); }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    if (!fd.get('startDate') || !fd.get('endDate')) {
      setError('Choose the cycle start and end dates.');
      return;
    }
    setSaving(true);
    try {
      await api.createCycle({
        name: fd.get('name') as string,
        academicYear: fd.get('academicYear') as string,
        department: fd.get('department') as string,
        startDate: new Date(fd.get('startDate') as string).toISOString(),
        endDate: new Date(fd.get('endDate') as string).toISOString(),
      });
      onOpenChange(false);
      await onCreated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create the cycle');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline"><Plus className="h-4 w-4" aria-hidden="true" />New cycle</Button>
      </DialogTrigger>
      <DialogContent title="New cycle" description="A cycle groups teams and reporting periods for one academic term.">
        <form onSubmit={submit} data-testid="cycle-form" className="space-y-5">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Field label="Cycle Name"><Input name="name" placeholder="e.g. Fall 2026" required /></Field>
            <Field label="Academic Year"><Input name="academicYear" placeholder="e.g. 2026-2027" required /></Field>
          </div>
          <Field label="Department">
            <Input name="department" placeholder="Department of Computer Science" required />
          </Field>
          <Field label="Cycle dates">
            <DateRangePicker value={dates} onChange={setDates} startName="startDate" endName="endDate" placeholder="Select start and end dates" />
          </Field>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
            <Button type="submit" loading={saving}>{saving ? 'Creating...' : 'Create Cycle'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
