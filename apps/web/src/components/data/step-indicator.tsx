import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface Step { label: string; state: 'complete' | 'current' | 'upcoming' }

/** Project status stepper. State is carried by text and aria-current, never by colour alone. */
export function StepIndicator({ steps, label, className }: Readonly<{ steps: Step[]; label: string; className?: string }>) {
  return (
    <ol aria-label={label} className={cn('flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-2', className)}>
      {steps.map((s, i) => (
        <li key={s.label} aria-current={s.state === 'current' ? 'step' : undefined} className="flex items-center gap-2 sm:flex-1">
          <span
            aria-hidden="true"
            className={cn(
              'tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-caption font-medium',
              s.state === 'complete' && 'border-success-border bg-success-subtle text-success-text',
              s.state === 'current' && 'border-primary bg-primary text-primary-foreground',
              s.state === 'upcoming' && 'border-border-strong text-foreground-muted'
            )}
          >
            {s.state === 'complete' ? <Check className="h-3.5 w-3.5" /> : i + 1}
          </span>
          <span className={cn('text-sm', s.state === 'current' ? 'font-medium text-foreground' : 'text-foreground-muted')}>
            {s.label}
            <span className="sr-only">{` (${{ complete: 'complete', current: 'current', upcoming: 'upcoming' }[s.state] ?? 'upcoming'})`}</span>
          </span>
          {i < steps.length - 1 ? <span aria-hidden="true" className="hidden h-px flex-1 bg-border sm:block" /> : null}
        </li>
      ))}
    </ol>
  );
}
