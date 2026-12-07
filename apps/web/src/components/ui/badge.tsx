import * as React from 'react';
import { cn } from '@/lib/utils';

export type BadgeVariant =
  | 'neutral'
  | 'info'
  | 'brand'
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
  neutral: 'border-transparent bg-surface-sunken text-foreground',
  info: 'border-transparent bg-info-subtle text-info-text',
  brand: 'border-transparent bg-selected text-primary-text',
  success: 'border-transparent bg-success-subtle text-success-text',
  warning: 'border-transparent bg-warning-subtle text-warning-text',
  danger: 'border-transparent bg-danger-subtle text-danger-text',
  outline: 'border-border-strong/60 bg-transparent text-foreground',
};

const alias: Record<'default' | 'secondary' | 'destructive', keyof typeof tones> = {
  default: 'brand',
  secondary: 'neutral',
  destructive: 'danger',
};

/** Non-interactive label. Use StatusBadge for domain statuses. */
function Badge({ className, variant = 'neutral', ...props }: Readonly<BadgeProps>) {
  const tone = variant === 'default' || variant === 'secondary' || variant === 'destructive' ? alias[variant] : variant;
  return (
    <span
      className={cn('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-label-sm', tones[tone], className)}
      {...props}
    />
  );
}

export { Badge };
