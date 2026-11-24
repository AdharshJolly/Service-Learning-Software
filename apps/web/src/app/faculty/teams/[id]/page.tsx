'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type MonitoringWeeklyRow, type TeamMonitoring, type WeeklyProgress } from '@/lib/api';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { Breadcrumbs } from '@/components/layout/breadcrumbs';
import { formatDateOnly, formatDateTimeLocal, formatWeekLabel } from '@/lib/datetime';
import { Clock, MessageSquare, ClipboardCheck, FolderKanban, MapPinned, AlertTriangle, CheckCircle2, Activity } from 'lucide-react';
import { EvidenceList } from '@/components/field-work/evidence-list';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { ChangeRequestsPanel } from '@/components/teams/change-requests-panel';
import { ReportPanel } from '@/components/reports/report-panel';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType } from '@/components/ui/status-badge';

const fmtDate = (d: string) => formatDateOnly(d);
const fmtDateTime = (d: string) => formatDateTimeLocal(d);

const overline = 'text-overline text-foreground-muted';

/** Weekly progress as faculty read it. SUBMITTED/REVIEWED/NEEDS_REVISION reuse the shared status badge. */
function ProgressBadge({ progress }: { progress: WeeklyProgress }) {
  if (progress === 'MISSING') return <Badge variant="danger">Missing</Badge>;
  if (progress === 'NOT_STARTED') return <Badge variant="outline">Not started</Badge>;
  return <StatusBadge status={progress as StatusType} />;
}

