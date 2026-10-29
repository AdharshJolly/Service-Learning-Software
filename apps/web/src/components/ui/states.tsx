import * as React from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

interface LoadingStateProps extends React.HTMLAttributes<HTMLDivElement> {
  message?: string;
  minHeight?: string;
}

export function LoadingState({ message = 'Loading…', minHeight = 'min-h-[240px]', className, ...props }: LoadingStateProps) {
  // Page-level loading replaces the whole page, so it carries the page's only h1 until content arrives.
  return (
    <>
      <h1 className="sr-only">Loading</h1>
      <div role="status" aria-live="polite" className={cn('flex flex-col items-center justify-center gap-3', minHeight, className)} {...props}>
        <Loader2 className="h-6 w-6 animate-spin text-foreground-muted motion-reduce:animate-none" aria-hidden="true" />
        <p className="text-sm text-foreground-muted">{message}</p>
      </div>
    </>
  );
}

interface ErrorStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: string;
  message: string;
  onRetry?: () => void;
  minHeight?: string;
}

export function ErrorState({ title = 'Something went wrong', message, onRetry, minHeight = 'min-h-[240px]', className, ...props }: ErrorStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-4 text-center', minHeight, className)} {...props}>
      <div role="alert" className="flex flex-col items-center">
        <AlertTriangle className="mb-3 h-6 w-6 text-danger-icon" aria-hidden="true" />
        <h1 className="text-h3 text-foreground">{title}</h1>
        <p className="mx-auto mt-1 max-w-md text-sm text-foreground-muted">{message}</p>
      </div>
      {onRetry ? (
        <Button onClick={onRetry} variant="outline" className="mt-4">
          Try again
        </Button>
      ) : null}
    </div>
  );
}

interface SuccessStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: string;
  message?: string;
  action?: React.ReactNode;
}

/** Terminal completion only. Transient success is a toast or an inline role="status". */
export function SuccessState({ title, message, action, className, ...props }: SuccessStateProps) {
  return (
    <div role="status" className={cn('flex flex-col items-center px-4 py-12 text-center', className)} {...props}>
      <CheckCircle2 className="mb-3 h-6 w-6 text-success-icon" aria-hidden="true" />
      <h3 className="text-h3 text-foreground">{title}</h3>
      {message ? <p className="mx-auto mt-1 max-w-md text-sm text-foreground-muted">{message}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
