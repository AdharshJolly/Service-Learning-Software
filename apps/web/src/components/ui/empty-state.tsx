import * as React from 'react';
import { FileX2, type LucideIcon } from 'lucide-react';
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

export function EmptyState({ icon: Icon = FileX2, title, description, action, bordered = true, headingLevel: Heading = 'h3', className, ...props }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center px-4 py-12 text-center',
        bordered && 'rounded-lg border border-dashed border-border-strong/50',
        className
      )}
      {...props}
    >
      <Icon className="mb-3 h-5 w-5 text-foreground-muted" aria-hidden="true" />
      <Heading className="text-h3 text-foreground">{title}</Heading>
      <p className="mx-auto mt-1 max-w-md text-sm text-foreground-muted">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
