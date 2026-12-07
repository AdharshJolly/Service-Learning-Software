'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type MonitoringWeeklyRow, type TeamMonitoring, type WeeklyProgress } from '@/lib/api';
import { useRouter } from 'next/navigation';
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
import { ChangeRequestsPanel } from '@/components/teams/change-requests-panel';
import { ReportPanel } from '@/components/reports/report-panel';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType } from '@/components/ui/status-badge';

const fmtDate = (d: string) => formatDateOnly(d);
const fmtDateTime = (d: string) => formatDateTimeLocal(d);

const term = 'text-caption font-medium text-foreground-muted';

function anchorFallback(anchor: string): string {
  if (anchor.startsWith('visit-')) return 'field-visits';
  if (anchor.startsWith('week-') || anchor.startsWith('update-')) return 'weekly-progress';
  return '';
}

/** Weekly progress as faculty read it. SUBMITTED/REVIEWED/NEEDS_REVISION reuse the shared status badge. */
function ProgressBadge({ progress }: Readonly<{ progress: WeeklyProgress }>) {
  if (progress === 'MISSING') return <Badge variant="danger">Missing</Badge>;
  if (progress === 'NOT_STARTED') return <Badge variant="outline">Not started</Badge>;
  return <StatusBadge status={progress as StatusType} />;
}

