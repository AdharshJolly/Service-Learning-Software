import * as React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'secondary' | 'destructive' | 'outline' | 'success' | 'warning' | 'info';
}

function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  return (
    <div
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors duration-fast ease-standard',
        {
          'border-transparent bg-primary text-primary-foreground': variant === 'default',
          'border-transparent bg-secondary text-secondary-foreground': variant === 'secondary',
          'border-danger-border bg-danger-subtle text-danger-text': variant === 'destructive',
          'border-success-border bg-success-subtle text-success-text': variant === 'success',
          'border-warning-border bg-warning-subtle text-warning-text': variant === 'warning',
          'border-info-border bg-info-subtle text-info-text': variant === 'info',
          'text-foreground border-border': variant === 'outline',
        },
        className
      )}
      {...props}
    />
  );
}

export { Badge };
