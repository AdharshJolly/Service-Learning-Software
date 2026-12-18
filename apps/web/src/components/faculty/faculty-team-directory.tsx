'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { FacultyOverviewTeam } from '@/lib/api/types';
import { formatInstantDate } from '@/lib/datetime';
import { Section } from '@/components/layout/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';

const PAGE_SIZE = 10;
const COLUMNS = 'md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.25fr)_auto]';

type DirectoryOptions = {
  search: string;
  sort: 'recent' | 'name' | 'pending';
  attentionOnly: boolean;
  page: number;
};

function readOptions(): DirectoryOptions {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const sort = params.get('sort');
  const page = Number(params.get('page'));
  return {
    search: params.get('team') ?? '',
    sort: sort === 'name' || sort === 'pending' ? sort : 'recent',
    attentionOnly: params.get('attention') === '1',
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

function communityLabel(team: FacultyOverviewTeam): string {
  if (!team.project) return 'Community: n/a';
  return team.hasCommunity ? 'Community registered' : 'No community yet';
}

function compareTeams(sort: DirectoryOptions['sort'], a: FacultyOverviewTeam, b: FacultyOverviewTeam) {
  const byName = a.name.localeCompare(b.name, undefined, { numeric: true });
  if (sort === 'name') return byName;
  if (sort === 'pending') return b.pendingReviews - a.pendingReviews || byName;
  return (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '') || byName;
}

export function FacultyTeamDirectory({ teams, onClose }: Readonly<{ teams: FacultyOverviewTeam[]; onClose: () => void }>) {
  const [options, setOptions] = useState(readOptions);
  const search = options.search.trim().toLocaleLowerCase();
  const matches = teams.filter((team) => {
    const matchesSearch = !search || team.name.toLocaleLowerCase().includes(search) || team.project?.title.toLocaleLowerCase().includes(search);
    return matchesSearch && (!options.attentionOnly || team.attention.length > 0);
  }).sort((a, b) => compareTeams(options.sort, a, b));
  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const page = Math.min(options.page, pageCount);
  const offset = (page - 1) * PAGE_SIZE;
  const visible = matches.slice(offset, offset + PAGE_SIZE);

  function updateOptions(changes: Partial<DirectoryOptions>) {
    const next = { ...options, page: 1, ...changes };
    const url = new URL(window.location.href);
    const values = {
      team: next.search,
      sort: next.sort === 'recent' ? '' : next.sort,
      attention: next.attentionOnly ? '1' : '',
      page: next.page === 1 ? '' : String(next.page),
    };
    for (const [key, value] of Object.entries(values)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.replaceState(null, '', url);
    setOptions(next);
  }

  function goToPage(nextPage: number) {
    updateOptions({ page: nextPage });
    const directory = document.getElementById('faculty-teams');
    directory?.focus({ preventScroll: true });
    directory?.scrollIntoView?.({ block: 'start' });
  }

  return (
    <Section id="faculty-teams" tabIndex={-1} title="Browse teams" description={`${teams.length} assigned teams`} className="scroll-mt-4 rounded-2xl border border-border bg-surface p-4 sm:p-5"
      actions={<Button variant="outline" size="sm" onClick={onClose}>Back to recent teams</Button>}>
      <div className="grid grid-cols-2 gap-3 border-b border-border pb-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Field label="Search teams" className="col-span-2 sm:col-span-1">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-foreground-muted" />
            <Input type="search" className="pl-9" value={options.search} onChange={(event) => updateOptions({ search: event.target.value })} placeholder="Team or project name" />
          </div>
        </Field>
        <Field label="Show">
          <Select value={options.attentionOnly ? 'attention' : 'all'} onChange={(event) => updateOptions({ attentionOnly: event.target.value === 'attention' })}>
            <option value="all">All teams</option>
            <option value="attention">Needs attention</option>
          </Select>
        </Field>
        <Field label="Sort by">
          <Select value={options.sort} onChange={(event) => updateOptions({ sort: event.target.value as DirectoryOptions['sort'] })}>
            <option value="recent">Recent activity</option>
            <option value="name">Team name</option>
            <option value="pending">Most reviews waiting</option>
          </Select>
        </Field>
      </div>
      {visible.length === 0 ? (
        <EmptyState title="No matching teams" description="Try a different search or show all teams." role="status" />
      ) : (
        <>
          <div aria-hidden="true" className={`hidden gap-4 border-b border-border bg-surface-sunken px-3 py-2 text-caption font-medium text-foreground-muted md:grid ${COLUMNS}`}>
            <span>Team / Project</span><span>Project status</span><span>Weekly progress</span><span>Last activity</span>
          </div>
          <ul className="divide-y divide-border" data-testid="overview-teams">
            {visible.map((team) => {
              const attention = team.attention.length;
              const activity = formatInstantDate(team.lastActivityAt);
              return (
                <li key={team.teamId} data-testid="overview-team" data-team-id={team.teamId} className={`grid min-w-0 grid-cols-2 items-start gap-x-3 gap-y-2 py-3 text-sm md:items-center md:gap-4 md:px-3 ${COLUMNS}`}>
                  <div className="min-w-0">
                    <Link href={`/faculty/teams/${team.teamId}`} className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-sm py-1 font-semibold text-primary-text hover:underline md:min-h-8">
                      <span className="min-w-0 break-words">{team.name}</span>
                      <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                    </Link>
                    {team.project && <p className="break-words text-caption text-foreground-muted">{team.project.title}</p>}
                  </div>
                  <div className="min-w-0 space-y-1">
                    {team.project ? <StatusBadge status={team.project.status} showIcon={false} /> : <span className="text-sm text-foreground-muted">No project yet</span>}
                    <p className="text-caption text-foreground-muted" data-testid="team-community">
                      {communityLabel(team)}
                    </p>
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="tabular text-caption text-foreground-muted" data-testid="team-weekly">
                      <span className="md:hidden">Weekly · </span>{team.weekly.reviewed}/{team.weekly.expected} reviewed
                      {team.pendingReviews > 0 ? `, ${team.pendingReviews} awaiting review` : ''}
                      {team.weekly.needsRevision > 0 ? `, ${team.weekly.needsRevision} in revision` : ''}
                      {team.weekly.missing > 0 ? `, ${team.weekly.missing} missing` : ''}
                    </p>
                    {attention > 0 && <Badge variant="warning" className="h-auto whitespace-normal" data-testid="team-attention-count">{attention} {attention === 1 ? 'item needs' : 'items need'} attention</Badge>}
                  </div>
                  <p className="text-caption text-foreground-muted">
                    {activity ? <><span className="md:sr-only">Last activity </span><time dateTime={team.lastActivityAt ?? undefined}>{activity}</time></> : 'No activity yet'}
                  </p>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-3">
            <output className="tabular text-caption text-foreground-muted">
              {matches.length === 1 ? '1 matching team' : `Showing ${offset + 1}–${offset + visible.length} of ${matches.length} teams`}
            </output>
            {pageCount > 1 && (
              <nav aria-label="Team pagination" className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="icon" onClick={() => goToPage(page - 1)} disabled={page <= 1} aria-label="Previous page"><ChevronLeft className="size-4" aria-hidden="true" /></Button>
                <p className="tabular text-caption text-foreground-muted">Page {page} of {pageCount}</p>
                <Button variant="outline" size="icon" onClick={() => goToPage(page + 1)} disabled={page >= pageCount} aria-label="Next page"><ChevronRight className="size-4" aria-hidden="true" /></Button>
              </nav>
            )}
          </div>
        </>
      )}
    </Section>
  );
}
