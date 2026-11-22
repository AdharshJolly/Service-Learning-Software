"use client";

import { useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { api, type Cycle } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { DateRangePicker, type DateRangeValue } from '@/components/ui/date-picker';
import { Dialog, DialogTrigger, DialogContent, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { formatWeekLabel } from '@/lib/datetime';

/** Opening a weekly reporting window happens about once a week, so it lives behind a button. */
export function OpenPeriodDialog({ cycles, onOpened }: { cycles: Cycle[]; onOpened: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dates, setDates] = useState<DateRangeValue>({ start: null, end: null });
  const openCycles = cycles.filter((c) => c.status !== 'COMPLETED');

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) { setError(null); setDates({ start: null, end: null }); }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    if (!fd.get('startDate') || !fd.get('endDate')) {
      setError('Choose the period start and end dates.');
      return;
    }
    setSaving(true);
    try {
      const { period } = await api.createReportingPeriod({
        cycleId: fd.get('cycleId') as string,
        weekNumber: (fd.get('weekNumber') as string).trim(),
        startDate: new Date(fd.get('startDate') as string).toISOString(),
        endDate: new Date(fd.get('endDate') as string).toISOString(),
      });
      onOpenChange(false);
      onOpened(`${formatWeekLabel(period.weekNumber)} is now open.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not open the reporting period');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline"><CalendarPlus className="h-4 w-4" aria-hidden="true" />Open reporting period</Button>
      </DialogTrigger>
      <DialogContent title="Open reporting period" description="Students can submit weekly progress only while a period is open for their cycle.">
        <form onSubmit={submit} data-testid="reporting-period-form" className="space-y-5">
          <Field label="Cycle">
            <Select name="cycleId" required defaultValue="">
              <option value="" disabled>Select a cycle...</option>
              {openCycles.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.academicYear})</option>)}
            </Select>
          </Field>
          <Field label="Week">
            <Input name="weekNumber" placeholder="e.g. 1" required maxLength={50} />
          </Field>
          <Field label="Period dates">
            <DateRangePicker value={dates} onChange={setDates} startName="startDate" endName="endDate" placeholder="Select start and end dates" />
          </Field>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
            <Button type="submit" loading={saving}>{saving ? 'Opening...' : 'Open Period'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
