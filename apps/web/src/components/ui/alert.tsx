import * as React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

type AlertTone = 'info' | 'success' | 'warning' | 'danger';

const tone: Record<AlertTone, { box: string; icon: string; Icon: LucideIcon }> = {
  info: { box: 'border-info-border bg-info-subtle', icon: 'text-info-icon', Icon: Info },
  success: { box: 'border-success-border bg-success-subtle', icon: 'text-success-icon', Icon: CheckCircle2 },
  warning: { box: 'border-warning-border bg-warning-subtle', icon: 'text-warning-icon', Icon: AlertTriangle },
  danger: { box: 'border-danger-border bg-danger-subtle', icon: 'text-danger-icon', Icon: AlertCircle },
};

export interface InlineAlertProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  tone?: AlertTone;
  title?: string;
  action?: React.ReactNode;
}

/**
 * Persistent in-page message. Danger uses role="alert" (assertive); others use role="status" (polite).
 * Text stays in the foreground colour so contrast does not depend on the tone.
 */
export function InlineAlert({ tone: t = 'info', title, action, className, children, ...props }: Readonly<InlineAlertProps>) {
  const { box, icon, Icon } = tone[t];
  return (
    <div role={t === 'danger' ? 'alert' : 'status'} className={cn('flex items-start gap-3 rounded-lg border p-3 text-sm text-foreground', box, className)} {...props}>
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', icon)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? <div className={cn(title && 'mt-0.5', 'text-foreground')}>{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
