"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import type { Cycle, TeamFill, TeamOverviewPage } from '@/lib/api/types';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { InlineAlert } from '@/components/ui/alert';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/data/table';
import { ArrowLeft, ChevronLeft, ChevronRight, Plus, Search, Upload, UsersRound, X } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

const PAGE_SIZES = [10, 20, 50, 100];
const PROJECT_LABEL: Record<string, string> = {
  PROPOSED: 'Proposed', APPROVED: 'Approved', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', REJECTED: 'Rejected',
};

function FillBadges({ fill }: { fill: TeamFill }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-sm font-medium tabular-nums">{fill.size} / {fill.max}</span>
      {fill.overLimit && <Badge variant="danger">Over limit</Badge>}
      {!fill.overLimit && fill.full && <Badge variant="info">Full</Badge>}
      {fill.incomplete && <Badge variant="warning">Incomplete (min {fill.min})</Badge>}
    </div>
  );
}

/** All teams with their members, faculty and status. Search and cycle filter run on the server. */
export default function AdminTeamsPage() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [cycleId, setCycleId] = useState('');
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const debouncedSearch = useDebouncedValue(search.trim(), 300);

  const [result, setResult] = useState<TeamOverviewPage | null>(null);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  const requestSeq = useRef(0);

  useEffect(() => { setPage(1); }, [debouncedSearch, cycleId, pageSize]);
  useEffect(() => { api.getCycles().then((d) => setCycles(d.cycles)).catch(() => setCycles([])); }, []);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setFetching(true);
    setError('');
    try {
      const res = await api.getTeamOverview({ q: debouncedSearch, cycleId, page, pageSize });
      if (seq !== requestSeq.current) return;
      setResult(res);
      const last = Math.max(1, Math.ceil(res.total / res.pageSize));
      if (res.page > last) setPage(last);
    } catch (e: unknown) {
      if (seq !== requestSeq.current) return;
      setError(e instanceof ApiError ? e.message : 'Failed to load teams.');
    } finally {
      if (seq === requestSeq.current) setFetching(false);
    }
  }, [debouncedSearch, cycleId, page, pageSize]);

  useEffect(() => { load(); }, [load]);

  const filtered = Boolean(debouncedSearch || cycleId);
  if (error && !result) return <ErrorState message={error} onRetry={load} />;
  if (!result) return <LoadingState message="Loading teams..." />;

  const { teams, total } = result;
  const totalPages = Math.max(1, Math.ceil(total / result.pageSize));
  const from = total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const to = Math.min(total, result.page * result.pageSize);

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/dashboard')} className="-ml-3">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader
        title="Teams"
        description={`Members, faculty and status for every team. Team size is ${result.settings.minTeamSize} to ${result.settings.maxTeamSize} students.`}
      >
        <Button variant="outline" onClick={() => router.push('/admin/teams/create')}>
          <Upload className="h-4 w-4" aria-hidden="true" />
          Create teams (bulk)
        </Button>
        <Button onClick={() => router.push('/admin/teams/new')}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Create team
        </Button>
      </PageHeader>

      <div role="search" className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground-muted" aria-hidden="true" />
          <Input
            type="search"
            aria-label="Search teams"
            placeholder="Search by team name, student name or register number"
            value={search}
            maxLength={100}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select aria-label="Filter by cycle" value={cycleId} onChange={(e) => setCycleId(e.target.value)} className="md:w-56">
          <option value="">All cycles</option>
          {cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        {filtered ? (
          <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setCycleId(''); }}>
            <X className="h-4 w-4" aria-hidden="true" />
            Clear
          </Button>
        ) : null}
      </div>

      {error && <InlineAlert tone="danger">{error}</InlineAlert>}

      <Card>
        <CardContent className="p-0">
          {teams.length === 0 ? (
            <EmptyState
              icon={UsersRound}
              title={filtered ? 'No matching teams' : 'No teams yet'}
              description={filtered ? 'Try a different search or clear the filters.' : 'Create teams one by one or in bulk.'}
              className="min-h-[240px] border-none"
            />
          ) : (
            <div className={fetching ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={fetching}>
              <Table label="Teams">
                <TableHeader>
                  <TableRow>
                    <TableHead>Team</TableHead>
                    <TableHead>Size</TableHead>
                    <TableHead>Members</TableHead>
                    <TableHead>Faculty</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {teams.map((t) => (
                    <TableRow key={t.id} data-testid={`team-row-${t.name}`}>
                      <TableCell>
                        <Link href={`/admin/teams/${t.id}`} className="text-sm font-semibold text-foreground underline-offset-2 hover:underline">{t.name}</Link>
                        <p className="mt-1 text-caption text-foreground-muted">{t.cycleName}</p>
                      </TableCell>
                      <TableCell><FillBadges fill={t.fill} /></TableCell>
                      <TableCell>
                        {t.members.length === 0 ? (
                          <span className="text-sm text-foreground-muted">No members</span>
                        ) : (
                          <ul className="space-y-0.5 text-sm">
                            {t.members.map((m) => (
                              <li key={m.studentId}>
                                {m.name}{m.isLeader ? ' (leader)' : ''}
                                <span className="text-foreground-muted"> · {m.registerNumber}{m.className ? ` · ${m.className}` : ''}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </TableCell>
                      <TableCell>{t.faculty.length ? t.faculty.map((f) => f.name).join(', ') : <span className="text-sm text-foreground-muted">Not assigned</span>}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant={t.projectStatus ? 'info' : 'neutral'}>{t.projectStatus ? PROJECT_LABEL[t.projectStatus] ?? t.projectStatus : 'No project'}</Badge>
                          {t.pendingRequest && <Badge variant="warning">Request pending</Badge>}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <nav aria-label="Pagination" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-foreground-muted" aria-live="polite">
          {total === 0 ? '0 teams' : `Showing ${from}–${to} of ${total.toLocaleString()} teams`}
        </p>
        <div className="flex items-center gap-3">
          <Select aria-label="Rows per page" value={String(pageSize)} onChange={(e) => setPageSize(Number(e.target.value))} className="w-28">
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} / page</option>)}
          </Select>
          <Button variant="outline" size="sm" disabled={result.page <= 1 || fetching} onClick={() => setPage(result.page - 1)} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <span className="text-sm text-foreground-muted">Page {result.page} of {totalPages}</span>
          <Button variant="outline" size="sm" disabled={result.page >= totalPages || fetching} onClick={() => setPage(result.page + 1)} aria-label="Next page">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </nav>
    </div>
  );
}
