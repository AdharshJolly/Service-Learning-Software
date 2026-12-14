import type { LucideIcon } from 'lucide-react';
import { StatCard, type StatTone } from '@/components/ui/stat-card';

export interface StatGridItem {
  testId?: string;
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: LucideIcon;
  tone?: StatTone;
}

/** Responsive row of icon KPI cards. Named group so assistive tech announces the set. */
export function StatGrid({ label, items }: Readonly<{ label: string; items: StatGridItem[] }>) {
  return (
    <ul aria-label={label} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((it) => (
        <li key={it.label} className="min-w-0">
          <StatCard data-testid={it.testId} title={it.label} value={it.value} description={it.hint} icon={it.icon} tone={it.tone} className="h-full" />
        </li>
      ))}
    </ul>
  );
}
