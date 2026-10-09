'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { useFieldControl } from '@/components/ui/field';
import { controlBase, controlBorder, mergeDescribedBy } from '@/components/ui/input';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(({ className, invalid, onChange, ...props }, ref) => {
  const field = useFieldControl();
  const isInvalid = Boolean(invalid ?? field['aria-invalid'] ?? props['aria-invalid']);
  const [length, setLength] = React.useState(() => String(props.value ?? props.defaultValue ?? '').length);
  const max = props.maxLength;
  const counterId = React.useId();
  const shown = props.value !== undefined ? String(props.value).length : length;
  const nearLimit = max ? shown >= max * 0.9 : false;
  return (
    <div className="flex flex-col gap-1">
      <textarea
        ref={ref}
        rows={3}
        {...props}
        id={props.id ?? field.id}
        aria-invalid={isInvalid ? true : undefined}
        aria-describedby={mergeDescribedBy(props['aria-describedby'], field['aria-describedby'], max ? counterId : null)}
        onChange={(e) => {
          setLength(e.target.value.length);
          onChange?.(e);
        }}
        className={cn(controlBase, controlBorder(isInvalid), 'min-h-[84px] resize-y py-2', className)}
      />
      {max ? (
        <p id={counterId} className={cn('text-right text-xs tabular', nearLimit ? 'text-warning-text' : 'text-foreground-muted')}>
          {shown} / {max}
        </p>
      ) : null}
    </div>
  );
});
Textarea.displayName = 'Textarea';

export { Textarea };
