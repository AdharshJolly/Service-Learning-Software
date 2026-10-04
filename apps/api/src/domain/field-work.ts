import type { ActorRole, ProjectStatus } from './project-workflow';

/**
 * Field-work lifecycle rules (docs/field-visits-evidence.md). Pure: no HTTP, no database.
 * Field visits and evidence are recorded only while a project is IN_PROGRESS, i.e. approved *and*
 * started by faculty; a COMPLETED project's record is frozen.
 */
export function canRecordFieldWork(status: ProjectStatus): boolean {
  return status === 'IN_PROGRESS';
}

export type CommunityDecision =
  | { ok: true }
  | { ok: false; code: 'COMMUNITY_NOT_EDITABLE'; message: string };

/**
 * Who may write the project's community (partner) details, and when.
 *  - Team members: while the proposal is still being shaped (PROPOSED/REJECTED) they may create and edit;
 *    once APPROVED/IN_PROGRESS they may only supply a missing community, never change an approved one.
 *  - Admins: administrative correction at any time (audited).
 *  - Faculty: read-only.
 */
export function canWriteCommunity(actor: { role: ActorRole }, status: ProjectStatus, exists: boolean): CommunityDecision {
  if (actor.role === 'ADMIN') return { ok: true };
  if (actor.role !== 'STUDENT') return { ok: false, code: 'COMMUNITY_NOT_EDITABLE', message: 'Forbidden' };
  if (status === 'PROPOSED' || status === 'REJECTED') return { ok: true };
  if ((status === 'APPROVED' || status === 'IN_PROGRESS') && !exists) return { ok: true };
  return { ok: false, code: 'COMMUNITY_NOT_EDITABLE', message: 'The community of an approved project can only be changed by an administrator' };
}
