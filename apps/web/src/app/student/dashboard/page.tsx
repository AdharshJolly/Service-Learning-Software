"use client";

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, notifyMeChanged } from '@/lib/api';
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
import { CommunityCard } from '@/components/field-work/community-card';
import { formatWeekDeadline, formatWeekLabel } from '@/lib/datetime';
import type { Community, ProjectWeek, WeeklyUpdate } from '@/lib/api/types';

const PROJECT_STEPS = ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED'];
const DUE_ACTION: Record<string, string> = { NEEDS_REVISION: 'Revise', DRAFT: 'Continue' };
const PROJECT_STEP_LABELS:Record<string, string> = { PROPOSED: 'Proposed', APPROVED: 'Approved', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', REJECTED: 'Rejected' };

function computeDue(weeks: ProjectWeek[], updates: WeeklyUpdate[]) {
  const find = (n: number) => updates.find((u) => u.weekNumber === n);
  const pending = weeks
    .filter((w) => {
      const u = find(w.weekNumber);
      return !u || u.status === 'DRAFT' || u.status === 'NEEDS_REVISION';
    })
    .sort((a, b) => a.weekNumber - b.weekNumber);
  const dueNext = pending[0];
  if (!dueNext) return { dueNext: undefined, dueStatus: null, dueOverdue: false };
  return {
    dueNext,
    dueStatus: find(dueNext.weekNumber)?.status ?? 'PENDING',
    dueOverdue: Date.parse(dueNext.end) < Date.now(),
  };
}

function stepState(i: number, currentIdx: number, projectStatus: string | undefined): Step['state'] {
  if (currentIdx < 0) return 'upcoming';
  if (i < currentIdx || (projectStatus === 'COMPLETED' && i === currentIdx)) return 'complete';
  return i === currentIdx ? 'current' : 'upcoming';
}

function buildSteps(projectStatus: string | undefined): Step[] {
  const currentIdx = projectStatus ? PROJECT_STEPS.indexOf(projectStatus) : -1;
  return PROJECT_STEPS.map((key, i) => ({
    label: PROJECT_STEP_LABELS[key],
    state: stepState(i, currentIdx, projectStatus),
  }));
}

function WeeklyRow({ week, update }: Readonly<{ week: ProjectWeek; update?: WeeklyUpdate }>) {
  const filed = update?.status === 'SUBMITTED' || update?.status === 'REVIEWED';
  const late = filed ? !!update?.isLate : Date.parse(week.end) < Date.now();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <span className="text-sm text-foreground">{formatWeekLabel(week.weekNumber)}</span>
      <span className="flex items-center gap-2">
        {late && <StatusBadge status="LATE" />}
        <StatusBadge status={update ? (update.status as StatusType) : 'PENDING'} />
      </span>
    </li>
  );
}

type DashboardData = { team: any, project: any, community: Community | null, canEditCommunity?: boolean, updates: WeeklyUpdate[], weeks: ProjectWeek[], studentProfile?: any };

async function fetchDashboardData(): Promise<DashboardData> {
  const meData = await api.getMe();
  const studentProfile = meData.user.profile;
  // /me carries the team id, so the team and its weekly updates load in parallel.
  const teamId = meData.user.teamId;
  if (!teamId) return { team: null, project: null, community: null, updates: [], weeks: [], studentProfile };
  const [teamDetail, updatesData] = await Promise.all([api.getTeam(teamId), api.getWeeklyUpdates(teamId)]);
  return {
    team: teamDetail.team,
    project: teamDetail.project,
    community: teamDetail.community ?? null,
    canEditCommunity: teamDetail.fieldWork?.canEditCommunity ?? false,
    updates: updatesData.updates,
    weeks: [...updatesData.weeks].sort((a, b) => b.weekNumber - a.weekNumber),
    studentProfile,
  };
}

type ProposalPayload = { title: string; description: string };
type CommunityPayload = { name: string; location: string; contactInfo: string };

/**
 * `created` remembers a project created by an earlier attempt whose NGO step failed, so a retry saves only the
 * NGO partner instead of creating a second project (the API refuses that with a conflict).
 */
async function saveProposal(
  data: DashboardData | null,
  payload: ProposalPayload,
  community: CommunityPayload,
  created: { current: string | null },
) {
  if (data?.project?.status === 'REJECTED') {
    // Edit the rejected project and its NGO partner while still editable, then resubmit through the workflow transition.
    await api.updateProject(data.project.id, payload);
    await api.upsertCommunity(data.project.id, community);
    await api.updateProjectStatus(data.project.id, { status: 'PROPOSED' });
    return;
  }
  if (!created.current) {
    const { project } = await api.createProject({ teamId: data?.team.id, ...payload });
    created.current = project.id;
  }
  await api.upsertCommunity(created.current, community);
  created.current = null;
}

const needsProposalFor = (project: DashboardData['project']) => !project || project.status === 'REJECTED';

function proposeLabelFor(project: DashboardData['project'], proposing: boolean) {
  if (proposing) return 'Submitting...';
  return project ? 'Resubmit proposal' : 'Submit proposal';
}

const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

