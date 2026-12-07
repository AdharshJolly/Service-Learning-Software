import * as React from 'react';
import { cn } from '@/lib/utils';

export interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value: number;
  max?: number;
  /** Accessible name; also shown beside the "n of m" text. */
  label: string;
  hideText?: boolean;
}

/** Linear progress. The "n of m" text is visible unless explicitly hidden. */
export function Progress({ value, max = 100, label, hideText, className, ...props }: Readonly<ProgressProps>) {
  const pct = Math.max(0, Math.min(100, max === 0 ? 0 : (value / max) * 100));
  const done = max > 0 && value >= max;
  return (
    <div className={cn('flex flex-col gap-1.5', className)} {...props}>
      {hideText ? null : (
        <div className="flex items-baseline justify-between gap-2 text-xs text-foreground-muted">
          <span>{label}</span>
          <span className="tabular">{value} of {max}</span>
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
        className="h-2 w-full overflow-hidden rounded-full bg-surface-sunken"
      >
        <div
          className={cn('h-full rounded-full transition-[width] duration-normal ease-standard', done ? 'bg-success-solid' : 'bg-primary')}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
