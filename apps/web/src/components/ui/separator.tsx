import * as React from 'react';
import { cn } from '@/lib/utils';

export interface SeparatorProps extends React.HTMLAttributes<HTMLDivElement> {
  orientation?: 'horizontal' | 'vertical';
  /** Only expose to assistive tech when the divider carries meaning. */
  meaningful?: boolean;
}

export function Separator({ orientation = 'horizontal', meaningful = false, className, ...props }: Readonly<SeparatorProps>) {
  return (
    <div
      role={meaningful ? 'separator' : undefined}
      aria-orientation={meaningful ? orientation : undefined}
      aria-hidden={meaningful ? undefined : true}
      className={cn('shrink-0 bg-border', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', className)}
      {...props}
    />
  );
}
