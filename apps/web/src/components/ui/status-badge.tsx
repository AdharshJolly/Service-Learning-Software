import * as React from 'react';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { CheckCircle2, Clock, AlertCircle, PlayCircle, XCircle, FileText, CheckCircle } from 'lucide-react';

export type StatusType = 
  // Project
  | 'PROPOSED' | 'APPROVED' | 'IN_PROGRESS' | 'COMPLETED'
  // Weekly Update
  | 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION'
  // Cycle
  | 'ACTIVE' | 'PENDING'
  // General
  | 'UNKNOWN';

interface StatusBadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  status: StatusType | string;
  showIcon?: boolean;
}

export function StatusBadge({ status, showIcon = true, className, ...props }: StatusBadgeProps) {
  let variant: 'default' | 'secondary' | 'destructive' | 'outline' | 'success' | 'warning' | 'info' = 'default';
  let Icon = FileText;
  let label = status;

  switch (status.toUpperCase()) {
    case 'PROPOSED':
    case 'PENDING':
    case 'DRAFT':
      variant = 'secondary';
      Icon = Clock;
      break;
    case 'SUBMITTED':
    case 'IN_PROGRESS':
    case 'ACTIVE':
      variant = 'info';
      Icon = PlayCircle;
      break;
    case 'APPROVED':
    case 'COMPLETED':
    case 'REVIEWED':
      variant = 'success';
      Icon = CheckCircle2;
      break;
    case 'NEEDS_REVISION':
      variant = 'warning';
      Icon = AlertCircle;
      break;
    default:
      variant = 'outline';
      Icon = FileText;
  }

  // Format label: PROPOSED -> Proposed, NEEDS_REVISION -> Needs Revision
  label = status.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');

  return (
    <Badge variant={variant} className={cn('gap-1 px-2.5 py-0.5 font-medium', className)} {...props}>
      {showIcon && <Icon className="w-3.5 h-3.5" />}
      <span>{label}</span>
    </Badge>
  );
}
