"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import Link from 'next/link';
import { Users, FolderKanban, CalendarDays, ClipboardCheck, PenLine, MapPin } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button, buttonClasses } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType } from '@/components/ui/status-badge';
import { StatGrid } from '@/components/data/stat-grid';
import { ProgressDonut } from '@/components/ui/charts';
import { StepIndicator, type Step } from '@/components/data/step-indicator';
import { cn } from '@/lib/utils';
import { formatWeekLabel } from '@/lib/datetime';

const PROJECT_STEPS = ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED'];
const PROJECT_STEP_LABELS: Record<string, string> = { PROPOSED: 'Proposed', APPROVED: 'Approved', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', REJECTED: 'Rejected' };

export default function StudentDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ team: any, project: any, updates: any[], periods: any[], studentProfile?: any } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);
  const [proposeError, setProposeError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const meData = await api.getMe();
      const studentProfile = meData.user.profile;

      const teamsData = await api.getTeams();
      const team = teamsData.teams[0];

      if (team) {
        const teamDetail = await api.getTeam(team.id);
        const updatesData = await api.getWeeklyUpdates(team.id);
        const periodsData = await api.getReportingPeriods();

        setData({
          team: teamDetail.team,
          project: teamDetail.project,
          updates: updatesData.updates,
          periods: periodsData.periods,
          studentProfile
        });
      } else {
        setData({ team: null, project: null, updates: [], periods: [], studentProfile });
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401) router.push('/login');
      else setError('Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function handleCreateProject(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setProposing(true);
    setProposeError(null);
    try {
      const fd = new FormData(e.currentTarget);
      const payload = {
        title: fd.get('title') as string,
        description: fd.get('description') as string,
      };

      if (data?.project && data.project.status === 'REJECTED') {
        // Edit the (rejected) project, then resubmit it through the workflow transition.
        await api.updateProject(data.project.id, payload);
        await api.updateProjectStatus(data.project.id, { status: 'PROPOSED' });
      } else {
        await api.createProject({
          teamId: data?.team.id,
          ...payload
        });
      }

      await load();
    } catch (err: unknown) {
      setProposeError(err instanceof Error ? err.message : 'Could not submit the proposal');
    } finally {
      setProposing(false);
    }
  }

  if (loading) return <LoadingState message="Loading your workspace..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  if (!data?.team) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Dashboard"
          description="Welcome to your Service Learning workspace."
        />
        <EmptyState
          icon={Users}
          title="No team yet"
          description="You have not been assigned to a Service Learning team yet. Once the faculty coordinator assigns you to a team, your project workspace will appear here."
        />
      </div>
    );
  }

  // Several periods can be open at once; the newest is the "current" one and the rest are listed in the Weekly Action card.
  const openPeriods = data.periods
    .filter((p: any) => p.status === 'OPEN')
    .sort((a: any, b: any) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
  const activePeriod = openPeriods[0];
  const updateFor = (periodId: string) => data.updates.find((u: any) => u.reportingPeriodId === periodId);
  const existingUpdate = activePeriod ? updateFor(activePeriod.id) : null;
  const pendingCount = openPeriods.filter((p: any) => {
    const u = updateFor(p.id);
    return !u || u.status === 'DRAFT' || u.status === 'NEEDS_REVISION';
  }).length;

  const projectStatus: string | undefined = data.project?.status;
  const currentIdx = projectStatus ? PROJECT_STEPS.indexOf(projectStatus) : -1;
  const steps: Step[] = PROJECT_STEPS.map((key, i) => ({
    label: PROJECT_STEP_LABELS[key],
    state:
      currentIdx < 0 ? 'upcoming'
      : i < currentIdx || (projectStatus === 'COMPLETED' && i === currentIdx) ? 'complete'
      : i === currentIdx ? 'current'
      : 'upcoming',
  }));

  const needsProposal = !data.project || data.project.status === 'REJECTED';

  return (
    <div className="space-y-8">
      <PageHeader
        title="Dashboard"
        description={data.studentProfile ? `Welcome back, ${data.studentProfile.name.split(' ')[0]}` : 'Manage your Service Learning project'}
      />

      <StatGrid
        label="Overview"
        items={[
          { label: 'Team', value: data.team.name, icon: Users, hint: 'Your service learning team' },
          { label: 'Project status', icon: FolderKanban, value: data.project ? (PROJECT_STEP_LABELS[data.project.status] ?? data.project.status.replace(/_/g, ' ').toLowerCase()) : 'No project', hint: data.project ? data.project.title : 'Action required' },
          {
            label: 'Current week',
            icon: CalendarDays,
            value: activePeriod ? formatWeekLabel(activePeriod.weekNumber) : 'N/A',
            hint: !activePeriod ? 'No active reporting period'
              : openPeriods.length > 1 ? `${openPeriods.length} periods open`
              : existingUpdate ? `Update ${existingUpdate.status.replace(/_/g, ' ').toLowerCase()}` : 'Update not yet submitted',
          },
          { label: 'Updates to submit', icon: ClipboardCheck, value: pendingCount, hint: pendingCount === 0 ? 'All caught up' : 'Open weeks needing your update' },
        ]}
      />

      <section aria-labelledby="progress-heading" className="grid gap-4 md:grid-cols-2">
        <h2 id="progress-heading" className="sr-only">Progress and quick actions</h2>
        <Card>
          <CardHeader><CardTitle>Project progress</CardTitle></CardHeader>
          <CardContent className="flex items-center justify-center">
            {data.project && currentIdx >= 0 ? (
              <ProgressDonut
                label="Project steps completed"
                value={Math.round(((projectStatus === 'COMPLETED' ? PROJECT_STEPS.length : currentIdx) / PROJECT_STEPS.length) * 100)}
              />
            ) : (
              <p className="py-6 text-sm text-foreground-muted">Propose a project to start tracking progress.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Quick actions</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Link href="/student/progress" className={cn(buttonClasses('primary', 'md'), 'w-full justify-start gap-2')}>
              <PenLine className="h-4 w-4" aria-hidden="true" />Fill in weekly update
            </Link>
            <Link href="/student/visits" className={cn(buttonClasses('outline', 'md'), 'w-full justify-start gap-2')}>
              <MapPin className="h-4 w-4" aria-hidden="true" />Log a field visit
            </Link>
          </CardContent>
        </Card>
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        <section aria-labelledby="workspace-heading" className="space-y-4 lg:col-span-2">
          <SectionHeader title="Project" description="Your team's central service learning project." id="workspace-heading" className="mb-0" />

          {!needsProposal ? <StepIndicator label="Project progress" steps={steps} /> : null}

          {needsProposal ? (
            <Card>
              <CardHeader className="border-b border-border">
                <CardTitle>
                  {data.project?.status === 'REJECTED' ? 'Revise your project proposal' : 'Propose a project'}
                </CardTitle>
                <CardDescription>
                  {data.project?.status === 'REJECTED'
                    ? 'Your previous proposal was rejected. Please update the details and resubmit for faculty approval.'
                    : "Submit your team's project idea for faculty approval."}
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-5">
                {data.project?.status === 'REJECTED' && data.project?.feedback && (
                  <InlineAlert tone="danger" title="Faculty feedback" className="mb-5">{data.project.feedback}</InlineAlert>
                )}
                <form onSubmit={handleCreateProject} className="space-y-5">
                  {proposeError && <InlineAlert tone="danger">{proposeError}</InlineAlert>}
                  <Field label="Project title">
                    <Input
                      name="title"
                      required
                      defaultValue={data.project?.title || ''}
                      placeholder="e.g. Digital Literacy for Senior Citizens"
                      disabled={proposing}
                    />
                  </Field>
                  <Field label="Project description">
                    <Textarea
                      name="description"
                      required
                      defaultValue={data.project?.description || ''}
                      rows={5}
                      placeholder="Describe the objective, methodology, and expected community impact..."
                      disabled={proposing}
                    />
                  </Field>
                  <Button type="submit" loading={proposing} className="w-full sm:w-auto">
                    {proposing ? 'Submitting...' : (data.project ? 'Resubmit proposal' : 'Submit proposal')}
                  </Button>
                </form>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="flex-row items-start justify-between gap-4 border-b border-border">
                <div className="min-w-0 space-y-1">
                  <CardTitle>{data.project.title}</CardTitle>
                  <p className="text-body-sm text-foreground-muted">{data.team.name}</p>
                </div>
                <StatusBadge status={data.project.status as StatusType} />
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                {data.project.status === 'PROPOSED' && (
                  <InlineAlert tone="info" title="Proposal under review">
                    Your project proposal has been submitted. You can begin submitting weekly updates once approved.
                  </InlineAlert>
                )}
                <div className="space-y-1">
                  <p className="text-overline text-foreground-muted">Description and objectives</p>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{data.project.description}</p>
                </div>
              </CardContent>
            </Card>
          )}
        </section>

        <div className="space-y-8 lg:col-span-1">
          <section aria-labelledby="weekly-heading">
            <SectionHeader title="Weekly update" id="weekly-heading" />
            <Card>
              <CardContent className="pt-5">
                {!activePeriod ? (
                  <p className="py-4 text-center text-sm text-foreground-muted">No active reporting period</p>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <p className="text-overline text-foreground-muted">{openPeriods.length > 1 ? 'Open Periods' : 'Current Period'}</p>
                      <p className="text-h3 text-foreground">
                        {openPeriods.length > 1 ? `${openPeriods.length} weeks open` : formatWeekLabel(activePeriod.weekNumber)}
                      </p>
                    </div>

                    <ul className="divide-y divide-border border-y border-border">
                      {openPeriods.map((p: any) => {
                        const u = updateFor(p.id);
                        return (
                          <li key={p.id} className="flex items-center justify-between py-2.5">
                            <span className="text-sm text-foreground">{openPeriods.length > 1 ? formatWeekLabel(p.weekNumber) : 'Status'}</span>
                            {u ? <StatusBadge status={u.status as StatusType} /> : <StatusBadge status="PENDING" />}
                          </li>
                        );
                      })}
                    </ul>

                    <Link
                      href="/student/progress"
                      className={cn(buttonClasses(pendingCount === 0 ? 'outline' : 'primary', 'md'), 'w-full')}
                    >
                      {pendingCount === 0 ? 'View progress form' : 'Fill in weekly update'}
                    </Link>
                  </div>
                )}
              </CardContent>
            </Card>
            <Link href="/student/visits" className={cn(buttonClasses('outline', 'md'), 'mt-3 w-full')}>Log a field visit</Link>
          </section>
        </div>
      </div>
    </div>
  );
}
