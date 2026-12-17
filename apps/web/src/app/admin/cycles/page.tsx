"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { Cycle, EditAccessRequestRow, EditAccessStatus } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { InlineAlert } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { CreateCycleDialog } from '@/components/admin/create-cycle-dialog';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/data/table';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/data/tabs';
import { formatDateTimeLocal } from '@/lib/datetime';

type Tab = 'PENDING' | 'HISTORY';

const STATUS_BADGE: Record<EditAccessStatus, 'warning' | 'success' | 'danger' | 'neutral'> = {
  PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger', CANCELLED: 'neutral',
};

function AccessCard({ r, onDone, stale }: Readonly<{ r: EditAccessRequestRow; onDone: () => void; stale?: boolean }>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = r.status === 'PENDING';
  const locked = busy || !!stale;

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

  let outcome = r.status.charAt(0) + r.status.slice(1).toLowerCase();
  if (r.status === 'APPROVED') outcome = r.live ? `Open until ${formatDateTimeLocal(r.expiresAt ?? '')}` : 'Approved (expired)';

  return (
    <li data-testid={`edit-access-${r.id}`} className="rounded-xl border border-border bg-surface p-4 sm:p-5">
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="break-words font-semibold">{r.student.name}</h3>
            <p className="text-caption text-foreground-muted">
              {r.student.registerNumber}{r.teamName ? ` · ${r.teamName}` : ''}{r.cycleName ? ` · ${r.cycleName}` : ''}
            </p>
          </div>
          <Badge variant={STATUS_BADGE[r.status]}>{outcome}</Badge>
        </div>
        <p className="whitespace-pre-wrap break-words rounded-lg bg-surface-sunken p-3 text-sm">{r.reason}</p>
        <p className="text-caption text-foreground-muted">
          Asked {formatDateTimeLocal(r.createdAt)}
          {r.decidedAt ? `, decided ${formatDateTimeLocal(r.decidedAt)}` : ''}
          {r.durationMinutes ? ` · ${r.durationMinutes} minutes` : ''}
        </p>
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {pending && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button aria-label={`Allow ${r.student.name} 15 minutes`} disabled={locked} onClick={() => run(() => api.approveEditAccess(r.id, 15))}>Allow 15 minutes</Button>
            <Button variant="outline" aria-label={`Allow ${r.student.name} 30 minutes`} disabled={locked} onClick={() => run(() => api.approveEditAccess(r.id, 30))}>Allow 30 minutes</Button>
            <Button variant="ghost" aria-label={`Reject request from ${r.student.name}`} disabled={locked} onClick={() => run(() => api.rejectEditAccess(r.id))}>Reject</Button>
          </div>
        )}
      </div>
    </li>
  );
}

