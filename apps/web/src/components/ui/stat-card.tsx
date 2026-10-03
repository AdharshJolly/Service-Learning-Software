import * as React from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { LucideIcon } from 'lucide-react';

interface StatCardProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  value: string | React.ReactNode;
  icon?: LucideIcon;
  description?: string;
}

export function StatCard({ title, value, icon: Icon, description, className, ...props }: StatCardProps) {
  return (
    <Card className={cn("overflow-hidden border-border/60 shadow-sm", className)} {...props}>
      <CardContent className="p-6">
        <div className="flex items-center justify-between space-x-4">
          <div className="space-y-1 text-left">
            <p className="text-sm font-medium text-muted-foreground leading-none">{title}</p>
            <div className="text-2xl font-bold tracking-tight text-foreground">{value}</div>
            {description && (
              <p className="text-xs text-muted-foreground mt-1">{description}</p>
            )}
          </div>
          {Icon && (
            <div className="p-3 bg-secondary/50 rounded-lg shrink-0">
              <Icon className="w-5 h-5 text-secondary-foreground/70" />
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
