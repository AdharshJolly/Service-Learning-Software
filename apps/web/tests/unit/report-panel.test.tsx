import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(public readonly status: number, message: string, public readonly code?: string) {
      super(message);
      this.name = 'ApiError';
    }
  }
  return {
    ApiError,
    api: {
      createReportJob: vi.fn(),
      getReportJob: vi.fn(),
      getReport: vi.fn(),
      fetchReportFile: vi.fn(),
      listReports: vi.fn(),
    },
  };
});

vi.mock('@/lib/api', () => ({ api: m.api, ApiError: m.ApiError }));

import { SavedReports } from '@/components/reports/saved-reports';
import { ReportPanel } from '@/components/reports/report-panel';

const job = (over: Record<string, unknown> = {}) => ({
  id: 'job-1',
  status: 'SUCCEEDED',
  reportId: 'rep-1',
  errorCode: null,
  createdAt: '2026-03-01T10:00:00.000Z',
  finishedAt: '2026-03-01T10:00:02.000Z',
  ...over,
});

const meta = (over: Record<string, unknown> = {}) => ({
  id: 'rep-1',
  reportType: 'TEAM',
  scope: { kind: 'TEAM', teamId: 't1', teamName: 'Alpha', cycleId: 'c1', cycleName: 'Cycle' },
  generatedAt: '2026-03-01T10:00:02.000Z',
  generatedBy: { role: 'STUDENT', name: 'Student A' },
  dataCutoff: '2026-03-01T09:00:00.000Z',
  schemaVersion: 1,
  rendererVersion: 1,
  artifacts: [
    { format: 'PDF', mimeType: 'application/pdf', sizeBytes: 2048, contentSha256: 'a' },
    { format: 'PPTX', mimeType: 'application/pptx', sizeBytes: 3 * 1024 * 1024, contentSha256: 'b' },
  ],
  ...over,
});

const teamScope = { reportType: 'TEAM', teamId: 't1' } as const;

function setup() {
  return render(<ReportPanel title="Team report" description="Generate it" teamId={teamScope.teamId} testId="panel" />);
}

