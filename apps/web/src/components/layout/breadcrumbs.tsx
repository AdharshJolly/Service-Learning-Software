import * as React from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

export interface Crumb { label: string; href?: string }

/** Contextual navigation for detail pages. The last crumb is the current page. */
export function Breadcrumbs({ items }: Readonly<{ items: Crumb[] }>) {
  return (
    <nav aria-label="Breadcrumb" className="mb-3">
      <ol className="flex flex-wrap items-center gap-1 text-body-sm text-foreground-muted">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${c.label}-${i}`} className="flex items-center gap-1">
              {last || !c.href ? (
                <span aria-current={last ? 'page' : undefined} className={last ? 'text-foreground' : undefined}>{c.label}</span>
              ) : (
                <Link href={c.href} className="inline-flex min-h-11 items-center rounded-sm px-1 hover:text-foreground hover:underline lg:min-h-0 lg:px-0">{c.label}</Link>
              )}
              {last ? null : <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
