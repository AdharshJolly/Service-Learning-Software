import * as React from 'react';
import { cn } from '@/lib/utils';

export interface TimelineEntry {
  id: string;
  /** Pre-formatted time text (see lib/datetime). */
  time: string;
  title: React.ReactNode;
  detail?: React.ReactNode;
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
}

const dot: Record<NonNullable<TimelineEntry['tone']>, string> = {
  neutral: 'bg-foreground-muted',
  info: 'bg-info-icon',
  success: 'bg-success-icon',
  warning: 'bg-warning-icon',
  danger: 'bg-danger-icon',
};

/** Vertical activity list: 1px rail, 8px status dot, time, title, detail. */
export function Timeline({ entries, label, className }: Readonly<{ entries: TimelineEntry[]; label: string; className?: string }>) {
  return (
    <ol aria-label={label} className={cn('relative space-y-4 border-l border-border pl-5', className)}>
      {entries.map((e) => (
        <li key={e.id} className="relative">
          <span aria-hidden="true" className={cn('absolute -left-[25px] top-1.5 h-2 w-2 rounded-full', dot[e.tone ?? 'neutral'])} />
          <p className="tabular text-caption text-foreground-muted">{e.time}</p>
          <p className="text-sm font-medium text-foreground">{e.title}</p>
          {e.detail ? <p className="text-body-sm text-foreground-muted">{e.detail}</p> : null}
        </li>
      ))}
    </ol>
  );
}
