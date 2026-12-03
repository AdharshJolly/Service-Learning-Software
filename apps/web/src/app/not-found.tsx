import type { Metadata } from 'next';
import Link from 'next/link';
import { buttonClasses } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[320px] max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-h1 text-foreground">Page not found</h1>
      <p className="text-sm text-foreground-muted">The page you asked for does not exist or has moved.</p>
      <Link href="/" className={buttonClasses('primary', 'md')}>Back to start</Link>
    </div>
  );
}
