"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import type { FacultyOverview } from '@/lib/api/types';
import { Badge } from '@/components/ui/badge';
import { buttonClasses } from '@/components/ui/button';
import { ReportPanel } from '@/components/reports/report-panel';
import { PageHeader } from '@/components/layout/page-header';
import { Section } from '@/components/layout/section';
import { Users, FolderKanban, ClipboardCheck, AlertTriangle } from 'lucide-react';
import { StatGrid } from '@/components/data/stat-grid';
import { Card, CardContent } from '@/components/ui/card';
import { BarChart } from '@/components/ui/charts';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatDateOnly } from '@/lib/datetime';

const fmt = (iso?: string | null) => (iso ? formatDateOnly(iso) : null);

const itemsNeedAttention = (n: number) => `${n} ${n === 1 ? 'item needs' : 'items need'} attention`;

function communityLabel(project: unknown, hasCommunity: boolean): string {
  if (!project) return 'Community: n/a';
  return hasCommunity ? 'Community registered' : 'No community yet';
}

export default function FacultyDashboard() {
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
      setData(await api.getFacultyOverview());
    } catch (e: unknown) {
      if (e instanceof ApiError && e.status === 401) router.push('/login');
      else if (e instanceof ApiError && e.status === 403) setDenied(true);
      else setError('Failed to load dashboard data. Please try again later.');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <LoadingState message="Loading your assigned teams..." />;
  if (denied) {
    return <EmptyState title="Access denied" description="Your account is not allowed to view the faculty overview. Sign in with a faculty account." />;
  }
  if (error || !data) return <ErrorState message={error || 'Failed to load dashboard data.'} onRetry={load} />;

  const { summary, teams, attention } = data;

  return (
    <div className="space-y-8">
      <PageHeader title="Faculty dashboard" />

      <div data-testid="overview-summary">
        <StatGrid
          label="Summary"
          items={[
            { testId: 'stat-total-teams', label: 'Total teams', value: summary.totalTeams, hint: 'Assigned to you', icon: Users },
            {
              testId: 'stat-active-projects',
              icon: FolderKanban,
              label: 'Active projects',
              value: summary.activeProjects,
              hint: summary.teamsWithoutActiveProject > 0 ? `${summary.teamsWithoutActiveProject} without an active project` : 'All teams are underway',
            },
            {
              testId: 'stat-pending-reviews',
              icon: ClipboardCheck,
              label: 'Pending reviews',
              value: summary.pendingReviews,
              hint: summary.pendingReviews === 1 ? 'Weekly update awaiting your feedback' : 'Weekly updates awaiting your feedback',
            },
            {
              testId: 'stat-needs-attention',
              icon: AlertTriangle,
              label: 'Needs attention',
              value: summary.teamsNeedingAttention,
              hint: summary.teamsNeedingAttention === 1 ? 'Team requires action' : 'Teams require action',
            },
          ]}
        />
      </div>

      {teams.length === 0 ? (
        <Section title="Your teams" description="Teams assigned to you this cycle">
          <EmptyState
            title="No teams assigned"
            description="You have no Service Learning teams in the current cycle. Ask the coordinator to assign you to a team."
            data-testid="overview-empty"
          />
        </Section>
      ) : (
        <>
          <div data-testid="overview-attention" className="rounded-xl border border-primary/25 bg-primary/[0.06] p-4 sm:p-6">
            <Section title="Needs attention" description={attention.length ? `${itemsNeedAttention(attention.length)}` : undefined}>
              {attention.length === 0 ? (
                <p className="text-sm text-foreground-muted">Nothing needs your attention right now.</p>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
                  {attention.map((a, i) => {
                    const target = a.weekNumber ? `week-${a.weekNumber}` : 'project-review';
                    const action = {
                      NO_PROJECT: 'View project setup',
                      PROJECT_AWAITING_DECISION: 'Review proposal',
                      PROJECT_AWAITING_START: 'Start project',
                      COMMUNITY_MISSING: 'View community setup',
                      WEEKLY_UPDATE_MISSING: 'View missing update',
                      WEEKLY_UPDATE_UNREVIEWED: 'Review weekly update',
                      WEEKLY_REVISION_OUTSTANDING: 'View requested revision',
                    }[a.code];
                    return (
                      <li
                        key={`${a.teamId}-${a.code}-${a.weekNumber ?? i}`}
                        data-testid="overview-attention-item"
                        data-code={a.code}
                        data-team-id={a.teamId}
                        className="flex flex-col justify-between gap-2 px-3 py-3 text-sm sm:flex-row sm:items-center sm:gap-4 sm:px-4"
                      >
                        <div className="min-w-0 space-y-0.5 break-words">
                          <p className="font-medium text-foreground">{a.teamName}{a.projectTitle ? <span className="font-normal text-foreground-muted">, {a.projectTitle}</span> : null}</p>
                          <p className="max-w-prose text-foreground-muted">{a.message}{fmt(a.since) ? ` (since ${fmt(a.since)})` : ''}</p>
                        </div>
                        <Link href={`/faculty/teams/${a.teamId}#${target}`} className={buttonClasses('outline', 'sm') + ' shrink-0 self-start sm:self-auto'}>
                          {action}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Section>
          </div>

          <Section title="Your teams" description="Open a team to review its project and weekly progress">
            <ul className="divide-y divide-border rounded-xl border border-border bg-surface" data-testid="overview-teams">
              {teams.map((t) => (
                <li
                  key={t.teamId}
                  data-testid="overview-team"
                  data-team-id={t.teamId}
                  className="flex flex-col justify-between gap-3 px-4 py-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-2 break-words">
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="text-h3 text-foreground">{t.name}</h3>
                      {t.project ? <StatusBadge status={t.project.status} showIcon={false} /> : <span className="text-sm text-foreground-muted">No project yet</span>}
                      {t.attention.length > 0 && (
                        <Badge variant="warning" data-testid="team-attention-count">
                          {itemsNeedAttention(t.attention.length)}
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-foreground-muted">
                      {t.project && <span>{t.project.title}</span>}
                      <span data-testid="team-community">{communityLabel(t.project, t.hasCommunity)}</span>
                      <span data-testid="team-weekly">
                        Weekly: {t.weekly.reviewed}/{t.weekly.expected} reviewed
                        {t.pendingReviews > 0 ? `, ${t.pendingReviews} awaiting review` : ''}
                        {t.weekly.needsRevision > 0 ? `, ${t.weekly.needsRevision} in revision` : ''}
                        {t.weekly.missing > 0 ? `, ${t.weekly.missing} missing` : ''}
                      </span>
                      <span>{fmt(t.lastActivityAt) ? `Last activity ${fmt(t.lastActivityAt)}` : 'No activity yet'}</span>
                    </div>
                  </div>
                  <Link href={`/faculty/teams/${t.teamId}`} className={buttonClasses('outline', 'sm') + ' shrink-0 self-start sm:self-auto'}>
                    Review progress
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}

      {teams.length > 0 && (
          <Section title="Weekly review status" description="Weekly updates across all your teams">
            <Card className="shadow-none">
              <CardContent className="pt-5">
                <BarChart
                  label="Weekly updates by review status"
                  emptyText="No weekly updates yet. They appear once a team's project is In progress."
                  data={[
                    { label: 'Reviewed', value: teams.reduce((n, t) => n + t.weekly.reviewed, 0) },
                    { label: 'Awaiting review', value: teams.reduce((n, t) => n + t.pendingReviews, 0) },
                    { label: 'In revision', value: teams.reduce((n, t) => n + t.weekly.needsRevision, 0) },
                    { label: 'Missing', value: teams.reduce((n, t) => n + t.weekly.missing, 0) },
                  ]}
                />
              </CardContent>
            </Card>
          </Section>

      )}

      <ReportPanel testId="faculty-report-panel" title="Faculty report" description="Generate a PDF and presentation summarising every team in your scope." scope={{ reportType: 'FACULTY' }} />
    </div>
  );
}
