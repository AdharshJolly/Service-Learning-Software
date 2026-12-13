"use client";

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { api, SESSION_ENDED_EVENT, type Role } from '@/lib/api';
import { dashboardFor } from '@/lib/routes';
import { LoadingState } from '@/components/ui/states';
import { hasOfflineAccess } from '@/lib/offline-student';

/**
 * UX-only route guard. It asks the API who the current user is (the API validates the
 * server-side session) and redirects accordingly. It is NOT a security boundary: every
 * API route enforces authentication, role and ownership on its own.
 */
export function RoleGuard({ role, children }: Readonly<{ role: Role; children: ReactNode }>) {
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
      .catch((err: unknown) => {
        if (cancelled) return;
        if (role === 'STUDENT' && err instanceof TypeError && hasOfflineAccess()) {
          window.location.replace('/student-offline.html');
          return;
        }
        router.replace('/login');
      });
    // A later request got 401 (expired, signed out elsewhere, account deactivated): back to the login page.
    const onSessionEnded = () => router.replace('/login');
    window.addEventListener(SESSION_ENDED_EVENT, onSessionEnded);
    return () => {
      cancelled = true;
      window.removeEventListener(SESSION_ENDED_EVENT, onSessionEnded);
    };
  }, [role, router]);

  if (!allowed) return <LoadingState message="Checking your session..." />;
  return <>{children}</>;
}
