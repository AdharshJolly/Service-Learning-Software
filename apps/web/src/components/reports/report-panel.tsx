'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreateReportInput } from '@service-learning/validation';
import { api, ApiError, type ReportFormat, type ReportJob, type ReportMeta } from '@/lib/api';
import { Section } from '@/components/layout/section';
import { Button } from '@/components/ui/button';

/** Ready -> Generating -> Generated | Failed (docs/reporting.md). */
type Phase = 'ready' | 'generating' | 'generated' | 'failed' | 'waiting';

const POLL_START_MS = 800;
const POLL_MAX_MS = 4000;
const POLL_GIVE_UP_MS = 5 * 60_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Job failure codes -> a sentence a person can act on. Unknown codes get the generic message. */
const JOB_ERRORS: Record<string, string> = {
  REPORT_GENERATION_TIMEOUT: 'Generating the report took too long. Try again in a moment.',
  REPORT_TOO_LARGE: 'This report is too large to generate.',
  FORBIDDEN: 'You no longer have access to generate this report.',
};
const jobError = (code: string | null) => (code && JOB_ERRORS[code]) || 'The report could not be generated. Try again.';
const PHASE_ACTION_LABEL: Partial<Record<Phase, string>> = {
  generating: 'Generating...',
  waiting: 'Check status',
  failed: 'Try again',
  generated: 'Generate a new report',
};
const fmtUtc =(iso: string) => `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const fmtSize = (n: number) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

type Scope = { reportType: 'TEAM'; teamId: string } | { reportType: 'FACULTY'; facultyId?: string };

/** Polls a queued/running job with a gentle back-off. Returns null if the panel moved on (superseded or unmounted). */
async function pollUntilDone(initial: ReportJob, current: () => boolean): Promise<ReportJob | null> {
  let job = initial;
  let delay = POLL_START_MS;
  const deadline = Date.now() + POLL_GIVE_UP_MS;
  while (job.status === 'QUEUED' || job.status === 'RUNNING') {
    if (Date.now() > deadline) throw new Error('The report is still processing. Check its status again shortly.');
    await sleep(delay);
    if (!current()) return null;
    delay = Math.min(delay * 1.5, POLL_MAX_MS);
    job = (await api.getReportJob(job.id)).job;
  }
  return job;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function reportFilename(report: ReportMeta, format: ReportFormat) {
  const kind = report.reportType === 'TEAM' ? 'team' : 'faculty';
  return `${kind}-report-${report.generatedAt.slice(0, 10).replaceAll('-', '')}.${format.toLowerCase()}`;
}

/**
 * One generation control for a team or a faculty scope. The server decides what the caller may report on; this only
 * sends the scope the page is already showing. Generation is asynchronous: the click queues a job (202), then this polls
 * the job with a gentle back-off until it succeeds or fails, and stops if the panel unmounts. The server renders the
 * report once per job, so a double click while generating is ignored here.
 */
type SavedJob = { jobId: string; reportId?: string };

/** Remember (or forget) the job so a reload can resume it; storage may be unavailable, the page can still follow the job. */
function persistReference(storageKey: string, next: SavedJob | undefined) {
  try {
    if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
    else sessionStorage.removeItem(storageKey);
  } catch { /* The current page can still follow the job. */ }
}

/** The job or report is gone or no longer ours, so the saved reference is worthless. */
const isStaleJobError = (err: unknown) => err instanceof ApiError && [401, 403, 404].includes(err.status);

const errorMessage = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const reportStorageKey = (scope: Scope) => (scope.reportType === 'TEAM' ? `report-job:team:${scope.teamId}` : `report-job:faculty:${scope.facultyId ?? 'self'}`);

/** The report id of a job that finished successfully, otherwise null. */
const finishedReportId = (job: ReportJob) => (job.status === 'FAILED' ? null : job.reportId);

type JobRef = { jobId: string; reportId?: string };

/** Starts a job and waits for it. Returns false when the run was superseded, throws when the job failed. */
async function runJob(start: () => Promise<{ job: ReportJob }>, current: () => boolean, remember: (next: JobRef | undefined) => void): Promise<boolean> {
  const started = (await start()).job;
  remember({ jobId: started.id, reportId: started.reportId ?? undefined });
  const job = await pollUntilDone(started, current);
  if (!job || !current()) return false;
  const doneId = finishedReportId(job);
  if (!doneId) {
    remember(undefined);
    throw new Error(jobError(job.errorCode));
  }
  remember({ jobId: job.id, reportId: doneId });
  return true;
}

export function ReportPanel({ title, description, scope, testId }: Readonly<{ title: string; description: string; scope: Scope; testId: string }>) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [report, setReport] = useState<ReportMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<ReportFormat | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const busy = useRef(false); // synchronous guard: a fast double click must not queue two jobs before state re-renders
  const epoch = useRef(0);
  const storageKey = reportStorageKey(scope);
  const [resume, setResume] = useState<{ jobId: string; reportId?: string } | null>(null);

  const follow = useCallback(async (start: () => Promise<{ job: ReportJob }>, saved?: { jobId: string; reportId?: string }) => {
    if (busy.current) return;
    busy.current = true;
    const run = ++epoch.current;
    const current = () => epoch.current === run;
    setPhase('generating');
    setError(null);
    setDownloadError(null);
    let reference = saved;
    const remember = (next: typeof reference) => {
      reference = next;
      persistReference(storageKey, next);
      if (current()) setResume(next ?? null);
    };

    try {
      if (!reference?.reportId && !(await runJob(start, current, remember))) return;

      if (!current() || !reference?.reportId) return;
      const { report: done } = await api.getReport(reference.reportId);
      if (!current()) return;
      setReport(done);
      setPhase('generated');
    } catch (err: unknown) {
      if (!current()) return;
      if (isStaleJobError(err)) remember(undefined);
      // A saved job whose first check failed must stay resumable, so "Check status" follows it
      // instead of queuing a new one.
      else if (reference) setResume(reference);
      setPhase(reference ? 'waiting' : 'failed');
      setError(errorMessage(err, 'The report could not be generated'));
    } finally {
      if (current()) busy.current = false;
    }
  }, [storageKey]);

  useEffect(() => {
    setReport(null);
    setResume(null);
    setPhase('ready');
    try {
      const raw = sessionStorage.getItem(storageKey);
      const saved = raw ? JSON.parse(raw) : null;
      if (typeof saved?.jobId === 'string') void follow(() => api.getReportJob(saved.jobId), saved);
    } catch { /* Storage may be unavailable. */ }
    return () => { epoch.current += 1; busy.current = false; };
  }, [follow, storageKey]);

  function generate() {
    if (phase === 'waiting' && resume) void follow(() => api.getReportJob(resume.jobId), resume);
    else void follow(() => api.createReportJob(scope as CreateReportInput));
  }

  async function download(format: ReportFormat) {
    if (!report) return;
    setDownloading(format);
    setDownloadError(null);
    try {
      downloadBlob(await api.fetchReportFile(report.id, format), reportFilename(report, format));
    } catch (err: unknown) {
      setDownloadError(errorMessage(err, 'The download failed'));
    } finally {
      setDownloading(null);
    }
  }

  return (
    <div data-testid={testId} data-phase={phase}>
      <Section title={title} description={description}>
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <Button onClick={generate} disabled={phase === 'generating'} loading={phase === 'generating'} data-testid="report-generate">
              {PHASE_ACTION_LABEL[phase] ?? 'Generate report'}
            </Button>
            <span className="text-sm text-foreground-muted" data-testid="report-status" role="status" aria-live="polite">
              {phase === 'ready' && 'Ready'}
              {phase === 'generating' && 'Generating...'}
            </span>
          </div>

          {(phase === 'failed' || phase === 'waiting') && error && (
            <p className="text-sm text-danger-text" role="alert" data-testid="report-error">{error}</p>
          )}

          {phase === 'generated' && report && (
            <div className="space-y-3 border-l-2 border-success pl-4" data-testid="report-result" data-report-id={report.id}>
              <p className="font-medium text-foreground">Report generated</p>
              <p className="max-w-prose text-sm text-foreground-muted" data-testid="report-generated-at">
                Generated at {fmtUtc(report.generatedAt)}, data as of {fmtUtc(report.dataCutoff)}. This is a snapshot and will not change if the data does.
              </p>
              <div className="flex flex-wrap gap-3">
                {report.artifacts.map((a) => (
                  <Button key={a.format} variant="outline" size="sm" onClick={() => download(a.format)} disabled={downloading !== null} data-testid={`report-download-${a.format.toLowerCase()}`}>
                    {downloading === a.format ? 'Downloading...' : `Download ${a.format}`} <span className="ml-2 text-foreground-muted">{fmtSize(a.sizeBytes)}</span>
                  </Button>
                ))}
              </div>
              {downloadError && <p className="text-sm text-danger-text" role="alert" data-testid="report-download-error">{downloadError}</p>}
            </div>
          )}
        </div>
      </Section>
    </div>
  );
}
