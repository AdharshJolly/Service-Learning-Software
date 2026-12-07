'use client';

import Link from 'next/link';
import { buttonClasses } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/states';

export default function RouteError({ reset }: Readonly<{ error: Error & { digest?: string }; reset: () => void }>) {
  return (
    <div className="space-y-4">
      <h1 className="sr-only">Something went wrong</h1>
      <ErrorState title="This page could not be shown" message="An unexpected error stopped the page from loading. Try again, or go back to the start." onRetry={reset} />
      <p className="text-center">
        <Link href="/" className={buttonClasses('outline', 'md')}>Back to start</Link>
      </p>
    </div>
  );
}
