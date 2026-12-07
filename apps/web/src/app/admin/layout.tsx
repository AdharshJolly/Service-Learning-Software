import type { ReactNode } from 'react';
import { RoleGuard } from '@/components/auth/role-guard';

export default function AdminLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <RoleGuard role="ADMIN">{children}</RoleGuard>;
}
