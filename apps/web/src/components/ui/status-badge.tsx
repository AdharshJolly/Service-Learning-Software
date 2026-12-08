import * as React from 'react';
import { AlertTriangle, CheckCircle2, CircleDot, CircleSlash, Clock, FileEdit, FileText, Lock, Send, XCircle, type LucideIcon } from 'lucide-react';
import { Badge, type BadgeVariant } from '@/components/ui/badge';

export type StatusType =
  | 'DRAFT' | 'PROPOSED' | 'PENDING' | 'SUBMITTED' | 'IN_PROGRESS' | 'ACTIVE'
  | 'NEEDS_REVISION' | 'APPROVED' | 'REVIEWED' | 'COMPLETED' | 'REJECTED'
  | 'OPEN' | 'CLOSED' | 'INACTIVE' | 'LATE';

interface StatusEntry {
  label: string;
  tone: BadgeVariant;
  icon: LucideIcon;
}

/** One registry: domain status -> label, tone, icon. The text label is always rendered. */
export const STATUS_REGISTRY: Record<StatusType, StatusEntry> = {
  DRAFT: { label: 'Draft', tone: 'neutral', icon: FileEdit },
  PROPOSED: { label: 'Proposed', tone: 'neutral', icon: Clock },
  PENDING: { label: 'Pending', tone: 'warning', icon: Clock },
  SUBMITTED: { label: 'Submitted', tone: 'success', icon: Send },
  IN_PROGRESS: { label: 'In progress', tone: 'brand', icon: CircleDot },
  ACTIVE: { label: 'Active', tone: 'success', icon: CircleDot },
  OPEN: { label: 'Open', tone: 'brand', icon: CircleDot },
  NEEDS_REVISION: { label: 'Needs revision', tone: 'warning', icon: AlertTriangle },
  APPROVED: { label: 'Approved', tone: 'success', icon: CheckCircle2 },
  REVIEWED: { label: 'Reviewed', tone: 'success', icon: CheckCircle2 },
  COMPLETED: { label: 'Completed', tone: 'success', icon: CheckCircle2 },
  REJECTED: { label: 'Rejected', tone: 'danger', icon: XCircle },
  CLOSED: { label: 'Closed', tone: 'neutral', icon: Lock },
  INACTIVE: { label: 'Inactive', tone: 'neutral', icon: CircleSlash },
  LATE: { label: 'Late', tone: 'warning', icon: AlertTriangle },
};

function humanize(raw: string) {
  const s = raw.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: StatusType | (string & {});
  showIcon?: boolean;
}

export function StatusBadge({ status, showIcon = true, ...props }: Readonly<StatusBadgeProps>) {
  const entry = (STATUS_REGISTRY as Record<string, StatusEntry | undefined>)[status.toUpperCase()];
  const Icon = entry?.icon ?? FileText;
  return (
    <Badge variant={entry?.tone ?? 'neutral'} {...props}>
      {showIcon ? <Icon className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
      <span>{entry?.label ?? humanize(status)}</span>
    </Badge>
  );
}
