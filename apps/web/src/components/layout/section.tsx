import * as React from 'react';
import { cn } from '@/lib/utils';

interface SectionProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  title: string;
  description?: string;
  /** Actions aligned with the title (add, export, filter). */
  actions?: React.ReactNode;
}

/**
 * Section rail: a 180px label column beside fluid content. Below 1024px the label stacks above.
 * Sections are separated by hairlines, not boxed in cards.
 */
export function Section({ title, description, actions, className, children, ...props }: SectionProps) {
  const id = React.useId();
  return (
    <section
      aria-labelledby={id}
      className={cn('grid gap-4 border-t border-border py-6 first:border-t-0 first:pt-0 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-8', className)}
      {...props}
    >
      <div className="min-w-0">
        <h2 id={id} className="text-h3 text-foreground">{title}</h2>
        {description ? <p className="mt-1 text-caption text-foreground-muted">{description}</p> : null}
        {actions ? <div className="mt-3 flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
