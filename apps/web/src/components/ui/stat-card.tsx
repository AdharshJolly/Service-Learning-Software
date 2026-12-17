import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';

export type StatTone = 'primary' | 'success' | 'warning' | 'info' | 'danger';

/** Pale tint behind the icon; the icon colour comes from the same family so contrast holds. */
const TONE: Record<StatTone, string> = {
  primary: 'bg-primary/10 text-primary-text',
  success: 'bg-success-subtle text-success-icon',
  warning: 'bg-warning-subtle text-warning-icon',
  info: 'bg-info-subtle text-info-icon',
  danger: 'bg-danger-subtle text-danger-icon',
};

interface StatCardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: string;
  value: string | React.ReactNode;
  icon?: LucideIcon;
  tone?: StatTone;
  description?: string;
}

export function StatCard({ title, value, icon: Icon, tone = 'primary', description, className, ...props }: Readonly<StatCardProps>) {
  return (
    <Card className={className} {...props}>
      <CardContent className="p-3 sm:p-5">
        <div className="flex flex-col items-start gap-2 sm:flex-row sm:gap-4">
          {Icon ? (
            <span className={`flex size-8 shrink-0 items-center justify-center rounded-xl sm:size-11 ${TONE[tone]}`}>
              <Icon className="size-5" strokeWidth={1.8} aria-hidden="true" />
            </span>
          ) : null}
          <div className="min-w-0 space-y-1 text-left">
            <p className="text-sm font-medium text-foreground-muted">{title}</p>
            <div className="break-words text-xl font-semibold tabular sm:text-data-lg text-foreground">{value}</div>
            {description ? <p className="text-caption text-foreground-muted">{description}</p> : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
