"use client";

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import type { FacultyOverview } from '@/lib/api/types';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClasses } from '@/components/ui/button';
import { InlineAlert } from '@/components/ui/alert';
import { PageHeader } from '@/components/layout/page-header';
import { Section } from '@/components/layout/section';
import { PortalIcon } from '@/components/ui/portal-icon';
import { ArrowRight, CheckCircle2, Search, Users, FolderKanban, ClipboardCheck, AlertCircle } from 'lucide-react';
import { StatGrid, type StatGridItem } from '@/components/data/stat-grid';
import { OverviewSkeleton } from '@/components/student/dashboard-skeleton';
import { greetingFor } from '@/lib/greeting';
import { BarChart } from '@/components/ui/charts';
import { ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/select';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/status-badge';
import { facultyAttentionAction, facultyAttentionTarget } from '@/lib/faculty-attention';
import { formatInstantDate } from '@/lib/datetime';
import { cn } from '@/lib/utils';
import { FacultyTeamDirectory } from './faculty-team-directory';

const fmt = (iso?: string | null) => (iso ? formatInstantDate(iso) : null);
const DASHBOARD_QUEUE_LIMIT = 4;
const RECENT_TEAM_LIMIT = 3;
type QueueFilter = 'all' | 'faculty' | 'follow-up';

const itemsNeedAttention = (n: number) => `${n} ${n === 1 ? 'item needs' : 'items need'} attention`;

/** A team can have several items; naming the team count lets the list reconcile with the "teams needing attention" figure. */
function attentionSummary(items: { teamId: string }[]): string {
  const teams = new Set(items.map((item) => item.teamId)).size;
  return teams < items.length ? `${itemsNeedAttention(items.length)} across ${teams} ${teams === 1 ? 'team' : 'teams'}` : itemsNeedAttention(items.length);
}

const VIEW = {
  dashboard: { title: 'Faculty dashboard', description: 'Review submissions and keep track of your assigned teams.' },
  reviews: { title: 'Review queue', description: 'Find proposals and weekly updates that need a decision, or check what teams still owe.' },
  teams: { title: 'Your teams', description: 'Open a team to see its project, weekly reports, field visits and evidence.' },
} as const;

function facultyStats(summary: FacultyOverview['summary']): StatGridItem[] {
  return [
    { href: '/faculty/teams', testId: 'stat-total-teams', label: 'Total teams', value: summary.totalTeams, icon: Users, tone: 'primary', hint: 'Assigned to you' },
    {
      testId: 'stat-active-projects', label: 'Active projects', value: summary.activeProjects, icon: FolderKanban, tone: 'success',
      hint: summary.teamsWithoutActiveProject ? `${summary.teamsWithoutActiveProject} without an active project` : 'All teams running',
    },
    {
      href: '/faculty/reviews', testId: 'stat-pending-reviews', label: 'Pending weekly reviews', value: summary.pendingReviews, icon: ClipboardCheck,
      tone: summary.pendingReviews > 0 ? 'warning' : 'success', hint: summary.pendingReviews > 0 ? 'Waiting for your decision' : 'All caught up',
    },
    {
      href: '/faculty/reviews?queue=all', testId: 'stat-needs-attention', label: 'Teams needing attention', value: summary.teamsNeedingAttention, icon: AlertCircle,
      tone: summary.teamsNeedingAttention > 0 ? 'danger' : 'success', hint: summary.teamsNeedingAttention > 0 ? 'View all attention items' : 'Nothing overdue',
    },
  ];
}

function FacultySnapshot({ teams }: Readonly<Pick<FacultyOverview, 'teams'>>) {
  const totals = teams.reduce((total, team) => ({
    reviewed: total.reviewed + team.weekly.reviewed,
    pending: total.pending + team.pendingReviews,
    revision: total.revision + team.weekly.needsRevision,
    missing: total.missing + team.weekly.missing,
  }), { reviewed: 0, pending: 0, revision: 0, missing: 0 });
  return (
    <Section icon="progress" title="Review progress" className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      {teams.length > 0 && (
        <div>
          <h3 className="mb-3 text-sm font-semibold">Weekly review status</h3>
          <BarChart label="Weekly updates by review status" height={72} emptyText="No weekly updates yet." data={[
            { label: 'Reviewed', value: totals.reviewed },
            { label: 'Awaiting review', value: totals.pending },
            { label: 'In revision', value: totals.revision },
            { label: 'Missing', value: totals.missing },
          ]} />
        </div>
      )}
    </Section>
  );
}

type Team = FacultyOverview['teams'][number];
type AttentionItem = FacultyOverview['attention'][number];

const sinceNote = (since?: string | null) => (fmt(since) ? ` (since ${fmt(since)})` : '');

function teamsDescription(count: number, dashboard: boolean): string {
  if (dashboard && count > RECENT_TEAM_LIMIT) return `${RECENT_TEAM_LIMIT} most recently active of ${count} assigned`;
  return `${count} assigned ${count === 1 ? 'team' : 'teams'}`;
}

/** Maps the `queue` URL parameter to a known filter; URL text never flows into state or links. */
function queueFromParam(value: string | null): QueueFilter | null {
  if (value === 'all' || value === 'faculty' || value === 'follow-up') return value;
  return null;
}

function communityText(team: Team): string {
  if (!team.project) return 'Community: n/a';
  return team.hasCommunity ? 'Community registered' : 'No community yet';
}

function weeklyText(team: Team): string {
  const parts = [`Weekly: ${team.weekly.reviewed}/${team.weekly.expected} reviewed`];
  if (team.pendingReviews > 0) parts.push(`${team.pendingReviews} awaiting review`);
  if (team.weekly.needsRevision > 0) parts.push(`${team.weekly.needsRevision} in revision`);
  if (team.weekly.missing > 0) parts.push(`${team.weekly.missing} missing`);
  return parts.join(', ');
}

function AttentionPanel({ dashboard, attention, queue, queueItems, visibleQueue, facultyCount, followUpCount, selectQueue }: Readonly<{
  dashboard: boolean; attention: AttentionItem[]; queue: QueueFilter; queueItems: AttentionItem[]; visibleQueue: AttentionItem[];
  facultyCount: number; followUpCount: number; selectQueue: (next: QueueFilter) => void;
}>) {
  const facultyItems = { length: facultyCount };
  const followUpItems = { length: followUpCount };
                return (<div data-testid="overview-attention" className={cn('rounded-2xl border bg-surface p-4 sm:p-5', dashboard ? 'border-primary/25 shadow-elev-1' : 'border-border shadow-elev-1')}>
                <Section icon="attention" id="attention" title="Needs attention" description={attention.length ? attentionSummary(attention) : undefined} actions={attention.length ? (
                  <Select aria-label="Filter attention items" value={queue} onChange={(event) => selectQueue(event.target.value as QueueFilter)} className="max-w-full sm:w-56">
                    <option value="all">All items ({attention.length})</option>
                    <option value="faculty">Faculty action ({facultyItems.length})</option>
                    <option value="follow-up">Team follow-up ({followUpItems.length})</option>
                  </Select>
                ) : undefined}>
                  {attention.length === 0 && (
                    <p className="flex items-center gap-2 rounded-lg bg-success-subtle p-3 text-sm font-medium text-success-text">
                      <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />Nothing needs your attention right now.
                    </p>
                  )}
                  {attention.length > 0 && queueItems.length === 0 && (
                    <output className="block text-sm text-foreground-muted">There are no items in this view.</output>
                  )}
                  {queueItems.length > 0 && (
                    <ul className={cn('divide-y divide-border', dashboard ? 'border-y border-border' : 'rounded-lg border border-border bg-surface')}>
                      {visibleQueue.map((a, i) => {
                        const action = facultyAttentionAction(a.code);
                        return (
                          <li
                            key={`${a.teamId}-${a.code}-${a.weekNumber ?? i}`}
                            data-testid="overview-attention-item"
                            data-code={a.code}
                            data-team-id={a.teamId}
                            className={cn('flex flex-col justify-between gap-2 py-3 text-sm sm:flex-row sm:items-center sm:gap-4', !dashboard && 'px-3 sm:px-4')}
                          >
                            <div className="min-w-0 space-y-0.5 break-words">
                              {dashboard && <p className={cn('text-caption font-medium', action.requiresFaculty ? 'text-primary-text' : 'text-foreground-muted')}>{action.requiresFaculty ? 'Faculty action' : 'Team follow-up'}</p>}
                              <p className="font-semibold text-foreground">{a.teamName}{a.projectTitle ? <span className="font-normal text-foreground-muted"> · {a.projectTitle}</span> : null}</p>
                              <p className="max-w-prose text-foreground-muted">{a.message}{sinceNote(a.since)}</p>
                            </div>
                            <Link href={`/faculty/teams/${a.teamId}${facultyAttentionTarget(a.weekNumber)}`} className={cn(buttonClasses(dashboard || !action.requiresFaculty ? 'outline' : 'primary', 'sm'), 'h-auto min-h-11 shrink-0 self-start whitespace-normal py-2 sm:self-auto')}>
                              {action.label}{dashboard && <ArrowRight className="size-4 shrink-0" aria-hidden="true" />}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {dashboard && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3">
                      {queueItems.length > visibleQueue.length && <p className="text-caption text-foreground-muted">Showing {visibleQueue.length} of {queueItems.length} items</p>}
                      <Link href={`/faculty/reviews${REVIEW_QUEUE_QUERY[queue]}`} className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-primary-text hover:underline">
                        Open review queue <ArrowRight className="size-4" aria-hidden="true" />
                      </Link>
                    </div>
                  )}
                </Section>
              </div>);
}

function TeamsPanel({ dashboard, browse, teams, listedTeams, teamSearch, setTeamSearch, showBrowser }: Readonly<{
  dashboard: boolean; browse: boolean; teams: Team[]; listedTeams: Team[]; teamSearch: string;
  setTeamSearch: (value: string) => void; showBrowser: (open: boolean) => void;
}>) {
                if (dashboard && browse) {
    return (
                <FacultyTeamDirectory teams={teams} onClose={() => showBrowser(false)} />
    );
  }
  return (
                <Section icon="teams" id="faculty-teams" tabIndex={-1} title={dashboard ? 'Your teams' : 'Team directory'} description={teamsDescription(teams.length, dashboard)} className={cn('scroll-mt-4', dashboard && 'rounded-2xl border border-border bg-surface p-4 sm:p-5')} actions={dashboard ? (
                  <Link href="/faculty/teams" className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-primary-text hover:underline">
                    View all teams <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                ) : undefined}>
                  {!dashboard && (
                    <Field label="Search teams" className="mb-4 max-w-md">
                      <Input type="search" value={teamSearch} onChange={(event) => setTeamSearch(event.target.value)} placeholder="Team or project name" />
                    </Field>
                  )}
                  {listedTeams.length === 0 && (
                    <EmptyState title="No matching teams" description="Try another team or project name." role="status" />
                  )}
                  {listedTeams.length > 0 && (
                    <ul className={cn('divide-y divide-border', dashboard ? 'border-t border-border' : 'rounded-xl border border-border bg-surface')} data-testid="overview-teams">
                      {listedTeams.map((team) => {
                        const activity = fmt(team.lastActivityAt);
                        return (
                          <li key={team.teamId} data-testid="overview-team" data-team-id={team.teamId}
                            className={cn('flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center', !dashboard && 'px-4')}>
                            <div className="min-w-0 space-y-2 break-words">
                              <div className="flex flex-wrap items-center gap-3">
                                <h3 className={cn(dashboard ? 'text-base font-semibold' : 'text-h3', 'text-foreground')}>{team.name}</h3>
                                {team.project ? <StatusBadge status={team.project.status} showIcon={false} /> : <span className="text-sm text-foreground-muted">No project yet</span>}
                                {team.attention.length > 0 && <Badge variant="warning" data-testid="team-attention-count">{itemsNeedAttention(team.attention.length)}</Badge>}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-foreground-muted">
                                {team.project && <span>{team.project.title}</span>}
                                <span data-testid="team-community">{communityText(team)}</span>
                                <span data-testid="team-weekly">
                                  {weeklyText(team)}
                                </span>
                                <span>{activity ? `Last activity ${activity}` : 'No activity yet'}</span>
                              </div>
                            </div>
                            <Link href={`/faculty/teams/${team.teamId}${dashboard ? '#weekly-progress' : ''}`} className={cn(buttonClasses('outline', 'sm'), 'shrink-0 self-start sm:self-auto')}>
                              {dashboard ? 'Review progress' : 'Open team'}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {dashboard && teams.length > RECENT_TEAM_LIMIT && (
                    <div className="border-t border-border pt-2">
                      <Button id="browse-faculty-teams" variant="ghost" size="sm" onClick={() => showBrowser(true)} className="px-0 text-primary-text">
                        <Search className="size-4" aria-hidden="true" />Browse all {teams.length} teams here
                      </Button>
                    </div>
                  )}
                </Section>
              );
}

function dashboardGreeting(pending: number): string {
  if (pending === 0) return `${greetingFor()}. ${VIEW.dashboard.description}`;
  return `${greetingFor()}. ${pending} weekly ${pending === 1 ? 'report awaits' : 'reports await'} your review.`;
}

/** Loads the overview and maps failures to the three states the page can show. */
function useFacultyOverview(past: boolean) {
  const router = useRouter();
  const [data, setData] = useState<FacultyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setDenied(false);
    try {
      setData(await api.getFacultyOverview(past ? 'past' : 'current'));
    } catch (e: unknown) {
      if (e instanceof ApiError && e.status === 401) router.push('/login');
      else if (e instanceof ApiError && e.status === 403) setDenied(true);
      else setError('Failed to load dashboard data. Please try again later.');
    } finally {
      setLoading(false);
    }
  }, [router, past]);
  useEffect(() => { load(); }, [load]);
  return { data, loading, error, denied, load };
}

/** The toggle remounts while the list reloads; hand focus back so keyboard users keep their place. */
function useRestoreToggleFocus(loading: boolean, refocus: { current: boolean }) {
  useEffect(() => {
    if (loading || !refocus.current) return;
    refocus.current = false;
    document.querySelector<HTMLElement>('[data-testid="past-cycles-toggle"]')?.focus();
  }, [loading, refocus]);
}

/** Restores the browse flag and queue filter from the URL on first render. */
function useRestoredView(setBrowse: (value: boolean) => void, setQueue: (value: QueueFilter) => void) {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setBrowse(params.get('browse') === 'teams');
    const savedQueue = queueFromParam(params.get('queue'));
    if (savedQueue) setQueue(savedQueue);
  }, [setBrowse, setQueue]);
}

function deriveLists({ attention, teams, dashboard, queue, teamSearch }: Readonly<{
  attention: AttentionItem[]; teams: Team[]; dashboard: boolean; queue: QueueFilter; teamSearch: string;
}>) {
  const facultyItems = attention.filter(({ code }) => facultyAttentionAction(code).requiresFaculty);
  const followUpItems = attention.filter(({ code }) => !facultyAttentionAction(code).requiresFaculty);
  const queueItems = {
    all: dashboard ? [...facultyItems, ...followUpItems] : attention,
    faculty: facultyItems,
    'follow-up': followUpItems,
  }[queue];
  const visibleQueue = dashboard ? queueItems.slice(0, DASHBOARD_QUEUE_LIMIT) : queueItems;
  const search = teamSearch.trim().toLocaleLowerCase();
  const matches = (team: Team) => !search || team.name.toLocaleLowerCase().includes(search) || team.project?.title.toLocaleLowerCase().includes(search);
  const listedTeams = dashboard
    ? [...teams].sort((a, b) => (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '')).slice(0, RECENT_TEAM_LIMIT)
    : teams.filter(matches);
  return { facultyItems, followUpItems, queueItems, visibleQueue, listedTeams };
}

/** Fixed query strings, so a value read from the DOM never becomes part of a link. */
const REVIEW_QUEUE_QUERY: Record<QueueFilter, string> = { all: '?queue=all', 'follow-up': '?queue=follow-up', faculty: '' };

export function FacultyWorkspace({ view = 'dashboard', initialQueue = 'faculty' }: Readonly<{ view?: keyof typeof VIEW; initialQueue?: QueueFilter }>) {
  const [queue, setQueue] = useState<QueueFilter>(view === 'reviews' ? initialQueue : 'all');
  const [teamSearch, setTeamSearch] = useState('');
  const [browse, setBrowse] = useState(false);
  const [focusBrowser, setFocusBrowser] = useState(false);
  // View-only look at teams from earlier cycles; the default is always the running cycle.
  const [past, setPast] = useState(false);
  const refocusToggle = useRef(false);
  const { data, loading, error, denied, load } = useFacultyOverview(past);
  useRestoreToggleFocus(loading, refocusToggle);
  useRestoredView(setBrowse, setQueue);

  function selectQueue(next: QueueFilter) {
    const url = new URL(window.location.href);
    url.searchParams.set('queue', next);
    window.history.replaceState(null, '', url);
    setQueue(next);
  }
  useEffect(() => {
    if (!focusBrowser) return;
    const selector = browse ? '#faculty-teams input[type="search"]' : '#browse-faculty-teams';
    document.querySelector<HTMLElement>(selector)?.focus();
    setFocusBrowser(false);
  }, [browse, focusBrowser]);

  function showBrowser(open: boolean) {
    const url = new URL(window.location.href);
    if (open) url.searchParams.set('browse', 'teams');
    else url.searchParams.delete('browse');
    window.history.replaceState(null, '', url);
    setBrowse(open);
    setFocusBrowser(true);
  }

  // Kept mounted through loading and error states so keyboard focus is not lost when it is pressed.
  const pastToggle = view === 'teams' && (
    <Button variant={past ? 'primary' : 'outline'} aria-pressed={past} data-testid="past-cycles-toggle" onClick={() => { refocusToggle.current = true; setPast((p) => !p); }}>
      {past ? 'Showing past cycles' : 'Show past cycles'}
    </Button>
  );
  if (denied) {
    return <EmptyState title="Access denied" description="Your account is not allowed to view the faculty overview. Sign in with a faculty account." />;
  }
  if (loading || error || !data) {
    return (
      <div>
        {pastToggle && <div className="mb-4 flex justify-end">{pastToggle}</div>}
        {loading ? <OverviewSkeleton label="Loading your assigned teams..." /> : <ErrorState message={error || 'Failed to load dashboard data.'} onRetry={load} />}
      </div>
    );
  }

  const { summary, teams, attention } = data;
  const dashboard = view === 'dashboard';
  const { facultyItems, followUpItems, queueItems, visibleQueue, listedTeams } = deriveLists({ attention, teams, dashboard, queue, teamSearch });
  return (
    <div>
      <PageHeader {...VIEW[view]} description={dashboard ? dashboardGreeting(summary.pendingReviews) : VIEW[view].description}>
        {pastToggle}
      </PageHeader>
      {past && <InlineAlert tone="info" className="mb-5" data-testid="past-cycles-note">Teams from earlier cycles. You can look but not change anything here.</InlineAlert>}
      {dashboard && <div className="mb-5"><StatGrid label="Teams at a glance" items={facultyStats(summary)} /></div>}
      <div className={cn(dashboard && 'grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,21rem)]')}>
        <div className="min-w-0 space-y-5">
          {teams.length === 0 ? (
            <Section icon="teams" title="Your teams" description="Teams assigned to you this cycle">
              <EmptyState
                title={past ? 'No past teams' : 'No teams assigned'}
                description={past ? 'You have no teams from earlier cycles.' : 'You have no Service Learning teams in the current cycle. Ask the coordinator to assign you to a team.'}
                data-testid="overview-empty"
              />
            </Section>
          ) : (
            <>
              {view !== 'teams' && (
                <AttentionPanel dashboard={dashboard} attention={attention} queue={queue} queueItems={queueItems} visibleQueue={visibleQueue} facultyCount={facultyItems.length} followUpCount={followUpItems.length} selectQueue={selectQueue} />
              )}
              {view !== 'reviews' && (
                <TeamsPanel dashboard={dashboard} browse={browse} teams={teams} listedTeams={listedTeams} teamSearch={teamSearch} setTeamSearch={setTeamSearch} showBrowser={showBrowser} />
              )}
            </>
          )}
        </div>
        {dashboard && (
          <div className="min-w-0 space-y-5">
            <FacultySnapshot teams={teams} />
            <Link id="faculty-report" href="/faculty/reports" className="group flex min-h-11 items-center gap-3 rounded-xl border border-border bg-surface p-4 hover:bg-hover">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary-text"><PortalIcon name="reports" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold group-hover:underline">Student-generated reports</span>
                <span className="mt-0.5 block text-caption text-foreground-muted">Download reports from your assigned teams</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
