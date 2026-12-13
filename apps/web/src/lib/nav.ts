import type { LucideIcon } from 'lucide-react';
import { ArrowLeftRight, BookOpen, ClipboardCheck, FileText, LayoutDashboard, MapPin, Settings, UserCog, Users } from 'lucide-react';
import type { Role } from '@/lib/api';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Path prefixes that mark this item active. */
  match: string[];
  /** Exact-match only (dashboards, so child pages do not light up the parent). */
  exact?: boolean;
  /** Student-only: shown once the team's project is approved. */
  requiresApprovedProject?: boolean;
}

/** Project statuses that unlock Progress and Field visits for students. */
export const APPROVED_PROJECT_STATUSES = new Set(['APPROVED', 'IN_PROGRESS', 'COMPLETED']);

/** Nav items for a role, hiding project-only items until the project is approved. */
export function visibleNav(role: Role | undefined, projectStatus: string | null | undefined): NavItem[] {
  const items = role ? NAV[role] ?? [] : [];
  const approved = !!projectStatus && APPROVED_PROJECT_STATUSES.has(projectStatus);
  return items.filter((item) => !item.requiresApprovedProject || approved);
}

/** Navigation exists only for routes that exist. Role gating of the pages themselves stays server-side. */
export const NAV: Record<Role, NavItem[]> = {
  STUDENT: [
    { label: 'Dashboard', href: '/student/dashboard', icon: LayoutDashboard, match: ['/student/dashboard'], exact: true },
    { label: 'Progress', href: '/student/progress', icon: ClipboardCheck, match: ['/student/progress'], requiresApprovedProject: true },
    { label: 'Field visits', href: '/student/visits', icon: MapPin, match: ['/student/visits'], requiresApprovedProject: true },
    { label: 'Reports', href: '/student/reports', icon: FileText, match: ['/student/reports'] },
  ],
  FACULTY: [
    { label: 'Dashboard', href: '/faculty/dashboard', icon: LayoutDashboard, match: ['/faculty/dashboard'], exact: true },
    { label: 'Reviews', href: '/faculty/reviews', icon: ClipboardCheck, match: ['/faculty/reviews'] },
    { label: 'Teams', href: '/faculty/teams', icon: Users, match: ['/faculty/teams'] },
    { label: 'Reports', href: '/faculty/reports', icon: FileText, match: ['/faculty/reports'] },
  ],
  ADMIN: [
    { label: 'Dashboard', href: '/admin/dashboard', icon: LayoutDashboard, match: ['/admin/dashboard'], exact: true },
    { label: 'Teams', href: '/admin/teams', icon: Users, match: ['/admin/teams'] },
    { label: 'Team requests', href: '/admin/team-requests', icon: ArrowLeftRight, match: ['/admin/team-requests'] },
    { label: 'Classes', href: '/admin/classes', icon: BookOpen, match: ['/admin/classes'] },
    { label: 'Accounts', href: '/admin/users', icon: UserCog, match: ['/admin/users'] },
    { label: 'Settings', href: '/admin/settings', icon: Settings, match: ['/admin/settings'] },
  ],
};

export function isActive(item: NavItem, pathname: string) {
  return item.match.some((m) => (item.exact ? pathname === m : pathname === m || pathname.startsWith(m + '/')));
}
