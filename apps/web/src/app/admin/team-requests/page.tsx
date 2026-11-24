"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import type { TeamChangeRequestRow, TeamChangeStatus } from '@/lib/api/types';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { InlineAlert } from '@/components/ui/alert';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { Inbox } from 'lucide-react';

type Tab = 'PENDING' | 'HISTORY';

const STATUS_BADGE: Record<TeamChangeStatus, 'warning' | 'success' | 'danger' | 'neutral'> = {
  PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger', CANCELLED: 'neutral',
};

function RequestCard({ r, onDone }: { r: TeamChangeRequestRow; onDone: () => void }) {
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
    <Card data-testid={`request-${r.id}`}>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-sm font-semibold">
              {r.student.name}
              <span className="font-normal text-foreground-muted"> · {r.student.registerNumber}{r.student.className ? ` · ${r.student.className}` : ''}</span>
            </p>
            <p className="mt-1 text-sm">
              <Link href={`/admin/teams/${r.fromTeam.id}`} className="underline-offset-2 hover:underline">{r.fromTeam.name}</Link>
              {' → '}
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
          Requested by {r.requestedBy.name} on {new Date(r.createdAt).toLocaleDateString()}
          {r.decidedAt ? ` · decided ${new Date(r.decidedAt).toLocaleDateString()}` : ''}
        </p>
        {r.decisionNote && <p className="text-sm"><span className="text-foreground-muted">Note: </span>{r.decisionNote}</p>}
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {pending && (rejecting ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input aria-label="Reason for rejecting" placeholder="Why is this rejected? (required)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            <Button variant="outline" disabled={busy || note.trim().length < 3} onClick={() => run(() => api.rejectTeamChangeRequest(r.id, note.trim()))}>Confirm reject</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { setRejecting(false); setNote(''); }}>Cancel</Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => run(() => api.approveTeamChangeRequest(r.id))}>Approve and move</Button>
            <Button variant="outline" disabled={busy} onClick={() => setRejecting(true)}>Reject</Button>
          </div>
        ))}
      </CardContent>
    </Card>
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

  return (
    <div className="space-y-6">
      <PageHeader title="Team change requests" description="Faculty ask for a student to move teams. Approving moves the student; rejecting needs a note." />
      <div role="tablist" aria-label="Request status" className="flex gap-2">
        <Button role="tab" aria-selected={tab === 'PENDING'} variant={tab === 'PENDING' ? 'default' : 'outline'} size="sm" onClick={() => setTab('PENDING')}>
          Pending{pendingCount ? ` (${pendingCount})` : ''}
        </Button>
        <Button role="tab" aria-selected={tab === 'HISTORY'} variant={tab === 'HISTORY' ? 'default' : 'outline'} size="sm" onClick={() => setTab('HISTORY')}>History</Button>
      </div>
      {!requests ? <LoadingState message="Loading requests..." /> : requests.length === 0 ? (
        <EmptyState icon={Inbox} title={tab === 'PENDING' ? 'No pending requests' : 'No decided requests yet'} description="Requests from faculty appear here." className="min-h-[200px]" />
      ) : (
        <div className="space-y-3">{requests.map((r) => <RequestCard key={r.id} r={r} onDone={load} />)}</div>
      )}
    </div>
  );
}
