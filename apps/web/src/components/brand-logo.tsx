import Image from 'next/image';
import { cn } from '@/lib/utils';

/** Full CHRIST wordmark: black in light mode, white in dark mode. Both render; CSS shows the right one (no hydration flash). */
export function BrandLogo({ className, priority = false }: Readonly<{ className?: string; priority?: boolean }>) {
  const alt = 'CHRIST (Deemed to be University)';
  return (
    <>
      <Image src="/images/christ-logo-black.png" alt={alt} width={300} height={100} priority={priority} className={cn('h-auto dark:hidden', className)} />
      <Image src="/images/christ-logo-white.png" alt="" aria-hidden="true" width={300} height={100} priority={priority} className={cn('hidden h-auto dark:block', className)} />
    </>
  );
}
