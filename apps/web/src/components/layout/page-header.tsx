import * as React from 'react';
import { cn } from '@/lib/utils';

interface PageHeaderProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: string;
  description?: string;
  children?: React.ReactNode;
}

/** The single h1 of a page, with optional description and primary actions. */
export function PageHeader({ title, description, children, className, ...props }: PageHeaderProps) {
  return (
    <div className={cn('mb-6 flex flex-col justify-between gap-4 border-b border-border pb-4 sm:flex-row sm:items-end', className)} {...props}>
      <div className="min-w-0 space-y-1">
        <h1 className="text-h1 text-foreground">{title}</h1>
        {description && <p className="max-w-prose text-body-sm text-foreground-muted">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

interface SectionHeaderProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: string;
  description?: string;
  children?: React.ReactNode;
}

export function SectionHeader({ title, description, children, className, ...props }: SectionHeaderProps) {
  return (
    <div className={cn('mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center', className)} {...props}>
      <div className="min-w-0 space-y-1">
        <h2 className="text-h2 text-foreground">{title}</h2>
        {description && <p className="text-body-sm text-foreground-muted">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