export default function StudentDashboard() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);
  const [proposeError, setProposeError] = useState<string | null>(null);
  const createdProjectRef = useRef<string | null>(null);
  // True after a retryable failure where the project already exists: its title and description can no longer change.
  const [projectSaved, setProjectSaved] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchDashboardData());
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
      const text = (key: string) => String(fd.get(key) ?? '');
      const payload = { title: text('title'), description: text('description') };
      const community = { name: text('communityName'), location: text('communityLocation'), contactInfo: text('communityContact') };

      try {
        await saveProposal(data, payload, community, createdProjectRef);
      } catch (err: unknown) {
        setProjectSaved(createdProjectRef.current !== null);
        setProposeError(messageOf(err, 'Could not submit the proposal'));
        return;
      }
      setProjectSaved(false);
      notifyMeChanged();
      await refreshProject();
    } finally {
      setProposing(false);
    }
  }

  /**
   * Only the project and its NGO partner changed: refresh the team detail, not /me and the weekly updates.
   * The proposal is already saved, so a failed refresh must not leave the form up (submitting it again would conflict):
   * show the page-level retry, which reloads everything.
   */
  async function refreshProject() {
    try {
      const teamDetail = await api.getTeam(data?.team.id);
      setData((cur) => cur && {
        ...cur,
        project: teamDetail.project,
        community: teamDetail.community ?? null,
        canEditCommunity: teamDetail.fieldWork?.canEditCommunity ?? false,
      });
    } catch {
      setError('Your proposal was submitted, but the page could not refresh.');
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

  // Weeks run automatically while the project is In progress (newest first). Missed weeks stay fillable and show as Late.
  const weeks = data.weeks;
  const currentWeek = weeks[0];
  const updateFor = (weekNumber: number) => data.updates.find((u) => u.weekNumber === weekNumber);
  const { dueNext, dueStatus, dueOverdue } = computeDue(weeks, data.updates);
  const dueWeek = dueNext ? formatWeekLabel(dueNext.weekNumber) : '';

  const steps = buildSteps(data.project?.status);

  const needsProposal = needsProposalFor(data.project);
  const proposeLabel = proposeLabelFor(data.project, proposing);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Dashboard"
        description={data.studentProfile ? `Welcome back, ${data.studentProfile.name.split(' ')[0]}` : 'Manage your Service Learning project'}
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:grid-rows-[auto_1fr] xl:gap-8">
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
                  {dueOverdue && <StatusBadge status="LATE" />}
                  <StatusBadge status={dueStatus} />
                </div>
                <p className="text-sm text-foreground-muted">{formatWeekDeadline(dueNext.end)}</p>
              </div>
              <Link href={`/student/progress#week-${dueNext.weekNumber}`} className={cn(buttonClasses(), 'h-auto min-h-11 w-full whitespace-normal break-words py-2 text-center sm:w-auto')}>
                {DUE_ACTION[dueStatus] ?? 'Submit'} {dueWeek} update
                <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <p className="text-sm text-foreground-muted">{currentWeek ? 'All weeks are up to date.' : 'Weekly reports open once your project is In progress.'}</p>
          )}
        </section>

        <section aria-labelledby="workspace-heading" className="min-w-0 space-y-4 xl:col-start-2 xl:row-span-2 xl:row-start-1">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="workspace-heading" className="text-h2">Project</h2>
              <p className="mt-1 break-words text-sm text-foreground-muted">{data.team.name}</p>
            </div>
            {data.project?.status === 'IN_PROGRESS' && (
              <Link href="/student/visits" className={buttonClasses('outline', 'sm')}>
                <MapPin className="size-4" aria-hidden="true" />Log a field visit
              </Link>
            )}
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
                  <Field
                    label="Project title"
                    description={projectSaved ? 'Project saved. Only the community partner below still needs saving.' : undefined}
                  >
                    <Input
                      name="title"
                      required
                      defaultValue={data.project?.title || ''}
                      placeholder="e.g. Digital Literacy for Senior Citizens"
                      disabled={proposing}
                      readOnly={projectSaved}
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
                      readOnly={projectSaved}
                    />
                  </Field>
                  <Field label="Community / NGO partner name">
                    <Input
                      name="communityName"
                      required
                      maxLength={255}
                      defaultValue={data.community?.name || ''}
                      placeholder="e.g. Asha Kiran Senior Care"
                      disabled={proposing}
                    />
                  </Field>
                  <Field label="NGO location" optional>
                    <Input
                      name="communityLocation"
                      maxLength={500}
                      defaultValue={data.community?.location || ''}
                      disabled={proposing}
                    />
                  </Field>
                  <Field label="NGO contact details" optional description="Contact person, phone or email.">
                    <Textarea
                      name="communityContact"
                      rows={2}
                      maxLength={2000}
                      defaultValue={data.community?.contactInfo || ''}
                      disabled={proposing}
                    />
                  </Field>
                  <Button type="submit" loading={proposing} className="w-full sm:w-auto">
                    {proposeLabel}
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
                {data.project.status === 'PROPOSED' && !data.community && (
                  <InlineAlert tone="warning" title="NGO partner missing">
                    Add your community / NGO partner below so faculty can review it.
                  </InlineAlert>
                )}
                <div className="space-y-1">
                  <p className="text-overline text-foreground-muted">Description and objectives</p>
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{data.project.description}</p>
                </div>
              </CardContent>
            </Card>
          )}
          {data.project && !needsProposal && (
            <CommunityCard projectId={data.project.id} community={data.community} canEdit={!!data.canEditCommunity} onSaved={load} />
          )}
        </section>

        <div className="min-w-0 xl:col-start-1">
          <section aria-labelledby="weekly-heading">
            <SectionHeader title="Weekly reports" id="weekly-heading" />
            <Card className="shadow-none">
              <CardContent className="pt-5">
                {!currentWeek ? (
                  <p className="py-4 text-center text-sm text-foreground-muted">Weeks start when the project is In progress</p>
                ) : (
                  <div className="space-y-4">
                    <ul className="divide-y divide-border border-y border-border">
                      {weeks.slice(0, 5).map((w) => <WeeklyRow key={w.weekNumber} week={w} update={updateFor(w.weekNumber)} />)}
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
