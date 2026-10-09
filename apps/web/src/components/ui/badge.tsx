import * as React from 'react';
import { cn } from '@/lib/utils';

export type BadgeVariant =
  | 'neutral'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger'
  | 'outline'
  // legacy aliases kept for existing call sites
  | 'default'
  | 'secondary'
  | 'destructive';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const tones = {
  neutral: 'border-border-strong/60 bg-surface-sunken text-foreground',
  info: 'border-info-border/60 bg-info-subtle text-info-text',
  success: 'border-success-border/60 bg-success-subtle text-success-text',
  warning: 'border-warning-border/60 bg-warning-subtle text-warning-text',
  danger: 'border-danger-border/60 bg-danger-subtle text-danger-text',
  outline: 'border-border-strong/60 bg-transparent text-foreground',
};

const alias: Record<'default' | 'secondary' | 'destructive', keyof typeof tones> = {
  default: 'info',
  secondary: 'neutral',
  destructive: 'danger',
};

/** Non-interactive label. Use StatusBadge for domain statuses. */
function Badge({ className, variant = 'neutral', ...props }: BadgeProps) {
  const tone = variant === 'default' || variant === 'secondary' || variant === 'destructive' ? alias[variant] : variant;
  return (
    <span
      className={cn('inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 text-label-sm', tones[tone], className)}
      {...props}
    />
  );
}

export { Badge };
