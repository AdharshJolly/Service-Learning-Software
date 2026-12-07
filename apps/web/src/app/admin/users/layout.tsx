import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import { LoadingState } from '@/components/ui/states';

export const metadata: Metadata = { title: 'Users' };

export default function Layout({ children }: Readonly<{ children: ReactNode }>) {
  return <Suspense fallback={<LoadingState message="Loading accounts..." />}>{children}</Suspense>;
}
