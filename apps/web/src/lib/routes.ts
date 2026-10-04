import type { Role } from '@/lib/api';

/** Where each role lands after sign-in. Presentation only — the API enforces authorization. */
export function dashboardFor(role: Role): string {
  switch (role) {
    case 'ADMIN': return '/admin/dashboard';
    case 'FACULTY': return '/faculty/dashboard';
    default: return '/student/dashboard';
  }
}
