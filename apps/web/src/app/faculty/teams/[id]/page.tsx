'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type MonitoringWeeklyRow, type TeamMonitoring, type WeeklyProgress } from '@/lib/api';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { ArrowLeft, Clock, MessageSquare, ClipboardCheck, FolderKanban, MapPinned, AlertTriangle, CheckCircle2, Activity } from 'lucide-react';
import { EvidenceList } from '@/components/field-work/evidence-list';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { ReportPanel } from '@/components/reports/report-panel';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType } from '@/components/ui/status-badge';

const fmtDate = (d: string) => new Date(d).toLocaleDateString();
const fmtDateTime = (d: string) => new Date(d).toLocaleString();

/** Weekly progress as faculty read it. SUBMITTED/REVIEWED/NEEDS_REVISION reuse the shared status badge. */
function ProgressBadge({ progress }: { progress: WeeklyProgress }) {
  if (progress === 'MISSING') return <Badge variant="destructive">Missing</Badge>;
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
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="mb-2">
        <Button variant="ghost" size="sm" onClick={() => router.push('/faculty/dashboard')} className="-ml-3 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader
        title={data.team.name}
        description={`Monitoring${data.team.cycle ? ` · ${data.team.cycle.name} (${data.team.cycle.academicYear})` : ''}`}
      />

      <ReportPanel testId="team-report-panel" title="Team report" description="Generate an immutable PDF and presentation of this team's project, weekly progress, reviews, field visits and evidence." scope={{ reportType: 'TEAM', teamId }} />

      {/* Attention: every item comes from a documented, deterministic rule (docs/faculty-monitoring.md). */}
      <Card className="border-border shadow-sm" data-testid="attention-panel">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg flex items-center">
            {data.attention.length > 0 ? <AlertTriangle className="w-5 h-5 mr-2 text-warning-foreground" /> : <CheckCircle2 className="w-5 h-5 mr-2 text-success" />}
            Needs attention
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.attention.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing needs your attention for this team right now.</p>
          ) : (
            <ul className="space-y-2">
              {data.attention.map((a, i) => (
                <li key={`${a.code}-${a.reportingPeriodId ?? i}`} data-testid="attention-item" data-code={a.code} className="text-sm flex items-start gap-2">
                  <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-warning-foreground shrink-0" />
                  <span>{a.message}{a.since ? <span className="text-muted-foreground"> · since {fmtDate(a.since)}</span> : null}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left column: project, community, team */}
        <div className="space-y-8 lg:col-span-1">
          <div>
            <SectionHeader title="Project Details" />
            <Card className="border-border shadow-sm">
              <CardContent className="p-6 space-y-5">
                {project ? (
                  <div className="space-y-4">
                    <div>
                      <Label className="text-muted-foreground text-xs uppercase tracking-wider font-semibold">Title</Label>
                      <p className="font-semibold text-foreground mt-1 tracking-tight leading-tight">{project.title}</p>
                    </div>
                    <div>
                      <Label className="text-muted-foreground text-xs uppercase tracking-wider font-semibold">Description</Label>
                      <p className="text-sm text-foreground/80 mt-1 leading-relaxed">{project.description}</p>
                    </div>
                    <div>
                      <Label className="text-muted-foreground text-xs uppercase tracking-wider font-semibold">Community Partner</Label>
                      {community ? (
                        <div className="mt-1 text-sm" data-testid="monitoring-community">
                          <p className="font-medium text-primary">{community.name}</p>
                          {community.location && <p className="text-muted-foreground">{community.location}</p>}
                          {community.contactInfo && <p className="text-muted-foreground whitespace-pre-wrap">{community.contactInfo}</p>}
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground mt-1">Not registered yet.</p>
                      )}
                    </div>
                    <div className="pt-2 flex items-center justify-between">
                      <StatusBadge status={project.status as StatusType} className="w-fit" />
                      {!rejectingProject && (
                        <div className="flex gap-2 mt-4 sm:mt-0">
                          {transitions.includes('APPROVED') && (
                            <Button size="sm" variant="default" onClick={() => handleProjectStatus('APPROVED')}>Approve</Button>
                          )}
                          {transitions.includes('REJECTED') && (
                            <Button size="sm" variant="destructive" onClick={() => setRejectingProject(true)}>Reject</Button>
                          )}
                          {transitions.includes('IN_PROGRESS') && (
                            <Button size="sm" variant="default" onClick={() => handleProjectStatus('IN_PROGRESS')}>Start Project</Button>
                          )}
                          {transitions.includes('COMPLETED') && (
                            <Button size="sm" variant="default" onClick={() => handleProjectStatus('COMPLETED')}>Mark Complete</Button>
                          )}
                        </div>
                      )}
                    </div>
                    {project.feedback && project.status === 'REJECTED' && (
                      <p className="text-sm text-muted-foreground border-l-2 border-destructive/40 pl-3">{project.feedback}</p>
                    )}
                    {projectError && <p role="alert" className="text-sm text-destructive">{projectError}</p>}
                    {rejectingProject && (
                      <div className="mt-4 p-4 border border-border/60 rounded-lg bg-secondary/10 space-y-3">
                        <Label>Reason for Rejection</Label>
                        <Textarea
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Explain what the team needs to fix..."
                          className="bg-background resize-none"
                          rows={3}
                        />
                        <div className="flex gap-2 justify-end">
                          <Button size="sm" variant="ghost" onClick={() => { setRejectingProject(false); setRejectReason(''); }}>Cancel</Button>
                          <Button size="sm" variant="destructive" onClick={() => handleProjectStatus('REJECTED')}>Confirm Rejection</Button>
                        </div>
                      </div>
                    )}
                    {project.history.length > 0 && (
                      <div className="pt-2" data-testid="project-history">
                        <Label className="text-muted-foreground text-xs uppercase tracking-wider font-semibold">Status history</Label>
                        <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                          {project.history.map((h, i) => (
                            <li key={i}>{fmtDate(h.createdAt)} · {h.fromStatus ? `${h.fromStatus} → ${h.toStatus}` : `Created as ${h.toStatus}`}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <EmptyState icon={FolderKanban} title="No Project" description="The team has not proposed a project yet." className="p-6 border-none min-h-[200px]" />
                )}
              </CardContent>
            </Card>
          </div>

          <div>
            <SectionHeader title="Team" />
            <Card className="border-border shadow-sm">
              <CardContent className="p-0">
                <div className="divide-y divide-border/60" data-testid="team-members">
                  {data.members.length === 0 && <p className="p-4 text-sm text-muted-foreground">No members assigned.</p>}
                  {data.members.map((m) => (
                    <div key={m.id} className="flex items-center space-x-3 p-4 hover:bg-muted/30 transition-colors">
                      <div className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold shadow-sm">{m.name.charAt(0)}</div>
                      <div className="min-w-0">
                        <p className="font-semibold text-foreground text-sm tracking-tight">
                          {m.name}{m.isLeader && <Badge variant="info" className="ml-2">Leader</Badge>}
                        </p>
                        <p className="text-xs text-muted-foreground">{m.rollNumber} · {m.programme}</p>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="border-t border-border/60 p-4 text-sm" data-testid="assigned-faculty">
                  <span className="text-muted-foreground text-xs uppercase tracking-wider font-semibold">Assigned faculty</span>
                  <p className="mt-1">{data.faculty.length > 0 ? data.faculty.map((f) => f.name).join(', ') : 'None'}</p>
                </div>
              </CardContent>
            </Card>
          </div>

          <div>
            <SectionHeader title="Recent Activity" />
            <Card className="border-border shadow-sm">
              <CardContent className="p-4">
                {data.recentActivity.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No activity yet.</p>
                ) : (
                  <ul className="space-y-3" data-testid="recent-activity">
                    {data.recentActivity.map((a, i) => (
                      <li key={i} className="text-sm flex items-start gap-2">
                        <Activity className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" />
                        <span>{a.label}<span className="block text-xs text-muted-foreground">{fmtDateTime(a.at)}</span></span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Right column: weekly progress, field work */}
        <div className="lg:col-span-2 space-y-6">
          <SectionHeader
            title="Field Visits & Evidence"
            description={`${fieldWork.visitCount} visit${fieldWork.visitCount === 1 ? '' : 's'} · ${fieldWork.evidenceCount} evidence file${fieldWork.evidenceCount === 1 ? '' : 's'}${fieldWork.lastVisitAt ? ` · last visit ${fmtDate(fieldWork.lastVisitAt)}` : ''}. Read-only.`}
          />
          {fieldWork.recentVisits.length === 0 ? (
            <EmptyState icon={MapPinned} title="No Field Visits" description="The team has not recorded any field visits yet." className="p-8 min-h-[160px]" />
          ) : (
            <div className="space-y-4">
              {fieldWork.recentVisits.map((v) => (
                <Card key={v.id} className="border-border shadow-sm" data-testid="faculty-visit">
                  <CardHeader className="bg-secondary/20 border-b border-border/50 pb-4">
                    <CardTitle className="text-lg">{v.title}</CardTitle>
                    <CardDescription>{fmtDateTime(v.visitedAt)}{v.createdByName ? ` · recorded by ${v.createdByName}` : ''}</CardDescription>
                  </CardHeader>
                  <CardContent className="pt-4 space-y-4">
                    <p className="text-sm text-foreground/90 whitespace-pre-wrap">{v.purpose}</p>
                    {v.outcome && <p className="text-sm text-foreground/80 whitespace-pre-wrap border-l-2 border-primary/40 pl-3">{v.outcome}</p>}
                    <EvidenceList evidence={v.evidence} />
                  </CardContent>
                </Card>
              ))}
              {fieldWork.visitCount > fieldWork.recentVisits.length && (
                <p className="text-xs text-muted-foreground">Showing the {fieldWork.recentVisits.length} most recent of {fieldWork.visitCount} visits.</p>
              )}
            </div>
          )}

          <SectionHeader
            title="Weekly Progress"
            description={`${weekly.summary.expected} expected · ${weekly.summary.reviewed} reviewed · ${weekly.summary.submitted} awaiting review · ${weekly.summary.needsRevision} need revision · ${weekly.summary.missing} missing`}
          />
          {periodsWithContent.length === 0 ? (
            <EmptyState icon={Clock} title="No Reporting Periods" description="There are no reporting periods for this team's cycle yet." />
          ) : (
            <div className="space-y-6">
              {periodsWithContent.map((row: MonitoringWeeklyRow) => {
                const { update, review, period, progress } = row;
                return (
                  <Card key={period.id} data-testid="weekly-row" data-progress={progress} className={`border-border shadow-sm overflow-hidden ${progress === 'SUBMITTED' && !reviewingId ? 'ring-1 ring-primary/50' : ''}`}>
                    <CardHeader className="flex flex-row items-center justify-between bg-secondary/20 border-b border-border/50 pb-4">
                      <div className="space-y-1.5">
                        <CardTitle className="text-lg">Week {period.weekNumber}</CardTitle>
                        <CardDescription>{fmtDate(period.startDate)} – {fmtDate(period.endDate)}{update?.submittedAt ? ` · submitted ${fmtDateTime(update.submittedAt)}` : ''}</CardDescription>
                        <div className="flex items-center"><ProgressBadge progress={progress} /></div>
                      </div>
                      {progress === 'SUBMITTED' && update && !reviewingId && (
                        <Button onClick={() => { setReviewingId(update.id); setReviewError(null); }} size="sm" className="shadow-sm">
                          <ClipboardCheck className="w-4 h-4 mr-2" />
                          Review
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="pt-6 space-y-6">
                      {progress === 'MISSING' && <p className="text-sm text-muted-foreground">No update was submitted for this period.</p>}
                      {progress === 'NOT_STARTED' && <p className="text-sm text-muted-foreground">The period is open and the team has not started its update.</p>}
                      {progress === 'DRAFT' && <p className="text-muted-foreground italic text-sm">The team has a draft that is not marked &quot;Ready for Review&quot; yet.</p>}
                      {update && update.status !== 'DRAFT' && (
                        <div className="grid gap-5">
                          <div>
                            <Label className="text-foreground/80 font-semibold mb-2 block">Summary</Label>
                            <div className="p-4 bg-background rounded-md border border-border/60 text-sm leading-relaxed">{update.summary}</div>
                          </div>
                          <div>
                            <Label className="text-foreground/80 font-semibold mb-2 block">Work Completed</Label>
                            <div className="p-4 bg-background rounded-md border border-border/60 text-sm whitespace-pre-wrap leading-relaxed">{update.workCompleted}</div>
                          </div>
                          <div>
                            <Label className="text-foreground/80 font-semibold mb-2 block">Challenges</Label>
                            <div className="p-4 bg-background rounded-md border border-border/60 text-sm whitespace-pre-wrap leading-relaxed">{update.challenges || 'None reported.'}</div>
                          </div>
                          <div>
                            <Label className="text-foreground/80 font-semibold mb-2 block">Next Steps</Label>
                            <div className="p-4 bg-background rounded-md border border-border/60 text-sm whitespace-pre-wrap leading-relaxed">{update.nextSteps}</div>
                          </div>
                        </div>
                      )}

                      {review && (
                        <div className="mt-8 border-t border-border/60 pt-6">
                          <Label className="flex items-center text-primary mb-3 font-semibold">
                            <MessageSquare className="w-4 h-4 mr-2" />
                            Faculty Feedback · {review.reviewerName} · {fmtDate(review.reviewedAt)}
                          </Label>
                          <div className="bg-primary/5 border-l-4 border-primary p-4 rounded-r-lg">
                            <p className="text-sm text-foreground/90 italic leading-relaxed">&quot;{review.remarks}&quot;</p>
                          </div>
                        </div>
                      )}

                      {update && reviewingId === update.id && (
                        <div className="mt-8 border-t border-border/60 pt-6">
                          <h4 className="font-semibold text-lg mb-4 flex items-center text-foreground">
                            <MessageSquare className="w-5 h-5 mr-2 text-primary" />
                            Provide Feedback
                          </h4>
                          <form onSubmit={(e) => handleReviewSubmit(e, update.id)} className="space-y-4 bg-secondary/20 p-5 rounded-xl border border-border/60">
                            <div className="space-y-2">
                              <Label htmlFor={`remarks-${update.id}`} className="text-foreground/80 font-semibold">Remarks</Label>
                              <Textarea
                                id={`remarks-${update.id}`}
                                name="remarks"
                                required
                                disabled={submitting}
                                rows={4}
                                placeholder="Provide constructive feedback for the team..."
                                className="bg-background resize-none"
                              />
                            </div>
                            {reviewError && <p role="alert" className="text-sm text-destructive">{reviewError}</p>}
                            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2">
                              <select
                                name="status"
                                required
                                disabled={submitting}
                                className="flex h-10 w-full sm:w-auto rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <option value="REVIEWED">Mark as Reviewed (Approved)</option>
                                <option value="NEEDS_REVISION">Request Revision (Changes Needed)</option>
                              </select>
                              <Button type="submit" disabled={submitting} className="w-full sm:w-auto">{submitting ? 'Submitting...' : 'Submit Review'}</Button>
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
        </div>
      </div>
    </div>
  );
}
