import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';

interface StatCardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: string;
  value: string | React.ReactNode;
  icon?: LucideIcon;
  description?: string;
}

export function StatCard({ title, value, icon: Icon, description, className, ...props }: Readonly<StatCardProps>) {
  return (
    <Card className={className} {...props}>
      <CardContent className="p-4 sm:p-5">
        <div className="flex items-start gap-4">
          {Icon ? (
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary-text">
              <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            </span>
          ) : null}
          <div className="min-w-0 space-y-1 text-left">
            <p className="text-sm font-medium text-foreground-muted">{title}</p>
            <div className="text-data-lg tabular text-foreground">{value}</div>
            {description ? <p className="text-caption text-foreground-muted">{description}</p> : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
