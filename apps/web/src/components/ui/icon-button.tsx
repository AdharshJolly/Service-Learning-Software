import * as React from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface IconButtonProps extends Omit<ButtonProps, 'size' | 'children' | 'aria-label'> {
  /** Required: an icon-only control has no other accessible name. */
  'aria-label': string;
  icon: React.ReactNode;
}

const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ icon, variant = 'ghost', className, title, ...props }, ref) => (
    <Button
      ref={ref}
      variant={variant}
      size="icon"
      title={title ?? props['aria-label']}
      className={cn('shrink-0', className)}
      {...props}
    >
      <span aria-hidden="true" className="inline-flex">{icon}</span>
    </Button>
  )
);
IconButton.displayName = 'IconButton';

export { IconButton };
