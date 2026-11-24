import type { NotificationType, Role } from '@/lib/api';
import { dashboardFor } from '@/lib/routes';

/** Where clicking a notification goes. Presentation only: the destination pages enforce their own authorization. */
export function notificationHref(type: NotificationType, role: Role): string {
  if (role === 'STUDENT') {
    if (type.startsWith('WEEKLY_UPDATE_')) return '/student/progress';
    if (type === 'FIELD_VISIT_RECORDED' || type.startsWith('EVIDENCE_') || type.startsWith('COMMUNITY_')) return '/student/visits';
    return '/student/dashboard';
  }
  if (type.startsWith('TEAM_CHANGE_')) return role === 'FACULTY' ? '/faculty/dashboard' : '/admin/team-requests';
  return dashboardFor(role);
}