const phase = () => screen.getByTestId('panel').getAttribute('data-phase');

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ReportPanel generation', () => {
  it('starts ready and generates a report, then shows the result', async () => {
    m.api.createReportJob.mockResolvedValue({ job: job() });
    m.api.getReport.mockResolvedValue({ report: meta() });
    const user = userEvent.setup();
    setup();

    expect(phase()).toBe('ready');
    expect(screen.getByTestId('report-status')).toHaveTextContent('Ready');
    await user.click(screen.getByTestId('report-generate'));

    expect(await screen.findByTestId('report-result')).toHaveAttribute('data-report-id', 'rep-1');
    expect(m.api.createReportJob).toHaveBeenCalledWith(teamScope);
    expect(phase()).toBe('generated');
    expect(screen.getByTestId('report-generated-at')).toHaveTextContent(/1 Mar 2026, 3:30/i);
    expect(screen.getByTestId('report-generated-at')).toHaveTextContent(/data as of 1 Mar 2026, 2:30/i);
    expect(screen.getByTestId('report-generate')).toHaveTextContent('Generate a new report');
    expect(screen.getByTestId('report-download-pdf')).toHaveTextContent('2.0 KB');
    expect(screen.getByTestId('report-download-pptx')).toHaveTextContent('3.0 MB');
    expect(JSON.parse(sessionStorage.getItem('report-job:team:t1') ?? '{}')).toEqual({ jobId: 'job-1', reportId: 'rep-1' });
  });

  it('shows a mapped message for a known failure code and "Try again" afterwards', async () => {
    m.api.createReportJob.mockResolvedValue({ job: job({ status: 'FAILED', reportId: null, errorCode: 'REPORT_TOO_LARGE' }) });
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('report-generate'));

    expect(await screen.findByTestId('report-error')).toHaveTextContent('This report is too large to generate.');
    expect(phase()).toBe('failed');
    expect(screen.getByTestId('report-generate')).toHaveTextContent('Try again');
    expect(sessionStorage.getItem('report-job:team:t1')).toBeNull();
  });

  it.each([
    ['REPORT_GENERATION_TIMEOUT', 'Generating the report took too long. Try again in a moment.'],
    ['FORBIDDEN', 'You no longer have access to generate this report.'],
    ['SOMETHING_ELSE', 'The report could not be generated. Try again.'],
    [null, 'The report could not be generated. Try again.'],
  ])('maps failure code %s to a readable message', async (code, message) => {
    m.api.createReportJob.mockResolvedValue({ job: job({ status: 'FAILED', reportId: null, errorCode: code }) });
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('report-generate'));
    expect(await screen.findByTestId('report-error')).toHaveTextContent(message);
  });

  it('shows the error message when queuing the job fails, and a fallback for non-Errors', async () => {
    m.api.createReportJob.mockRejectedValueOnce(new Error('Queue is down'));
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('report-generate'));
    expect(await screen.findByTestId('report-error')).toHaveTextContent('Queue is down');

    m.api.createReportJob.mockRejectedValueOnce('boom');
    await user.click(screen.getByTestId('report-generate'));
    await waitFor(() => expect(screen.getByTestId('report-error')).toHaveTextContent('The report could not be generated'));
  });

  it('ignores a second click while generating', async () => {
    let release: (v: unknown) => void = () => {};
    m.api.createReportJob.mockReturnValue(new Promise((r) => { release = r; }));
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('report-generate'));

    await waitFor(() => expect(phase()).toBe('generating'));
    expect(screen.getByTestId('report-generate')).toBeDisabled();
    expect(screen.getByTestId('report-status')).toHaveTextContent('Generating...');
    await user.click(screen.getByTestId('report-generate'));
    expect(m.api.createReportJob).toHaveBeenCalledTimes(1);

    m.api.getReport.mockResolvedValue({ report: meta() });
    await act(async () => { release({ job: job() }); });
    expect(await screen.findByTestId('report-result')).toBeInTheDocument();
  });

  it('polls a queued job until it succeeds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    m.api.createReportJob.mockResolvedValue({ job: job({ status: 'QUEUED', reportId: null }) });
    m.api.getReportJob
      .mockResolvedValueOnce({ job: job({ status: 'RUNNING', reportId: null }) })
      .mockResolvedValueOnce({ job: job() });
    m.api.getReport.mockResolvedValue({ report: meta() });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await user.click(screen.getByTestId('report-generate'));

    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    expect(await screen.findByTestId('report-result')).toBeInTheDocument();
    expect(m.api.getReportJob).toHaveBeenCalledTimes(2);
    expect(m.api.getReportJob).toHaveBeenCalledWith('job-1');
  });

  it('gives up polling after five minutes and offers "Check status"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    m.api.createReportJob.mockResolvedValue({ job: job({ status: 'QUEUED', reportId: null }) });
    m.api.getReportJob.mockResolvedValue({ job: job({ status: 'RUNNING', reportId: null }) });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await user.click(screen.getByTestId('report-generate'));

    for (let i = 0; i < 100; i += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      if (phase() === 'waiting') break;
    }
    expect(phase()).toBe('waiting');
    expect(screen.getByTestId('report-error')).toHaveTextContent('still processing');
    expect(screen.getByTestId('report-generate')).toHaveTextContent('Check status');
  });

  it('stops following a job when the panel unmounts', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    m.api.createReportJob.mockResolvedValue({ job: job({ status: 'QUEUED', reportId: null }) });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { unmount } = setup();
    await user.click(screen.getByTestId('report-generate'));
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(m.api.getReportJob).not.toHaveBeenCalled();
    expect(m.api.getReport).not.toHaveBeenCalled();
  });
});

describe('ReportPanel resuming a saved job', () => {
  it('loads the report straight away when the saved job already has a report id', async () => {
    sessionStorage.setItem('report-job:team:t1', JSON.stringify({ jobId: 'job-1', reportId: 'rep-1' }));
    m.api.getReport.mockResolvedValue({ report: meta() });
    setup();

    expect(await screen.findByTestId('report-result')).toBeInTheDocument();
    expect(m.api.getReport).toHaveBeenCalledWith('rep-1');
    expect(m.api.createReportJob).not.toHaveBeenCalled();
  });

  it('re-checks a saved job that has no report yet', async () => {
    sessionStorage.setItem('report-job:team:t1', JSON.stringify({ jobId: 'job-9' }));
    m.api.getReportJob.mockResolvedValue({ job: job({ id: 'job-9', reportId: 'rep-9' }) });
    m.api.getReport.mockResolvedValue({ report: meta({ id: 'rep-9' }) });
    setup();

    expect(await screen.findByTestId('report-result')).toHaveAttribute('data-report-id', 'rep-9');
    expect(m.api.getReportJob).toHaveBeenCalledWith('job-9');
  });

  it('forgets a saved job that is gone (404) and goes back to a failed state', async () => {
    sessionStorage.setItem('report-job:team:t1', JSON.stringify({ jobId: 'old' }));
    m.api.getReportJob.mockRejectedValue(new m.ApiError(404, 'Not found'));
    setup();

    expect(await screen.findByTestId('report-error')).toHaveTextContent('Not found');
    expect(phase()).toBe('failed');
    expect(sessionStorage.getItem('report-job:team:t1')).toBeNull();
  });

  it('keeps the saved job after a transient error and resumes it from "Check status"', async () => {
    sessionStorage.setItem('report-job:team:t1', JSON.stringify({ jobId: 'job-1' }));
    m.api.getReportJob.mockRejectedValueOnce(new Error('Network down'));
    const user = userEvent.setup();
    setup();

    expect(await screen.findByTestId('report-error')).toHaveTextContent('Network down');
    expect(phase()).toBe('waiting');
    expect(screen.getByTestId('report-generate')).toHaveTextContent('Check status');

    m.api.getReportJob.mockResolvedValueOnce({ job: job() });
    m.api.getReport.mockResolvedValue({ report: meta() });
    await user.click(screen.getByTestId('report-generate'));
    expect(await screen.findByTestId('report-result')).toBeInTheDocument();
    expect(m.api.getReportJob).toHaveBeenLastCalledWith('job-1');
    expect(m.api.createReportJob).not.toHaveBeenCalled();
  });

  it('resumes the same job from "Check status" once it was remembered in this session', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    m.api.createReportJob.mockResolvedValue({ job: job({ status: 'QUEUED', reportId: null }) });
    m.api.getReportJob.mockRejectedValueOnce(new Error('Network down'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup();
    await user.click(screen.getByTestId('report-generate'));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    expect(await screen.findByTestId('report-error')).toHaveTextContent('Network down');
    expect(phase()).toBe('waiting');

    m.api.getReportJob.mockResolvedValueOnce({ job: job() });
    m.api.getReport.mockResolvedValue({ report: meta() });
    await user.click(screen.getByTestId('report-generate'));
    expect(await screen.findByTestId('report-result')).toBeInTheDocument();
    expect(m.api.createReportJob).toHaveBeenCalledTimes(1);
  });

  it('ignores corrupt saved data and unavailable storage', async () => {
    sessionStorage.setItem('report-job:team:t1', '{not json');
    setup();
    expect(phase()).toBe('ready');

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    setup();
    expect(screen.getAllByTestId('panel').every((el) => el.getAttribute('data-phase') === 'ready')).toBe(true);
  });

  it('still follows the job when storage writes are blocked', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('quota'); });
    m.api.createReportJob.mockResolvedValue({ job: job() });
    m.api.getReport.mockResolvedValue({ report: meta() });
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('report-generate'));
    expect(await screen.findByTestId('report-result')).toBeInTheDocument();
  });
});

