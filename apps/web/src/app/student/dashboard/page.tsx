"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, ME_CHANGED_EVENT, notifyMeChanged } from '@/lib/api';
import Link from 'next/link';
import { PortalIcon } from '@/components/ui/portal-icon';
import { Users, CalendarDays, ArrowRight, FileCheck2, ClipboardList } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button, buttonClasses } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType } from '@/components/ui/status-badge';
import { StepIndicator, type Step } from '@/components/data/step-indicator';
import { StatGrid, type StatGridItem } from '@/components/data/stat-grid';
import { DashboardSkeleton } from '@/components/student/dashboard-skeleton';
import { cn } from '@/lib/utils';
import { CommunityCard } from '@/components/field-work/community-card';
import { greetingFor } from '@/lib/greeting';
import { formatDateOnly, formatWeekDeadline, formatWeekLabel, formatWeekRange } from '@/lib/datetime';
import type { Community, FacultyReview, ProjectWeek, WeeklyUpdate } from '@/lib/api/types';

const REPORT_STATE = {
  PENDING: { label: 'Pending submission', action: 'Submit', detail: 'Write and submit your weekly report for faculty review.', stage: 0 },
  DRAFT: { label: 'Draft saved', action: 'Continue', detail: 'Your team has a draft to finish and submit.', stage: 0 },
  SUBMITTED: { label: 'Awaiting faculty review', action: 'View', detail: 'Your report is with faculty. You can check back here for feedback.', stage: 1 },
  NEEDS_REVISION: { label: 'Changes requested', action: 'Revise', detail: 'Read the feedback, update the report, and submit it again.', stage: 1 },
  REVIEWED: { label: 'Week complete', action: 'View', detail: 'Faculty has reviewed and accepted this report.', stage: 3 },
} as const;

function reportState(update?: WeeklyUpdate) {
  return REPORT_STATE[update?.status ?? 'PENDING'];
}

function stepStateFor(index: number, stage: number): Step['state'] {
  if (index < stage) return 'complete';
  return index === stage ? 'current' : 'upcoming';
}

const isFiled = (u?: WeeklyUpdate) => u?.status === 'SUBMITTED' || u?.status === 'REVIEWED';

function computeDue(weeks: ProjectWeek[], updates: WeeklyUpdate[]) {
  const find = (n: number) => updates.find((u) => u.weekNumber === n);
  const pending = weeks
    .filter((w) => {
      const u = find(w.weekNumber);
      return !u || u.status === 'DRAFT' || u.status === 'NEEDS_REVISION';
    })
    .sort((a, b) => a.weekNumber - b.weekNumber);
  return pending[0];
}

function WeeklyMilestone({ week, update, review, finalWeek }: Readonly<{
  week: ProjectWeek;
  update?: WeeklyUpdate;
  review?: FacultyReview;
  finalWeek: boolean;
}>) {
  const label = formatWeekLabel(week.weekNumber);
  const state = reportState(update);
  const revision = update?.status === 'NEEDS_REVISION';
  const actionable = state.stage === 0 || revision;
  const steps: Step[] = ['Prepare report', revision ? 'Revise report' : 'Faculty review', 'Complete'].map((step, i) => ({
    label: step, state: stepStateFor(i, state.stage),
  }));
  return (
    <div className="space-y-4" data-testid="weekly-milestone">
      <div className="space-y-1">
        <p className="text-caption font-medium text-foreground-muted">{finalWeek ? 'Final project week' : 'Current project week'}</p>
        <h3 className="break-words text-h2">{label} report</h3>
        <p className="text-caption text-foreground-muted">{formatWeekRange(week.start, week.end)}</p>
      </div>
      <StepIndicator label={`${label} report milestones`} steps={steps} />
      <div className="space-y-1 rounded-lg border border-border bg-surface p-3">
        <p className="font-semibold">{state.label}</p>
        <p className="text-sm text-foreground-muted">{state.detail}</p>
        {state.stage === 0 && <p className="text-caption text-foreground-muted">{formatWeekDeadline(week.end)}</p>}
        {revision && review?.remarks && <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-sm">{review.remarks}</p>}
        {state.stage === 3 && !finalWeek && <p className="text-caption text-foreground-muted">{formatWeekLabel(week.weekNumber + 1)} opens on {formatDateOnly(week.end)}.</p>}
      </div>
      <Link href={`/student/progress#week-${week.weekNumber}`} className={cn(buttonClasses(actionable ? 'primary' : 'outline'), 'h-auto min-h-11 w-full whitespace-normal py-2 sm:w-auto')}>
        {state.action} {label} report <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
      </Link>
    </div>
  );
}

function WeeklyRow({ week, update }: Readonly<{ week: ProjectWeek; update?: WeeklyUpdate }>) {
  const filed = update?.status === 'SUBMITTED' || update?.status === 'REVIEWED';
  const late = filed ? !!update?.isLate : Date.parse(week.end) < Date.now();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <Link className="inline-flex min-h-11 items-center rounded-sm font-medium text-primary-text hover:underline" href={`/student/progress#week-${week.weekNumber}`}>{formatWeekLabel(week.weekNumber)}</Link>
      <span className="flex items-center gap-2">
        {late && <StatusBadge status="LATE" />}
        <span className="text-caption text-foreground-muted">{reportState(update).label}</span>
      </span>
    </li>
  );
}

