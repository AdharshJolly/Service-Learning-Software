'use client';

import * as React from 'react';
import { CalendarDays } from 'lucide-react';
import type { DateRange } from 'react-day-picker';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useFieldControl } from '@/components/ui/field';
import { controlBase, controlBorder } from '@/components/ui/input';
import {
  calendarDateToKey, clampInt, dateKeyToIso, formatDateKey, formatDateOnly, formatDateTimeLocal,
  isoToLocalParts, keyToCalendarDate, localPartsToIso, parseDateKey, timeZoneLabel, type DateKey,
} from '@/lib/datetime';

/* ---------- shared surface: 336px popover on desktop, bottom sheet below 640px ---------- */

function useIsMobile() {
  const [mobile, setMobile] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return mobile;
}

interface TriggerProps {
  id?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  label?: string;
  display: string;
  placeholder: string;
  expanded: boolean;
}

const PickerTrigger = React.forwardRef<HTMLButtonElement, TriggerProps & React.ButtonHTMLAttributes<HTMLButtonElement>>(
  ({ id, disabled, invalid, describedBy, label, display, placeholder, expanded, className, ...rest }, ref) => (
    <button
      ref={ref}
      id={id}
      type="button"
      disabled={disabled}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-describedby={describedBy}
      className={cn(controlBase, controlBorder(invalid), 'flex w-full items-center justify-between gap-2 text-left max-sm:h-11', className)}
      {...rest}
    >
      <span className={cn('tabular truncate', !display && 'text-foreground-muted')}>{display || placeholder}</span>
      <CalendarDays className="h-4 w-4 shrink-0 text-foreground-muted" aria-hidden="true" />
    </button>
  )
);
PickerTrigger.displayName = 'PickerTrigger';

function PickerSurface({
  open, onOpenChange, title, trigger, children,
}: Readonly<{ open: boolean; onOpenChange: (o: boolean) => void; title: string; trigger: React.ReactElement; children: React.ReactNode }>) {
  const mobile = useIsMobile();
  if (mobile) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogTrigger asChild>{trigger}</DialogTrigger>
        <DialogContent title={title} size="sm">{children}</DialogContent>
      </Dialog>
    );
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent aria-label={title} className="w-[min(336px,calc(100vw-1rem))] p-4">{children}</PopoverContent>
    </Popover>
  );
}

function ApplyBar({ onCancel, onApply, canApply }: Readonly<{ onCancel: () => void; onApply: () => void; canApply: boolean }>) {
  return (
    <div className="mt-3 flex justify-end gap-2 border-t border-border pt-3">
      <Button variant="outline" size="sm" onClick={onCancel} className="max-sm:h-11">Cancel</Button>
      <Button size="sm" onClick={onApply} disabled={!canApply} className="max-sm:h-11">Apply</Button>
    </div>
  );
}

function bounds(min?: string, max?: string) {
  const lo = parseDateKey(min);
  const hi = parseDateKey(max);
  return [
    ...(lo ? [{ before: keyToCalendarDate(lo) }] : []),
    ...(hi ? [{ after: keyToCalendarDate(hi) }] : []),
  ];
}

interface CommonProps {
  id?: string;
  disabled?: boolean;
  placeholder?: string;
  'aria-label'?: string;
  /** Date-only bounds, as YYYY-MM-DD or UTC-midnight ISO. */
  min?: string;
  max?: string;
  className?: string;
}

/* ---------- DatePicker: applies immediately ---------- */

export interface DatePickerProps extends CommonProps {
  /** UTC-midnight ISO (or YYYY-MM-DD). */
  value: string | null;
  onChange: (iso: string | null) => void;
  /** Emits a hidden YYYY-MM-DD input so native form posts keep working. */
  name?: string;
  required?: boolean;
}

