"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import type { TeamChangeRequestRow, TeamChangeStatus } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { InlineAlert } from '@/components/ui/alert';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDateTimeLocal } from '@/lib/datetime';

type Tab = 'PENDING' | 'HISTORY';

const STATUS_BADGE: Record<TeamChangeStatus, 'warning' | 'success' | 'danger' | 'neutral'> = {
  PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger', CANCELLED: 'neutral',
};

function RequestCard({ r, onDone }: Readonly<{ r: TeamChangeRequestRow; onDone: () => void }>) {
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = r.status === 'PENDING';

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      onDone();
    } catch (e: unknown) {
      setError(e instanceof ApiError ? e.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li data-testid={`request-${r.id}`} className="border-t border-border first:border-t-0">
      <div className="space-y-3 py-5 xl:grid xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] xl:gap-x-8 xl:space-y-0">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-sm font-semibold">
              {r.student.name}
              <span className="font-normal text-foreground-muted">, {r.student.registerNumber}{r.student.className ? `, ${r.student.className}` : ''}</span>
            </p>
            <p className="mt-1 text-sm">
              <Link href={`/admin/teams/${r.fromTeam.id}`} className="underline-offset-2 hover:underline">{r.fromTeam.name}</Link>
              {' to '}
              <Link href={`/admin/teams/${r.toTeam.id}`} className="underline-offset-2 hover:underline">{r.toTeam.name}</Link>
              <span className="text-foreground-muted"> ({r.toTeam.fill.size} / {r.toTeam.fill.max})</span>
            </p>
          </div>
          <div className="flex items-center gap-1">
            {pending && r.toTeam.fill.full && <Badge variant="danger">Target full</Badge>}
            <Badge variant={STATUS_BADGE[r.status]}>{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</Badge>
          </div>
        </div>
        <p className="text-sm"><span className="text-foreground-muted">Reason: </span>{r.reason}</p>
        <p className="text-caption text-foreground-muted">
          Requested by {r.requestedBy.name} on {formatDateTimeLocal(r.createdAt)}
          {r.decidedAt ? `, decided ${formatDateTimeLocal(r.decidedAt)}` : ''}
        </p>
        {r.decisionNote && <p className="text-sm"><span className="text-foreground-muted">Note: </span>{r.decisionNote}</p>}
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {pending && (rejecting ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input aria-label={`Reason for rejecting ${r.student.name}`} placeholder="Why is this rejected? (required)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            <Button variant="outline" aria-label={`Confirm reject for ${r.student.name}`} disabled={busy || note.trim().length < 3} onClick={() => run(() => api.rejectTeamChangeRequest(r.id, note.trim()))}>Confirm reject</Button>
            <Button variant="ghost" aria-label={`Cancel rejecting ${r.student.name}`} disabled={busy} onClick={() => { setRejecting(false); setNote(''); }}>Cancel</Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input aria-label={`Note to faculty for ${r.student.name} (optional)`} placeholder="Note to faculty (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            <Button aria-label={`Approve and move ${r.student.name}`} disabled={busy} onClick={() => run(() => api.approveTeamChangeRequest(r.id, note.trim() || undefined))}>Approve and move</Button>
            <Button variant="outline" aria-label={`Reject request for ${r.student.name}`} disabled={busy} onClick={() => setRejecting(true)}>Reject</Button>
          </div>
        ))}
      </div>
    </li>
  );
}

/** Admin inbox for team-change requests raised by faculty. Approval moves the student. */
export default function TeamRequestsPage() {
  const [tab, setTab] = useState<Tab>('PENDING');
  const [requests, setRequests] = useState<TeamChangeRequestRow[] | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await api.getTeamChangeRequests(tab === 'PENDING' ? 'PENDING' : undefined);
      setRequests(tab === 'PENDING' ? res.requests : res.requests.filter((r) => r.status !== 'PENDING'));
      setPendingCount(res.pendingCount);
    } catch (e: unknown) {
      setError(e instanceof ApiError ? e.message : 'Failed to load requests.');
    }
  }, [tab]);

  useEffect(() => { setRequests(null); load(); }, [load]);

  if (error && !requests) return <ErrorState message={error} onRetry={load} />;

  let requestList: React.ReactNode;
  if (!requests) {
    requestList = <LoadingState message="Loading requests..." />;
  } else if (requests.length === 0) {
    requestList = (
      <EmptyState title={tab === 'PENDING' ? 'No pending requests' : 'No decided requests yet'} description="When faculty ask to move a student, the request appears here for you to approve or reject." />
    );
  } else {
    requestList = <ul className="border-y border-border">{requests.map((r) => <RequestCard key={r.id} r={r} onDone={load} />)}</ul>;
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Team change requests" description="Faculty ask for a student to move teams. Approving moves the student; rejecting needs a note." />
      <div role="tablist" aria-label="Request status" className="flex gap-2">
        <Button role="tab" aria-selected={tab === 'PENDING'} variant={tab === 'PENDING' ? 'default' : 'outline'} size="sm" onClick={() => setTab('PENDING')}>
          Pending{pendingCount ? ` (${pendingCount})` : ''}
        </Button>
        <Button role="tab" aria-selected={tab === 'HISTORY'} variant={tab === 'HISTORY' ? 'default' : 'outline'} size="sm" onClick={() => setTab('HISTORY')}>History</Button>
      </div>
      {requestList}
    </div>
  );
}