type DashboardData = { team: any, project: any, community: Community | null, canEditCommunity?: boolean, updates: WeeklyUpdate[], weeks: ProjectWeek[], reviews: FacultyReview[], studentProfile?: any };

async function fetchDashboardData(): Promise<DashboardData> {
  const meData = await api.getMe();
  const studentProfile = meData.user.profile;
  // /me carries the team id, so the team and its weekly updates load in parallel.
  const teamId = meData.user.teamId;
  if (!teamId) return { team: null, project: null, community: null, updates: [], weeks: [], reviews: [], studentProfile };
  const [teamDetail, updatesData] = await Promise.all([api.getTeam(teamId), api.getWeeklyUpdates(teamId)]);
  return {
    team: teamDetail.team,
    project: teamDetail.project,
    community: teamDetail.community ?? null,
    canEditCommunity: teamDetail.fieldWork?.canEditCommunity ?? false,
    updates: updatesData.updates,
    reviews: updatesData.reviews ?? [],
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

/** Keeps the weekly reports and project of the loaded team fresh after changes elsewhere and when the tab regains focus. */
function useReportRefresh(teamId: string | undefined, setData: Dispatch<SetStateAction<DashboardData | null>>) {
  useEffect(() => {
    if (!teamId) return;
    let active = true;
    let request = 0;
    const apply = (latest: DashboardData | null, result: Awaited<ReturnType<typeof api.getWeeklyUpdates>>, detail: Awaited<ReturnType<typeof api.getTeam>>) =>
      latest?.team?.id === teamId ? {
        ...latest,
        project: detail.project ?? latest.project,
        updates: result.updates,
        reviews: result.reviews ?? [],
        weeks: [...result.weeks].sort((a, b) => b.weekNumber - a.weekNumber),
      } : latest;
    const refreshReports = () => {
      const current = ++request;
      // The project is refreshed with its reports so a project that completed meanwhile shows its final state.
      void Promise.all([api.getWeeklyUpdates(teamId), api.getTeam(teamId)]).then(([result, detail]) => {
        if (active && request === current) setData((latest) => apply(latest, result, detail));
      }).catch(() => { /* The last loaded report states stay visible during connection loss. */ });
    };
    window.addEventListener(ME_CHANGED_EVENT, refreshReports);
    window.addEventListener('focus', refreshReports);
    return () => {
      active = false;
      window.removeEventListener(ME_CHANGED_EVENT, refreshReports);
      window.removeEventListener('focus', refreshReports);
    };
  }, [teamId, setData]);
}

function nextLineFor(data: DashboardData, needsProposal: boolean, currentWeek: ProjectWeek | undefined, currentUpdate: WeeklyUpdate | undefined): string {
  if (needsProposal) return 'Propose your project to get started.';
  if (data.project?.status === 'PROPOSED') return 'Your proposal is with faculty.';
  if (data.project?.status === 'APPROVED') return 'Weekly reports open when faculty starts your project.';
  if (currentWeek) return `${formatWeekLabel(currentWeek.weekNumber)} report: ${reportState(currentUpdate).label}.`;
  return 'Manage your Service Learning project.';
}

function memberCountLabel(count: number | undefined): string {
  if (count === undefined) return '-';
  return `${count} ${count === 1 ? 'member' : 'members'}`;
}

const needsProposalFor = (project: DashboardData['project']) => !project || project.status === 'REJECTED';

function proposeLabelFor(project: DashboardData['project'], proposing: boolean) {
  if (proposing) return 'Submitting...';
  return project ? 'Resubmit proposal' : 'Submit proposal';
}

function latestReviewFor(reviews: FacultyReview[], updateId?: string): FacultyReview | undefined {
  let latest: FacultyReview | undefined;
  for (const review of reviews) {
    if (review.weeklyUpdateId !== updateId) continue;
    if (!latest || Date.parse(review.createdAt) > Date.parse(latest.createdAt)) latest = review;
  }
  return latest;
}

function needsAttention(week: { end: string }, update: Parameters<typeof isFiled>[0], now: number): boolean {
  return update?.status === 'NEEDS_REVISION' || (!isFiled(update) && Date.parse(week.end) < now);
}

function ProposalCard({ data, proposing, projectSaved, proposeError, proposeLabel, onSubmit }: Readonly<{
  data: DashboardData; proposing: boolean; projectSaved: boolean; proposeError: string | null; proposeLabel: string;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
}>) {
  const handleCreateProject = onSubmit;
  return (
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
  );
}

function ProjectSummaryCard({ data }: Readonly<{ data: DashboardData }>) {
  return (
            <Card className="shadow-none">
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 border-b border-border">
                <div className="min-w-0 space-y-1">
                  <CardTitle className="break-words">{data.project.title}</CardTitle>
                </div>
                <StatusBadge status={data.project.status as StatusType} />
              </CardHeader>
              <CardContent className="space-y-4 pt-5">
                {data.project.status === 'PROPOSED' && (
                  <InlineAlert tone="info" title="Proposal under review">
                    Weekly reports open after faculty approves and starts your project.
                  </InlineAlert>
                )}
                {data.project.status === 'APPROVED' && (
                  <InlineAlert tone="info" title="Project approved">
                    Weekly reports open when faculty starts the project.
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
  );
}

function withProject(cur: DashboardData | null, teamDetail: Awaited<ReturnType<typeof api.getTeam>>): DashboardData | null {
  if (!cur) return cur;
  return {
    ...cur,
    project: teamDetail.project,
    community: teamDetail.community ?? null,
    canEditCommunity: teamDetail.fieldWork?.canEditCommunity ?? false,
  };
}

const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/** Loads the dashboard and sends a signed-out student to the login page. */
function useDashboardData() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
  return { data, setData, loading, error, setError, load };
}

function buildStats(a: {
  weeks: DashboardData['weeks'];
  currentWeek: DashboardData['weeks'][number] | undefined;
  filedCount: number;
  attentionCount: number;
  memberCount: number | undefined;
  teamName: string;
  now: number;
}): StatGridItem[] {
  const { weeks, currentWeek, filedCount, attentionCount, memberCount, teamName, now } = a;
  return [
    {
      href: currentWeek ? `/student/progress#week-${currentWeek.weekNumber}` : undefined,
      testId: 'stat-current-week', label: 'Current week', icon: CalendarDays, tone: 'primary',
      value: currentWeek ? formatWeekLabel(currentWeek.weekNumber) : '-',
      hint: currentWeek ? formatWeekDeadline(currentWeek.end, now) : 'Opens when the project starts',
    },
    {
      href: weeks.length ? '/student/progress#submission-history' : undefined,
      testId: 'stat-reports-filed', label: 'Reports filed', icon: FileCheck2, tone: 'success',
      value: weeks.length ? `${filedCount} of ${weeks.length}` : '-',
      hint: 'Submitted or reviewed',
    },
    {
      href: attentionCount ? '/student/progress' : undefined,
      testId: 'stat-needs-attention', label: 'Needs attention', icon: ClipboardList, tone: attentionCount ? 'warning' : 'success',
      value: weeks.length ? attentionCount : '-',
      hint: 'Overdue or changes requested',
    },
    {
      testId: 'stat-team', label: 'Team', icon: Users, tone: 'info',
      value: memberCountLabel(memberCount),
      hint: teamName,
    },
  ];
}

export default function StudentDashboard() {
  const { data, setData, loading, error, setError, load } = useDashboardData();
  const [proposing, setProposing] = useState(false);
  const [proposeError, setProposeError] = useState<string | null>(null);
  const createdProjectRef = useRef<string | null>(null);
  // True after a retryable failure where the project already exists: its title and description can no longer change.
  const [projectSaved, setProjectSaved] = useState(false);

  useReportRefresh(data?.team?.id, setData);

  async function handleCreateProject(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setProposing(true);
    setProposeError(null);
    try {
      const fd = new FormData(e.currentTarget);
      const text = (key: string) => {
        const value = fd.get(key);
        return typeof value === 'string' ? value : '';
      };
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
      setData((cur) => withProject(cur, teamDetail));
    } catch {
      setError('Your proposal was submitted, but the page could not refresh.');
    }
  }

  if (loading) return <DashboardSkeleton />;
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
  const currentWeek = weeks.find((week) => week.current) ?? weeks[0];
  const updateFor = (weekNumber: number) => data.updates.find((u) => u.weekNumber === weekNumber);
  const currentUpdate = currentWeek ? updateFor(currentWeek.weekNumber) : undefined;
  const latestReview = latestReviewFor(data.reviews, currentUpdate?.id);
  const earlierDue = computeDue(weeks.filter((week) => currentWeek && week.weekNumber < currentWeek.weekNumber), data.updates);
  const earlierState = earlierDue ? reportState(updateFor(earlierDue.weekNumber)) : undefined;

  const needsProposal = needsProposalFor(data.project);
  const proposeLabel = proposeLabelFor(data.project, proposing);

  const firstName = data.studentProfile?.name.split(' ')[0];
  const nextLine = nextLineFor(data, needsProposal, currentWeek, currentUpdate);

  const now = Date.now();
  const filedCount = weeks.filter((w) => isFiled(updateFor(w.weekNumber))).length;
  const attentionCount = weeks.filter((w) => needsAttention(w, updateFor(w.weekNumber), now)).length;
  const memberCount: number | undefined = data.team.members?.length;
  const stats = buildStats({ weeks, currentWeek, filedCount, attentionCount, memberCount, teamName: data.team.name, now });

  return (
    <div className="space-y-8">
      <PageHeader
        title="Dashboard"
        description={firstName ? `${greetingFor()}, ${firstName}. ${nextLine}` : nextLine}
      />

      <StatGrid label="Project at a glance" items={stats} />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:grid-rows-[auto_1fr] xl:gap-8">
        <section aria-labelledby="week-milestone-heading" className="min-w-0 rounded-xl border border-primary/25 bg-primary/[0.06] p-4 sm:p-6">
          <div className="mb-4 flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <CalendarDays className="size-5" aria-hidden="true" />
            </span>
            <h2 id="week-milestone-heading" className="flex items-center gap-2 text-h3"><PortalIcon name="progress" />Weekly milestone</h2>
          </div>
          {currentWeek ? (
            <WeeklyMilestone week={currentWeek} update={currentUpdate} review={latestReview} finalWeek={data.project?.status === 'COMPLETED'} />
          ) : (
            <p className="text-sm text-foreground-muted">Weekly reports open once your project is In progress.</p>
          )}
          {earlierDue && earlierState && (
            <div className="mt-4 border-t border-border pt-4">
              <p className="text-caption font-medium text-foreground-muted">Earlier report needs attention</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <p className="text-sm">{formatWeekLabel(earlierDue.weekNumber)} · {earlierState.label}</p>
                {Date.parse(earlierDue.end) < Date.now() && <StatusBadge status="LATE" />}
              </div>
              <Link href={`/student/progress#week-${earlierDue.weekNumber}`} className="inline-flex min-h-11 items-center font-semibold text-primary-text hover:underline">
                {earlierState.action} {formatWeekLabel(earlierDue.weekNumber)} report
              </Link>
            </div>
          )}
        </section>

        <section aria-labelledby="workspace-heading" className="min-w-0 space-y-4 xl:col-start-2 xl:row-span-2 xl:row-start-1">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="workspace-heading" className="flex items-center gap-2 text-h2"><PortalIcon name="project" />Project</h2>
              <p className="mt-1 break-words text-sm text-foreground-muted">{data.team.name}</p>
            </div>
            {data.project?.status === 'IN_PROGRESS' && (
              <Link href="/student/visits" className={buttonClasses('outline', 'sm')}>
                <PortalIcon name="visits" />Log a field visit
              </Link>
            )}
          </div>

          {needsProposal ? (
            <ProposalCard data={data} proposing={proposing} projectSaved={projectSaved} proposeError={proposeError} proposeLabel={proposeLabel} onSubmit={handleCreateProject} />
          ) : (
            <ProjectSummaryCard data={data} />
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