describe('ReportPanel downloads', () => {
  beforeEach(() => {
    m.api.createReportJob.mockResolvedValue({ job: job() });
    m.api.getReport.mockResolvedValue({ report: meta() });
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
  });

  it('downloads a file with a dated name and revokes the object URL', async () => {
    const blob = new Blob(['pdf']);
    m.api.fetchReportFile.mockResolvedValue(blob);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('report-generate'));
    await user.click(await screen.findByTestId('report-download-pdf'));

    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(m.api.fetchReportFile).toHaveBeenCalledWith('rep-1', 'PDF');
    expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
    const anchor = click.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toBe('team-report-20260301.pdf');
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x'), { timeout: 2000 });
  });

  it('dates the file by the Kolkata day the page shows, not the UTC day', async () => {
    m.api.getReport.mockResolvedValue({ report: meta({ generatedAt: '2026-03-01T20:00:00.000Z' }) });
    m.api.fetchReportFile.mockResolvedValue(new Blob(['pdf']));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('report-generate'));
    await user.click(await screen.findByTestId('report-download-pdf'));

    await waitFor(() => expect(click).toHaveBeenCalled());
    expect((click.mock.contexts.at(-1) as HTMLAnchorElement).download).toBe('team-report-20260302.pdf');
  });

  it('shows the download error and re-enables the buttons', async () => {
    m.api.fetchReportFile.mockRejectedValueOnce(new Error('File missing'));
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByTestId('report-generate'));
    await user.click(await screen.findByTestId('report-download-pdf'));
    expect(await screen.findByTestId('report-download-error')).toHaveTextContent('File missing');
    expect(screen.getByTestId('report-download-pdf')).toBeEnabled();

    m.api.fetchReportFile.mockRejectedValueOnce('nope');
    await user.click(screen.getByTestId('report-download-pdf'));
    await waitFor(() => expect(screen.getByTestId('report-download-error')).toHaveTextContent('The download failed'));
  });
});

describe('SavedReports', () => {
  it('shows saved student reports and download controls, with no generate action', async () => {
    m.api.listReports.mockResolvedValue({ reports: [meta()] });
    render(<SavedReports teamId="t1" testId="saved" empty="No reports yet" />);
    expect(await screen.findByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText(/Student A/)).toBeInTheDocument();
    expect(screen.getByTestId('report-download-pdf')).toBeInTheDocument();
    expect(screen.queryByTestId('report-generate')).not.toBeInTheDocument();
    expect(m.api.listReports).toHaveBeenCalledWith('t1');
  });

  it('lets the user retry a failed history load', async () => {
    m.api.listReports.mockRejectedValueOnce(new Error('Network down')).mockResolvedValueOnce({ reports: [] });
    render(<SavedReports testId="saved" empty="No reports yet" />);
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load the saved reports.");
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No reports yet')).toBeInTheDocument();
  });
});
