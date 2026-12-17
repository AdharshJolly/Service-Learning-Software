/**
 * Domain events and the notification policy (Milestone K, docs/notifications.md).
 * Everything here is pure: no database, no HTTP, no clock. The recorder (recorder.ts) persists; this decides *what* is said
 * and *to whom* (given the candidates it was handed), so the rules live in one place and not in route handlers.
 */
export const DOMAIN_EVENT_TYPES = [
  'PROJECT_SUBMITTED', 'PROJECT_APPROVED', 'PROJECT_REJECTED', 'PROJECT_STARTED',
  'WEEKLY_UPDATE_SUBMITTED', 'WEEKLY_UPDATE_REVIEWED', 'WEEKLY_UPDATE_REVISION_REQUESTED', 'WEEKLY_UPDATE_RESUBMITTED',
  'FIELD_VISIT_RECORDED', 'EVIDENCE_UPLOADED', 'EVIDENCE_DELETED', 'COMMUNITY_ADDED', 'COMMUNITY_UPDATED',
  'TEAM_CHANGE_APPROVED', 'TEAM_CHANGE_REJECTED',
  'EDIT_ACCESS_REQUESTED', 'EDIT_ACCESS_APPROVED', 'EDIT_ACCESS_REJECTED',
] as const;
export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

export type EntityType = 'project' | 'weekly_update' | 'field_visit' | 'evidence' | 'community' | 'team_change_request' | 'edit_access_request';
export type RecipientRole = 'STUDENT' | 'FACULTY' | 'ADMIN';

/** Facts the caller already holds inside the mutation. Only what the sentence needs; never free text from a request body except titles. */
export interface EventPayload {
  projectId?: string;
  projectTitle?: string;
  weeklyUpdateId?: string;
  weekNumber?: number;
  visitId?: string;
  visitTitle?: string;
  evidenceId?: string;
  communityName?: string;
  studentName?: string;
  toTeamName?: string;
  note?: string;
}

export interface DomainEventInput {
  type: DomainEventType;
  actorUserId: string;
  teamId: string;
  entityType: EntityType;
  entityId: string;
  /**
   * Identity of this *occurrence*: what makes two events of the same type legitimately distinct (the review id of a
   * revision request, the status-history id of a transition). Combined with the type it is the per-recipient dedupe key.
   * It must never be only the entity id when the same entity can legitimately raise the same event twice.
   */
  occurrenceKey: string;
  payload: EventPayload;
}

export interface Candidate {
  userId: string;
  role: RecipientRole;
}

/**
 * Recipients are the members of the affected team plus its assigned faculty, minus the actor. The caller supplies the
 * candidates from the *current* relationship tables (already filtered to ACTIVE accounts), so a role or assignment change
 * takes effect immediately and no one outside the team's relationships can be named here.
 */
export function selectRecipients(actorUserId: string, candidates: readonly Candidate[]): Candidate[] {
  const seen = new Set<string>([actorUserId]);
  const out: Candidate[] = [];
  for (const c of candidates) {
    if (seen.has(c.userId)) continue;
    seen.add(c.userId);
    out.push(c);
  }
  return out.sort((a, b) => a.userId.localeCompare(b.userId));
}

export const dedupeKeyFor = (type: DomainEventType, occurrenceKey: string) => `${type}:${occurrenceKey}`;

const weekLabel = (n?: number) => (n === undefined ? undefined : `Week ${n}`);
const quoted = (prefix: string, value?: string) => (value ? `${prefix}“${value}”` : '');
const teamMove = (p: EventPayload) => `move ${p.studentName ?? 'a student'} to ${p.toTeamName ?? 'another team'}`;
const noteSuffix = (note?: string) => (note ? `: ${note}` : '.');

export interface NotificationText {
  title: string;
  body: string;
}

/** Wording per event. Faculty (who oversee several teams) also see the team name; students do not need it. */
export function describeNotification(
  type: DomainEventType,
  ctx: { actor: string; teamName: string; payload: EventPayload },
  recipientRole: RecipientRole,
): NotificationText {
  const { actor, teamName, payload: p } = ctx;
  const forTeam = recipientRole === 'STUDENT' ? '' : ` (${teamName})`;
  const week = weekLabel(p.weekNumber);
  const project = p.projectTitle ? `“${p.projectTitle}”` : 'the project';
  const reportOf = week ? `the weekly report for ${week}` : 'the weekly report';
  switch (type) {
    case 'PROJECT_SUBMITTED': return { title: 'Project submitted', body: `${actor} submitted ${project} for approval${forTeam}.` };
    case 'PROJECT_APPROVED': return { title: 'Project approved', body: `${actor} approved ${project}${forTeam}.` };
    case 'PROJECT_REJECTED': return { title: 'Project rejected', body: `${actor} rejected ${project}${forTeam}. Open the project for their feedback.` };
    case 'PROJECT_STARTED': return { title: 'Project started', body: `${actor} marked ${project} as in progress${forTeam}.` };
    case 'WEEKLY_UPDATE_SUBMITTED': return { title: 'Weekly report submitted', body: `${actor} submitted ${reportOf}${forTeam}.` };
    case 'WEEKLY_UPDATE_RESUBMITTED': return { title: 'Weekly report resubmitted', body: `${actor} resubmitted ${reportOf}${forTeam}.` };
    case 'WEEKLY_UPDATE_REVIEWED': return { title: 'Weekly report reviewed', body: `${actor} reviewed ${reportOf}${forTeam}.` };
    case 'WEEKLY_UPDATE_REVISION_REQUESTED': return { title: 'Revision requested', body: `${actor} requested a revision of ${reportOf}${forTeam}.` };
    case 'FIELD_VISIT_RECORDED': return { title: 'Field visit recorded', body: `${actor} recorded a field visit${p.visitTitle ? `: “${p.visitTitle}”` : ''}${forTeam}.` };
    case 'EVIDENCE_UPLOADED': return { title: 'Evidence uploaded', body: `${actor} uploaded evidence${p.visitTitle ? ` to “${p.visitTitle}”` : ''}${forTeam}.` };
    case 'EVIDENCE_DELETED': return { title: 'Evidence deleted', body: `${actor} deleted evidence${p.visitTitle ? ` from “${p.visitTitle}”` : ''}${forTeam}.` };
    case 'COMMUNITY_ADDED': return { title: 'Community added', body: `${actor} added the community${p.communityName ? ` “${p.communityName}”` : ''}${forTeam}.` };
    case 'TEAM_CHANGE_APPROVED': return { title: 'Team change approved', body: `${actor} approved your request to ${teamMove(p)}.` };
    case 'TEAM_CHANGE_REJECTED': return { title: 'Team change rejected', body: `${actor} rejected your request to ${teamMove(p)}${noteSuffix(p.note)}` };
    case 'EDIT_ACCESS_REQUESTED': return { title: 'Edit access requested', body: `${actor} asked for temporary edit access${forTeam}${p.note ? `: ${p.note}` : '.'}` };
    case 'EDIT_ACCESS_APPROVED': return { title: 'Edit access granted', body: `${actor} gave you ${p.note ?? 'a short window'} of edit access. It ends automatically.` };
    case 'EDIT_ACCESS_REJECTED': return { title: 'Edit access declined', body: `${actor} declined your request for edit access.` };
    case 'COMMUNITY_UPDATED': return { title: 'Community updated', body: `${actor} updated the community${p.communityName ? ` “${p.communityName}”` : ''}${forTeam}.` };
  }
}
