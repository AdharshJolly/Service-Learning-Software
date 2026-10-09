import * as React from 'react';
import { cn } from '@/lib/utils';
import { Loader2 } from 'lucide-react';

interface LoadingStateProps extends React.HTMLAttributes<HTMLDivElement> {
  message?: string;
  minHeight?: string;
}

export function LoadingState({ message = "Loading...", minHeight = "min-h-[400px]", className, ...props }: LoadingStateProps) {
  return (
    <div className={cn(`flex flex-col items-center justify-center ${minHeight}`, className)} {...props}>
      <Loader2 className="w-8 h-8 text-primary/60 animate-spin mb-4" />
      <p className="text-muted-foreground font-medium animate-pulse">{message}</p>
    </div>
  );
}

import { AlertCircle } from 'lucide-react';
import { Button } from './button';

interface ErrorStateProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  message: string;
  onRetry?: () => void;
  minHeight?: string;
}

export function ErrorState({ title = "Something went wrong", message, onRetry, minHeight = "min-h-[400px]", className, ...props }: ErrorStateProps) {
  return (
    <div className={cn(`flex flex-col items-center justify-center ${minHeight} text-center px-4`, className)} {...props}>
      <div className="w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center mb-6 text-danger-text">
        <AlertCircle className="w-8 h-8" />
      </div>
      <h3 className="text-xl font-semibold text-foreground tracking-tight mb-2">{title}</h3>
      <p className="text-muted-foreground max-w-md mx-auto mb-6">{message}</p>
      {onRetry && (
        <Button onClick={onRetry} variant="outline">
          Try Again
        </Button>
      )}
    </div>
  );
}
