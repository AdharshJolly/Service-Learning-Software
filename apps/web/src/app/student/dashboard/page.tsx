"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import Link from 'next/link';
import { Users } from 'lucide-react';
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
import { StatRow } from '@/components/data/stat-row';
import { StepIndicator, type Step } from '@/components/data/step-indicator';
import { cn } from '@/lib/utils';
import { formatWeekLabel } from '@/lib/datetime';

const PROJECT_STEPS = ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED'];
const PROJECT_STEP_LABELS: Record<string, string> = { PROPOSED: 'Proposed', APPROVED: 'Approved', IN_PROGRESS: 'In progress', COMPLETED: 'Completed' };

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
          title="Student Dashboard"
          description="Welcome to your Service Learning workspace."
        />
        <EmptyState
          icon={Users}
          title="Waiting for Team Assignment"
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
        title="Student Dashboard"
        description={data.studentProfile ? `Welcome back, ${data.studentProfile.name.split(' ')[0]}` : 'Manage your Service Learning project'}
      />

      <StatRow
        label="Overview"
        items={[
          { label: 'My Team', value: data.team.name },
          { label: 'Project Status', value: data.project ? data.project.status : 'No Project', hint: data.project ? data.project.title : 'Action required' },
          {
            label: 'Current Week',
            value: activePeriod ? formatWeekLabel(activePeriod.weekNumber) : 'N/A',
            hint: !activePeriod ? 'No active reporting period'
              : openPeriods.length > 1 ? `${openPeriods.length} periods open, ${pendingCount} need an update`
              : existingUpdate ? `Update ${existingUpdate.status}` : 'Update pending',
          },
        ]}
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        <section aria-labelledby="workspace-heading" className="space-y-4 lg:col-span-2">
          <SectionHeader title="Project Workspace" description="Your team's central service learning project." id="workspace-heading" className="mb-0" />

          {!needsProposal ? <StepIndicator label="Project progress" steps={steps} /> : null}

          {needsProposal ? (
            <Card>
              <CardHeader className="border-b border-border">
                <CardTitle>
                  {data.project?.status === 'REJECTED' ? 'Revise Your Project Proposal' : 'Propose a Project'}
                </CardTitle>
                <CardDescription>
                  {data.project?.status === 'REJECTED'
                    ? 'Your previous proposal was rejected. Please update the details and resubmit for faculty approval.'
                    : "Submit your team's project idea for faculty approval."}
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-5">
                {data.project?.status === 'REJECTED' && data.project?.feedback && (
                  <InlineAlert tone="danger" title="Faculty Feedback" className="mb-5">{data.project.feedback}</InlineAlert>
                )}
                <form onSubmit={handleCreateProject} className="space-y-5">
                  {proposeError && <InlineAlert tone="danger">{proposeError}</InlineAlert>}
                  <Field label="Project Title">
                    <Input
                      name="title"
                      required
                      defaultValue={data.project?.title || ''}
                      placeholder="e.g. Digital Literacy for Senior Citizens"
                      disabled={proposing}
                    />
                  </Field>
                  <Field label="Project Description">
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
                    {proposing ? 'Submitting...' : (data.project ? 'Resubmit Proposal' : 'Submit Proposal')}
                  </Button>
                </form>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="flex-row items-start justify-between gap-4 border-b border-border">
                <div className="min-w-0 space-y-1">
                  <CardTitle>{data.project.title}</CardTitle>
                  <p className="text-body-sm text-foreground-muted">Team {data.team.name}</p>
                </div>
                <StatusBadge status={data.project.status as StatusType} />
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                {data.project.status === 'PROPOSED' && (
                  <InlineAlert tone="info" title="Proposal Under Review">
                    Your project proposal has been submitted. You can begin submitting weekly updates once approved.
                  </InlineAlert>
                )}
                <div className="space-y-1">
                  <h4 className="text-overline text-foreground-muted">Description &amp; Objectives</h4>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{data.project.description}</p>
                </div>
              </CardContent>
            </Card>
          )}
        </section>

        <div className="space-y-8 lg:col-span-1">
          <section aria-labelledby="visits-heading">
            <SectionHeader title="Field Visits" id="visits-heading" />
            <Card>
              <CardContent className="space-y-4 pt-5">
                <p className="text-body-sm text-foreground-muted">Record visits to your community partner and attach photos or documents as evidence.</p>
                <Link href="/student/visits" className={cn(buttonClasses('outline', 'md'), 'w-full')}>Open Field Visits</Link>
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="weekly-heading">
            <SectionHeader title="Weekly Action" id="weekly-heading" />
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
                      {pendingCount === 0 ? 'View Progress Form' : 'Fill Weekly Update'}
                    </Link>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}
