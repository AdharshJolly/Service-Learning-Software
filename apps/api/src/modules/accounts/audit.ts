import { schema, sql } from '@service-learning/db';
import type { Tx } from './tx';

export type AuditAction =
  | 'USER_CREATED' | 'USER_INVITE_SENT' | 'USER_PASSWORD_RESET_ISSUED' | 'USER_INVITE_ACCEPTED' | 'USER_PASSWORD_RESET'
  | 'TEAM_MEMBER_ADDED' | 'TEAM_MEMBER_REMOVED' | 'TEAM_MEMBER_MOVED' | 'TEAM_FACULTY_CHANGED' | 'TEAM_LEADER_CHANGED'
  | 'TEAM_CHANGE_REQUESTED' | 'TEAM_CHANGE_APPROVED' | 'TEAM_CHANGE_REJECTED' | 'TEAM_CHANGE_CANCELLED'
  | 'SETTINGS_UPDATED' | 'CLASS_GROUP_CHANGED' | 'FACULTY_CLASS_ASSIGNMENT_CHANGED' | 'BULK_SETUP_COMMITTED'
  | 'TEAM_ARCHIVED' | 'TEAM_RESTORED' | 'TEAM_DELETED' | 'USER_DELETED'
  | 'USER_STATUS_CHANGED' | 'CYCLE_CREATED' | 'TEAM_CREATED' | 'TEAM_ROSTER_REPLACED'
  | 'CYCLE_ACTIVATED' | 'EDIT_ACCESS_APPROVED' | 'EDIT_ACCESS_REJECTED';

export interface AuditInput {
  actorUserId: string | null;
  action: AuditAction;
  targetUserId?: string | null;
  teamId?: string | null;
  metadata?: Record<string, unknown>;
}

/** Writes one append-only audit row inside the caller's transaction, so the audit trail commits or rolls back with the change. */
export async function recordAudit(tx: Tx, e: AuditInput): Promise<void> {
  await tx.insert(schema.auditEvents).values({
    actorUserId: e.actorUserId,
    action: e.action,
    targetUserId: e.targetUserId ?? null,
    teamId: e.teamId ?? null,
    // Cast via text: with a plain object the driver JSON-encodes it again and the column holds a JSON *string*
    // (same fix as reporting/service.ts).
    metadata: sql`${JSON.stringify(e.metadata ?? {})}::text::jsonb`,
  });
}
