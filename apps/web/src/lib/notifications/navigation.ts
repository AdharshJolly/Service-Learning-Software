import type { NotificationItem, NotificationType, Role } from '@/lib/api';
import { dashboardFor } from '@/lib/routes';

function entityId(value: unknown): string | undefined {
  if (typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) return value;
}

/** Destination pages enforce their own authorization. Older events can lack destination metadata. */
function weeklyUpdateTarget(base: string, fallback: string, weekNumber: number | undefined, updateId: string | undefined): string {
  if (weekNumber) return `${base}#week-${weekNumber}`;
  if (updateId) return `${base}#update-${updateId}`;
  return fallback;
}

export function notificationHref(notification: NotificationType | Pick<NotificationItem, 'type' | 'metadata' | 'entityId'>, role: Role): string {
  const type = typeof notification === 'string' ? notification : notification.type;
  const metadata = typeof notification === 'string' ? {} : notification.metadata;
  const weekNumber = typeof metadata.weekNumber === 'number' && Number.isInteger(metadata.weekNumber) && metadata.weekNumber > 0 ? metadata.weekNumber : undefined;
  const updateId = entityId(metadata.weeklyUpdateId);
  const visitId = entityId(metadata.visitId) ?? (typeof notification !== 'string' && type === 'FIELD_VISIT_RECORDED' ? entityId(notification.entityId) : undefined);
  const teamId = entityId(metadata.teamId);

  if (role === 'STUDENT') {
    if (type.startsWith('WEEKLY_UPDATE_')) return weeklyUpdateTarget('/student/progress', '/student/progress', weekNumber, updateId);
    if (type === 'FIELD_VISIT_RECORDED' || type.startsWith('EVIDENCE_')) return visitId ? `/student/visits/${visitId}#evidence-heading` : '/student/visits';
    if (type.startsWith('COMMUNITY_')) return '/student/visits';
    return '/student/dashboard';
  }

  if (role === 'FACULTY' && teamId) {
    const team = `/faculty/teams/${teamId}`;
    if (type.startsWith('WEEKLY_UPDATE_')) return weeklyUpdateTarget(team, `${team}#weekly-progress`, weekNumber, updateId);
    if (type === 'FIELD_VISIT_RECORDED' || type.startsWith('EVIDENCE_')) return visitId ? `${team}#visit-${visitId}` : `${team}#field-visits`;
    if (type.startsWith('PROJECT_') || type.startsWith('COMMUNITY_')) return `${team}#project-review`;
  }

  if (type.startsWith('TEAM_CHANGE_')) return role === 'FACULTY' ? '/faculty/dashboard' : '/admin/team-requests';
  return dashboardFor(role);
}
