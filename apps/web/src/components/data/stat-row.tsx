import * as React from 'react';
import { cn } from '@/lib/utils';

export interface StatItem { label: string; value: React.ReactNode; hint?: string; testId?: string }

/** At most three figures on one bordered strip. Not a wall of KPI cards. */
export function StatRow({ items, label, className }: { items: StatItem[]; label: string; className?: string }) {
  return (
    <dl
      aria-label={label}
      className={cn('grid divide-y divide-border overflow-hidden rounded-md border border-border bg-surface sm:grid-flow-col sm:auto-cols-fr sm:divide-x sm:divide-y-0', className)}
    >
      {items.slice(0, 4).map((s) => (
        <div key={s.label} className="p-4" data-testid={s.testId}>
          <dt className="text-sm text-foreground-muted">{s.label}</dt>
          <dd className="mt-1">
            <span className="tabular block text-data-lg text-foreground">{s.value}</span>
            {s.hint ? <span className="mt-0.5 block text-caption text-foreground-muted">{s.hint}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
