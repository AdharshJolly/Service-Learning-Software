import * as React from 'react';
import { cn } from '@/lib/utils';

/** Static placeholder block sized to the final content. */
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden="true" className={cn('rounded-md bg-surface-sunken', className)} {...props} />;
}

/** Wraps skeletons: one busy region and a single announced "Loading…". */
export function SkeletonGroup({ label = 'Loading…', className, children, ...props }: React.HTMLAttributes<HTMLDivElement> & { label?: string }) {
  return (
    <div aria-busy="true" className={className} {...props}>
      <span role="status" className="sr-only">{label}</span>
      {children}
    </div>
  );
}
