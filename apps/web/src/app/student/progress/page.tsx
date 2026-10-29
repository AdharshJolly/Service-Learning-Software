'use client';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { FacultyReview, ReportingPeriod, Team, WeeklyUpdate } from '@/lib/api/types';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { Breadcrumbs } from '@/components/layout/breadcrumbs';
import { Save, Send, MessageSquare, FileX2 } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType } from '@/components/ui/status-badge';
import { formatWeekLabel } from '@/lib/datetime';

interface ProgressData {
  team: Team;
  periods: ReportingPeriod[];
  updates: WeeklyUpdate[];
  reviews: FacultyReview[];
}

/** Several periods can be open at once (admins open each week; nothing closes them automatically), newest first. */
function openPeriodsNewestFirst(periods: ReportingPeriod[]): ReportingPeriod[] {
  return periods
    .filter((p) => p.status === 'OPEN')
    .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
}

export default function StudentProgressPage() {
  const [data, setData] = useState<ProgressData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // One submit at a time; the notice belongs to the period whose form produced it.
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ periodId: string; text: string } | null>(null);
  const router = useRouter();

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const teamsData = await api.getTeams();
      const team = teamsData.teams[0];

      if (!team) {
        setError('No assigned team found. You must be in a team to submit progress.');
        setLoading(false);
        return;
      }

      const periodsData = await api.getReportingPeriods();
      const updatesData = await api.getWeeklyUpdates(team.id);

      setData({ team, periods: periodsData.periods, updates: updatesData.updates, reviews: updatesData.reviews });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load progress data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function handleSubmit(form: HTMLFormElement, action: 'DRAFT' | 'SUBMIT') {
    if (!data) return;
    const fd = new FormData(form);
    const periodId = fd.get('reportingPeriodId') as string;
    setSubmittingId(periodId);
    setNotice(null);
    try {
      await api.saveWeeklyUpdate({
        teamId: data.team.id,
        reportingPeriodId: periodId,
        summary: fd.get('summary') as string,
        workCompleted: fd.get('workCompleted') as string,
        challenges: fd.get('challenges') as string,
        nextSteps: fd.get('nextSteps') as string,
        action,
      });

      const updatesData = await api.getWeeklyUpdates(data.team.id);
      setData({ ...data, updates: updatesData.updates, reviews: updatesData.reviews });
    } catch (err: unknown) {
      setNotice({ periodId, text: err instanceof Error ? err.message : 'Could not save the update' });
      if (err instanceof ApiError && err.status === 409) {
        // The update changed under us (e.g. a teammate submitted it): show the current server state.
        const updatesData = await api.getWeeklyUpdates(data.team.id).catch(() => null);
        if (updatesData) setData({ ...data, updates: updatesData.updates, reviews: updatesData.reviews });
      }
    } finally {
      setSubmittingId(null);
    }
  }

  if (loading) return <LoadingState message="Loading your progress..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const openPeriods = openPeriodsNewestFirst(data?.periods ?? []);
  const multiple = openPeriods.length > 1;

  return (
    <div className="space-y-8">
      <div>
        <Breadcrumbs items={[{ label: 'Dashboard', href: '/student/dashboard' }, { label: 'Progress' }]} />
      </div>
      <PageHeader
        title="Weekly Progress Tracking"
        description="Submit updates for your team's activities and receive faculty feedback."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Form Area: one report per open period */}
        <div className="lg:col-span-2 space-y-8">
          {openPeriods.length === 0 ? (
            <section aria-labelledby="closed-heading">
              <SectionHeader title="Reporting Closed" id="closed-heading" />
              <Card>
                <CardHeader className="border-b border-border">
                  <CardTitle>Progress Update</CardTitle>
                  <CardDescription>No active reporting period</CardDescription>
                </CardHeader>
                <CardContent className="pt-5">
                  <EmptyState
                    icon={FileX2}
                    title="No Open Reporting Periods"
                    description="There are no open reporting periods at this time. You will be able to submit an update when the coordinator opens the next week."
                  />
                </CardContent>
              </Card>
            </section>
          ) : (
            <>
              {multiple && (
                <p className="text-sm text-foreground-muted" data-testid="multiple-open-periods">
                  {openPeriods.length} reporting periods are open. Each week has its own report below, newest first.
                </p>
              )}
              {openPeriods.map((period) => (
                <PeriodReport
                  key={period.id}
                  period={period}
                  update={data?.updates.find((u) => u.reportingPeriodId === period.id) ?? null}
                  busy={submittingId !== null}
                  submitting={submittingId === period.id}
                  notice={notice?.periodId === period.id ? notice.text : null}
                  onSubmit={handleSubmit}
                />
              ))}
            </>
          )}
        </div>
        {/* Right Sidebar - History */}
        <div className="lg:col-span-1 space-y-8">
          <section aria-labelledby="history-heading">
            <SectionHeader title="Submission History" id="history-heading" />
            <Card>
              <CardContent className="p-0">
                {(!data?.updates || data.updates.length === 0) ? (
                  <div className="px-4 py-12 text-center text-foreground-muted">
                    <p className="text-sm">No previous submissions.</p>
                  </div>
                ) : (
                  <ul className="divide-y divide-border">
                    {[...data.updates].sort((x, y) => new Date(y.updatedAt).getTime() - new Date(x.updatedAt).getTime()).map((u) => {
                      const period = data.periods.find((p) => p.id === u.reportingPeriodId);
                      const review = data.reviews.find((r) => r.weeklyUpdateId === u.id);
                      return (
                        <li key={u.id} className="space-y-2 p-4">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-medium text-foreground">{period ? formatWeekLabel(period.weekNumber) : 'Week ?'}</span>
                            <StatusBadge status={u.status as StatusType} showIcon={false} />
                          </div>
                          <p className="line-clamp-2 text-body-sm text-foreground-muted">{u.summary}</p>
                          {review && (
                            <div className="rounded-md border border-info-border bg-info-subtle p-3">
                              <p className="mb-1 flex items-center gap-1.5 text-overline text-foreground">
                                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                                Faculty Feedback
                              </p>
                              <p className="text-sm text-foreground">&quot;{review.remarks}&quot;</p>
                            </div>
                          )}
                        </li>
                      );
                    })}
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

function PeriodReport({ period, update, busy, submitting, notice, onSubmit }: {
  period: ReportingPeriod;
  update: WeeklyUpdate | null;
  /** Some period's form is being saved; every form is disabled so two saves never race. */
  busy: boolean;
  submitting: boolean;
  notice: string | null;
  onSubmit: (form: HTMLFormElement, action: 'DRAFT' | 'SUBMIT') => void;
}) {
  const isLocked = update?.status === 'SUBMITTED' || update?.status === 'REVIEWED';
  const f = (name: string) => `${period.id}-${name}`;

  return (
    <section data-testid={`period-report-${period.weekNumber}`} aria-labelledby={f('heading')}>
      <SectionHeader title={`${formatWeekLabel(period.weekNumber)} Report`} id={f('heading')} />

      <Card>
        <CardHeader className="border-b border-border">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <CardTitle>Progress Update</CardTitle>
              <CardDescription>Submit your progress for {formatWeekLabel(period.weekNumber)}</CardDescription>
            </div>
            {update && <StatusBadge status={update.status as StatusType} className="self-start sm:self-auto" />}
          </div>
        </CardHeader>
        <CardContent className="pt-5">
          <form
            key={`${update?.id ?? 'new'}-${update?.updatedAt ?? ''}`}
            className="space-y-5"
            onSubmit={(e) => { e.preventDefault(); onSubmit(e.currentTarget, 'SUBMIT'); }}
          >
            <input type="hidden" name="reportingPeriodId" value={period.id} />
            {notice && <InlineAlert tone="danger">{notice}</InlineAlert>}

            {isLocked && (
              <InlineAlert tone="success" title="Update Locked">
                This update has been submitted and is currently locked for review. You can no longer edit the contents unless revision is requested.
              </InlineAlert>
            )}

            <Field label="Summary of Progress">
              <Input
                name="summary"
                defaultValue={update?.summary || ''}
                disabled={isLocked || busy}
                required
                placeholder="e.g. Conducted first digital literacy workshop with 15 attendees"
              />
            </Field>

            <Field label="Work Completed">
              <Textarea
                name="workCompleted"
                defaultValue={update?.workCompleted || ''}
                disabled={isLocked || busy}
                required
                rows={5}
                placeholder="Detail the specific tasks the team completed this week..."
              />
            </Field>

            <Field label="Challenges & Blockers" optional>
              <Textarea
                name="challenges"
                defaultValue={update?.challenges || ''}
                disabled={isLocked || busy}
                rows={3}
                placeholder="Were there any issues preventing progress?"
              />
            </Field>

            <Field label="Next Steps">
              <Textarea
                name="nextSteps"
                defaultValue={update?.nextSteps || ''}
                disabled={isLocked || busy}
                required
                rows={3}
                placeholder="What will the team focus on during the upcoming week?"
              />
            </Field>

            {!isLocked && (
              <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={(e) => {
                    const form = e.currentTarget.closest('form');
                    if (form) onSubmit(form, 'DRAFT');
                  }}
                  className="w-full sm:w-auto"
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  Save Draft
                </Button>
                <Button type="submit" disabled={busy} loading={submitting} className="w-full sm:w-auto">
                  {submitting ? 'Submitting...' : (
                    <><Send className="h-4 w-4" aria-hidden="true" /> Submit for Review</>
                  )}
                </Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