export default function FacultyTeamMonitoringPage({ params }: Readonly<{ params: { id: string } }>) {
  const router = useRouter();
  const teamId = params.id;
  const [data, setData] = useState<TeamMonitoring | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; status?: number } | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [rejectingProject, setRejectingProject] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [projectError, setProjectError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.getTeamMonitoring(teamId));
      setError(null);
    } catch (err: unknown) {
      setError({ message: err instanceof Error ? err.message : 'Failed to load team', status: err instanceof ApiError ? err.status : undefined });
    } finally {
      setLoading(false);
    }
  }, [teamId]);

  useEffect(() => { load(); }, [load]);

  const loadedTeamId = data?.team.id;
  useEffect(() => {
    const focusTarget = () => {
      if (!loadedTeamId) return;
      const requested = window.location.hash.slice(1);
      const row = requested.startsWith('update-')
        ? data?.weekly.weeks.find((item) => item.update?.id === requested.slice(7))
        : undefined;
      const anchor = row ? `week-${row.week.weekNumber}` : requested;
      const fallback = anchorFallback(anchor);
      const target = document.getElementById(anchor) ?? document.getElementById(fallback);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'start' });
    };
    focusTarget();
    window.addEventListener('hashchange', focusTarget);
    return () => window.removeEventListener('hashchange', focusTarget);
  }, [loadedTeamId, data?.weekly.weeks]);

  async function handleReviewSubmit(e: React.FormEvent<HTMLFormElement>, updateId: string) {
    e.preventDefault();
    setSubmitting(true);
    setReviewError(null);
    try {
      const fd = new FormData(e.currentTarget);
      await api.reviewWeeklyUpdate(updateId, { remarks: fd.get('remarks') as string, status: fd.get('status') as 'REVIEWED' | 'NEEDS_REVISION' });
      setReviewingId(null);
      await load(); // progress, attention items and activity all derive from the server's state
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
  const transitions: string[] = data.availableTransitions;
  const weekRows = weekly.weeks;

  return (
    <div className="space-y-2">
      <PageHeader
        title={data.team.name}
        description={`Monitoring${data.team.cycle ? `, ${data.team.cycle.name} (${data.team.cycle.academicYear})` : ''}`}
      />

      {/* Attention: every item comes from a documented, deterministic rule (docs/faculty-monitoring.md). */}
      <div data-testid="attention-panel" role="region" aria-labelledby="team-attention-heading">
        <Section
          title="Needs attention"
          description={data.attention.length === 0 ? 'All clear' : `${data.attention.length} open`}
        >
          <h2 id="team-attention-heading" className="sr-only">Needs attention</h2>
          {data.attention.length === 0 ? (
            <p className="text-sm text-foreground-muted">Nothing needs your attention for this team right now.</p>
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {data.attention.map((a, i) => (
                <li key={`${a.code}-${a.weekNumber ?? i}`} data-testid="attention-item" data-code={a.code} className="py-3 text-sm">
                  <span className="font-medium text-foreground">{a.message}</span>
                  {a.since ? <span className="text-foreground-muted">, since {fmtDate(a.since)}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-x-12 gap-y-8 2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-8">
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
                  {community ? (
                    <div className="mt-1 text-sm" data-testid="monitoring-community">
                      <p className="font-medium text-foreground">{community.name}</p>
                      {community.location && <p className="text-foreground-muted">{community.location}</p>}
                      {community.contactInfo && <p className="whitespace-pre-wrap text-foreground-muted">{community.contactInfo}</p>}
                    </div>
                  ) : (
                    <p className="mt-1 text-sm text-foreground-muted">Not registered yet.</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <StatusBadge status={project.status as StatusType} className="w-fit" />
                  {!rejectingProject && (
                    <div className="flex flex-wrap gap-2">
                      {transitions.includes('APPROVED') && (
                        <Button size="sm" variant="primary" onClick={() => handleProjectStatus('APPROVED')}>Approve</Button>
                      )}
                      {transitions.includes('REJECTED') && (
                        <Button size="sm" variant="destructive" onClick={() => setRejectingProject(true)}>Reject</Button>
                      )}
                      {transitions.includes('IN_PROGRESS') && (
                        <Button size="sm" variant="primary" onClick={() => handleProjectStatus('IN_PROGRESS')}>Start project</Button>
                      )}
                      {transitions.includes('COMPLETED') && (
                        <Button size="sm" variant="primary" onClick={() => handleProjectStatus('COMPLETED')}>Mark complete</Button>
                      )}
                    </div>
                  )}
                </div>
                {project.feedback && project.status === 'REJECTED' && (
                  <p className="border-l-2 border-danger-border pl-3 text-sm text-foreground-muted">{project.feedback}</p>
                )}
                {projectError && <InlineAlert tone="danger">{projectError}</InlineAlert>}
                {rejectingProject && (
                  <div className="space-y-3 border-l-2 border-border-strong pl-4">
                    <Field label="Reason for rejection">
                      <Textarea
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Explain what the team needs to fix..."
                        rows={3}
                      />
                    </Field>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="ghost" onClick={() => { setRejectingProject(false); setRejectReason(''); }}>Cancel</Button>
                      <Button size="sm" variant="destructive" onClick={() => handleProjectStatus('REJECTED')}>Confirm rejection</Button>
                    </div>
                  </div>
                )}
                {project.history.length > 0 && (
                  <div data-testid="project-history">
                    <p className={term}>Status history</p>
                    <ul className="mt-2 space-y-1 text-caption text-foreground-muted">
                      {project.history.map((h, i) => (
                        <li key={i}>{fmtDate(h.createdAt)}, {h.fromStatus ? `${h.fromStatus} to ${h.toStatus}` : `Created as ${h.toStatus}`}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <EmptyState title="No project yet" description="The team has not proposed a project. Ask the team leader to propose one from the student dashboard." />
            )}
          </Section>

          <Section title="Team" description={`${data.members.length} member${data.members.length === 1 ? '' : 's'}`}>
            <div data-testid="team-members">
              {data.members.length === 0 ? (
                <p className="text-sm text-foreground-muted">No members assigned.</p>
              ) : (
                <Table label="Team members">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Roll number</TableHead>
                      <TableHead>Class</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.members.map((m) => (
                      <TableRow key={m.id}>
                        <TableCell>
                          <span className="font-medium text-foreground">{m.name}</span>
                          {m.isLeader && <Badge variant="info" className="ml-2">Leader</Badge>}
                        </TableCell>
                        <TableCell>{m.rollNumber}</TableCell>
                        <TableCell>{m.className ?? ''}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
            <p className="mt-4 text-sm" data-testid="assigned-faculty">
              <span className={term}>Assigned faculty</span>
              <span className="mt-1 block text-foreground">{data.faculty.length > 0 ? data.faculty.map((f) => f.name).join(', ') : 'None'}</span>
            </p>
          </Section>

          <ChangeRequestsPanel teamId={teamId} members={data.members} />

          <ReportPanel testId="team-report-panel" title="Team report" description="Generate an immutable PDF and presentation of this team's project, weekly progress, reviews, field visits and evidence." scope={{ reportType: 'TEAM', teamId }} />
        </div>

        <div className="space-y-8">
          <Section
            id="weekly-progress" tabIndex={-1} className="scroll-mt-4"
            title="Weekly progress"
            description={`${weekly.summary.expected} expected, ${weekly.summary.reviewed} reviewed, ${weekly.summary.submitted} awaiting review, ${weekly.summary.needsRevision} need revision, ${weekly.summary.missing} missing`}
          >
            {weekRows.length === 0 ? (
              <EmptyState title="No weeks yet" description="Weekly updates appear here once the project is In progress." />
            ) : (
              <div className="divide-y divide-border border-y border-border">
                {weekRows.map((row: MonitoringWeeklyRow) => {
                  const { update, review, week, progress, late } = row;
                  const open = Date.parse(week.end) >= Date.now();
                  return (
                    <div key={week.weekNumber} id={`week-${week.weekNumber}`} tabIndex={-1} data-testid="weekly-row" data-progress={progress} data-late={late ? 'true' : 'false'} className="scroll-mt-4 space-y-5 py-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1.5">
                          <h3 className="text-h3 text-foreground">{formatWeekLabel(week.weekNumber)}</h3>
                          <p className="text-caption text-foreground-muted">{open ? formatWeekDeadline(week.end) : formatWeekRange(week.start, week.end)}{update?.submittedAt ? `, submitted ${fmtDateTime(update.submittedAt)}` : ''}</p>
                          <div className="flex flex-wrap items-center gap-2">
                            <ProgressBadge progress={progress} />
                            {late && <StatusBadge status="LATE" />}
                          </div>
                        </div>
                        {progress === 'SUBMITTED' && update && !reviewingId && (
                          <Button onClick={() => { setReviewingId(update.id); setReviewError(null); }} size="sm" variant="primary">
                            Review
                          </Button>
                        )}
                      </div>

                      {progress === 'MISSING' && <p className="text-sm text-foreground-muted">No update was submitted for this week.</p>}
                      {progress === 'NOT_STARTED' && <p className="text-sm text-foreground-muted">The week is open and the team has not started its update.</p>}
                      {progress === 'DRAFT' && <p className="text-sm text-foreground-muted">The team has a draft that is not marked &quot;Ready for Review&quot; yet.</p>}
                      {update && update.status !== 'DRAFT' && (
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
                      )}

                      {review && (
                        <div className="border-l-2 border-primary pl-3">
                          <p className="text-caption font-medium text-foreground">Faculty feedback, {review.reviewerName}, {fmtDate(review.reviewedAt)}</p>
                          <p className="max-w-prose text-sm text-foreground">&quot;{review.remarks}&quot;</p>
                        </div>
                      )}

                      {update && reviewingId === update.id && (
                        <form onSubmit={(e) => handleReviewSubmit(e, update.id)} className="space-y-4 border-l-2 border-border-strong pl-4">
                          <h4 className="text-h3 text-foreground">Provide feedback</h4>
                          <Field label="Remarks">
                            <Textarea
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
                          {reviewError && <InlineAlert tone="danger">{reviewError}</InlineAlert>}
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                            <Button type="submit" loading={submitting} className="w-full sm:w-auto">{submitting ? 'Submitting...' : 'Submit review'}</Button>
                            <Button type="button" variant="outline" onClick={() => setReviewingId(null)} className="w-full sm:w-auto">Cancel</Button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Section>

          <Section
            id="field-visits" tabIndex={-1} className="scroll-mt-4"
            title="Field visits and evidence"
            description={`${fieldWork.visitCount} visit${fieldWork.visitCount === 1 ? '' : 's'}, ${fieldWork.evidenceCount} evidence file${fieldWork.evidenceCount === 1 ? '' : 's'}${fieldWork.lastVisitAt ? `, last visit ${fmtDate(fieldWork.lastVisitAt)}` : ''}. Read-only.`}
          >
            {fieldWork.recentVisits.length === 0 ? (
              <EmptyState title="No field visits" description="The team has not recorded a visit yet. Visits appear here as students log them." />
            ) : (
              <div>
                <ul className="divide-y divide-border border-y border-border">
                  {fieldWork.recentVisits.map((v) => (
                    <li key={v.id} id={`visit-${v.id}`} tabIndex={-1} data-testid="faculty-visit" className="scroll-mt-4 space-y-3 py-4">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                        <h3 className="text-sm font-semibold text-foreground">{v.title}</h3>
                        <span className="text-caption text-foreground-muted">{fmtDateTime(v.visitedAt)}{v.createdByName ? `, recorded by ${v.createdByName}` : ''}</span>
                      </div>
                      <p className="max-w-prose whitespace-pre-wrap text-sm text-foreground">{v.purpose}</p>
                      {v.outcome && <p className="max-w-prose whitespace-pre-wrap border-l-2 border-border-strong pl-3 text-sm text-foreground-muted">{v.outcome}</p>}
                      <EvidenceList evidence={v.evidence} />
                    </li>
                  ))}
                </ul>
                {fieldWork.visitCount > fieldWork.recentVisits.length && (
                  <p className="mt-3 text-caption text-foreground-muted">Showing the {fieldWork.recentVisits.length} most recent of {fieldWork.visitCount} visits.</p>
                )}
              </div>
            )}
          </Section>

          <Section title="Recent activity" description="Latest changes by the team">
            {data.recentActivity.length === 0 ? (
              <p className="text-sm text-foreground-muted">No activity yet.</p>
            ) : (
              <ul className="divide-y divide-border border-y border-border" data-testid="recent-activity">
                {data.recentActivity.map((a, i) => (
                  <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 py-3 text-sm">
                    <span className="text-foreground">{a.label}</span>
                    <span className="text-caption text-foreground-muted">{fmtDateTime(a.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
