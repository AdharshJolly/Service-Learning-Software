"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import Link from 'next/link';
import { Users, CalendarDays, MapPin, ArrowRight } from 'lucide-react';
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
import { StepIndicator, type Step } from '@/components/data/step-indicator';
import { cn } from '@/lib/utils';
import { formatReportingDeadline, formatWeekLabel } from '@/lib/datetime';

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
    void load();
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
  const pendingPeriods = openPeriods.filter((p: any) => {
    const u = updateFor(p.id);
    return !u || u.status === 'DRAFT' || u.status === 'NEEDS_REVISION';
  }).sort((a, b) => Date.parse(a.endDate) - Date.parse(b.endDate));
  const dueNext = pendingPeriods[0];
  const dueWeek = dueNext ? formatWeekLabel(dueNext.weekNumber) : '';
  const dueStatus = dueNext ? updateFor(dueNext.id)?.status ?? 'PENDING' : null;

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

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:gap-8">
        <section aria-labelledby="due-next-heading" className="min-w-0 rounded-xl border border-primary/25 bg-primary/[0.06] p-4 sm:p-6">
          <div className="mb-4 flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <CalendarDays className="size-5" aria-hidden="true" />
            </span>
            <h2 id="due-next-heading" className="text-h3">Due next</h2>
          </div>
          {dueNext && dueStatus ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="break-words text-h2">{dueWeek} update</h3>
                  <StatusBadge status={dueStatus} />
                </div>
                <p className="text-sm text-foreground-muted">{formatReportingDeadline(dueNext.endDate)}</p>
              </div>
              <Link href={`/student/progress#period-${dueNext.id}`} className={cn(buttonClasses(), 'h-auto min-h-11 w-full whitespace-normal break-words py-2 text-center sm:w-auto')}>
                {dueStatus === 'NEEDS_REVISION' ? 'Revise' : dueStatus === 'DRAFT' ? 'Continue' : 'Submit'} {dueWeek} update
                <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <p className="text-sm text-foreground-muted">{activePeriod ? 'All open weeks are up to date.' : 'No reporting periods are open.'}</p>
          )}
        </section>

        <section aria-labelledby="workspace-heading" className="min-w-0 space-y-4 xl:col-start-2 xl:row-span-2 xl:row-start-1">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="workspace-heading" className="text-h2">Project</h2>
              <p className="mt-1 break-words text-sm text-foreground-muted">{data.team.name}</p>
            </div>
            <Link href="/student/visits" className={buttonClasses('outline', 'sm')}>
              <MapPin className="size-4" aria-hidden="true" />Log a field visit
            </Link>
          </div>

          {needsProposal ? (
            <Card className="shadow-none">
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
            <Card className="shadow-none">
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 border-b border-border">
                <div className="min-w-0 space-y-1">
                  <CardTitle className="break-words">{data.project.title}</CardTitle>
                </div>
                <StatusBadge status={data.project.status as StatusType} />
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                <StepIndicator label="Project progress" steps={steps} />
                {data.project.status === 'PROPOSED' && (
                  <InlineAlert tone="info" title="Proposal under review">
                    Your project proposal has been submitted. You can begin submitting weekly updates once approved.
                  </InlineAlert>
                )}
                <div className="space-y-1">
                  <p className="text-overline text-foreground-muted">Description and objectives</p>
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{data.project.description}</p>
                </div>
              </CardContent>
            </Card>
          )}
        </section>

        <div className="min-w-0 xl:col-start-1">
          <section aria-labelledby="weekly-heading">
            <SectionHeader title="Reporting weeks" id="weekly-heading" />
            <Card className="shadow-none">
              <CardContent className="pt-5">
                {!activePeriod ? (
                  <p className="py-4 text-center text-sm text-foreground-muted">No active reporting period</p>
                ) : (
                  <div className="space-y-4">
                    <ul className="divide-y divide-border border-y border-border">
                      {openPeriods.map((p: any) => {
                        const u = updateFor(p.id);
                        return (
                          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                            <span className="text-sm text-foreground">{formatWeekLabel(p.weekNumber)}</span>
                            {u ? <StatusBadge status={u.status as StatusType} /> : <StatusBadge status="PENDING" />}
                          </li>
                        );
                      })}
                    </ul>

                    <Link
                      href="/student/progress"
                      className={cn(buttonClasses('outline', 'md'), 'w-full')}
                    >
                      View weekly progress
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
