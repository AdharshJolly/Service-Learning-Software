'use client';
import { useEffect, useRef, useState } from 'react';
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
import { ChevronDown, MessageSquareText } from 'lucide-react';
import { formatDateOnly, formatReportingDeadline, formatWeekLabel } from '@/lib/datetime';

const DRAFT_FIELDS = ['summary', 'workCompleted', 'challenges', 'nextSteps'] as const;

function draftKey(userId: string, teamId: string, periodId: string) {
  return `weekly-draft:${userId}:${teamId}:${periodId}`;
}

interface ProgressData {
  userId: string;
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
  const [notice, setNotice] = useState<{ periodId: string; text: string; saved?: boolean } | null>(null);
  const router = useRouter();
  const [requestedAnchor, setRequestedAnchor] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [teamsData, { user }] = await Promise.all([api.getTeams(), api.getMe()]);
      const team = teamsData.teams[0];

      if (!team) {
        setError('No assigned team found. You must be in a team to submit progress.');
        setLoading(false);
        return;
      }

      const periodsData = await api.getReportingPeriods();
      const updatesData = await api.getWeeklyUpdates(team.id);

      setData({ userId: user.id, team, periods: periodsData.periods, updates: updatesData.updates, reviews: updatesData.reviews });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load progress data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  useEffect(() => {
    const readAnchor = () => setRequestedAnchor(window.location.hash);
    readAnchor();
    window.addEventListener('hashchange', readAnchor);
    return () => window.removeEventListener('hashchange', readAnchor);
  }, []);

  const linkedUpdate = requestedAnchor.startsWith('#update-')
    ? data?.updates.find((update) => update.id === requestedAnchor.slice(8))
    : undefined;
  const targetAnchor = linkedUpdate ? `#period-${linkedUpdate.reportingPeriodId}` : requestedAnchor;

  useEffect(() => {
    if (loading || !targetAnchor) return;
    const target = document.getElementById(targetAnchor.slice(1));
    if (target?.tagName === 'LI') {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
    }
  }, [loading, targetAnchor]);

  async function handleSubmit(form: HTMLFormElement, action: 'DRAFT' | 'SUBMIT') {
    if (!data) return;
    const fd = new FormData(form);
    const periodId = fd.get('reportingPeriodId') as string;
    setSubmittingId(periodId);
    setNotice(null);
    try {
      const { update } = await api.saveWeeklyUpdate({
        teamId: data.team.id,
        reportingPeriodId: periodId,
        summary: fd.get('summary') as string,
        workCompleted: fd.get('workCompleted') as string,
        challenges: fd.get('challenges') as string,
        nextSteps: fd.get('nextSteps') as string,
        action,
      });

      try { sessionStorage.removeItem(draftKey(data.userId, data.team.id, periodId)); } catch { /* Storage can be unavailable. */ }
      setData((current) => current && ({
        ...current,
        updates: [...current.updates.filter((item) => item.id !== update.id), update],
      }));
      setNotice({ periodId, text: action === 'DRAFT' ? 'Draft saved.' : 'Update submitted for review.', saved: true });
    } catch (err: unknown) {
      setNotice({ periodId, text: err instanceof Error ? err.message : 'Could not save the update' });
      if (err instanceof ApiError && err.status === 409) {
        // The update changed under us (e.g. a teammate submitted it): show the current server state.
        const [updatesData, periodsData] = await Promise.all([
          api.getWeeklyUpdates(data.team.id).catch(() => null),
          api.getReportingPeriods().catch(() => null),
        ]);
        setData((current) => current && ({
          ...current,
          updates: updatesData?.updates ?? current.updates,
          reviews: updatesData?.reviews ?? current.reviews,
          periods: periodsData?.periods ?? current.periods,
        }));
      }
    } finally {
      setSubmittingId(null);
    }
  }

  if (loading) return <LoadingState message="Loading your progress..." />;
  if (error || !data) return <ErrorState message={error ?? 'Weekly progress is unavailable.'} onRetry={load} />;

