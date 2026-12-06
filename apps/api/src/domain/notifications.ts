/**
 * Notification boundary (Milestone H; docs/faculty-overview.md). DELIBERATELY NOT infrastructure: no table, no queue,
 * no delivery, no read/unread state, and nothing calls this from a request path yet. It only states, as pure data,
 * which deterministic monitoring conditions are things someone should be told about, and gives each a stable
 * `dedupeKey` so a future delivery layer can emit "once per condition" without re-deriving the rules. Events are
 * derived from `AttentionItem`s, so the monitoring rules stay the only place where conditions are defined.
 */
import type { AttentionItem } from './monitoring';

export type NotificationKind = 'WEEKLY_REVIEW_PENDING' | 'REVISION_REQUESTED' | 'PROJECT_DECISION_REQUIRED';
export type NotificationAudience = 'FACULTY' | 'TEAM';

export interface NotificationEvent {
  kind: NotificationKind;
  /** Who would be told: the team's assigned faculty, or the team's members. */
  audience: NotificationAudience;
  teamId: string;
  /** Stable for the same underlying condition; changes when the condition is a new one (e.g. another week). */
  dedupeKey: string;
  message: string;
  weekNumber?: number;
  weeklyUpdateId?: string;
  since?: Date;
}

const MAPPING: Partial<Record<AttentionItem['code'], { kind: NotificationKind; audience: NotificationAudience }>> = {
  WEEKLY_UPDATE_UNREVIEWED: { kind: 'WEEKLY_REVIEW_PENDING', audience: 'FACULTY' },
  PROJECT_AWAITING_DECISION: { kind: 'PROJECT_DECISION_REQUIRED', audience: 'FACULTY' },
  WEEKLY_REVISION_OUTSTANDING: { kind: 'REVISION_REQUESTED', audience: 'TEAM' },
};

/** Attention items with no mapping (missing update, missing community, ...) are intentionally not notifiable yet. */
export function deriveNotificationEvents(teamId: string, attention: AttentionItem[]): NotificationEvent[] {
  return attention.flatMap((item) => {
    const m = MAPPING[item.code];
    if (!m) return [];
    const subject = item.weeklyUpdateId ?? (item.weekNumber != null ? `week-${item.weekNumber}` : 'project');
    return [{
      ...m, teamId, dedupeKey: `${m.kind}:${teamId}:${subject}`, message: item.message,
      weekNumber: item.weekNumber, weeklyUpdateId: item.weeklyUpdateId, since: item.since,
    }];
  });
}
