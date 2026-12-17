import type { ReactNode } from 'react';
import { RoleGuard } from '@/components/auth/role-guard';
import { CycleAccessBanner } from '@/components/student/cycle-access-banner';

export default function StudentLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <RoleGuard role="STUDENT">
      <CycleAccessBanner />
      {children}
    </RoleGuard>
  );
}
