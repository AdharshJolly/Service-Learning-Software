import type { AttentionCode } from '@/lib/api/types';

const FACULTY_ATTENTION: Record<AttentionCode, { label: string; requiresFaculty: boolean }> = {
  NO_PROJECT: { label: 'View project setup', requiresFaculty: false },
  PROJECT_AWAITING_DECISION: { label: 'Review proposal', requiresFaculty: true },
  PROJECT_AWAITING_START: { label: 'Start project', requiresFaculty: true },
  COMMUNITY_MISSING: { label: 'View community setup', requiresFaculty: false },
  WEEKLY_UPDATE_MISSING: { label: 'View missing update', requiresFaculty: false },
  WEEKLY_UPDATE_UNREVIEWED: { label: 'Review weekly update', requiresFaculty: true },
  WEEKLY_REVISION_OUTSTANDING: { label: 'View requested revision', requiresFaculty: false },
};

export function facultyAttentionAction(code: AttentionCode) {
  return Object.hasOwn(FACULTY_ATTENTION, code)
    ? FACULTY_ATTENTION[code]
    : { label: 'Open record', requiresFaculty: false };
}

export function facultyAttentionTarget(weekNumber: number | null | undefined) {
  return weekNumber ? `#week-${weekNumber}` : '#project-review';
}
