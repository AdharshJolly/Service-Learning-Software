import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface EmptyStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  icon?: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
  /** Page-level empties get a dashed container; list empties can be plain. */
  bordered?: boolean;
  headingLevel?: 'h2' | 'h3' | 'h4';
}

export function EmptyState({ icon: Icon, title, description, action, bordered = true, headingLevel: Heading = 'h3', className, ...props }: Readonly<EmptyStateProps>) {
  return (
    <div
      className={cn(
        'flex flex-col items-start justify-center px-6 py-10',
        bordered && 'rounded-md border border-border bg-surface',
        className
      )}
      {...props}
    >
      {Icon ? <Icon className="mb-3 h-5 w-5 text-foreground-muted" aria-hidden="true" /> : null}
      <Heading className="text-h3 text-foreground">{title}</Heading>
      <p className="mt-1 max-w-prose text-sm text-foreground-muted">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
