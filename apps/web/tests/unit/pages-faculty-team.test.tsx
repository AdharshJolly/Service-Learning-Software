import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { mockApi, MockApiError, push } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  return {
    mockApi: { getTeamMonitoring: vi.fn(), reviewWeeklyUpdate: vi.fn(), updateProjectStatus: vi.fn(), getFacultyOverview: vi.fn() },
    MockApiError,
    push: vi.fn(),
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));
const stableRouter = { push };
vi.mock('next/navigation', () => ({ useRouter: () => stableRouter, useParams: () => ({ id: 't1' }) }));
vi.mock('@/components/teams/change-requests-panel', () => ({
  ChangeRequestsPanel: ({ preselect }: { preselect: { studentId: string; nonce: number } | null }) => (
    <div data-testid="cr-panel">{preselect ? `${preselect.studentId}#${preselect.nonce}` : 'none'}</div>
  ),
}));
vi.mock('@/components/reports/saved-reports', () => ({ SavedReports: () => <div data-testid="report-panel" /> }));

import FacultyTeamMonitoringPage from '@/app/faculty/teams/[id]/page';

const future = new Date(Date.now() + 5 * 86400000).toISOString();
const past = new Date(Date.now() - 20 * 86400000).toISOString();
const pastStart = new Date(Date.now() - 27 * 86400000).toISOString();

function week(n: number, progress: string, over: Record<string, unknown> = {}) {
  return {
    week: { weekNumber: n, start: pastStart, end: n === 1 ? past : future },
    progress,
    late: false,
    update: null,
    review: null,
    ...over,
  };
}

function submittedUpdate(id = 'u1', over: Record<string, unknown> = {}) {
  return {
    id,
    status: 'SUBMITTED',
    submittedAt: past,
    summary: 'Sum text',
    workCompleted: 'Did things',
    challenges: '',
    nextSteps: 'Next things',
    ...over,
  };
}

function monitoring(over: Record<string, unknown> = {}) {
  return {
    team: { id: 't1', name: 'Team Alpha', cycle: { name: 'Cycle 1', academicYear: '2026' } },
    attention: [],
    project: {
      id: 'p1',
      title: 'Clean Water',
      description: 'Desc',
      status: 'PROPOSED',
      feedback: null,
      history: [],
    },
    community: null,
    availableTransitions: ['APPROVED', 'REJECTED'],
    members: [{ id: 'm1', name: 'Asha', rollNumber: 'R1', className: '3A', isLeader: true }],
    faculty: [{ id: 'f1', name: 'Dr Rao' }],
    weekly: {
      summary: { expected: 1, reviewed: 0, submitted: 0, needsRevision: 0, missing: 0 },
      weeks: [],
    },
    fieldWork: { visitCount: 0, evidenceCount: 0, lastVisitAt: null, recentVisits: [] },
    recentActivity: [],
    ...over,
  };
}

function renderPage(section?: string) {
  if (section) window.history.replaceState(null, '', '#' + section);
  return render(<FacultyTeamMonitoringPage />);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.location.hash = '';
});

