"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import type { Cycle, TeamFill, TeamOverviewPage } from '@/lib/api/types';
import { Button, buttonClasses } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { InlineAlert } from '@/components/ui/alert';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/data/table';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { useListQuery } from '@/hooks/use-list-query';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

const PAGE_SIZES = [10, 20, 50, 100];
const PROJECT_LABEL: Record<string, string> = {
  PROPOSED: 'Proposed', APPROVED: 'Approved', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', REJECTED: 'Rejected',
};

function FillBadges({ fill }: Readonly<{ fill: TeamFill }>) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-sm font-medium tabular-nums">{fill.size} / {fill.max}</span>
      {fill.overLimit && <Badge variant="danger">Over limit</Badge>}
      {!fill.overLimit && fill.full && <Badge variant="info">Full</Badge>}
      {fill.incomplete && <Badge variant="warning">Incomplete (min {fill.min})</Badge>}
    </div>
  );
}

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function MemberList({ members }: Readonly<{ members: TeamOverviewPage['teams'][number]['members'] }>) {
  if (members.length === 0) return <span className="text-sm text-foreground-muted">No members</span>;
  return (
    <ul className="space-y-0.5 text-sm">
      {members.map((m) => (
        <li key={m.studentId}>
          {m.name}{m.isLeader ? ' (leader)' : ''}
          <span className="text-foreground-muted">, {m.registerNumber}{m.className ? `, ${m.className}` : ''}</span>
        </li>
      ))}
    </ul>
  );
}

function TeamRow({ team: t }: Readonly<{ team: TeamOverviewPage['teams'][number] }>) {
  const statusLabel = t.projectStatus ? (PROJECT_LABEL[t.projectStatus] ?? t.projectStatus) : 'No project';
  return (
    <TableRow data-testid={`team-row-${t.name}`}>
      <TableCell className="min-w-40">
        <Link href={`/admin/teams/${t.id}`} className="text-sm font-semibold text-foreground underline-offset-2 hover:underline">{t.name}</Link>
        <p className="mt-1 text-caption text-foreground-muted">{t.cycleName}</p>
      </TableCell>
      <TableCell className="min-w-32"><FillBadges fill={t.fill} /></TableCell>
      <TableCell className="min-w-64"><MemberList members={t.members} /></TableCell>
      <TableCell>{t.faculty.length ? t.faculty.map((f) => f.name).join(', ') : <span className="text-sm text-foreground-muted">Not assigned</span>}</TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-1">
          <Badge variant={t.projectStatus ? 'info' : 'neutral'}>{statusLabel}</Badge>
          {t.pendingRequest && <Badge variant="warning">Request pending</Badge>}
          {t.archivedAt && <Badge variant="neutral">Archived</Badge>}
        </div>
      </TableCell>
    </TableRow>
  );
}

type UpdateQuery = (changes: Record<string, string>, replace?: boolean) => void;

type ArchivedFilter = '' | 'include' | 'only';
const ARCHIVED_FILTERS: readonly string[] = ['include', 'only'];

