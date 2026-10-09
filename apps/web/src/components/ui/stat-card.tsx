import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';

interface StatCardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: string;
  value: string | React.ReactNode;
  icon?: LucideIcon;
  description?: string;
}

export function StatCard({ title, value, icon: Icon, description, className, ...props }: StatCardProps) {
  return (
    <Card className={className} {...props}>
      <CardContent className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1 text-left">
            <p className="text-sm font-medium text-foreground-muted">{title}</p>
            <div className="text-data-lg tabular text-foreground">{value}</div>
            {description ? <p className="text-xs text-foreground-muted">{description}</p> : null}
          </div>
          {Icon ? <Icon className="h-5 w-5 shrink-0 text-foreground-muted" aria-hidden="true" /> : null}
        </div>
      </CardContent>
    </Card>
  );
}
