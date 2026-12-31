'use client';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { FacultyReview, ProjectWeek, WeeklyUpdate } from '@/lib/api/types';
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
import { formatDateOnly, formatWeekDeadline, formatWeekLabel, formatWeekRange } from '@/lib/datetime';

import { onStudentSync, saveReport } from '@/lib/offline-student';

const DRAFT_FIELDS = ['summary', 'workCompleted', 'challenges', 'nextSteps'] as const;

function draftKey(userId: string, teamId: string, weekNumber: number) {
  return `weekly-draft:${userId}:${teamId}:${weekNumber}`;
}

interface ProgressData {
  userId: string;
  teamId: string;
  /** Newest first. Empty until the project is In progress. */
  weeks: ProjectWeek[];
  updates: WeeklyUpdate[];
  reviews: FacultyReview[];
}

/** The API returns weeks oldest first; the page lists the current week first. */
function newestFirst(weeks: ProjectWeek[]): ProjectWeek[] {
  return [...weeks].sort((a, b) => b.weekNumber - a.weekNumber);
}

/** A week is late when its report was filed after the week ended, or when it is overdue and still unfiled. */
function isWeekLate(week: ProjectWeek, update: WeeklyUpdate | null, now = Date.now()): boolean {
  if (update?.status === 'SUBMITTED' || update?.status === 'REVIEWED') return !!update.isLate;
  return Date.parse(week.end) < now;
}

function saveFailureText(err: unknown): string {
  if (err instanceof TypeError) return 'Connection interrupted. Your changes are still in this form. Reconnect and try again.';
  if (err instanceof Error) return err.message;
  return 'Could not save the update';
}

function localDraftText(state: string | null | undefined): string {
  if (state === 'restored') return 'Restored unsent changes from this browser.';
  if (state === 'saved') return 'Changes kept in this browser. Save draft to share them with your team.';
  if (state === 'unavailable') return 'This browser could not keep your edits. Save a draft before leaving.';
  return 'Save draft to keep work for your team. Submit when it’s ready for faculty review.';
}

