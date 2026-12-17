import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { StatCard, type StatTone } from '@/components/ui/stat-card';

export interface StatGridItem {
  href?: string;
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
    <ul aria-label={label} className="grid grid-cols-2 gap-2 sm:gap-4 xl:grid-cols-4">
      {items.map((it) => (
        <li key={it.label} className="relative min-w-0">
          <StatCard data-testid={it.testId} title={it.label} value={it.value} description={it.hint} icon={it.icon} tone={it.tone} className="h-full" />
          {it.href && (
            <Link href={it.href} aria-label={`Open ${it.label.toLowerCase()}`}
              className="absolute inset-0 rounded-xl text-foreground-muted transition-colors hover:bg-primary/5 hover:text-primary-text focus-visible:ring-2 focus-visible:ring-primary">
              <ArrowUpRight size={16} className="absolute right-3 top-3" aria-hidden="true" />
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
