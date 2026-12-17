import { ChevronRight } from 'lucide-react';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatWeekLabel } from '@/lib/datetime';
import { cn } from '@/lib/utils';

interface WeekLink {
  weekNumber: number;
  status: string;
}

export function WeekNavigation({ weeks, activeWeek, className }: Readonly<{
  weeks: WeekLink[];
  activeWeek?: number;
  className?: string;
}>) {
  return (
    <nav aria-label="Jump to a reporting week" className={cn('rounded-2xl border border-border bg-surface p-3 sm:p-4', className)}>
      <p className="px-1 pb-2 text-sm font-semibold">Jump to a week</p>
      <ul className="grid max-h-52 grid-cols-2 gap-1 overflow-auto p-1 xl:grid-cols-1">
        {weeks.map(({ weekNumber, status }) => (
          <li key={weekNumber}>
            <a
              href={`#week-${weekNumber}`}
              aria-current={activeWeek === weekNumber ? 'location' : undefined}
              className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg px-2 py-2 text-sm font-semibold text-primary-text hover:bg-hover aria-[current=location]:bg-selected"
            >
              {formatWeekLabel(weekNumber)}{' '}
              <span className="flex min-w-0 items-center gap-1.5">
                <StatusBadge status={status} showIcon={false} className="h-auto min-h-6 max-w-full whitespace-normal" />
                <ChevronRight className="hidden size-3.5 shrink-0 text-foreground-muted sm:block" aria-hidden="true" />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