export default function StudentProgressPage() {
  const [data, setData] = useState<ProgressData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // One submit at a time; the notice belongs to the week whose form produced it.
  const [submittingWeek, setSubmittingWeek] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ weekNumber: number; text: string; saved?: boolean } | null>(null);
  const router = useRouter();
  const [requestedAnchor, setRequestedAnchor] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      // /me (cached per session) carries the team id, so no /api/teams lookup is needed.
      const { user } = await api.getMe();
      const teamId = user.teamId;

      if (!teamId) {
        setError('No assigned team found. You must be in a team to submit progress.');
        setLoading(false);
        return;
      }

      const updatesData = await api.getWeeklyUpdates(teamId);
      setData({ userId: user.id, teamId, weeks: newestFirst(updatesData.weeks), updates: updatesData.updates, reviews: updatesData.reviews });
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

  useEffect(() => onStudentSync(result => {
    if (result.kind !== 'report') return;
    const { update } = result;
    setData(current => current?.teamId === update.teamId ? {
      ...current,
      updates: [...current.updates.filter(row => row.weekNumber !== update.weekNumber), update],
    } : current);
    setNotice({ weekNumber: update.weekNumber, text: (update.status === 'DRAFT' || update.status === 'NEEDS_REVISION') ? 'Draft synced.' : 'Submitted for review.', saved: true });
  }), []);

  const linkedUpdate = requestedAnchor.startsWith('#update-')
    ? data?.updates.find((update) => update.id === requestedAnchor.slice(8))
    : undefined;
  const targetAnchor = linkedUpdate ? `#week-${linkedUpdate.weekNumber}` : requestedAnchor;

  useEffect(() => {
    if (!loading && targetAnchor === '#submission-history') {
      document.getElementById('submission-history')?.focus();
    }
  }, [loading, targetAnchor]);

  async function handleSubmit(form: HTMLFormElement, action: 'DRAFT' | 'SUBMIT') {
    if (!data) return;
    const fd = new FormData(form);
    const weekNumber = Number(fd.get('weekNumber'));
    setSubmittingWeek(weekNumber);
    setNotice(null);
    try {
      const result = await saveReport(data.userId, {
        expectedUpdatedAt: data.updates.find(row => row.weekNumber === weekNumber)?.updatedAt ?? null,
        expectedWeekStart: data.weeks.find(week => week.weekNumber === weekNumber)?.start,
        teamId: data.teamId,
        weekNumber,
        summary: fd.get('summary') as string,
        workCompleted: fd.get('workCompleted') as string,
        challenges: fd.get('challenges') as string,
        nextSteps: fd.get('nextSteps') as string,
        action,
      });

      if (!result) {
        setNotice({ weekNumber, text: 'Saved on this device. Waiting for connection.', saved: true });
        return;
      }
      const { update } = result;
      const key = draftKey(data.userId, data.teamId, weekNumber);
      // Only drop the local draft this request actually sent; newer edits (another tab) stay.
      try {
        const stored = JSON.parse(localStorage.getItem(key) ?? 'null');
        const sent = DRAFT_FIELDS.every((name) => stored?.fields?.[name] === fd.get(name));
        if (!stored || sent) localStorage.removeItem(key);
      } catch { /* Storage can be unavailable. */ }
      try { sessionStorage.removeItem(key); } catch { /* Storage can be unavailable. */ }
      setData((current) => current && ({
        ...current,
        updates: [...current.updates.filter((item) => item.id !== update.id), update],
      }));
      setNotice({ weekNumber, text: action === 'DRAFT' ? 'Draft saved.' : 'Update submitted for review.', saved: true });
    } catch (err: unknown) {
      setNotice({ weekNumber, text: saveFailureText(err) });
      if (err instanceof ApiError && err.status === 409) {
        // The update changed under us (e.g. a teammate submitted it): show the current server state.
        const updatesData = await api.getWeeklyUpdates(data.teamId).catch(() => null);
        setData((current) => current && ({
          ...current,
          updates: updatesData?.updates ?? current.updates,
          reviews: updatesData?.reviews ?? current.reviews,
          weeks: updatesData ? newestFirst(updatesData.weeks) : current.weeks,
        }));
      }
    } finally {
      setSubmittingWeek(null);
    }
  }

  if (loading) return <LoadingState message="Loading your progress..." />;
  if (error || !data) return <ErrorState message={error ?? 'Weekly progress is unavailable.'} onRetry={load} />;

  const currentWeekNumber = data.weeks[0]?.weekNumber;
  const linkedWeek = data.weeks.find((week) => targetAnchor === `#week-${week.weekNumber}`);
  const revisionWeek = data.weeks.find((week) => data.updates.some((update) => update.weekNumber === week.weekNumber && update.status === 'NEEDS_REVISION'));
  const firstOpenWeek = (linkedWeek ?? revisionWeek ?? data.weeks[0])?.weekNumber;
  const reviewsByUpdate = new Map<string, FacultyReview[]>();
  for (const review of [...data.reviews].sort((a, b) =>
    Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id)
  )) {
    const reviews = reviewsByUpdate.get(review.weeklyUpdateId) ?? [];
    reviews.push(review);
    reviewsByUpdate.set(review.weeklyUpdateId, reviews);
  }
  const updateForWeek = (weekNumber: number) => data.updates.find((u) => u.weekNumber === weekNumber) ?? null;

  return (
    <div className="space-y-2">
      <PageHeader title="Weekly progress">
        <a href="#submission-history" className="inline-flex min-h-11 items-center font-medium text-primary-text hover:underline">View submissions</a>
      </PageHeader>

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          {data.weeks.length === 0 ? (
            <Section icon="progress" title="Weekly reports" description="Weeks start when your project is In progress">
              <EmptyState
                title="Your project hasn't started yet"
                description="Weekly reports open once it moves to In progress."
              />
            </Section>
          ) : (
            <>
              {data.weeks.length > 2 && (
                <details className="mb-4 rounded-xl border border-border bg-surface px-4">
                  <summary className="cursor-pointer py-3 font-semibold text-primary-text">Jump to a week</summary>
                  <nav aria-label="Reporting weeks" className="grid max-h-56 grid-cols-2 gap-2 overflow-auto pb-3">
                    {data.weeks.map(({ weekNumber }) => (
                      <a key={weekNumber} href={`#week-${weekNumber}`} className="flex min-h-11 items-center rounded-lg bg-background px-3 font-medium hover:bg-selected">
                        {formatWeekLabel(weekNumber)}
                      </a>
                    ))}
                  </nav>
                </details>
              )}
              <p className="mb-4 text-sm text-foreground-muted" data-testid="week-count">
                {data.weeks.length === 1
                  ? 'Your project is in week 1.'
                  : `${data.weeks.length} weeks so far. Missed weeks can still be filed and will show as Late.`}
              </p>
              <div className="relative space-y-3 border-l border-border pl-4 sm:pl-6">
                {data.weeks.map((week) => {
                  const update = updateForWeek(week.weekNumber);
                  return <WeekReport
                    key={week.weekNumber}
                    week={week}
                    current={week.weekNumber === currentWeekNumber}
                    update={update}
                    initiallyOpen={week.weekNumber === firstOpenWeek}
                    linked={week.weekNumber === linkedWeek?.weekNumber}
                    storageKey={draftKey(data.userId, data.teamId, week.weekNumber)}
                    reviews={update ? reviewsByUpdate.get(update.id) : undefined}
                    busy={submittingWeek !== null}
                    submitting={submittingWeek === week.weekNumber}
                    notice={notice?.weekNumber === week.weekNumber ? notice : null}
                    onSubmit={handleSubmit}
                  />;
                })}
              </div>
            </>
          )}
        </div>

        <Section id="submission-history" tabIndex={-1} icon="reports" title="Submission history" description="Past updates and faculty feedback">
          {data.updates.length === 0 ? (
            <EmptyState title="No submissions yet" description="Submit your first weekly update from the report on this page." />
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {[...data.updates].sort((x, y) => new Date(y.updatedAt).getTime() - new Date(x.updatedAt).getTime()).map((u) => {
                const reviews = reviewsByUpdate.get(u.id);
                return (
                  <li key={u.id} className="space-y-2 py-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-foreground">{formatWeekLabel(u.weekNumber)}</span>
                      <span className="flex items-center gap-2">
                        {u.isLate && <StatusBadge status="LATE" showIcon={false} />}
                        <StatusBadge status={u.status as StatusType} showIcon={false} />
                      </span>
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

function ReviewFeedback({ reviews }: Readonly<{ reviews?: FacultyReview[] }>) {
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

function WeekReport({ week, current, update, reviews, initiallyOpen, linked, storageKey, busy, submitting, notice, onSubmit }: Readonly<{
  week: ProjectWeek;
  current: boolean;
  update: WeeklyUpdate | null;
  reviews?: FacultyReview[];
  initiallyOpen: boolean;
  linked: boolean;
  storageKey: string;
  /** Some week's form is being saved; every form is disabled so two saves never race. */
  busy: boolean;
  submitting: boolean;
  notice: { text: string; saved?: boolean } | null;
  onSubmit: (form: HTMLFormElement, action: 'DRAFT' | 'SUBMIT') => void;
}>) {
  const isLocked = update?.status === 'SUBMITTED' || update?.status === 'REVIEWED';
  const late = isWeekLate(week, update);
  const anchor = `week-${week.weekNumber}`;
  const reportRef = useRef<HTMLDetailsElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const savedVersion = update?.updatedAt ?? null;
  const [open, setOpen] = useState(initiallyOpen);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [localDraft, setLocalDraft] = useState<'saved' | 'restored' | 'unavailable' | null>(null);
  const conflictKey = `${storageKey}:conflict`;
  const [conflict, setConflict] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    const form = formRef.current;
    setLocalDraft(null);
    let raw: string | null = null;
    try { raw = localStorage.getItem(storageKey); } catch { /* Try the previous storage on this tab. */ }
    try {
      const cached = raw ? JSON.parse(raw) : JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
      if (!cached || (raw && cached.weekStart !== week.start)) return;
      if (cached.version !== savedVersion) {
        // The saved report changed since this draft was made. Keep the old text so autosave cannot overwrite it.
        try { localStorage.setItem(conflictKey, JSON.stringify(cached.fields ?? {})); } catch { /* Storage can be unavailable. */ }
        setConflict(cached.fields ?? null);
        return;
      }
      // A locked report has no form to restore into.
      if (!form || isLocked) return;
      for (const name of DRAFT_FIELDS) {
        const field = form.elements.namedItem(name);
        if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && typeof cached.fields?.[name] === 'string') {
          field.value = cached.fields[name];
        }
      }
      setLocalDraft('restored');
    } catch { /* Storage may be unavailable. */ }
  }, [isLocked, savedVersion, storageKey, conflictKey, week.start]);

  useEffect(() => {
    try {
      const kept = JSON.parse(localStorage.getItem(conflictKey) ?? 'null');
      if (kept && typeof kept === 'object') setConflict(kept);
    } catch { /* Storage can be unavailable. */ }
  }, [conflictKey]);

  function dropConflict() {
    try { localStorage.removeItem(conflictKey); } catch { /* Storage can be unavailable. */ }
    // Also remove the outdated draft it came from, or a reload brings the text back. A newer draft (another tab) stays.
    for (const store of ['localStorage', 'sessionStorage'] as const) {
      try {
        const cached = JSON.parse(window[store].getItem(storageKey) ?? 'null');
        if (cached && cached.version !== savedVersion) window[store].removeItem(storageKey);
      } catch { /* Storage can be unavailable. */ }
    }
    setConflict(null);
  }

  function restoreConflict() {
    const form = formRef.current;
    if (form && conflict) {
      for (const name of DRAFT_FIELDS) {
        const field = form.elements.namedItem(name);
        if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && typeof conflict[name] === 'string') field.value = conflict[name];
      }
      form.dispatchEvent(new Event('change', { bubbles: true }));
    }
    dropConflict();
  }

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
      className="group/week relative scroll-mt-4 rounded-lg border border-border bg-surface open:border-primary/35"
      data-testid={`week-report-${week.weekNumber}`}
    >
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-3 rounded-lg px-4 py-3 hover:bg-hover focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="absolute -left-[22px] top-6 size-[11px] rounded-full border-2 border-background bg-border-strong group-open/week:bg-primary sm:-left-[30px]" />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-h3">
            {formatWeekLabel(week.weekNumber)} report{current ? ' (current week)' : ''}
          </span>
          <span className="block text-sm text-foreground-muted">
            {formatWeekRange(week.start, week.end)} · {formatWeekDeadline(week.end)}
          </span>
        </span>
        {late && <StatusBadge status="LATE" />}
        <StatusBadge status={update?.status ?? 'PENDING'} />
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open/week:rotate-180" />
      </summary>

      <div className="space-y-4 border-t border-border p-4">
        {notice && <InlineAlert tone={notice.saved ? "success" : "danger"}>{notice.text}</InlineAlert>}
        <ReviewFeedback reviews={reviews} />

        {isLocked && update ? (
          <>
            {conflict && (
              <div role="alert" className="space-y-2 rounded-md border border-border bg-surface-sunken p-3 text-sm">
                <p>This report was submitted before your changes were saved. Your unsent text is kept on this device.</p>
                {DRAFT_FIELDS.map((name) => conflict[name] && (
                  <p key={name} className="whitespace-pre-wrap break-words text-foreground-muted">{conflict[name]}</p>
                ))}
                <Button type="button" variant="ghost" size="sm" onClick={dropConflict}>Discard it</Button>
              </div>
            )}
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
                localStorage.setItem(storageKey, JSON.stringify({ version: savedVersion, weekStart: week.start, fields }));
                setLocalDraft('saved');
              } catch {
                setLocalDraft('unavailable');
              }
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
            <input type="hidden" name="weekNumber" value={week.weekNumber} />
            <output className="block text-caption text-foreground-muted">{localDraftText(localDraft)}</output>

            {conflict && (
              <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface-sunken p-3 text-sm">
                <p className="flex-1">This report changed since you started editing. Your earlier unsent text is kept on this device.</p>
                <Button type="button" variant="outline" size="sm" onClick={restoreConflict}>Use my earlier text</Button>
                <Button type="button" variant="ghost" size="sm" onClick={dropConflict}>Discard it</Button>
              </div>
            )}

            {late && (
              <p className="text-sm text-foreground-muted">This week has ended. You can still file it, and it will show as Late.</p>
            )}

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
