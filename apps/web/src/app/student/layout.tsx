import type { ReactNode } from 'react';
import { RoleGuard } from '@/components/auth/role-guard';

export default function StudentLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <RoleGuard role="STUDENT">{children}</RoleGuard>;
}
