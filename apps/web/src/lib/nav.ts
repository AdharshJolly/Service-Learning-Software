import type { LucideIcon } from 'lucide-react';
import { Activity, Home, Inbox, MapPinned, Settings, UserCog, UsersRound } from 'lucide-react';
import type { Role } from '@/lib/api';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Path prefixes that mark this item active. */
  match: string[];
  /** Exact-match only (dashboards, so child pages do not light up the parent). */
  exact?: boolean;
}

/** Navigation exists only for routes that exist. Role gating of the pages themselves stays server-side. */
export const NAV: Record<Role, NavItem[]> = {
  STUDENT: [
    { label: 'Dashboard', href: '/student/dashboard', icon: Home, match: ['/student/dashboard'], exact: true },
    { label: 'Progress', href: '/student/progress', icon: Activity, match: ['/student/progress'] },
    { label: 'Field visits', href: '/student/visits', icon: MapPinned, match: ['/student/visits'] },
  ],
  FACULTY: [{ label: 'Dashboard', href: '/faculty/dashboard', icon: Home, match: ['/faculty/dashboard', '/faculty/teams'] }],
  ADMIN: [
    { label: 'Dashboard', href: '/admin/dashboard', icon: Settings, match: ['/admin/dashboard'], exact: true },
    { label: 'Teams', href: '/admin/teams', icon: UsersRound, match: ['/admin/teams'] },
    { label: 'Requests', href: '/admin/team-requests', icon: Inbox, match: ['/admin/team-requests'] },
    { label: 'Accounts', href: '/admin/users', icon: UserCog, match: ['/admin/users'] },
  ],
};

export function isActive(item: NavItem, pathname: string) {
  return item.match.some((m) => (item.exact ? pathname === m : pathname === m || pathname.startsWith(m + '/')));
}
