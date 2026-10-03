import * as React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'secondary' | 'destructive' | 'outline' | 'success' | 'warning' | 'info';
}

function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  return (
    <div
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
        {
          'border-transparent bg-primary text-primary-foreground': variant === 'default',
          'border-transparent bg-secondary text-secondary-foreground': variant === 'secondary',
          'border-destructive/20 bg-destructive/10 text-destructive': variant === 'destructive',
          'border-success/20 bg-success/10 text-success': variant === 'success',
          'border-warning/30 bg-warning/20 text-warning-foreground': variant === 'warning',
          'border-info/20 bg-info/10 text-info': variant === 'info',
          'text-foreground border-border': variant === 'outline',
        },
        className
      )}
      {...props}
    />
  );
}

export { Badge };
