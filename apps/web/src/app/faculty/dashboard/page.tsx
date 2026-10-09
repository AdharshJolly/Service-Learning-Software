"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import type { FacultyOverview } from '@/lib/api/types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Users, ChevronRight, Activity, AlertTriangle, CheckCircle2, FolderKanban, ShieldAlert } from 'lucide-react';
import { ReportPanel } from '@/components/reports/report-panel';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { StatCard } from '@/components/ui/stat-card';

const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString() : null);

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
    return <EmptyState icon={ShieldAlert} title="Access denied" description="Your account is not allowed to view the faculty overview." className="min-h-[300px]" />;
  }
  if (error || !data) return <ErrorState message={error || 'Failed to load dashboard data.'} onRetry={load} />;

  const { summary, teams, attention } = data;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <PageHeader title="Faculty Dashboard" description="Monitor and evaluate your assigned Service Learning teams." />

      <ReportPanel testId="faculty-report-panel" title="Faculty report" description="Generate a PDF and presentation summarising every team in your scope." scope={{ reportType: 'FACULTY' }} />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6" data-testid="overview-summary">
        <StatCard data-testid="stat-total-teams" title="Total Teams" value={summary.totalTeams.toString()} icon={Users} description="Assigned to you" />
        <StatCard data-testid="stat-active-projects" title="Active Projects" value={summary.activeProjects.toString()} icon={FolderKanban}
          description={summary.teamsWithoutActiveProject > 0 ? `${summary.teamsWithoutActiveProject} without an active project` : 'All teams are underway'} />
        <StatCard data-testid="stat-pending-reviews" title="Pending Reviews" value={summary.pendingReviews.toString()} icon={Activity}
          description={summary.pendingReviews === 1 ? 'Weekly update awaiting your feedback' : 'Weekly updates awaiting your feedback'} />
        <StatCard data-testid="stat-needs-attention" title="Needs Attention" value={summary.teamsNeedingAttention.toString()} icon={AlertTriangle}
          description={summary.teamsNeedingAttention === 1 ? 'Team requires action' : 'Teams require action'} />
      </div>

      {teams.length === 0 ? (
        <Card className="border-border shadow-sm">
          <CardContent className="p-0">
            <EmptyState
              icon={Users}
              title="No Teams Assigned"
              description="You have not been assigned any Service Learning teams for the current cycle. Check back later or contact the coordinator."
              className="border-none min-h-[300px]"
              data-testid="overview-empty"
            />
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className="border-border shadow-sm" data-testid="overview-attention">
            <CardHeader>
              <CardTitle className="flex items-center text-lg">
                {attention.length > 0 ? <AlertTriangle className="w-5 h-5 mr-2 text-warning-icon" /> : <CheckCircle2 className="w-5 h-5 mr-2 text-success" />}
                Needs attention
              </CardTitle>
            </CardHeader>
            <CardContent>
              {attention.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing needs your attention right now.</p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {attention.map((a, i) => (
                    <li key={`${a.teamId}-${a.code}-${a.reportingPeriodId ?? i}`} data-testid="overview-attention-item" data-code={a.code} data-team-id={a.teamId}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                      <div className="space-y-0.5">
                        <p className="font-medium text-foreground">{a.teamName}{a.projectTitle ? <span className="text-muted-foreground font-normal"> · {a.projectTitle}</span> : null}</p>
                        <p className="text-muted-foreground">{a.message}{fmt(a.since) ? ` (since ${fmt(a.since)})` : ''}</p>
                      </div>
                      <Button variant="outline" size="sm" className="shrink-0" onClick={() => router.push(`/faculty/teams/${a.teamId}`)}>
                        Open team<ChevronRight className="w-4 h-4 ml-1" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <div className="space-y-6">
            <SectionHeader title="Your Teams" description="Select a team to review their project proposals and weekly progress." />
            <Card className="border-border shadow-sm">
              <CardContent className="p-0">
                <div className="divide-y divide-border/60" data-testid="overview-teams">
                  {teams.map((t) => (
                    <div key={t.teamId} data-testid="overview-team" data-team-id={t.teamId} className="p-6 hover:bg-muted/30 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-3">
                          <h3 className="text-lg font-bold tracking-tight text-foreground">{t.name}</h3>
                          {t.project ? <StatusBadge status={t.project.status} showIcon={false} className="h-6" /> : <span className="text-sm text-muted-foreground">No project yet</span>}
                          {t.attention.length > 0 && (
                            <span data-testid="team-attention-count" className="text-xs font-medium rounded-full bg-warning-subtle border border-warning-border text-warning-text px-2 py-0.5">
                              {t.attention.length} {t.attention.length === 1 ? 'item needs' : 'items need'} attention
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center text-sm text-muted-foreground gap-x-5 gap-y-1">
                          {t.project && <span>{t.project.title}</span>}
                          <span data-testid="team-community">{t.project ? (t.hasCommunity ? 'Community registered' : 'No community yet') : 'Community: n/a'}</span>
                          <span data-testid="team-weekly">
                            Weekly: {t.weekly.reviewed}/{t.weekly.expected} reviewed
                            {t.pendingReviews > 0 ? `, ${t.pendingReviews} awaiting review` : ''}
                            {t.weekly.needsRevision > 0 ? `, ${t.weekly.needsRevision} in revision` : ''}
                            {t.weekly.missing > 0 ? `, ${t.weekly.missing} missing` : ''}
                          </span>
                          <span>{fmt(t.lastActivityAt) ? `Last activity ${fmt(t.lastActivityAt)}` : 'No activity yet'}</span>
                        </div>
                      </div>
                      <Button className="w-full sm:w-auto shadow-sm shrink-0" onClick={() => router.push(`/faculty/teams/${t.teamId}`)}>
                        Review Progress<ChevronRight className="w-4 h-4 ml-1.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
