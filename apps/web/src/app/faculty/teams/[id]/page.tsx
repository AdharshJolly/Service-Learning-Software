'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { api, ApiError, type MonitoringWeeklyRow, type TeamMonitoring, type WeeklyProgress } from '@/lib/api';
import { useParams, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { Section } from '@/components/layout/section';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/data/table';
import { formatDateOnly, formatDateTimeLocal, formatWeekDeadline, formatWeekLabel, formatWeekRange } from '@/lib/datetime';
import { EvidenceList } from '@/components/field-work/evidence-list';
import { PageHeader } from '@/components/layout/page-header';
import { ChangeRequestsPanel, type ChangeRequestPreselect } from '@/components/teams/change-requests-panel';
import { SavedReports } from '@/components/reports/saved-reports';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType, STATUS_REGISTRY } from '@/components/ui/status-badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/data/tabs';
import { facultyAttentionAction, facultyAttentionTarget } from '@/lib/faculty-attention';

const TEAM_SECTIONS = [
  ['overview', 'Overview'], ['project-review', 'Project'], ['weekly-progress', 'Weekly progress'],
  ['field-visits', 'Field visits'], ['team-roster', 'Roster'], ['team-report', 'Reports'],
] as const;

const statusLabel = (s: string) => STATUS_REGISTRY[s as StatusType]?.label ?? s;

const fmtDate = (d: string) => formatDateOnly(d);
const fmtDateTime = (d: string) => formatDateTimeLocal(d);

const term = 'text-caption font-medium text-foreground-muted';

type MonitoringProject = NonNullable<TeamMonitoring['project']>;

