import { describe, expect, it } from 'vitest';
import { notificationHref } from '@/lib/notifications/navigation';

const id = '11111111-2222-3333-4444-555555555555';
const n = (type: string, metadata: Record<string, unknown> = {}, entityId = '') =>
  ({ type, metadata, entityId }) as Parameters<typeof notificationHref>[0];

describe('notificationHref', () => {
  it('accepts a bare type string', () => {
    expect(notificationHref('WEEKLY_UPDATE_SUBMITTED' as never, 'STUDENT')).toBe('/student/progress');
  });

  it('routes students by notification family', () => {
    expect(notificationHref(n('WEEKLY_UPDATE_REVIEWED', { weekNumber: 3 }), 'STUDENT')).toBe('/student/progress#week-3');
    expect(notificationHref(n('WEEKLY_UPDATE_REVIEWED', { weeklyUpdateId: id }), 'STUDENT')).toBe('/student/progress#update-' + id);
    expect(notificationHref(n('WEEKLY_UPDATE_REVIEWED'), 'STUDENT')).toBe('/student/progress');
    expect(notificationHref(n('EVIDENCE_APPROVED', { visitId: id }), 'STUDENT')).toBe('/student/visits/' + id + '#evidence-heading');
    expect(notificationHref(n('EVIDENCE_APPROVED'), 'STUDENT')).toBe('/student/visits');
    expect(notificationHref(n('COMMUNITY_APPROVED'), 'STUDENT')).toBe('/student/visits');
    expect(notificationHref(n('PROJECT_APPROVED'), 'STUDENT')).toBe('/student/dashboard');
  });

  it('uses the entity id of a recorded visit when metadata has none', () => {
    expect(notificationHref(n('FIELD_VISIT_RECORDED', {}, id), 'STUDENT')).toBe('/student/visits/' + id + '#evidence-heading');
    expect(notificationHref(n('EVIDENCE_APPROVED', {}, id), 'STUDENT')).toBe('/student/visits');
  });

  it('ignores ids that are not UUIDs and non-positive week numbers', () => {
    expect(notificationHref(n('EVIDENCE_APPROVED', { visitId: 'nope' }), 'STUDENT')).toBe('/student/visits');
    expect(notificationHref(n('WEEKLY_UPDATE_REVIEWED', { weekNumber: 0 }), 'STUDENT')).toBe('/student/progress');
    expect(notificationHref(n('WEEKLY_UPDATE_REVIEWED', { weekNumber: 1.5 }), 'STUDENT')).toBe('/student/progress');
  });

  it('routes faculty to the team page sections', () => {
    const t = '/faculty/teams/' + id;
    expect(notificationHref(n('WEEKLY_UPDATE_SUBMITTED', { teamId: id, weekNumber: 2 }), 'FACULTY')).toBe(t + '#week-2');
    expect(notificationHref(n('WEEKLY_UPDATE_SUBMITTED', { teamId: id }), 'FACULTY')).toBe(t + '#weekly-progress');
    expect(notificationHref(n('EVIDENCE_UPLOADED', { teamId: id, visitId: id }), 'FACULTY')).toBe(t + '#visit-' + id);
    expect(notificationHref(n('EVIDENCE_UPLOADED', { teamId: id }), 'FACULTY')).toBe(t + '#field-visits');
    expect(notificationHref(n('PROJECT_PROPOSED', { teamId: id }), 'FACULTY')).toBe(t + '#project-review');
    expect(notificationHref(n('COMMUNITY_ADDED', { teamId: id }), 'FACULTY')).toBe(t + '#project-review');
  });

  it('falls back to the dashboard when no destination is known', () => {
    expect(notificationHref(n('PROJECT_PROPOSED'), 'FACULTY')).toBe('/faculty/dashboard');
    expect(notificationHref(n('SOMETHING_ELSE', { teamId: id }), 'FACULTY')).toBe('/faculty/dashboard');
    expect(notificationHref(n('PROJECT_PROPOSED'), 'ADMIN')).toBe('/admin/dashboard');
  });

  it('sends team-change events to the right inbox', () => {
    expect(notificationHref(n('TEAM_CHANGE_APPROVED'), 'FACULTY')).toBe('/faculty/dashboard');
    expect(notificationHref(n('TEAM_CHANGE_REQUESTED'), 'ADMIN')).toBe('/admin/team-requests');
  });
});

describe('edit access notifications', () => {
  it('sends admins to the cycles page and students to their dashboard', () => {
    expect(notificationHref(n('EDIT_ACCESS_REQUESTED'), 'ADMIN')).toBe('/admin/cycles');
    expect(notificationHref(n('EDIT_ACCESS_APPROVED'), 'STUDENT')).toBe('/student/dashboard');
    expect(notificationHref(n('EDIT_ACCESS_REJECTED'), 'STUDENT')).toBe('/student/dashboard');
  });
});
