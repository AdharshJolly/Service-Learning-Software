'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { useFieldControl } from '@/components/ui/field';

export const controlBase =
  'w-full rounded-md border bg-surface px-3 text-sm text-foreground transition-colors duration-fast ease-standard ' +
  'placeholder:text-foreground-muted/70 hover:border-foreground-muted ' +
  'disabled:cursor-not-allowed disabled:border-border disabled:bg-disabled disabled:text-disabled-foreground disabled:hover:border-border ' +
  // Attribute, not :read-only: that pseudo-class also matches every <button> (e.g. the date picker trigger).
  '[&[readonly]]:border-border [&[readonly]]:bg-surface-sunken';

export function controlBorder(invalid?: boolean) {
  return invalid ? 'border-danger-border ring-1 ring-danger-border' : 'border-border-strong';
}

export function mergeDescribedBy(...ids: Array<string | undefined | null>) {
  return ids.filter(Boolean).join(' ') || undefined;
}

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(({ className, type, invalid, ...props }, ref) => {
  const field = useFieldControl();
  const isInvalid = Boolean(invalid ?? field['aria-invalid'] ?? props['aria-invalid']);
  return (
    <input
      type={type}
      ref={ref}
      {...props}
      id={props.id ?? field.id}
      aria-invalid={isInvalid ? true : undefined}
      aria-describedby={mergeDescribedBy(props['aria-describedby'], field['aria-describedby'])}
      className={cn(controlBase, controlBorder(isInvalid), 'h-9', 'file:border-0 file:bg-transparent file:text-sm file:font-medium', className)}
    />
  );
});
Input.displayName = 'Input';

export { Input };
