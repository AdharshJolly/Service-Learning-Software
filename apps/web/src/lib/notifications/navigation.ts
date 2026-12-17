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

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

const isEvidenceOrVisit = (type: string) => type === 'FIELD_VISIT_RECORDED' || type.startsWith('EVIDENCE_');

export function notificationNeedsAction(type: NotificationType, role: Role) {
  if (role === 'STUDENT') return type === 'PROJECT_REJECTED' || type === 'WEEKLY_UPDATE_REVISION_REQUESTED';
  if (role === 'FACULTY') return type === 'PROJECT_SUBMITTED' || type === 'WEEKLY_UPDATE_SUBMITTED' || type === 'WEEKLY_UPDATE_RESUBMITTED';
  return false;
}

type Target = { type: string; weekNumber?: number; updateId?: string; visitId?: string; teamId?: string };

function readTarget(notification: NotificationType | Pick<NotificationItem, 'type' | 'metadata' | 'entityId'>): Target {
  if (typeof notification === 'string') return { type: notification };
  const { type, metadata } = notification;
  const ownEntity = type === 'FIELD_VISIT_RECORDED' ? entityId(notification.entityId) : undefined;
  return {
    type,
    weekNumber: positiveInt(metadata.weekNumber),
    updateId: entityId(metadata.weeklyUpdateId),
    visitId: entityId(metadata.visitId) ?? ownEntity,
    teamId: entityId(metadata.teamId),
  };
}

function studentHref({ type, weekNumber, updateId, visitId }: Target): string {
  if (type.startsWith('WEEKLY_UPDATE_')) return weeklyUpdateTarget('/student/progress', '/student/progress', weekNumber, updateId);
  if (isEvidenceOrVisit(type)) return visitId ? `/student/visits/${visitId}#evidence-heading` : '/student/visits';
  if (type.startsWith('COMMUNITY_')) return '/student/visits';
  return '/student/dashboard';
}

function facultyTeamHref({ type, weekNumber, updateId, visitId }: Target, teamId: string): string | undefined {
  const team = `/faculty/teams/${teamId}`;
  if (type.startsWith('WEEKLY_UPDATE_')) return weeklyUpdateTarget(team, `${team}#weekly-progress`, weekNumber, updateId);
  if (isEvidenceOrVisit(type)) return visitId ? `${team}#visit-${visitId}` : `${team}#field-visits`;
  if (type.startsWith('PROJECT_') || type.startsWith('COMMUNITY_')) return `${team}#project-review`;
  return undefined;
}

export function notificationHref(notification: NotificationType | Pick<NotificationItem, 'type' | 'metadata' | 'entityId'>, role: Role): string {
  const target = readTarget(notification);
  if (target.type === 'EDIT_ACCESS_REQUESTED') return role === 'ADMIN' ? '/admin/cycles' : dashboardFor(role);
  if (role === 'STUDENT') return studentHref(target);
  if (role === 'FACULTY' && target.teamId) {
    const href = facultyTeamHref(target, target.teamId);
    if (href) return href;
  }
  if (target.type.startsWith('TEAM_CHANGE_')) return role === 'FACULTY' ? '/faculty/dashboard' : '/admin/team-requests';
  return dashboardFor(role);
}