  const openPeriods = openPeriodsNewestFirst(data?.periods ?? []);
  const multiple = openPeriods.length > 1;
  const linkedPeriod = openPeriods.find((period) => targetAnchor === `#period-${period.id}`);
  const firstPeriodId = (linkedPeriod ?? openPeriods[0])?.id;
  const reviewsByUpdate = new Map<string, FacultyReview[]>();
  for (const review of [...(data?.reviews ?? [])].sort((a, b) =>
    Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id)
  )) {
    const reviews = reviewsByUpdate.get(review.weeklyUpdateId) ?? [];
    reviews.push(review);
    reviewsByUpdate.set(review.weeklyUpdateId, reviews);
  }

  return (
    <div className="space-y-2">
      <PageHeader title="Weekly progress" />
      {notice && !openPeriods.some((period) => period.id === notice.periodId) && (
        <InlineAlert tone={notice.saved ? 'success' : 'danger'}>{notice.text}</InlineAlert>
      )}

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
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
              <div className="relative space-y-3 border-l border-border pl-4 sm:pl-6">
                {openPeriods.map((period) => {
                  const update = data?.updates.find((u) => u.reportingPeriodId === period.id) ?? null;
                  return <PeriodReport
                    key={period.id}
                    period={period}
                    update={update}
                    initiallyOpen={period.id === firstPeriodId}
                    linked={period.id === linkedPeriod?.id}
                    storageKey={draftKey(data.userId, data.team.id, period.id)}
                    reviews={update ? reviewsByUpdate.get(update.id) : undefined}
                    busy={submittingId !== null}
                    submitting={submittingId === period.id}
                    notice={notice?.periodId === period.id ? notice : null}
                    onSubmit={handleSubmit}
                  />;
                })}
              </div>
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
                const reviews = reviewsByUpdate.get(u.id);
                return (
                  <li key={u.id} id={period?.status !== 'OPEN' ? `period-${u.reportingPeriodId}` : undefined} tabIndex={-1} className="scroll-mt-4 space-y-2 py-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-foreground">{period ? formatWeekLabel(period.weekNumber) : 'Week ?'}</span>
                      <StatusBadge status={u.status as StatusType} showIcon={false} />
                    </div>
                    <p className="line-clamp-2 max-w-prose text-body-sm text-foreground-muted">{u.summary}</p>
                    <ReviewFeedback reviews={reviews} />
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

function ReviewFeedback({ reviews }: { reviews?: FacultyReview[] }) {
  if (!reviews?.length) return null;
  const [latest, ...previous] = reviews;
  return (
    <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/[0.05] p-3 sm:p-4">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <MessageSquareText className="size-4 shrink-0 text-primary" aria-hidden="true" />Faculty feedback · {formatDateOnly(latest.createdAt)}</p>
      <p className="whitespace-pre-wrap break-words text-sm">{latest.remarks}</p>
      {previous.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-sm text-primary">Earlier feedback</summary>
          <ul className="space-y-2">
            {previous.map((review) => (
              <li key={review.id} className="whitespace-pre-wrap break-words text-sm">
                <time dateTime={review.createdAt} className="block text-foreground-muted">{formatDateOnly(review.createdAt)}</time>
                {review.remarks}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function PeriodReport({ period, update, reviews, initiallyOpen, linked, storageKey, busy, submitting, notice, onSubmit }: {
  period: ReportingPeriod;
  update: WeeklyUpdate | null;
  reviews?: FacultyReview[];
  initiallyOpen: boolean;
  linked: boolean;
  storageKey: string;
  /** Some period's form is being saved; every form is disabled so two saves never race. */
  busy: boolean;
  submitting: boolean;
  notice: { text: string; saved?: boolean } | null;
  onSubmit: (form: HTMLFormElement, action: 'DRAFT' | 'SUBMIT') => void;
}) {
  const isLocked = update?.status === 'SUBMITTED' || update?.status === 'REVIEWED';
  const anchor = `period-${period.id}`;
  const reportRef = useRef<HTMLDetailsElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const savedVersion = update?.updatedAt ?? null;
  const [open, setOpen] = useState(initiallyOpen);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const form = formRef.current;
    if (!form || isLocked) return;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return;
      const cached = JSON.parse(raw);
      if (cached.version !== savedVersion) return;
      for (const name of DRAFT_FIELDS) {
        const field = form.elements.namedItem(name);
        if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && typeof cached.fields?.[name] === 'string') {
          field.value = cached.fields[name];
        }
      }
    } catch { /* Storage may be unavailable. */ }
  }, [isLocked, savedVersion, storageKey]);

  function validateField(event: React.FormEvent<HTMLFormElement>) {
    const field = event.target;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      setFieldErrors((errors) => ({ ...errors, [field.name]: field.validationMessage }));
    }
  }

  useEffect(() => {
    if (linked) {
      setOpen(true);
      reportRef.current?.querySelector('summary')?.focus({ preventScroll: true });
      reportRef.current?.scrollIntoView({ block: 'start' });
    }
  }, [linked]);

  return (
    <details
      ref={reportRef}
      id={anchor}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/period relative scroll-mt-4 rounded-lg border border-border bg-surface open:border-primary/35"
      data-testid={`period-report-${period.weekNumber}`}
    >
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-3 rounded-lg px-4 py-3 hover:bg-hover focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="absolute -left-[22px] top-6 size-[11px] rounded-full border-2 border-background bg-border-strong group-open/period:bg-primary sm:-left-[30px]" />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-h3">{formatWeekLabel(period.weekNumber)} report</span>
          <span className="block text-sm text-foreground-muted">{formatReportingDeadline(period.endDate)}</span>
        </span>
        <StatusBadge status={update?.status ?? 'PENDING'} />
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open/period:rotate-180" />
      </summary>

      <div className="space-y-4 border-t border-border p-4">
        {notice && <InlineAlert tone={notice.saved ? "success" : "danger"}>{notice.text}</InlineAlert>}
        <ReviewFeedback reviews={reviews} />

        {isLocked && update ? (
          <>
            <p className="text-sm text-foreground-muted">Update locked. You can edit it again if faculty requests a revision.</p>
            <dl className="space-y-4">
              {([
                ['Summary of progress', update.summary],
                ['Work completed', update.workCompleted],
                ['Challenges and blockers', update.challenges],
                ['Next steps', update.nextSteps],
              ] as const).filter(([, value]) => value).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-sm font-medium">{label}</dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground-muted">{value}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <form
            key={`${update?.id ?? 'new'}-${update?.updatedAt ?? ''}`}
            className="space-y-5"
            ref={formRef}
            onInvalid={validateField}
            onChange={(event) => {
              const formData = new FormData(event.currentTarget);
              try {
                const fields = Object.fromEntries(DRAFT_FIELDS.map((name) => [name, formData.get(name)]));
                sessionStorage.setItem(storageKey, JSON.stringify({ version: savedVersion, fields }));
              } catch { /* Saving to the server remains available. */ }
              const field = event.target;
              if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && fieldErrors[field.name]) {
                setFieldErrors((errors) => ({ ...errors, [field.name]: field.validationMessage }));
              }
            }}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit(event.currentTarget, 'SUBMIT');
            }}
          >
            <input type="hidden" name="reportingPeriodId" value={period.id} />

            <Field label="Summary of progress" error={fieldErrors.summary}>
              <Input
                name="summary" maxLength={5000}
                defaultValue={update?.summary || ''}
                disabled={busy}
                required
                placeholder="e.g. Conducted first digital literacy workshop with 15 attendees"
              />
            </Field>

            <Field label="Work completed" error={fieldErrors.workCompleted}>
              <Textarea
                name="workCompleted" maxLength={5000}
                defaultValue={update?.workCompleted || ''}
                disabled={busy}
                required
                rows={5}
                placeholder="Detail the specific tasks the team completed this week..."
              />
            </Field>

            <div className="grid gap-5 xl:grid-cols-2">
              <Field label="Challenges and blockers" error={fieldErrors.challenges} optional>
                <Textarea
                  name="challenges" maxLength={5000}
                  defaultValue={update?.challenges || ''}
                  disabled={busy}
                  rows={3}
                  placeholder="Were there any issues preventing progress?"
                />
              </Field>

              <Field label="Next steps" error={fieldErrors.nextSteps}>
                <Textarea
                  name="nextSteps" maxLength={5000}
                  defaultValue={update?.nextSteps || ''}
                  disabled={busy}
                  required
                  rows={3}
                  placeholder="What will the team focus on during the upcoming week?"
                />
              </Field>
            </div>

            <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center">
              <Button type="button" variant="outline" disabled={busy}
                onClick={(event) => {
                  const form = event.currentTarget.form;
                  if (form) onSubmit(form, 'DRAFT');
                }} className="w-full sm:w-auto">
                Save draft
              </Button>
              <Button type="submit" disabled={busy} loading={submitting} className="w-full sm:w-auto">
                {submitting ? 'Saving…' : 'Submit for review'}
              </Button>
            </div>
          </form>
        )}
      </div>
    </details>
  );
}
