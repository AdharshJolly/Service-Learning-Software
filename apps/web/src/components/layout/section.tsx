import * as React from 'react';
import { PortalIcon, type PortalIconName } from '@/components/ui/portal-icon';
import { cn } from '@/lib/utils';

interface SectionProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  title: string;
  icon?: PortalIconName;
  description?: string;
  /** Actions aligned with the title (add, export, filter). */
  actions?: React.ReactNode;
}

/** Stacked section: heading row (title, description, actions) above full-width content. */
export function Section({ icon, title, description, actions, className, children, ...props }: Readonly<SectionProps>) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={cn('space-y-4', className)} {...props}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 id={id} className="flex items-center gap-2 text-h3 text-foreground">
            {icon && <PortalIcon name={icon} />}{title}
          </h2>
          {description ? <p className="mt-1 text-body-sm text-foreground-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