describe('FacultyTeamMonitoringPage', () => {
  it('renders the header, empty attention, project, team and empty sections', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(monitoring());
    renderPage();
    expect(await screen.findByText('Team Alpha')).toBeInTheDocument();
    expect(screen.getByText(/Monitoring, Cycle 1/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing needs your attention/)).toBeInTheDocument();
    expect(screen.getByText('Clean Water')).toBeInTheDocument();
    expect(screen.getByText('Not registered yet.')).toBeInTheDocument();
    expect(screen.getByText('Asha')).toBeInTheDocument();
    expect(screen.getByText('Leader')).toBeInTheDocument();
    expect(screen.getByText('Dr Rao')).toBeInTheDocument();
    expect(screen.getByText('No weeks yet')).toBeInTheDocument();
    expect(screen.getByText('No field visits')).toBeInTheDocument();
    expect(screen.getByText('No activity yet.')).toBeInTheDocument();
  });

  it('hands a roster member to the change-request panel, once per click', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(monitoring());
    const user = userEvent.setup();
    renderPage('team-roster');
    const button = await screen.findByRole('button', { name: 'Request team change for Asha' });
    expect(screen.getByTestId('cr-panel')).toHaveTextContent('none');
    await user.click(button);
    expect(screen.getByTestId('cr-panel')).toHaveTextContent('m1#1');
    await user.click(button);
    expect(screen.getByTestId('cr-panel')).toHaveTextContent('m1#2');
  });

  it('shows the no-cycle, no-member, no-faculty and no-project variants', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(
      monitoring({
        team: { id: 't1', name: 'Solo', cycle: null },
        project: null,
        members: [],
        faculty: [],
      }),
    );
    renderPage();
    expect((await screen.findAllByText('No project yet')).length).toBeGreaterThan(0);
    expect(screen.getByText('No members assigned.')).toBeInTheDocument();
    expect(screen.getByText('None')).toBeInTheDocument();
    expect(screen.getByText('Monitoring')).toBeInTheDocument();
  });

  it('lists attention items with and without a since date', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(
      monitoring({
        attention: [
          { code: 'A', message: 'Late update', since: past, weekNumber: 1 },
          { code: 'B', message: 'No project', since: null },
        ],
      }),
    );
    renderPage();
    const items = await screen.findAllByTestId('attention-item');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/since/i);
    expect(items[1]).not.toHaveTextContent(/since/);
  });

  it('shows the community partner details', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(
      monitoring({ community: { name: 'Village', location: 'Hill', contactInfo: 'Call 1' } }),
    );
    renderPage();
    expect(await screen.findByText('Village')).toBeInTheDocument();
    expect(screen.getByText('Hill')).toBeInTheDocument();
    expect(screen.getByText('Call 1')).toBeInTheDocument();
  });

  it('shows rejected feedback and the status history', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(
      monitoring({
        availableTransitions: [],
        project: {
          id: 'p1',
          title: 'T',
          description: 'D',
          status: 'REJECTED',
          feedback: 'Needs more detail',
          history: [
            { createdAt: past, fromStatus: null, toStatus: 'PROPOSED' },
            { createdAt: future, fromStatus: 'PROPOSED', toStatus: 'REJECTED' },
          ],
        },
      }),
    );
    renderPage();
    expect(await screen.findByText('Needs more detail')).toBeInTheDocument();
    expect(screen.getByText(/Created as Proposed/i)).toBeInTheDocument();
    expect(screen.getByText(/Proposed to Rejected/i)).toBeInTheDocument();
  });

  it('approves a project and reloads', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(monitoring());
    mockApi.updateProjectStatus.mockResolvedValue({});
    const user = userEvent.setup();
    renderPage('project-review');
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(mockApi.updateProjectStatus).toHaveBeenCalledWith('p1', { status: 'APPROVED', feedback: undefined }),
    );
    await waitFor(() => expect(mockApi.getTeamMonitoring).toHaveBeenCalledTimes(2));
  });

  it('renders start and complete actions', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(monitoring({ availableTransitions: ['IN_PROGRESS', 'COMPLETED'] }));
    mockApi.updateProjectStatus.mockResolvedValue({});
    const user = userEvent.setup();
    renderPage('project-review');
    await user.click(await screen.findByRole('button', { name: 'Start project' }));
    await waitFor(() =>
      expect(mockApi.updateProjectStatus).toHaveBeenCalledWith('p1', { status: 'IN_PROGRESS', feedback: undefined }),
    );
    expect(screen.getByRole('button', { name: 'Mark complete' })).toBeInTheDocument();
  });

  it('requires a reason to reject, then rejects with it', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(monitoring());
    mockApi.updateProjectStatus.mockResolvedValue({});
    const user = userEvent.setup();
    renderPage('project-review');
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    await user.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(await screen.findByText(/provide a reason/i)).toBeInTheDocument();
    expect(mockApi.updateProjectStatus).not.toHaveBeenCalled();

    await user.type(screen.getByPlaceholderText(/Explain what the team needs/), 'Too vague');
    await user.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    await waitFor(() =>
      expect(mockApi.updateProjectStatus).toHaveBeenCalledWith('p1', { status: 'REJECTED', feedback: 'Too vague' }),
    );
  });

  it('cancels a rejection', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(monitoring());
    const user = userEvent.setup();
    renderPage('project-review');
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Reason for rejection')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  it('shows an error when the status change fails', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(monitoring());
    mockApi.updateProjectStatus.mockRejectedValue(new Error('Nope'));
    const user = userEvent.setup();
    renderPage('project-review');
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Nope')).toBeInTheDocument();
  });

  it('shows a generic message when the status change throws a non-error', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(monitoring());
    mockApi.updateProjectStatus.mockRejectedValue('x');
    const user = userEvent.setup();
    renderPage('project-review');
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Could not change the project status')).toBeInTheDocument();
  });

  it('renders weekly rows with notes, details, reviews and late badges', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(
      monitoring({
        weekly: {
          summary: { expected: 5, reviewed: 1, submitted: 1, needsRevision: 0, missing: 1 },
          weeks: [
            week(1, 'MISSING'),
            week(2, 'NOT_STARTED'),
            week(3, 'DRAFT', { update: submittedUpdate('d1', { status: 'DRAFT', submittedAt: null }) }),
            week(4, 'SUBMITTED', { late: true, update: submittedUpdate('u4', { challenges: 'Hard' }) }),
            week(5, 'REVIEWED', {
              update: submittedUpdate('u5'),
              review: { reviewerName: 'Dr Rao', reviewedAt: past, remarks: 'Good' },
            }),
          ],
        },
      }),
    );
    renderPage('weekly-progress');
    const rows = await screen.findAllByTestId('weekly-row');
    expect(rows).toHaveLength(5);
    expect(screen.getByText('No update was submitted for this week.')).toBeInTheDocument();
    expect(screen.getByText(/has not started its update/)).toBeInTheDocument();
    expect(screen.getByText(/draft that is not marked/)).toBeInTheDocument();
    expect(screen.getByText('Hard')).toBeInTheDocument();
    expect(screen.getAllByText('None reported.').length).toBeGreaterThan(0);
    expect(screen.getByText(/"Good"/)).toBeInTheDocument();
    expect(rows.find((row) => row.id === 'week-4')).toBeVisible();
    expect(rows.find((row) => row.id === 'week-4')).toHaveAttribute('data-late', 'true');
    expect(screen.getByText(/"Good"/)).not.toBeVisible();
    await userEvent.setup().selectOptions(screen.getByLabelText('Reporting week'), '5');
    expect(screen.getByText(/"Good"/)).toBeVisible();
    expect(screen.getByText('Hard')).not.toBeVisible();
    expect(screen.getByText(/5 expected, 1 reviewed/)).toBeInTheDocument();
  });

  function reviewable() {
    return monitoring({
      weekly: {
        summary: { expected: 1, reviewed: 0, submitted: 1, needsRevision: 0, missing: 0 },
        weeks: [week(2, 'SUBMITTED', { update: submittedUpdate('u9') })],
      },
    });
  }

  it('submits a review and reloads', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(reviewable());
    mockApi.reviewWeeklyUpdate.mockResolvedValue({});
    const user = userEvent.setup();
    renderPage('weekly-progress');
    await user.click(await screen.findByRole('button', { name: 'Review' }));
    await user.type(screen.getByPlaceholderText(/constructive feedback/), 'Nice work');
    await user.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() =>
      expect(mockApi.reviewWeeklyUpdate).toHaveBeenCalledWith('u9', { remarks: 'Nice work', status: 'REVIEWED' }),
    );
    await waitFor(() => expect(mockApi.getTeamMonitoring).toHaveBeenCalledTimes(2));
  });

  async function submitReview() {
    mockApi.getTeamMonitoring.mockResolvedValue(reviewable());
    mockApi.reviewWeeklyUpdate.mockResolvedValue({});
    const user = userEvent.setup();
    renderPage('weekly-progress');
    await user.click(await screen.findByRole('button', { name: 'Review' }));
    await user.type(screen.getByPlaceholderText(/constructive feedback/), 'Nice work');
    await user.click(screen.getByRole('button', { name: 'Submit review' }));
  }
  const pendingItem = (teamId: string, teamName: string, weekNumber: number | null) => ({
    teamId, teamName, weekNumber, code: 'WEEKLY_UPDATE_UNREVIEWED', message: 'waiting', projectTitle: null, since: null,
  });

  it('offers the next pending review on another team after a decision', async () => {
    mockApi.getFacultyOverview.mockResolvedValue({
      attention: [
        pendingItem('t9', 'Team Nine', 4),
        pendingItem('t1', 'Team One', 2),
        { teamId: 't3', teamName: 'Other', code: 'NO_PROJECT', message: 'x', weekNumber: null, projectTitle: null, since: null },
      ],
    });
    await submitReview();
    const notice = await screen.findByTestId('next-review');
    expect(notice).toHaveTextContent('2 updates are still waiting for you.');
    expect(screen.getByRole('link', { name: /Next pending review: Team Nine/ })).toHaveAttribute('href', '/faculty/teams/t9#week-4');
  });

  it('points at the same team without repeating its name', async () => {
    mockApi.getFacultyOverview.mockResolvedValue({ attention: [pendingItem('t1', 'Team One', 3)] });
    await submitReview();
    expect(await screen.findByTestId('next-review')).toHaveTextContent('1 update is still waiting for you.');
    const link = screen.getByRole('link', { name: /Next pending review/ });
    expect(link).toHaveAttribute('href', '#week-3');
    expect(link).not.toHaveTextContent('Team One');
  });

  it('shows no shortcut when nothing else is waiting', async () => {
    mockApi.getFacultyOverview.mockResolvedValue({ attention: [] });
    await submitReview();
    await waitFor(() => expect(mockApi.getFacultyOverview).toHaveBeenCalled());
    expect(screen.queryByTestId('next-review')).not.toBeInTheDocument();
  });

  it('releases the form while the next-review lookup is still pending', async () => {
    mockApi.getFacultyOverview.mockReturnValue(new Promise(() => {}));
    await submitReview();
    await waitFor(() => expect(mockApi.getTeamMonitoring).toHaveBeenCalledTimes(2));
    expect(mockApi.getFacultyOverview).toHaveBeenCalled();
    // The lookup never settles, so the next review form must already be usable.
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Review' }));
    expect(screen.getByPlaceholderText(/constructive feedback/)).toBeEnabled();
    expect(document.querySelector('select[name="status"]')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Submit review' })).toBeEnabled();
    expect(screen.queryByTestId('next-review')).not.toBeInTheDocument();
  });

  it('still saves the review when the next-review lookup fails', async () => {
    mockApi.getFacultyOverview.mockRejectedValue(new Error('down'));
    await submitReview();
    await waitFor(() => expect(mockApi.getTeamMonitoring).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('next-review')).not.toBeInTheDocument();
    expect(screen.queryByText(/down/)).not.toBeInTheDocument();
  });

  it('shows a review error and lets the reviewer cancel', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(reviewable());
    mockApi.reviewWeeklyUpdate.mockRejectedValue(new Error('Review failed'));
    const user = userEvent.setup();
    renderPage('weekly-progress');
    await user.click(await screen.findByRole('button', { name: 'Review' }));
    await user.type(screen.getByPlaceholderText(/constructive feedback/), 'x');
    await user.click(screen.getByRole('button', { name: 'Submit review' }));
    expect(await screen.findByText('Review failed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Provide feedback')).not.toBeInTheDocument();
  });

  it('shows a generic review error for a non-error rejection', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(reviewable());
    mockApi.reviewWeeklyUpdate.mockRejectedValue('x');
    const user = userEvent.setup();
    renderPage('weekly-progress');
    await user.click(await screen.findByRole('button', { name: 'Review' }));
    await user.type(screen.getByPlaceholderText(/constructive feedback/), 'x');
    await user.click(screen.getByRole('button', { name: 'Submit review' }));
    expect(await screen.findByText('Could not submit the review')).toBeInTheDocument();
  });

  it('lists field visits with outcome and a truncation note', async () => {
    mockApi.getTeamMonitoring.mockResolvedValue(
      monitoring({
        fieldWork: {
          visitCount: 3,
          evidenceCount: 1,
          lastVisitAt: past,
          recentVisits: [
            {
              id: 'v1',
              title: 'Village visit',
              visitedAt: past,
              createdByName: 'Asha',
              purpose: 'Survey',
              outcome: 'Done',
              evidence: [],
            },
            {
              id: 'v2',
              title: 'Second visit',
              visitedAt: past,
              createdByName: null,
              purpose: 'Follow up',
              outcome: null,
              evidence: [],
            },
          ],
        },
        recentActivity: [{ at: past, label: 'Visit logged' }],
      }),
    );
    renderPage('field-visits');
    expect(await screen.findByText('Village visit')).toBeInTheDocument();
    expect(screen.getAllByTestId('faculty-visit')).toHaveLength(2);
    expect(screen.getByText(/recorded by Asha/)).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeVisible();
    expect(screen.getAllByText('Evidence (0)')[0]?.closest('details')).not.toHaveAttribute('open');
    expect(screen.getByText(/Showing the 2 most recent of 3 visits/)).toBeInTheDocument();
    expect(screen.getByText(/last visit/)).toBeInTheDocument();
    expect(screen.getByText('Visit logged')).toBeInTheDocument();
  });

  it('focuses the anchor named in the hash, including update- anchors', async () => {
    window.location.hash = '#update-u9';
    mockApi.getTeamMonitoring.mockResolvedValue(reviewable());
    renderPage();
    const row = (await screen.findAllByTestId('weekly-row'))[0];
    await waitFor(() => expect(document.activeElement).toBe(row));
    window.location.hash = '#visit-nothing';
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(row).toBeInTheDocument();
  });

  it('falls back to the section for unknown visit and week anchors', async () => {
    window.location.hash = '#visit-zzz';
    mockApi.getTeamMonitoring.mockResolvedValue(monitoring());
    renderPage();
    await screen.findByText('Team Alpha');
    await waitFor(() => expect(document.activeElement?.id).toBe('field-visits'));
  });

  it('sends denied users back to the dashboard', async () => {
    mockApi.getTeamMonitoring.mockRejectedValue(new MockApiError('Forbidden', 403));
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /retry|try again|back|dashboard/i }));
    expect(push).toHaveBeenCalledWith('/faculty/dashboard');
  });

  it('retries after a generic load failure', async () => {
    mockApi.getTeamMonitoring.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(monitoring());
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('boom')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByText('Team Alpha')).toBeInTheDocument();
  });

  it('uses a default message when the load error is not an Error', async () => {
    mockApi.getTeamMonitoring.mockRejectedValue('x');
    renderPage();
    expect(await screen.findByText('Failed to load team')).toBeInTheDocument();
  });
});
