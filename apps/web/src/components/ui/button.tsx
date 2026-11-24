import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ButtonVariant = 'primary' | 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link';
export type ButtonSize = 'sm' | 'md' | 'default' | 'lg' | 'icon';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** `default` is an alias of `primary` kept for existing call sites. */
  variant?: ButtonVariant;
  /** `default` is an alias of `md` kept for existing call sites. */
  size?: ButtonSize;
  /** Shows a spinner, ignores clicks, keeps focus. */
  loading?: boolean;
}

export function buttonClasses(variant: ButtonVariant = 'primary', size: ButtonSize = 'md') {
  return cn(
    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium active:scale-[0.98]',
    'transition-colors duration-fast ease-standard',
    'disabled:cursor-not-allowed disabled:bg-disabled disabled:text-disabled-foreground',
    'aria-disabled:cursor-not-allowed',
    {
      'bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80': variant === 'primary' || variant === 'default',
      'border border-border bg-secondary text-secondary-foreground hover:bg-hover': variant === 'secondary',
      'border border-border-strong bg-surface text-foreground hover:bg-hover': variant === 'outline',
      'bg-transparent text-foreground hover:bg-hover': variant === 'ghost',
      'bg-danger-solid text-danger-solid-foreground hover:bg-danger-solid/90 active:bg-danger-solid/80': variant === 'destructive',
      'h-auto px-0 text-primary-text underline-offset-4 hover:underline': variant === 'link',
    },
    variant === 'link'
      ? null
      : {
          'h-10 px-5 max-lg:h-11': size === 'md' || size === 'default',
          'h-9 px-4 max-lg:h-11': size === 'sm',
          'h-11 px-6 max-lg:h-11': size === 'lg',
          'h-10 w-10 px-0 max-lg:h-11 max-lg:w-11': size === 'icon',
        }
  );
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading = false, disabled, onClick, children, type = 'button', ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(buttonClasses(variant, size), className)}
        disabled={disabled}
        aria-busy={loading || undefined}
        aria-disabled={loading || undefined}
        onClick={loading ? (e) => e.preventDefault() : onClick}
        {...props}
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';

export { Button };