export function DatePicker({ value, onChange, name, required, id, disabled, placeholder = 'Select date', min, max, className, ...rest }: Readonly<DatePickerProps>) {
  const field = useFieldControl();
  const [open, setOpen] = React.useState(false);
  const key = parseDateKey(value);
  const triggerId = id ?? field.id;

  return (
    <div className={className}>
      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        title="Choose a date"
        trigger={
          <PickerTrigger
            id={triggerId}
            disabled={disabled}
            invalid={field['aria-invalid']}
            describedBy={field['aria-describedby']}
            label={rest['aria-label']}
            display={value ? formatDateOnly(value) : ''}
            placeholder={placeholder}
            expanded={open}
          />
        }
      >
        <Calendar
          mode="single"
          required={false}
          selected={key ? keyToCalendarDate(key) : undefined}
          defaultMonth={key ? keyToCalendarDate(key) : undefined}
          disabled={bounds(min, max)}
          onSelect={(d) => {
            if (!d) return;
            onChange(dateKeyToIso(calendarDateToKey(d)));
            setOpen(false);
          }}
        />
      </PickerSurface>
      {name ? <input type="hidden" name={name} value={key ? formatDateKey(key) : ''} required={required} /> : null}
    </div>
  );
}

/* ---------- DateRangePicker: Cancel + Apply ---------- */

export interface DateRangeValue { start: string | null; end: string | null }

export interface DateRangePickerProps extends CommonProps {
  value: DateRangeValue;
  onChange: (value: DateRangeValue) => void;
  startName?: string;
  endName?: string;
}

export function DateRangePicker({ value, onChange, startName, endName, id, disabled, placeholder = 'Select date range', min, max, className, ...rest }: Readonly<DateRangePickerProps>) {
  const field = useFieldControl();
  const [open, setOpen] = React.useState(false);
  const toRange = React.useCallback((v: DateRangeValue): DateRange | undefined => {
    const s = parseDateKey(v.start);
    const e = parseDateKey(v.end);
    return s ? { from: keyToCalendarDate(s), to: e ? keyToCalendarDate(e) : undefined } : undefined;
  }, []);
  const [draft, setDraft] = React.useState<DateRange | undefined>(() => toRange(value));

  React.useEffect(() => { if (open) setDraft(toRange(value)); }, [open, value, toRange]);

  const s = parseDateKey(value.start);
  const e = parseDateKey(value.end);
  const display = s && e ? `${formatDateOnly(value.start)} to ${formatDateOnly(value.end)}` : s ? `${formatDateOnly(value.start)} to ...` : '';
  const complete = Boolean(draft?.from && draft?.to);

  return (
    <div className={className}>
      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        title="Choose a date range"
        trigger={
          <PickerTrigger
            id={id ?? field.id}
            disabled={disabled}
            invalid={field['aria-invalid']}
            describedBy={field['aria-describedby']}
            label={rest['aria-label']}
            display={display}
            placeholder={placeholder}
            expanded={open}
          />
        }
      >
        <Calendar
          mode="range"
          selected={draft}
          defaultMonth={draft?.from}
          disabled={bounds(min, max)}
          onSelect={setDraft}
        />
        <ApplyBar
          canApply={complete}
          onCancel={() => setOpen(false)}
          onApply={() => {
            if (!draft?.from || !draft.to) return;
            onChange({
              start: dateKeyToIso(calendarDateToKey(draft.from)),
              end: dateKeyToIso(calendarDateToKey(draft.to)),
            });
            setOpen(false);
          }}
        />
      </PickerSurface>
      {startName ? <input type="hidden" name={startName} value={s ? formatDateKey(s) : ''} /> : null}
      {endName ? <input type="hidden" name={endName} value={e ? formatDateKey(e) : ''} /> : null}
    </div>
  );
}

/* ---------- DateTimePicker: date above time on mobile, 24-hour fields, explicit zone ---------- */

export interface DateTimePickerProps extends CommonProps {
  /** ISO UTC instant. */
  value: string | null;
  onChange: (iso: string | null) => void;
  /** Emits a hidden ISO UTC input. */
  name?: string;
  required?: boolean;
  /** Latest allowed instant (ISO UTC). */
  maxInstant?: string;
}

