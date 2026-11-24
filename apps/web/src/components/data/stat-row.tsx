import * as React from 'react';
import { cn } from '@/lib/utils';

export interface StatItem { label: string; value: React.ReactNode; hint?: string; testId?: string }

/** At most three figures on one bordered strip. Not a wall of KPI cards. */
export function StatRow({ items, label, className }: { items: StatItem[]; label: string; className?: string }) {
  return (
    <dl
      aria-label={label}
      className={cn('grid divide-y divide-border border-y border-border sm:grid-flow-col sm:auto-cols-fr sm:divide-x sm:divide-y-0', className)}
    >
      {items.slice(0, 4).map((s) => (
        <div key={s.label} className="px-0 py-5 sm:px-6 sm:first:pl-0" data-testid={s.testId}>
          <dt className="text-sm text-foreground-muted">{s.label}</dt>
          <dd className="mt-2">
            <span className="tabular block font-mono text-data-lg font-medium text-foreground">{s.value}</span>
            {s.hint ? <span className="mt-1 block text-body-sm text-foreground-muted">{s.hint}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
