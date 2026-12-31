"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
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
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/data/tabs';

type Tab = 'PENDING' | 'HISTORY';

const STATUS_BADGE: Record<TeamChangeStatus, 'warning' | 'success' | 'danger' | 'neutral'> = {
  PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger', CANCELLED: 'neutral',
};

function RequestCard({ r, onDone, tabParam }: Readonly<{ r: TeamChangeRequestRow; onDone: () => void; tabParam: string }>) {
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = r.status === 'PENDING';
  const capacity = r.toTeam.fill;
  const available = Math.max(0, capacity.max - capacity.size);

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
    <li data-testid={`request-${r.id}`} className="rounded-xl border border-border bg-surface p-4 sm:p-5">
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
          <div>
            <h2 className="break-words font-semibold">{r.student.name}</h2>
            <p className="text-caption text-foreground-muted">{r.student.registerNumber}{r.student.className ? ` · ${r.student.className}` : ''}</p>
          </div>
          <div className="flex items-center gap-1">
            {pending && r.toTeam.fill.full && <Badge variant="danger">Target full</Badge>}
            <Badge variant={STATUS_BADGE[r.status]}>{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</Badge>
          </div>
        </div>
        <dl className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_minmax(0,1.4fr)]">
          <div className="min-w-0 rounded-lg bg-surface-sunken p-3">
            <dt className="text-caption text-foreground-muted">From team</dt>
            <dd><Link href={`/admin/teams/${r.fromTeam.id}?from=team-requests&tab=${tabParam}`} className="inline-flex min-h-11 items-center break-words font-semibold text-primary-text hover:underline">{r.fromTeam.name}</Link></dd>
          </div>
          <div aria-hidden="true" className="hidden items-center text-foreground-muted lg:flex"><ArrowRight className="size-4" /></div>
          <div className="min-w-0 rounded-lg bg-surface-sunken p-3">
            <dt className="text-caption text-foreground-muted">Destination team</dt>
            <dd><Link href={`/admin/teams/${r.toTeam.id}?from=team-requests&tab=${tabParam}`} className="inline-flex min-h-11 items-center break-words font-semibold text-primary-text hover:underline">{r.toTeam.name}</Link></dd>
            <dd className="text-caption text-foreground-muted" data-testid={`capacity-${r.id}`}>{capacity.size} of {capacity.max} places filled · {available} available now</dd>
            {pending && (available > 0
              ? <dd className="text-caption text-foreground-muted">After approval: {r.toTeam.name} {capacity.size + 1} of {capacity.max}</dd>
              : <dd className="text-caption text-warning-text" data-testid={`full-${r.id}`}>Approval is blocked until {r.toTeam.name} has space ({capacity.size} of {capacity.max} filled).</dd>)}
          </div>
          <div className="min-w-0 rounded-lg bg-surface-sunken p-3">
            <dt className="text-caption font-medium">Reason</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-sm">{r.reason}</dd>
          </div>
        </dl>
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
  const latestRequest = useRef(0);
  const currentTab = useRef(tab);
  const restored = useRef(false);
  useEffect(() => {
    if (!restored.current) {
      restored.current = true;
      if (new URLSearchParams(globalThis.location.search).get('tab') === 'history') {
        currentTab.current = 'HISTORY';
        setTab('HISTORY');
        return;
      }
    }
    const url = new URL(globalThis.location.href);
    url.searchParams.set('tab', tab === 'PENDING' ? 'pending' : 'history');
    globalThis.history.replaceState(null, '', url);
  }, [tab]);

  const load = useCallback(async () => {
    if (currentTab.current !== tab) return;
    const request = ++latestRequest.current;
    setError('');
    try {
      const res = await api.getTeamChangeRequests(tab === 'PENDING' ? 'PENDING' : undefined);
      if (request !== latestRequest.current) return;
      setRequests(tab === 'PENDING' ? res.requests : res.requests.filter((r) => r.status !== 'PENDING'));
      setPendingCount(res.pendingCount);
    } catch (e: unknown) {
      if (request !== latestRequest.current) return;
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
    requestList = <ul className="space-y-4">{requests.map((r) => <RequestCard key={r.id} r={r} onDone={load} tabParam={tab === 'PENDING' ? 'pending' : 'history'} />)}</ul>;
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Team change requests" description="Faculty ask for a student to move teams. Approving moves the student; rejecting needs a note." />
      <Tabs value={tab} onValueChange={(next) => {
        currentTab.current = next as Tab;
        latestRequest.current += 1;
        setRequests(null);
        setTab(currentTab.current);
      }}>
        <TabsList aria-label="Request status">
          <TabsTrigger value="PENDING">Pending{pendingCount ? ` (${pendingCount})` : ''}</TabsTrigger>
          <TabsTrigger value="HISTORY">History</TabsTrigger>
        </TabsList>
        <TabsContent value="PENDING">{tab === 'PENDING' && requestList}</TabsContent>
        <TabsContent value="HISTORY">{tab === 'HISTORY' && requestList}</TabsContent>
      </Tabs>
    </div>
  );
}