const timeField = cn(controlBase, controlBorder(false), 'tabular w-16 text-center max-sm:h-11');

export function DateTimePicker({ value, onChange, name, required, id, disabled, placeholder = 'Select date and time', max, maxInstant, className, ...rest }: Readonly<DateTimePickerProps>) {
  const field = useFieldControl();
  const [open, setOpen] = React.useState(false);
  const [day, setDay] = React.useState<DateKey | null>(null);
  const [hour, setHour] = React.useState('');
  const [minute, setMinute] = React.useState('');
  const zone = React.useMemo(() => timeZoneLabel(), []);
  const hourId = React.useId();
  const minuteId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    const p = isoToLocalParts(value);
    setDay(p?.key ?? null);
    setHour(p ? String(p.hour).padStart(2, '0') : '');
    setMinute(p ? String(p.minute).padStart(2, '0') : '');
  }, [open, value]);

  const h = clampInt(hour, 0, 23);
  const m = clampInt(minute, 0, 59);
  const candidate = day && h !== null && m !== null ? localPartsToIso(day, h, m) : null;
  const tooLate = Boolean(candidate && maxInstant && new Date(candidate).getTime() > new Date(maxInstant).getTime());
  const timeInvalid = (hour !== '' && h === null) || (minute !== '' && m === null);

  return (
    <div className={className}>
      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        title="Choose date and time"
        trigger={
          <PickerTrigger
            id={id ?? field.id}
            disabled={disabled}
            invalid={field['aria-invalid']}
            describedBy={field['aria-describedby']}
            label={rest['aria-label']}
            display={value ? formatDateTimeLocal(value) : ''}
            placeholder={placeholder}
            expanded={open}
          />
        }
      >
        <Calendar
          mode="single"
          required={false}
          selected={day ? keyToCalendarDate(day) : undefined}
          defaultMonth={day ? keyToCalendarDate(day) : undefined}
          disabled={bounds(undefined, max)}
          onSelect={(d) => d && setDay(calendarDateToKey(d))}
        />
        <fieldset className="mt-3 border-t border-border pt-3">
          <legend className="sr-only">Time (24-hour)</legend>
          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <label htmlFor={hourId} className="text-caption font-medium text-foreground-muted">Hour</label>
              <input id={hourId} inputMode="numeric" maxLength={2} className={timeField} value={hour} aria-invalid={timeInvalid || undefined}
                onChange={(e) => setHour(e.target.value.replace(/\D/g, ''))} onBlur={() => h !== null && setHour(String(h).padStart(2, '0'))} />
            </div>
            <span aria-hidden="true" className="pb-2 text-foreground-muted max-sm:pb-3">:</span>
            <div className="space-y-1">
              <label htmlFor={minuteId} className="text-caption font-medium text-foreground-muted">Minute</label>
              <input id={minuteId} inputMode="numeric" maxLength={2} className={timeField} value={minute} aria-invalid={timeInvalid || undefined}
                onChange={(e) => setMinute(e.target.value.replace(/\D/g, ''))} onBlur={() => m !== null && setMinute(String(m).padStart(2, '0'))} />
            </div>
            <p className="pb-2 text-caption text-foreground-muted max-sm:pb-3">{zone}</p>
          </div>
          {timeInvalid ? <p role="alert" className="mt-2 text-caption text-danger-text">Hour is 00 to 23, minute is 00 to 59.</p> : null}
          {tooLate ? <p role="alert" className="mt-2 text-caption text-danger-text">This time is in the future.</p> : null}
        </fieldset>
        <ApplyBar
          canApply={Boolean(candidate) && !tooLate}
          onCancel={() => setOpen(false)}
          onApply={() => {
            if (!candidate || tooLate) return;
            onChange(candidate);
            setOpen(false);
          }}
        />
      </PickerSurface>
      {name ? <input type="hidden" name={name} value={value ?? ''} required={required} /> : null}
    </div>
  );
}
