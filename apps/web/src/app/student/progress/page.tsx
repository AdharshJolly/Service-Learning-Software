'use client';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { FacultyReview, ReportingPeriod, Team, WeeklyUpdate } from '@/lib/api/types';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { Section } from '@/components/layout/section';
import { PageHeader } from '@/components/layout/page-header';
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
    <div className="space-y-2">
      <PageHeader
        title="Weekly progress"
        description="Submit updates for your team's activities and receive faculty feedback."
      />

      <div className="grid grid-cols-1 gap-x-12 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          {openPeriods.length === 0 ? (
            <Section title="Reporting closed" description="No active reporting period">
              <EmptyState
                title="No open reporting periods"
                description="You can submit an update when the coordinator opens the next week. Check back then."
              />
            </Section>
          ) : (
            <>
              {multiple && (
                <p className="mb-4 text-sm text-foreground-muted" data-testid="multiple-open-periods">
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

        <Section title="Submission history" description="Past updates and faculty feedback">
          {(!data?.updates || data.updates.length === 0) ? (
            <EmptyState title="No submissions yet" description="Submit your first weekly update from the report on this page." />
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {[...data.updates].sort((x, y) => new Date(y.updatedAt).getTime() - new Date(x.updatedAt).getTime()).map((u) => {
                const period = data.periods.find((p) => p.id === u.reportingPeriodId);
                const review = data.reviews.find((r) => r.weeklyUpdateId === u.id);
                return (
                  <li key={u.id} className="space-y-2 py-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-foreground">{period ? formatWeekLabel(period.weekNumber) : 'Week ?'}</span>
                      <StatusBadge status={u.status as StatusType} showIcon={false} />
                    </div>
                    <p className="line-clamp-2 max-w-prose text-body-sm text-foreground-muted">{u.summary}</p>
                    {review && (
                      <div className="border-l-2 border-primary pl-3">
                        <p className="text-caption font-medium text-foreground">Faculty feedback</p>
                        <p className="max-w-prose text-sm text-foreground">&quot;{review.remarks}&quot;</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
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

  return (
    <div data-testid={`period-report-${period.weekNumber}`}>
      <Section
        title={`${formatWeekLabel(period.weekNumber)} report`}
        description={`Progress for ${formatWeekLabel(period.weekNumber)}`}
        actions={update ? <StatusBadge status={update.status as StatusType} /> : undefined}
      >
        <form
          key={`${update?.id ?? 'new'}-${update?.updatedAt ?? ''}`}
          className="space-y-5"
          onSubmit={(e) => { e.preventDefault(); onSubmit(e.currentTarget, 'SUBMIT'); }}
        >
          <input type="hidden" name="reportingPeriodId" value={period.id} />
          {notice && <InlineAlert tone="danger">{notice}</InlineAlert>}

          {isLocked && (
            <InlineAlert tone="success" title="Update locked">
              This update has been submitted and is locked for review. You can edit it again only if a revision is requested.
            </InlineAlert>
          )}

          <Field label="Summary of progress">
            <Input
              name="summary"
              defaultValue={update?.summary || ''}
              disabled={isLocked || busy}
              required
              placeholder="e.g. Conducted first digital literacy workshop with 15 attendees"
            />
          </Field>

          <Field label="Work completed">
            <Textarea
              name="workCompleted"
              defaultValue={update?.workCompleted || ''}
              disabled={isLocked || busy}
              required
              rows={5}
              placeholder="Detail the specific tasks the team completed this week..."
            />
          </Field>

          <div className="grid gap-5 xl:grid-cols-2">
            <Field label="Challenges and blockers" optional>
              <Textarea
                name="challenges"
                defaultValue={update?.challenges || ''}
                disabled={isLocked || busy}
                rows={3}
                placeholder="Were there any issues preventing progress?"
              />
            </Field>

            <Field label="Next steps">
              <Textarea
                name="nextSteps"
                defaultValue={update?.nextSteps || ''}
                disabled={isLocked || busy}
                required
                rows={3}
                placeholder="What will the team focus on during the upcoming week?"
              />
            </Field>
          </div>

          {!isLocked && (
            <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center">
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
                Save draft
              </Button>
              <Button type="submit" disabled={busy} loading={submitting} className="w-full sm:w-auto">
                {submitting ? 'Submitting...' : 'Submit for review'}
              </Button>
            </div>
          )}
        </form>
      </Section>
    </div>
  );
}
