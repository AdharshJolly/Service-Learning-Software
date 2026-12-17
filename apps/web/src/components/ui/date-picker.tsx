'use client';

import * as React from 'react';
import { PortalIcon } from '@/components/ui/portal-icon';
import { ChevronLeft, Minus, Plus } from 'lucide-react';
import type { DateRange } from 'react-day-picker';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useFieldControl } from '@/components/ui/field';
import { controlBase, controlBorder } from '@/components/ui/input';
import {
  calendarDateToKey, dateKeyToIso, formatDateKey, formatDateOnly, formatVisitTime,
  isoToLocalParts, keyToCalendarDate, localPartsToIso, parseDateKey, type DateKey,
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
      className={cn(controlBase, controlBorder(invalid), 'flex h-9 w-full items-center justify-between gap-2 text-left max-sm:h-11', className)}
      {...rest}
    >
      <span className={cn('tabular truncate', !display && 'text-foreground-muted')}>{display || placeholder}</span>
      <PortalIcon name="calendar" />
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
  const endText = e ? formatDateOnly(value.end) : '...';
  const display = s ? `${formatDateOnly(value.start)} to ${endText}` : '';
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

/* ---------- DateTimePicker: choose a local day, then a time ---------- */

export interface DateTimePickerProps extends CommonProps {
  /** ISO UTC instant. */
  value: string | null;
  onChange: (iso: string | null) => void;
  /** Emits a hidden ISO UTC input. */
  name?: string;
  required?: boolean;
  /** Latest allowed instant (ISO UTC or 'now' for a moving limit). */
  maxInstant?: string;
}

function ClockFace({ hour, minute, setHour, setMinute }: Readonly<{
  hour: number;
  minute: number;
  setHour: (value: number) => void;
  setMinute: (value: number) => void;
}>) {
  const [minutes, setMinutes] = React.useState(false);
  const first = React.useRef<HTMLButtonElement>(null);
  const start = React.useRef<{ x: number; y: number; mark: number } | null>(null);
  React.useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  const pm = hour >= 12;
  const unit = minutes ? 'minute' : 'hour';
  const current = minutes ? minute : hour % 12;
  const divisions = minutes ? 60 : 12;
  const angle = current * 360 / divisions;
  const pad = (n: number) => String(n).padStart(2, '0');

  function choose(n: number, advance = false) {
    const next = (n + divisions) % divisions;
    if (minutes) setMinute(next);
    else {
      setHour(next + (pm ? 12 : 0));
      if (advance) setMinutes(true);
    }
  }

  function point(e: React.PointerEvent<HTMLDivElement>) {
    const origin = start.current;
    if (origin && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 6) return origin.mark;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    if (Math.hypot(x, y) < rect.width * 0.12) return;
    return Math.round(Math.atan2(x, -y) * divisions / (2 * Math.PI));
  }

  const segment = 'h-12 min-w-14 rounded-lg px-2 text-2xl font-semibold tabular hover:bg-hover aria-pressed:bg-primary aria-pressed:text-primary-foreground';
  return (
    <div className="mt-4 [@media(max-height:680px)]:mt-2">
      <div className="flex items-center justify-center gap-1">
        <button type="button" ref={first} className={segment} aria-pressed={!minutes}
          aria-label={`Choose hour, ${hour % 12 || 12}`} onClick={() => setMinutes(false)}>{pad(hour % 12 || 12)}</button>
        <span aria-hidden="true" className="text-xl font-semibold">:</span>
        <button type="button" className={segment} aria-pressed={minutes}
          aria-label={`Choose minute, ${minute}`} onClick={() => setMinutes(true)}>{pad(minute)}</button>
        <div className="ml-2 flex rounded-lg border border-border">
          {['AM', 'PM'].map(period => (
            <button key={period} type="button" aria-pressed={pm === (period === 'PM')}
              className="size-11 rounded-md text-sm font-semibold text-foreground-muted hover:bg-hover aria-pressed:bg-selected aria-pressed:text-primary-text"
              onClick={() => setHour(hour % 12 + (period === 'PM' ? 12 : 0))}>{period}</button>
          ))}
        </div>
      </div>
      <div role="group" aria-label={`Select ${unit}`}
        className="relative mx-auto mt-4 aspect-square w-full max-w-[260px] [@media(max-height:680px)]:mt-2 [@media(max-height:680px)]:max-w-[232px] touch-none select-none rounded-full border border-border bg-background"
        onPointerDown={e => {
          if (e.button !== 0 || !e.currentTarget.setPointerCapture || !e.isPrimary) return;
          const target = (e.target as HTMLElement).closest('button');
          start.current = target ? { x: e.clientX, y: e.clientY, mark: Number(target.dataset.mark) } : null;
          const n = point(e);
          if (n === undefined) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          choose(n);
        }}
        onPointerMove={e => {
          if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return;
          const n = point(e);
          if (n !== undefined) choose(n);
        }}
        onPointerUp={e => {
          if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return;
          const n = point(e);
          if (n !== undefined) choose(n, true);
        }}>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          {minutes && Array.from({ length: 60 }, (_, i) => (
            <span key={i} className="absolute left-1/2 top-0 h-1/2 w-px origin-bottom"
              style={{ transform: `rotate(${i * 6}deg)` }}>
              <span className={cn('block w-px bg-foreground-muted/50', i % 5 ? 'h-1' : 'h-2')} />
            </span>
          ))}
          <div className="absolute bottom-1/2 left-1/2 h-[39%] w-0.5 origin-bottom bg-primary"
            style={{ transform: `translateX(-50%) rotate(${angle}deg)` }}>
            <span className="absolute left-1/2 top-0 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" />
          </div>
          <span className="absolute left-1/2 top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" />
        </div>
        {Array.from({ length: 12 }, (_, i) => {
          const n = minutes ? i * 5 : i;
          const label = minutes ? pad(n) : String(i || 12);
          return (
            <button key={i} data-mark={n} type="button" aria-label={`${unit} ${label}`} aria-pressed={current === n}
              className="absolute size-11 -translate-x-1/2 -translate-y-1/2 rounded-full font-semibold tabular hover:bg-hover aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              style={{ left: `${50 + 39 * Math.sin(i * Math.PI / 6)}%`, top: `${50 - 39 * Math.cos(i * Math.PI / 6)}%` }}
              onClick={() => choose(n, true)}>{label}</button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between">
        <Button variant="outline" size="icon" aria-label={`Decrease ${unit}`} onClick={() => choose(current - 1)}><Minus size={16} /></Button>
        <span role="status" className="text-sm text-foreground-muted">Select {unit} {'\u00b7'} {hour % 12 || 12}:{pad(minute)} {pm ? 'PM' : 'AM'}</span>
        <Button variant="outline" size="icon" aria-label={`Increase ${unit}`} onClick={() => choose(current + 1)}><Plus size={16} /></Button>
      </div>
    </div>
  );
}

export function DateTimePicker({ value, onChange, name, required, id, disabled, placeholder = 'Select date and time', min, max, maxInstant, className, ...rest }: Readonly<DateTimePickerProps>) {
  const field = useFieldControl();
  const [step, setStep] = React.useState<'date' | 'time' | null>(null);
  const [day, setDay] = React.useState<DateKey | null>(null);
  const [hour, setHour] = React.useState(0);
  const [minute, setMinute] = React.useState(0);


  function toggle(open: boolean) {
    if (!open) return setStep(null);
    const initial = isoToLocalParts(value) ?? isoToLocalParts(new Date().toISOString())!;
    setDay(initial.key);
    setHour(initial.hour);
    setMinute(initial.minute);
    setStep('date');
  }

  const limit = maxInstant === 'now' ? new Date().toISOString() : maxInstant;
  const latest = isoToLocalParts(limit);
  const lastDay = latest ? formatDateKey(latest.key) : undefined;
  const upper = lastDay && (!max || lastDay < max) ? lastDay : max;
  const candidate = day && localPartsToIso(day, hour, minute);
  const tooLate = candidate && limit && Date.parse(candidate) > Date.parse(limit);
  const skipped = candidate && new Date(candidate).getHours() !== hour;

  return (
    <div className={className}>
      <Dialog open={step !== null} onOpenChange={toggle}>
        <DialogTrigger asChild>
          <PickerTrigger
            id={id ?? field.id}
            disabled={disabled}
            invalid={field['aria-invalid']}
            describedBy={field['aria-describedby']}
            label={rest['aria-label']}
            display={formatVisitTime(value)}
            placeholder={placeholder}
            expanded={step !== null}
            className="h-11 flex-row-reverse justify-end gap-3 font-medium hover:border-primary"
          />
        </DialogTrigger>
        <DialogContent size="sm" className="max-h-[98dvh] [@media(max-height:680px)]:[&>div]:py-2" title={step === 'time' ? 'Choose a time' : 'Choose a date'}>
          {step === 'date' && (
            <div className="[&_table]:table-fixed [&_td_button]:min-w-0 [&_td_button]:max-w-full">
              <Calendar
                mode="single"
                classNames={{ month_caption: 'flex h-11 items-center justify-start pl-2 sm:justify-center sm:pl-0' }}
                required
                autoFocus
                selected={day ? keyToCalendarDate(day) : undefined}
                defaultMonth={day ? keyToCalendarDate(day) : undefined}
                disabled={bounds(min, upper)}
                onSelect={date => {
                  setDay(calendarDateToKey(date));
                  setStep('time');
                }}
              />
              <p className="mt-3 border-t border-border pt-3 text-center text-caption text-foreground-muted">
                Select a date to choose the time.
              </p>
            </div>
          )}
          {step === 'time' && day && (
            <>
              <button type="button" onClick={() => setStep('date')}
                className="flex min-h-11 w-full items-center gap-2 rounded-lg bg-selected px-3 font-medium text-primary-text hover:underline">
                <ChevronLeft size={16} aria-hidden="true" />
                {formatDateOnly(formatDateKey(day))}
                <span className="ml-auto text-caption">Change date</span>
              </button>
              <ClockFace hour={hour} minute={minute} setHour={setHour} setMinute={setMinute} />
              {skipped || tooLate ? (
                <p role="alert" className="mt-3 text-sm text-danger-text">
                  {skipped ? 'This local time does not exist. Choose another time.' : 'Choose a time that is not in the future.'}
                </p>
              ) : null}
              <ApplyBar canApply={Boolean(candidate) && !skipped && !tooLate} onCancel={() => setStep(null)}
                onApply={() => {
                  if (!candidate || skipped || tooLate) return;
                  onChange(candidate);
                  setStep(null);
                }} />
            </>
          )}
        </DialogContent>
      </Dialog>
      {name ? <input type="hidden" name={name} value={value ?? ''} required={required} /> : null}
    </div>
  );
}
