import * as React from 'react';
import { cn } from '@/lib/utils';
import { LucideIcon, FileX2 } from 'lucide-react';

interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
}

export function EmptyState({ icon: Icon = FileX2, title, description, action, className, ...props }: EmptyStateProps) {
  return (
    <div 
      className={cn(
        "flex flex-col items-center justify-center p-12 text-center rounded-xl border border-dashed border-border bg-secondary/20",
        className
      )}
      {...props}
    >
      <div className="w-16 h-16 rounded-2xl bg-secondary/50 flex items-center justify-center mb-6 text-muted-foreground">
        <Icon className="w-8 h-8" />
      </div>
      <h3 className="text-xl font-semibold text-foreground tracking-tight mb-2">{title}</h3>
      <p className="text-muted-foreground max-w-md mx-auto mb-6 leading-relaxed">
        {description}
      </p>
      {action && (
        <div>{action}</div>
      )}
    </div>
  );
}