export default function FacultyTeamMonitoringPage({ params }: { params: { id: string } }) {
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
  const periodsWithContent = weekly.periods;

  return (
    <div className="space-y-8">
      <Breadcrumbs items={[{ label: 'Dashboard', href: '/faculty/dashboard' }, { label: data.team.name }]} />
      <PageHeader
        title={data.team.name}
        description={`Monitoring${data.team.cycle ? ` · ${data.team.cycle.name} (${data.team.cycle.academicYear})` : ''}`}
      />

      <ReportPanel testId="team-report-panel" title="Team report" description="Generate an immutable PDF and presentation of this team's project, weekly progress, reviews, field visits and evidence." scope={{ reportType: 'TEAM', teamId }} />

      {/* Attention: every item comes from a documented, deterministic rule (docs/faculty-monitoring.md). */}
      <Card data-testid="attention-panel" role="region" aria-labelledby="team-attention-heading">
        <CardHeader className={data.attention.length === 0 ? 'flex-row flex-wrap items-center gap-x-4 gap-y-1 py-4' : 'pb-3'}>
          <CardTitle as="h2" id="team-attention-heading" className="flex items-center">
            {data.attention.length > 0 ? <AlertTriangle className="mr-2 h-4 w-4 text-warning-icon" aria-hidden="true" /> : <CheckCircle2 className="mr-2 h-4 w-4 text-success-icon" aria-hidden="true" />}
            Needs attention
          </CardTitle>
          {data.attention.length === 0 && <p className="text-sm text-foreground-muted">Nothing needs your attention for this team right now.</p>}
        </CardHeader>
        {data.attention.length > 0 && (
        <CardContent>
          {(
            <ul className="space-y-2">
              {data.attention.map((a, i) => (
                <li key={`${a.code}-${a.reportingPeriodId ?? i}`} data-testid="attention-item" data-code={a.code} className="flex items-start gap-2 text-sm">
                  <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warning-solid" />
                  <span>{a.message}{a.since ? <span className="text-foreground-muted"> · since {fmtDate(a.since)}</span> : null}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        {/* Left column: project, community, team */}
        <div className="space-y-8 lg:col-span-1">
          <section aria-labelledby="project-heading">
            <SectionHeader id="project-heading" title="Project Details" />
            <Card>
              <CardContent className="space-y-5 p-5">
                {project ? (
                  <div className="space-y-4">
                    <div>
                      <h3 className={overline}>Title</h3>
                      <p className="mt-1 text-h3 text-foreground">{project.title}</p>
                    </div>
                    <div>
                      <h3 className={overline}>Description</h3>
                      <p className="mt-1 text-sm leading-relaxed text-foreground">{project.description}</p>
                    </div>
                    <div>
                      <h3 className={overline}>Community Partner</h3>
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
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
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
                            <Button size="sm" variant="primary" onClick={() => handleProjectStatus('IN_PROGRESS')}>Start Project</Button>
                          )}
                          {transitions.includes('COMPLETED') && (
                            <Button size="sm" variant="primary" onClick={() => handleProjectStatus('COMPLETED')}>Mark Complete</Button>
                          )}
                        </div>
                      )}
                    </div>
                    {project.feedback && project.status === 'REJECTED' && (
                      <p className="border-l-2 border-danger-border pl-3 text-sm text-foreground-muted">{project.feedback}</p>
                    )}
                    {projectError && <InlineAlert tone="danger">{projectError}</InlineAlert>}
                    {rejectingProject && (
                      <div className="mt-4 space-y-3 rounded-lg border border-border bg-surface-sunken p-4">
                        <Field label="Reason for Rejection">
                          <Textarea
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Explain what the team needs to fix..."
                            rows={3}
                          />
                        </Field>
                        <div className="flex gap-2 justify-end">
                          <Button size="sm" variant="ghost" onClick={() => { setRejectingProject(false); setRejectReason(''); }}>Cancel</Button>
                          <Button size="sm" variant="destructive" onClick={() => handleProjectStatus('REJECTED')}>Confirm Rejection</Button>
                        </div>
                      </div>
                    )}
                    {project.history.length > 0 && (
                      <div className="pt-2" data-testid="project-history">
                        <h3 className={overline}>Status history</h3>
                        <ul className="mt-2 space-y-1 text-caption text-foreground-muted">
                          {project.history.map((h, i) => (
                            <li key={i}>{fmtDate(h.createdAt)} · {h.fromStatus ? `${h.fromStatus} → ${h.toStatus}` : `Created as ${h.toStatus}`}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <EmptyState icon={FolderKanban} title="No Project" description="The team has not proposed a project yet." className="min-h-[200px] border-none p-6" />
                )}
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="team-heading">
            <SectionHeader id="team-heading" title="Team" />
            <Card>
              <CardContent className="p-0">
                <div className="divide-y divide-border" data-testid="team-members">
                  {data.members.length === 0 && <p className="p-4 text-sm text-foreground-muted">No members assigned.</p>}
                  {data.members.map((m) => (
                    <div key={m.id} className="flex items-center gap-3 p-4 transition-colors duration-fast hover:bg-hover">
                      <div aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-selected font-semibold text-primary-text">{m.name.charAt(0)}</div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-foreground">
                          {m.name}{m.isLeader && <Badge variant="info" className="ml-2">Leader</Badge>}
                        </p>
                        <p className="text-caption text-foreground-muted">{m.rollNumber}{m.className ? ` · ${m.className}` : ''}</p>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="border-t border-border p-4 text-sm" data-testid="assigned-faculty">
                  <span className={overline}>Assigned faculty</span>
                  <p className="mt-1">{data.faculty.length > 0 ? data.faculty.map((f) => f.name).join(', ') : 'None'}</p>
                </div>
              </CardContent>
            </Card>
          </section>

          <ChangeRequestsPanel teamId={teamId} members={data.members} />
        </div>

        {/* Right column: weekly progress, field work */}
        <div className="space-y-8 lg:col-span-2">
          <section aria-labelledby="visits-heading" className="space-y-4">
          <SectionHeader
            id="visits-heading"
            title="Field Visits & Evidence"
            description={`${fieldWork.visitCount} visit${fieldWork.visitCount === 1 ? '' : 's'} · ${fieldWork.evidenceCount} evidence file${fieldWork.evidenceCount === 1 ? '' : 's'}${fieldWork.lastVisitAt ? ` · last visit ${fmtDate(fieldWork.lastVisitAt)}` : ''}. Read-only.`}
          />
          {fieldWork.recentVisits.length === 0 ? (
            <EmptyState icon={MapPinned} title="No Field Visits" description="The team has not recorded any field visits yet." className="p-8 min-h-[160px]" />
          ) : (
            <div className="space-y-4">
              {fieldWork.recentVisits.map((v) => (
                <Card key={v.id} data-testid="faculty-visit">
                  <CardHeader className="border-b border-border">
                    <CardTitle as="h3">{v.title}</CardTitle>
                    <CardDescription>{fmtDateTime(v.visitedAt)}{v.createdByName ? ` · recorded by ${v.createdByName}` : ''}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4 pt-4">
                    <p className="whitespace-pre-wrap text-sm text-foreground">{v.purpose}</p>
                    {v.outcome && <p className="whitespace-pre-wrap border-l-2 border-border-strong pl-3 text-sm text-foreground-muted">{v.outcome}</p>}
                    <EvidenceList evidence={v.evidence} />
                  </CardContent>
                </Card>
              ))}
              {fieldWork.visitCount > fieldWork.recentVisits.length && (
                <p className="text-caption text-foreground-muted">Showing the {fieldWork.recentVisits.length} most recent of {fieldWork.visitCount} visits.</p>
              )}
            </div>
          )}
          </section>

          <section aria-labelledby="weekly-heading" className="space-y-4">
          <SectionHeader
            id="weekly-heading"
            title="Weekly Progress"
            description={`${weekly.summary.expected} expected · ${weekly.summary.reviewed} reviewed · ${weekly.summary.submitted} awaiting review · ${weekly.summary.needsRevision} need revision · ${weekly.summary.missing} missing`}
          />
          {periodsWithContent.length === 0 ? (
            <EmptyState icon={Clock} title="No Reporting Periods" description="There are no reporting periods for this team's cycle yet." />
          ) : (
            <div className="space-y-4">
              {periodsWithContent.map((row: MonitoringWeeklyRow) => {
                const { update, review, period, progress } = row;
                return (
                  <Card key={period.id} data-testid="weekly-row" data-progress={progress} className={`overflow-hidden ${progress === 'SUBMITTED' && !reviewingId ? 'border-primary' : ''}`}>
                    <CardHeader className="flex-row items-center justify-between gap-3 border-b border-border">
                      <div className="space-y-1.5">
                        <CardTitle as="h3">{formatWeekLabel(period.weekNumber)}</CardTitle>
                        <CardDescription>{fmtDate(period.startDate)} – {fmtDate(period.endDate)}{update?.submittedAt ? ` · submitted ${fmtDateTime(update.submittedAt)}` : ''}</CardDescription>
                        <div className="flex items-center"><ProgressBadge progress={progress} /></div>
                      </div>
                      {progress === 'SUBMITTED' && update && !reviewingId && (
                        <Button onClick={() => { setReviewingId(update.id); setReviewError(null); }} size="sm">
                          <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                          Review
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="space-y-6 pt-5">
                      {progress === 'MISSING' && <p className="text-sm text-foreground-muted">No update was submitted for this period.</p>}
                      {progress === 'NOT_STARTED' && <p className="text-sm text-foreground-muted">The period is open and the team has not started its update.</p>}
                      {progress === 'DRAFT' && <p className="text-sm text-foreground-muted">The team has a draft that is not marked &quot;Ready for Review&quot; yet.</p>}
                      {update && update.status !== 'DRAFT' && (
                        <div className="grid gap-5">
                          <div>
                            <h4 className="mb-2 text-label-sm text-foreground">Summary</h4>
                            <p className="text-sm leading-relaxed text-foreground">{update.summary}</p>
                          </div>
                          <div>
                            <h4 className="mb-2 text-label-sm text-foreground">Work Completed</h4>
                            <p className="text-sm whitespace-pre-wrap leading-relaxed text-foreground">{update.workCompleted}</p>
                          </div>
                          <div>
                            <h4 className="mb-2 text-label-sm text-foreground">Challenges</h4>
                            <p className="text-sm whitespace-pre-wrap leading-relaxed text-foreground">{update.challenges || 'None reported.'}</p>
                          </div>
                          <div>
                            <h4 className="mb-2 text-label-sm text-foreground">Next Steps</h4>
                            <p className="text-sm whitespace-pre-wrap leading-relaxed text-foreground">{update.nextSteps}</p>
                          </div>
                        </div>
                      )}

                      {review && (
                        <div className="border-t border-border pt-5">
                          <h4 className="mb-3 flex items-center text-label-sm text-foreground">
                            <MessageSquare className="mr-2 h-4 w-4 text-foreground-muted" aria-hidden="true" />
                            Faculty Feedback · {review.reviewerName} · {fmtDate(review.reviewedAt)}
                          </h4>
                          <div className="rounded-lg bg-selected p-4">
                            <p className="text-sm leading-relaxed text-foreground">&quot;{review.remarks}&quot;</p>
                          </div>
                        </div>
                      )}

                      {update && reviewingId === update.id && (
                        <div className="border-t border-border pt-5">
                          <h4 className="mb-4 flex items-center text-h3 text-foreground">
                            <MessageSquare className="mr-2 h-4 w-4 text-foreground-muted" aria-hidden="true" />
                            Provide Feedback
                          </h4>
                          <form onSubmit={(e) => handleReviewSubmit(e, update.id)} className="space-y-4 rounded-lg border border-border bg-surface-sunken p-5">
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
                                <option value="REVIEWED">Mark as Reviewed (Approved)</option>
                                <option value="NEEDS_REVISION">Request Revision (Changes Needed)</option>
                              </Select>
                            </Field>
                            {reviewError && <InlineAlert tone="danger">{reviewError}</InlineAlert>}
                            <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
                              <Button type="submit" loading={submitting} className="w-full sm:w-auto">{submitting ? 'Submitting...' : 'Submit Review'}</Button>
                              <Button type="button" variant="outline" onClick={() => setReviewingId(null)} className="w-full sm:w-auto">Cancel</Button>
                            </div>
                          </form>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
          </section>

          <section aria-labelledby="activity-heading">
            <SectionHeader id="activity-heading" title="Recent Activity" />
            <Card>
              <CardContent className="p-4">
                {data.recentActivity.length === 0 ? (
                  <p className="text-sm text-foreground-muted">No activity yet.</p>
                ) : (
                  <ul className="space-y-3" data-testid="recent-activity">
                    {data.recentActivity.map((a, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm">
                        <Activity className="mt-0.5 h-4 w-4 shrink-0 text-foreground-muted" aria-hidden="true" />
                        <span>{a.label}<span className="block text-caption text-foreground-muted">{fmtDateTime(a.at)}</span></span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}