function TeamFilters({ search, cycleId, archived, cycles, filtered, updateQuery }: Readonly<{ search: string; cycleId: string; archived: ArchivedFilter; cycles: Cycle[]; filtered: boolean; updateQuery: UpdateQuery }>) {
  return (
    <div role="search" className="flex flex-col gap-3 md:flex-row md:items-center">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground-muted" aria-hidden="true" />
        <Input
          type="search"
          aria-label="Search teams"
          placeholder="Search by team name, student name or register number"
          value={search}
          maxLength={100}
          onChange={(e) => updateQuery({ q: e.target.value })}
          className="pl-9"
        />
      </div>
      <Select aria-label="Filter by cycle" value={cycleId} onChange={(e) => updateQuery({ cycleId: e.target.value })} className="md:w-56">
        <option value="">All cycles</option>
        {cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
      <Select aria-label="Filter by archive state" value={archived} onChange={(e) => updateQuery({ archived: e.target.value })} className="md:w-44">
        <option value="">Active teams</option>
        <option value="include">Active and archived</option>
        <option value="only">Archived only</option>
      </Select>
      {filtered ? (
        <Button variant="ghost" size="sm" onClick={() => updateQuery({ q: '', cycleId: '', archived: '' })}>
          <X className="h-4 w-4" aria-hidden="true" />
          Clear
        </Button>
      ) : null}
    </div>
  );
}

function TeamsTable({ teams, filtered, fetching }: Readonly<{ teams: TeamOverviewPage['teams']; filtered: boolean; fetching: boolean }>) {
  if (teams.length === 0) {
    return (
      <div>
        <EmptyState
          title={filtered ? 'No matching teams' : 'No teams yet'}
          description={filtered ? 'Try a different search or clear the filters.' : 'Create teams in bulk from a spreadsheet, or add one team.'}
          action={filtered ? undefined : <Link href="/admin/teams/create" className={buttonClasses()}>Create teams in bulk</Link>}
        />
      </div>
    );
  }
  return (
    <div>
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
            {teams.map((t) => <TeamRow key={t.id} team={t} />)}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

/** All teams with their members, faculty and status. Search and cycle filter run on the server. */
export default function AdminTeamsPage() {
  const router = useRouter();
  const { query, page, pageSize, updateQuery } = useListQuery(PAGE_SIZES, 20);
  const search = query.get('q') ?? '';
  const rawCycleId = query.get('cycleId') ?? '';
  const cycleId = UUID_RE.test(rawCycleId) ? rawCycleId : '';
  const rawArchived = query.get('archived') ?? '';
  const archived: ArchivedFilter = ARCHIVED_FILTERS.includes(rawArchived) ? (rawArchived as ArchivedFilter) : '';
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const debouncedSearch = useDebouncedValue(search.trim(), 300);

  const [result, setResult] = useState<TeamOverviewPage | null>(null);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  const requestSeq = useRef(0);

  useEffect(() => { api.getCycles().then((d) => setCycles(d.cycles)).catch(() => setCycles([])); }, []);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setFetching(true);
    setError('');
    try {
      const res = await api.getTeamOverview({ q: debouncedSearch, cycleId, page, pageSize, archived: archived || undefined });
      if (seq !== requestSeq.current) return;
      setResult(res);
      const last = Math.max(1, Math.ceil(res.total / res.pageSize));
      if (res.page > last) updateQuery({ page: String(last) }, true);
    } catch (e: unknown) {
      if (seq !== requestSeq.current) return;
      setError(e instanceof ApiError ? e.message : 'Failed to load teams.');
    } finally {
      if (seq === requestSeq.current) setFetching(false);
    }
  }, [debouncedSearch, cycleId, archived, page, pageSize, updateQuery]);

  useEffect(() => { load(); }, [load]);

  const filtered = Boolean(debouncedSearch || cycleId || archived);
  if (error && !result) return <ErrorState message={error} onRetry={load} />;
  if (!result) return <LoadingState message="Loading teams..." />;

  const { teams, total } = result;
  const totalPages = Math.max(1, Math.ceil(total / result.pageSize));
  const from = total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const to = Math.min(total, result.page * result.pageSize);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teams"
        description={`Team size is ${result.settings.minTeamSize} to ${result.settings.maxTeamSize} students.`}
      >
        <Button variant="outline" onClick={() => router.push('/admin/teams/create')}>
          Create teams in bulk
        </Button>
        <Button onClick={() => router.push('/admin/teams/new')}>
          Create team
        </Button>
      </PageHeader>

      <TeamFilters search={search} cycleId={cycleId} archived={archived} cycles={cycles} filtered={filtered} updateQuery={updateQuery} />

      {error && <InlineAlert tone="danger">{error}</InlineAlert>}

      <TeamsTable teams={teams} filtered={filtered} fetching={fetching} />

      <nav aria-label="Pagination" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-foreground-muted" aria-live="polite">
          {total === 0 ? '0 teams' : `Showing ${from}–${to} of ${total.toLocaleString()} teams`}
        </p>
        <div className="flex items-center gap-3">
          <Select aria-label="Rows per page" value={String(pageSize)} onChange={(e) => updateQuery({ pageSize: e.target.value })} className="w-32">
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} / page</option>)}
          </Select>
          <Button variant="outline" size="sm" disabled={result.page <= 1 || fetching} onClick={() => updateQuery({ page: String(result.page - 1) }, true)} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <span className="text-sm text-foreground-muted">Page {result.page} of {totalPages}</span>
          <Button variant="outline" size="sm" disabled={result.page >= totalPages || fetching} onClick={() => updateQuery({ page: String(result.page + 1) }, true)} aria-label="Next page">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </nav>
    </div>
  );
}
