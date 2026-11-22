'use client';

import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useFieldControl } from '@/components/ui/field';
import { controlBase, controlBorder, mergeDescribedBy } from '@/components/ui/input';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

/**
 * Styled native select (decision D7 native fallback): keeps the OS picker on touch devices,
 * full keyboard/type-ahead behaviour and `selectOption` compatibility in tests.
 */
const Select = React.forwardRef<HTMLSelectElement, SelectProps>(({ className, invalid, children, ...props }, ref) => {
  const field = useFieldControl();
  const isInvalid = Boolean(invalid ?? field['aria-invalid'] ?? props['aria-invalid']);
  return (
    <div className="relative">
      <select
        ref={ref}
        {...props}
        id={props.id ?? field.id}
        aria-invalid={isInvalid ? true : undefined}
        aria-describedby={mergeDescribedBy(props['aria-describedby'], field['aria-describedby'])}
        className={cn(
          controlBase,
          controlBorder(isInvalid),
          // A native select always matches :read-only; it is an editable control, so keep its boundary and fill.
          'h-9 appearance-none pr-9 read-only:border-border-strong read-only:bg-surface disabled:read-only:border-border disabled:read-only:bg-disabled',
          isInvalid && 'read-only:border-danger-border',
          className,
        )}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground-muted" aria-hidden="true" />
    </div>
  );
});
Select.displayName = 'Select';

export { Select };