function anchorFallback(anchor: string): string {
  if (anchor.startsWith('visit-')) return 'field-visits';
  if (anchor.startsWith('week-') || anchor.startsWith('update-')) return 'weekly-progress';
  return TEAM_SECTIONS.find(([id]) => id === anchor)?.[0] ?? 'overview';
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** Weekly progress as faculty read it. SUBMITTED/REVIEWED/NEEDS_REVISION reuse the shared status badge. */
function ProgressBadge({ progress }: Readonly<{ progress: WeeklyProgress }>) {
  if (progress === 'MISSING') return <Badge variant="danger">Missing</Badge>;
  if (progress === 'NOT_STARTED') return <Badge variant="outline">Not started</Badge>;
  return <StatusBadge status={progress as StatusType} />;
}

/** Attention: every item comes from a documented, deterministic rule (docs/faculty-monitoring.md). */
function AttentionPanel({ attention }: Readonly<{ attention: TeamMonitoring['attention'] }>) {
  return (
    <section data-testid="attention-panel" aria-labelledby="team-attention-heading">
      <Section title="Needs attention" description={attention.length === 0 ? 'All clear' : `${attention.length} open`}>
        <h2 id="team-attention-heading" className="sr-only">Needs attention</h2>
        {attention.length === 0 ? (
          <p className="text-sm text-foreground-muted">Nothing needs your attention for this team right now.</p>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {attention.map((a, i) => (
              <li key={`${a.code}-${a.weekNumber ?? i}`} data-testid="attention-item" data-code={a.code} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
                <p className="min-w-0 break-words font-medium">{a.message}{a.since && <span className="font-normal text-foreground-muted"> · Since {fmtDate(a.since)}</span>}</p>
                <a href={facultyAttentionTarget(a.weekNumber)} className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary-text hover:underline">
                  {facultyAttentionAction(a.code).label}<ArrowRight className="size-4" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </section>
  );
}

function CommunityPartner({ community }: Readonly<{ community: TeamMonitoring['community'] }>) {
  if (!community) return <p className="mt-1 text-sm text-foreground-muted">Not registered yet.</p>;
  return (
    <div className="mt-1 text-sm" data-testid="monitoring-community">
      <p className="font-medium text-foreground">{community.name}</p>
      {community.location && <p className="text-foreground-muted">{community.location}</p>}
      {community.contactInfo && <p className="whitespace-pre-wrap text-foreground-muted">{community.contactInfo}</p>}
    </div>
  );
}

function ProjectActions({ transitions, onStatus, onStartReject }: Readonly<{
  transitions: string[];
  onStatus: (status: string) => void;
  onStartReject: () => void;
}>) {
  return (
    <div className="flex flex-wrap gap-2">
      {transitions.includes('APPROVED') && (
        <Button size="sm" variant="primary" onClick={() => onStatus('APPROVED')}>Approve</Button>
      )}
      {transitions.includes('REJECTED') && (
        <Button size="sm" variant="destructive" onClick={onStartReject}>Reject</Button>
      )}
      {transitions.includes('IN_PROGRESS') && (
        <Button size="sm" variant="primary" onClick={() => onStatus('IN_PROGRESS')}>Start project</Button>
      )}
      {transitions.includes('COMPLETED') && (
        <Button size="sm" variant="primary" onClick={() => onStatus('COMPLETED')}>Mark complete</Button>
      )}
    </div>
  );
}

function RejectForm({ reason, onReasonChange, onCancel, onConfirm }: Readonly<{
  reason: string;
  onReasonChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}>) {
  return (
    <div className="space-y-3 border-l-2 border-border-strong pl-4">
      <Field label="Reason for rejection">
        <Textarea
          value={reason}
          onChange={(e) => onReasonChange(e.target.value)}
          placeholder="Explain what the team needs to fix..."
          rows={3}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="destructive" onClick={onConfirm}>Confirm rejection</Button>
      </div>
    </div>
  );
}

function StatusHistory({ history }: Readonly<{ history: MonitoringProject['history'] }>) {
  return (
    <div data-testid="project-history">
      <p className={term}>Status history</p>
      <ul className="mt-2 space-y-1 text-caption text-foreground-muted">
        {history.map((h) => (
          <li key={`${h.createdAt}|${h.fromStatus ?? ''}|${h.toStatus}`}>{fmtDate(h.createdAt)}, {h.fromStatus ? `${statusLabel(h.fromStatus)} to ${statusLabel(h.toStatus)}` : `Created as ${statusLabel(h.toStatus)}`}</li>
        ))}
      </ul>
    </div>
  );
}

type ProjectSectionProps = Readonly<{
  project: TeamMonitoring['project'];
  community: TeamMonitoring['community'];
  transitions: string[];
  rejecting: boolean;
  reason: string;
  error: string | null;
  onReasonChange: (value: string) => void;
  onStatus: (status: string) => void;
  onStartReject: () => void;
  onCancelReject: () => void;
}>;

function ProjectSection(props: ProjectSectionProps) {
  const { project, community, transitions, rejecting, reason, error } = props;
  return (
    <Section title="Project" description="Proposal and approval" id="project-review" tabIndex={-1} className="scroll-mt-4">
      {project ? (
        <div className="space-y-5">
          <div>
            <p className={term}>Title</p>
            <p className="mt-1 text-h3 text-foreground">{project.title}</p>
          </div>
          <div>
            <p className={term}>Description</p>
            <p className="mt-1 max-w-prose text-sm leading-relaxed text-foreground">{project.description}</p>
          </div>
          <div>
            <p className={term}>Community partner</p>
            <CommunityPartner community={community} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <StatusBadge status={project.status as StatusType} className="w-fit" />
            {!rejecting && <ProjectActions transitions={transitions} onStatus={props.onStatus} onStartReject={props.onStartReject} />}
          </div>
          {project.feedback && project.status === 'REJECTED' && (
            <p className="border-l-2 border-danger-border pl-3 text-sm text-foreground-muted">{project.feedback}</p>
          )}
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          {rejecting && (
            <RejectForm
              reason={reason}
              onReasonChange={props.onReasonChange}
              onCancel={props.onCancelReject}
              onConfirm={() => props.onStatus('REJECTED')}
            />
          )}
          {project.history.length > 0 && <StatusHistory history={project.history} />}
        </div>
      ) : (
        <EmptyState title="No project yet" description="The team has not proposed a project. Ask the team leader to propose one from the student dashboard." />
      )}
    </Section>
  );
}

function TeamSection({
  members,
  faculty,
  onRequestChange,
}: Readonly<{ members: TeamMonitoring['members']; faculty: TeamMonitoring['faculty']; onRequestChange: (studentId: string, opener: HTMLButtonElement) => void }>) {
  return (
    <Section title="Team" description={plural(members.length, 'member')} className="min-w-0">
      <div data-testid="team-members">
        {members.length === 0 ? (
          <p className="text-sm text-foreground-muted">No members assigned.</p>
        ) : (
          <Table label="Team members">
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Roll number</TableHead>
                <TableHead>Class</TableHead>
                <TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((m) => (
                <TableRow key={m.id}>
                  <TableCell>
                    <span className="font-medium text-foreground">{m.name}</span>
                    {m.isLeader && <Badge variant="info" className="ml-2">Leader</Badge>}
                  </TableCell>
                  <TableCell>{m.rollNumber}</TableCell>
                  <TableCell>{m.className ?? ''}</TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="ghost" aria-label={`Request team change for ${m.name}`} onClick={(event) => onRequestChange(m.id, event.currentTarget)}>
                      Request move
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      <p className="mt-4 text-sm" data-testid="assigned-faculty">
        <span className={term}>Assigned faculty</span>
        <span className="mt-1 block text-foreground">{faculty.length > 0 ? faculty.map((f) => f.name).join(', ') : 'None'}</span>
      </p>
    </Section>
  );
}

const WEEK_NOTES: Partial<Record<WeeklyProgress, string>> = {
  MISSING: 'No update was submitted for this week.',
  NOT_STARTED: 'The week is open and the team has not started its update.',
  DRAFT: 'The team has a draft that is not marked "Ready for Review" yet.',
};

function UpdateDetails({ update }: Readonly<{ update: NonNullable<MonitoringWeeklyRow['update']> }>) {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <div className="xl:col-span-2">
        <p className={term}>Summary</p>
        <p className="mt-1 max-w-prose text-sm leading-relaxed text-foreground">{update.summary}</p>
      </div>
      <div>
        <p className={term}>Work completed</p>
        <p className="mt-1 max-w-prose whitespace-pre-wrap text-sm leading-relaxed text-foreground">{update.workCompleted}</p>
      </div>
      <div>
        <p className={term}>Challenges</p>
        <p className="mt-1 max-w-prose whitespace-pre-wrap text-sm leading-relaxed text-foreground">{update.challenges || 'None reported.'}</p>
      </div>
      <div className="xl:col-span-2">
        <p className={term}>Next steps</p>
        <p className="mt-1 max-w-prose whitespace-pre-wrap text-sm leading-relaxed text-foreground">{update.nextSteps}</p>
      </div>
    </div>
  );
}

function ReviewForm({ submitting, error, onSubmit, onCancel }: Readonly<{
  submitting: boolean;
  error: string | null;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}>) {
  const remarksRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { remarksRef.current?.focus(); }, []);
  return (
    <form onSubmit={onSubmit} className="space-y-4 border-l-2 border-border-strong pl-4">
      <h4 className="text-h3 text-foreground">Provide feedback</h4>
      <Field label="Remarks">
        <Textarea
          ref={remarksRef}
          name="remarks"
          required
          disabled={submitting}
          rows={4}
          placeholder="Provide constructive feedback for the team..."
        />
      </Field>
      <Field label="Decision">
        <Select name="status" required disabled={submitting} defaultValue="REVIEWED">
          <option value="REVIEWED">Mark as reviewed (approved)</option>
          <option value="NEEDS_REVISION">Request revision (changes needed)</option>
        </Select>
      </Field>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button type="submit" loading={submitting} className="w-full sm:w-auto">{submitting ? 'Submitting...' : 'Submit review'}</Button>
        <Button type="button" variant="outline" onClick={onCancel} className="w-full sm:w-auto">Cancel</Button>
      </div>
    </form>
  );
}

type WeeklyRowProps = Readonly<{
  row: MonitoringWeeklyRow;
  selected: boolean;
  reviewingId: string | null;
  submitting: boolean;
  reviewError: string | null;
  onStartReview: (updateId: string) => void;
  onCancelReview: () => void;
  onSubmitReview: (e: React.FormEvent<HTMLFormElement>, updateId: string) => void;
}>;

function WeeklyRow({ row, selected, reviewingId, submitting, reviewError, onStartReview, onCancelReview, onSubmitReview }: WeeklyRowProps) {
  const { update, review, week, progress, late } = row;
  const open = Date.parse(week.end) >= Date.now();
  const submittedNote = update?.submittedAt ? `, submitted ${fmtDateTime(update.submittedAt)}` : '';
  const note = WEEK_NOTES[progress];
  return (
    <div id={`week-${week.weekNumber}`} hidden={!selected} tabIndex={-1} data-testid="weekly-row" data-progress={progress} data-late={late ? 'true' : 'false'} className="min-w-0 scroll-mt-4 space-y-5 rounded-xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h3 className="text-h3 text-foreground">{formatWeekLabel(week.weekNumber)}</h3>
          <p className="text-caption text-foreground-muted">{open ? formatWeekDeadline(week.end) : formatWeekRange(week.start, week.end)}{submittedNote}</p>
          <div className="flex flex-wrap items-center gap-2">
            <ProgressBadge progress={progress} />
            {late && <StatusBadge status="LATE" />}
          </div>
        </div>
        {progress === 'SUBMITTED' && update && !reviewingId && (
          <Button onClick={() => onStartReview(update.id)} size="sm" variant="primary">
            Review
          </Button>
        )}
      </div>

      {note && <p className="text-sm text-foreground-muted">{note}</p>}
      {update && update.status !== 'DRAFT' && <UpdateDetails update={update} />}

      {review && (
        <div className="border-l-2 border-primary pl-3">
          <p className="text-caption font-medium text-foreground">Faculty feedback, {review.reviewerName}, {fmtDate(review.reviewedAt)}</p>
          <p className="max-w-prose text-sm text-foreground">&quot;{review.remarks}&quot;</p>
        </div>
      )}

      {update?.id === reviewingId && (
        <ReviewForm
          submitting={submitting}
          error={reviewError}
          onSubmit={(e) => onSubmitReview(e, update.id)}
          onCancel={onCancelReview}
        />
      )}
    </div>
  );
}

function weeklyDescription(summary: TeamMonitoring['weekly']['summary']): string {
  return `${summary.expected} expected, ${summary.reviewed} reviewed, ${summary.submitted} awaiting review, ${summary.needsRevision} need revision, ${summary.missing} missing`;
}

function fieldWorkDescription(fieldWork: TeamMonitoring['fieldWork']): string {
  const last = fieldWork.lastVisitAt ? `, last visit ${fmtDate(fieldWork.lastVisitAt)}` : '';
  return `${plural(fieldWork.visitCount, 'visit')}, ${plural(fieldWork.evidenceCount, 'evidence file')}${last}. Read-only.`;
}

function FieldVisitsSection({ fieldWork, anchor }: Readonly<{ fieldWork: TeamMonitoring['fieldWork']; anchor: string }>) {
  const { recentVisits, visitCount } = fieldWork;
  return (
    <Section id="field-visits" tabIndex={-1} className="scroll-mt-4" title="Field visits and evidence" description={fieldWorkDescription(fieldWork)}>
      {recentVisits.length === 0 ? (
        <EmptyState title="No field visits" description="The team has not recorded a visit yet. Visits appear here as students log them." />
      ) : (
        <div>
          <ul className="divide-y divide-border border-y border-border">
            {recentVisits.map((v) => (
              <li key={v.id} id={`visit-${v.id}`} tabIndex={-1} data-testid="faculty-visit" className="scroll-mt-4 space-y-3 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <h3 className="text-sm font-semibold text-foreground">{v.title}</h3>
                  <span className="text-caption text-foreground-muted">{fmtDateTime(v.visitedAt)}{v.createdByName ? `, recorded by ${v.createdByName}` : ''}</span>
                </div>
                <p className="max-w-prose whitespace-pre-wrap text-sm text-foreground">{v.purpose}</p>
                {v.outcome && <p className="max-w-prose whitespace-pre-wrap border-l-2 border-border-strong pl-3 text-sm text-foreground-muted">{v.outcome}</p>}
                <details open={anchor === `visit-${v.id}` || undefined} className="rounded-lg border border-border bg-surface">
                  <summary className="min-h-11 cursor-pointer px-3 py-2.5 font-semibold text-primary-text">Evidence ({v.evidence.length})</summary>
                  <div className="border-t border-border p-3"><EvidenceList evidence={v.evidence} /></div>
                </details>
              </li>
            ))}
          </ul>
          {visitCount > recentVisits.length && (
            <p className="mt-3 text-caption text-foreground-muted">Showing the {recentVisits.length} most recent of {visitCount} visits.</p>
          )}
        </div>
      )}
    </Section>
  );
}

function RecentActivitySection({ activity }: Readonly<{ activity: TeamMonitoring['recentActivity'] }>) {
  return (
    <Section title="Recent activity" description="Latest changes by the team">
      {activity.length === 0 ? (
        <p className="text-sm text-foreground-muted">No activity yet.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border" data-testid="recent-activity">
          {activity.map((a) => (
            <li key={`${a.at}|${a.label}`} className="flex flex-wrap items-baseline justify-between gap-x-4 py-3 text-sm">
              <span className="text-foreground">{a.label}</span>
              <span className="text-caption text-foreground-muted">{fmtDateTime(a.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function weekProgressLabel(progress: string): string {
  if (progress === 'SUBMITTED') return 'Awaiting review';
  if (progress === 'NOT_STARTED') return statusLabel('Not started');
  return statusLabel(progress === 'MISSING' ? 'Missing' : progress);
}

function loadFailure(err: unknown): { message: string; status?: number } {
  return {
    message: err instanceof Error ? err.message : 'Failed to load team',
    status: err instanceof ApiError ? err.status : undefined,
  };
}

/** Tracks the URL hash (the section the page should scroll to) and re-reads it when the team changes. */
function useHashLocation(teamId: string, setLocation: (value: { anchor: string; focus: boolean }) => void) {
  useEffect(() => {
    const readLocation = () => setLocation({ anchor: window.location.hash.slice(1), focus: true });
    readLocation();
    window.addEventListener('hashchange', readLocation);
    return () => window.removeEventListener('hashchange', readLocation);
  }, [teamId, setLocation]);
}

/** Resolves the linked section (an `update-` link becomes its week) and moves focus there once the team has loaded. */
function useSectionFocus(data: TeamMonitoring | null, location: { anchor: string; focus: boolean }) {
  const linkedUpdate = location.anchor.startsWith('update-')
    ? data?.weekly.weeks.find((item) => item.update?.id === location.anchor.slice(7))
    : undefined;
  const anchor = linkedUpdate ? `week-${linkedUpdate.week.weekNumber}` : location.anchor;
  const activeSection = anchorFallback(anchor);
  const loadedTeamId = data?.team.id;
  useEffect(() => {
    if (!loadedTeamId || !location.focus || !anchor) return;
    if (document.querySelector('[role="dialog"]')) return;
    const target = document.getElementById(anchor) ?? document.getElementById(activeSection);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'start' });
  }, [loadedTeamId, location, anchor, activeSection]);
  return { anchor, activeSection };
}

type NextReview = { teamId: string; teamName: string; weekNumber: number | null; remaining: number };

/** The next weekly update waiting for this faculty member, looked up after a decision so they can keep reviewing. */
async function findNextReview(): Promise<NextReview | null> {
  try {
    const { attention } = await api.getFacultyOverview();
    const pending = attention.filter((a) => a.code === 'WEEKLY_UPDATE_UNREVIEWED');
    const next = pending[0];
    return next ? { teamId: next.teamId, teamName: next.teamName, weekNumber: next.weekNumber ?? null, remaining: pending.length } : null;
  } catch {
    return null; // the decision is saved; a missing shortcut is not worth an error
  }
}

function NextReviewNotice({ next, currentTeamId }: Readonly<{ next: NextReview | null; currentTeamId: string }>) {
  if (!next) return null;
  const sameTeam = next.teamId === currentTeamId;
  const href = sameTeam ? facultyAttentionTarget(next.weekNumber) : `/faculty/teams/${next.teamId}${facultyAttentionTarget(next.weekNumber)}`;
  return (
    <InlineAlert tone="success" title="Review saved">
      <span data-testid="next-review">
        {next.remaining} {next.remaining === 1 ? 'update is' : 'updates are'} still waiting for you.{' '}
        <a href={href} className="inline-flex min-h-11 items-center font-semibold text-primary-text hover:underline">
          Next pending review{sameTeam ? '' : `: ${next.teamName}`}<ArrowRight className="ml-1 size-4" aria-hidden="true" />
        </a>
      </span>
    </InlineAlert>
  );
}

export default function FacultyTeamMonitoringPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const teamId = params.id;
  const [data, setData] = useState<TeamMonitoring | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; status?: number } | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [nextReview, setNextReview] = useState<NextReview | null>(null);
  const nextReviewLookup = useRef(0);
  const [location, setLocation] = useState({ anchor: '', focus: false });

  const [rejectingProject, setRejectingProject] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [projectError, setProjectError] = useState<string | null>(null);
  const [requestFor, setRequestFor] = useState<ChangeRequestPreselect | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.getTeamMonitoring(teamId));
      setError(null);
    } catch (err: unknown) {
      setError(loadFailure(err));
    } finally {
      setLoading(false);
    }
  }, [teamId]);

  useEffect(() => { load(); }, [load]);

  useHashLocation(teamId, setLocation);

  const { anchor, activeSection } = useSectionFocus(data, location);

  function showSection(nextAnchor: string) {
    if (window.location.hash !== `#${nextAnchor}`) window.history.pushState(null, '', `#${nextAnchor}`);
    setLocation({ anchor: nextAnchor, focus: false });
  }

  async function refreshNextReview() {
    const lookup = ++nextReviewLookup.current;
    const next = await findNextReview();
    if (lookup === nextReviewLookup.current) setNextReview(next); // a newer decision's result wins
  }

  async function handleReviewSubmit(e: React.FormEvent<HTMLFormElement>, updateId: string) {
    e.preventDefault();
    setSubmitting(true);
    setReviewError(null);
    try {
      const fd = new FormData(e.currentTarget);
      await api.reviewWeeklyUpdate(updateId, { remarks: fd.get('remarks') as string, status: fd.get('status') as 'REVIEWED' | 'NEEDS_REVISION' });
      setReviewingId(null);
      await load(); // progress, attention items and activity all derive from the server's state
      void refreshNextReview(); // optional shortcut: must not keep the form busy
    } catch (err: unknown) {
      setReviewError(err instanceof Error ? err.message : 'Could not submit the review');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleProjectStatus(status: string) {
    if (!data?.project) return;
    if (status === 'REJECTED' && !rejectReason.trim()) {
      setProjectError('Please provide a reason for rejecting the project.');
      return;
    }
    setProjectError(null);
    try {
      await api.updateProjectStatus(data.project.id, {
        status: status as 'PROPOSED' | 'APPROVED' | 'IN_PROGRESS' | 'COMPLETED' | 'REJECTED',
        feedback: status === 'REJECTED' ? rejectReason : undefined,
      });
      setRejectingProject(false);
      setRejectReason('');
      await load(); // the server's list of available actions and the attention items stay in step
    } catch (err: unknown) {
      setProjectError(err instanceof Error ? err.message : 'Could not change the project status');
    }
  }

  if (loading) return <LoadingState message="Loading team monitoring..." />;
  if (error || !data) {
    const denied = error?.status === 403 || error?.status === 404;
    return (
      <ErrorState
        title={denied ? 'Access denied' : 'Something went wrong'}
        message={error?.message ?? 'Failed to load team'}
        onRetry={denied ? () => router.push('/faculty/dashboard') : () => { setLoading(true); load(); }}
      />
    );
  }

  const { project, community, weekly, fieldWork } = data;
  const cycle = data.team.cycle;
  const transitions: string[] = data.availableTransitions;
  const cycleSuffix = cycle ? `, ${cycle.name} (${cycle.academicYear})` : '';
  const weeks = [...weekly.weeks].sort((a, b) => b.week.weekNumber - a.week.weekNumber);
  const openReview = weeks.find((row) => row.update?.id === reviewingId)?.week.weekNumber;
  const selectedWeek = weeks.find(({ week }) => anchor === `week-${week.weekNumber}`)?.week.weekNumber
    ?? openReview ?? (weeks.find((row) => row.progress === 'SUBMITTED') ?? weeks[0])?.week.weekNumber;

  return (
    <div className="space-y-5">
      <PageHeader
        title={data.team.name}
        description={`Monitoring${cycleSuffix}`}
      >
        <Link href="/faculty/reviews" className="inline-flex min-h-11 items-center font-semibold text-primary-text hover:underline">Review queue</Link>
      </PageHeader>

      <NextReviewNotice next={nextReview} currentTeamId={teamId} />

      <Tabs value={activeSection} activationMode="manual" onValueChange={showSection}>
        <TabsList aria-label="Team sections" className="grid h-auto grid-cols-2 gap-1 rounded-xl border border-border bg-surface p-1.5 sm:grid-cols-3 lg:grid-cols-6">
          {TEAM_SECTIONS.map(([id, title]) => (
            <TabsTrigger key={id} value={id} className="h-auto min-h-11 min-w-0 justify-center whitespace-normal rounded-lg border-b-0 px-2 py-2 text-center data-[state=active]:bg-selected">
              {title}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview" forceMount hidden={activeSection !== 'overview'}>
          <div id="overview" tabIndex={-1} className="space-y-5">
            <dl className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-3">
              <div className="bg-surface p-4"><dt className="text-caption text-foreground-muted">Project status</dt><dd className="mt-1 font-semibold">{project ? <StatusBadge status={project.status} /> : 'No project yet'}</dd></div>
              <div className="bg-surface p-4"><dt className="text-caption text-foreground-muted">Waiting for review</dt><dd className="mt-1 font-semibold">{weekly.summary.submitted}</dd></div>
              <div className="bg-surface p-4"><dt className="text-caption text-foreground-muted">Field visits recorded</dt><dd className="mt-1 font-semibold">{fieldWork.visitCount}</dd></div>
            </dl>
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <div className="rounded-xl border border-border bg-surface p-4 sm:p-5"><AttentionPanel attention={data.attention} /></div>
              <div className="rounded-xl border border-border bg-surface p-4 sm:p-5"><RecentActivitySection activity={data.recentActivity} /></div>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="project-review" forceMount hidden={activeSection !== 'project-review'}>
          <ProjectSection
            project={project}
            community={community}
            transitions={transitions}
            rejecting={rejectingProject}
            reason={rejectReason}
            error={projectError}
            onReasonChange={setRejectReason}
            onStatus={handleProjectStatus}
            onStartReject={() => setRejectingProject(true)}
            onCancelReject={() => { setRejectingProject(false); setRejectReason(''); }}
          />

        </TabsContent>
        <TabsContent value="team-roster" forceMount hidden={activeSection !== 'team-roster'}>
          <div id="team-roster" tabIndex={-1} className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <TeamSection
            members={data.members}
            faculty={data.faculty}
            onRequestChange={(studentId, opener) => setRequestFor((prev) => ({ studentId, opener, nonce: (prev?.nonce ?? 0) + 1 }))}
          />

            <ChangeRequestsPanel teamId={teamId} members={data.members} preselect={requestFor} />
          </div>
        </TabsContent>
        <TabsContent value="team-report" forceMount hidden={activeSection !== 'team-report'}>
          <div id="team-report" tabIndex={-1}>
            {activeSection === 'team-report' && (
              <SavedReports key={teamId} testId="team-report-panel" teamId={teamId} empty="This team hasn't generated a project report yet." />
            )}
          </div>
        </TabsContent>

        <TabsContent value="weekly-progress" forceMount hidden={activeSection !== 'weekly-progress'}>
          <Section id="weekly-progress" tabIndex={-1} className="scroll-mt-4" title="Weekly progress" description={weeklyDescription(weekly.summary)}>
            {weekly.weeks.length === 0 ? (
              <EmptyState title="No weeks yet" description="Weekly updates appear here once the project is In progress." />
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Field label="Reporting week" className="w-full sm:max-w-72">
                    <Select value={selectedWeek} onChange={(event) => showSection(`week-${event.target.value}`)}>
                      {weeks.map(({ week, progress }) => (
                        <option key={week.weekNumber} value={week.weekNumber}>{formatWeekLabel(week.weekNumber)} · {weekProgressLabel(progress)}</option>
                      ))}
                    </Select>
                  </Field>
                  {openReview !== undefined && openReview !== selectedWeek && (
                    <a href={`#week-${openReview}`} className="inline-flex min-h-11 items-center font-semibold text-primary-text hover:underline">Return to open review</a>
                  )}
                </div>
                {weeks.map((row) => (
                  <WeeklyRow
                    key={row.week.weekNumber}
                    row={row}
                    selected={row.week.weekNumber === selectedWeek}
                    reviewingId={reviewingId}
                    submitting={submitting}
                    reviewError={reviewError}
                    onStartReview={(updateId) => { showSection(`week-${row.week.weekNumber}`); setReviewingId(updateId); setReviewError(null); }}
                    onCancelReview={() => { setReviewingId(null); document.getElementById(`week-${row.week.weekNumber}`)?.focus(); }}
                    onSubmitReview={handleReviewSubmit}
                  />
                ))}
              </div>
            )}
          </Section>

        </TabsContent>
        <TabsContent value="field-visits" forceMount hidden={activeSection !== 'field-visits'}>
          <FieldVisitsSection fieldWork={fieldWork} anchor={anchor} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
