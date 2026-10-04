"use client";

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { api, type Role } from '@/lib/api';
import { dashboardFor } from '@/lib/routes';
import { LoadingState } from '@/components/ui/states';

/**
 * UX-only route guard. It asks the API who the current user is (the API validates the
 * server-side session) and redirects accordingly. It is NOT a security boundary: every
 * API route enforces authentication, role and ownership on its own.
 */
export function RoleGuard({ role, children }: { role: Role; children: ReactNode }) {
  const router = useRouter();
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getMe()
      .then(({ user }) => {
        if (cancelled) return;
        if (user.role === role) setAllowed(true);
        else router.replace(dashboardFor(user.role));
      })
      .catch(() => {
        if (!cancelled) router.replace('/login');
      });
    return () => { cancelled = true; };
  }, [role, router]);

  if (!allowed) return <LoadingState message="Checking your session..." />;
  return <>{children}</>;
}