function EditAccessPanel() {
  const [tab, setTab] = useState<Tab>('PENDING');
  const [requests, setRequests] = useState<EditAccessRequestRow[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const latest = useRef(0);
  const tabRef = useRef<Tab>('PENDING');

  const load = useCallback(async (which: Tab = tabRef.current) => {
    const seq = ++latest.current;
    setError('');
    try {
      const res = await api.getEditAccessRequests(which === 'PENDING' ? 'PENDING' : 'DECIDED');
      if (seq !== latest.current) return;
      setRequests(res.requests);
      setNextCursor(res.nextCursor);
      setPendingCount(res.pendingCount);
    } catch (e: unknown) {
      if (seq !== latest.current) return;
      setError(e instanceof ApiError ? e.message : 'Failed to load requests.');
    }
  }, []);

  // Always refresh whichever tab is selected now, not the one an action started on.
  const refresh = useCallback(() => load(tabRef.current), [load]);

  useEffect(() => { setRequests(null); setNextCursor(null); void load(tab); }, [tab, load]);

  async function loadMore() {
    if (!nextCursor) return;
    const seq = latest.current;
    setLoadingMore(true);
    setError('');
    try {
      const res = await api.getEditAccessRequests(tab === 'PENDING' ? 'PENDING' : 'DECIDED', nextCursor);
      if (seq !== latest.current) return;
      setRequests((prev) => [...(prev ?? []), ...res.requests]);
      setNextCursor(res.nextCursor);
    } catch (e: unknown) {
      if (seq !== latest.current) return;
      setError(e instanceof ApiError ? e.message : 'Failed to load more requests.');
    } finally {
      setLoadingMore(false);
    }
  }

  let body: React.ReactNode;
  if (error && !requests) body = <ErrorState message={error} onRetry={refresh} />;
  else if (!requests) body = <LoadingState message="Loading requests..." />;
  else if (requests.length === 0) {
    body = <EmptyState title={tab === 'PENDING' ? 'No pending requests' : 'No decided requests yet'} description="Students in a past cycle can ask for a short edit window. Requests appear here." />;
  } else {
    body = (
      <div className="space-y-4">
        {error && (
          <InlineAlert tone="danger" action={<Button size="sm" variant="outline" onClick={refresh}>Retry</Button>}>
            {error} This list may be out of date, so decisions are paused until it reloads.
          </InlineAlert>
        )}
        <ul className="space-y-4">{requests.map((r) => <AccessCard key={r.id} r={r} onDone={refresh} stale={!!error} />)}</ul>
        {nextCursor && <Button variant="outline" loading={loadingMore} disabled={!!error} onClick={loadMore}>Load more</Button>}
      </div>
    );
  }

  return (
    <section aria-labelledby="edit-access-heading" className="space-y-4">
      <div>
        <h2 id="edit-access-heading" className="text-h2">Edit access requests</h2>
        <p className="text-body-sm text-foreground-muted">Students in a past cycle are read-only. Allow a short window (15 or 30 minutes) and it closes by itself.</p>
      </div>
      <Tabs value={tab} onValueChange={(next) => { latest.current += 1; tabRef.current = next as Tab; setRequests(null); setTab(next as Tab); }}>
        <TabsList aria-label="Request status">
          <TabsTrigger value="PENDING">Pending{pendingCount ? ` (${pendingCount})` : ''}</TabsTrigger>
          <TabsTrigger value="HISTORY">History</TabsTrigger>
        </TabsList>
        <TabsContent value="PENDING">{tab === 'PENDING' && body}</TabsContent>
        <TabsContent value="HISTORY">{tab === 'HISTORY' && body}</TabsContent>
      </Tabs>
    </section>
  );
}

/** Admin-only: create cycles, switch the running one, and approve short edit windows for past-cycle students. */
export default function CyclesPage() {
  const [cycles, setCycles] = useState<Cycle[] | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<Cycle | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState('');
  const latest = useRef(0);
  const summaryRef = useRef<HTMLParagraphElement>(null);

  const load = useCallback(async () => {
    const seq = ++latest.current;
    setError('');
    try {
      const res = await api.getCycles();
      if (seq !== latest.current) return; // a newer reload is in flight; drop this older answer
      setCycles(res.cycles);
      setCurrentId(res.currentCycleId);
    } catch (e: unknown) {
      if (seq !== latest.current) return;
      setError(e instanceof ApiError ? e.message : 'Failed to load cycles.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function confirmSwitch() {
    if (!target) return;
    setSwitching(true);
    setSwitchError('');
    try {
      await api.activateCycle(target.id);
      setTarget(null);
      await load();
      summaryRef.current?.focus();
    } catch (e: unknown) {
      setSwitchError(e instanceof ApiError ? e.message : 'Could not switch the cycle.');
    } finally {
      setSwitching(false);
    }
  }

  if (error && !cycles) return <ErrorState message={error} onRetry={load} />;
  if (!cycles) return <LoadingState message="Loading cycles..." />;

  const current = cycles.find((c) => c.id === currentId);

  return (
    <div className="space-y-8">
      <PageHeader title="Cycles" description="One cycle runs at a time. New teams and changes go to it automatically.">
        <CreateCycleDialog onCreated={load} />
      </PageHeader>

      <section aria-labelledby="cycle-list-heading" className="space-y-3">
        <h2 id="cycle-list-heading" className="text-h2">All cycles</h2>
        {error && (
          <InlineAlert tone="danger" action={<Button size="sm" variant="outline" onClick={load}>Retry</Button>}>
            {error} The list below may be out of date.
          </InlineAlert>
        )}
        <p ref={summaryRef} tabIndex={-1} data-testid="current-cycle" className="text-body-sm text-foreground-muted outline-none">
          {current ? <>Current cycle: <strong className="text-foreground">{current.name}</strong>.</> : 'No cycle is current yet. Create one to start adding teams.'}
        </p>
        {cycles.length === 0 ? (
          <EmptyState title="No cycles yet" description="Create your first cycle. It becomes the current one." />
        ) : (
          <Table label="Cycles" dense>
            <TableHeader>
              <TableRow>
                <TableHead>Cycle</TableHead>
                <TableHead>Year</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Status</TableHead>
                <TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cycles.map((c) => (
                <TableRow key={c.id} data-testid={`cycle-row-${c.id}`}>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell>{c.academicYear}</TableCell>
                  <TableCell>{c.department}</TableCell>
                  <TableCell>{c.id === currentId ? <Badge variant="success">Current</Badge> : <StatusBadge status={c.status} showIcon={false} />}</TableCell>
                  <TableCell>
                    {c.id !== currentId && (
                      <Button size="sm" variant="outline" aria-label={`Make ${c.name} the current cycle`} onClick={() => { setSwitchError(''); setTarget(c); }}>Make current</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <EditAccessPanel />

      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => { if (!o) setTarget(null); }}
        title={`Make ${target?.name ?? 'this cycle'} current?`}
        description="New teams and changes will go to this cycle. Students and faculty of the old cycle keep their data and can still view it, but it becomes read-only for them."
        confirmLabel="Make current"
        loading={switching}
        error={switchError}
        onConfirm={confirmSwitch}
      />
    </div>
  );
}
