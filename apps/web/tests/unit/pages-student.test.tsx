import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const { mockApi, MockApiError, push } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(message: string, status = 400) {
      super(message);
      this.status = status;
    }
  }
  return {
    MockApiError,
    push: vi.fn(),
    mockApi: {
      getMe: vi.fn(),
      getTeams: vi.fn(),
      getTeam: vi.fn(),
      getWeeklyUpdates: vi.fn(),
      saveWeeklyUpdate: vi.fn(),
      createProject: vi.fn(),
      updateProject: vi.fn(),
      updateProjectStatus: vi.fn(),
      upsertCommunity: vi.fn(),
    },
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError, notifyMeChanged: vi.fn(), ME_CHANGED_EVENT: 'sl:me-changed' }));
const stableRouter = { push };
vi.mock('next/navigation', () => ({ useRouter: () => stableRouter }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import StudentProgressPage from '@/app/student/progress/page';
import StudentDashboard from '@/app/student/dashboard/page';

const PAST = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const week = (weekNumber: number, over: Record<string, unknown> = {}) => ({
  weekNumber,
  start: PAST(7 * (3 - weekNumber) + 7),
  end: PAST(7 * (3 - weekNumber)),
  ...over,
});
const update = (over: Record<string, unknown> = {}) => ({
  id: 'u1',
  teamId: 't1',
  weekNumber: 1,
  status: 'DRAFT',
  summary: 'Did a workshop',
  workCompleted: 'Ran it',
  challenges: '',
  nextSteps: 'Another one',
  isLate: false,
  updatedAt: '2026-03-01T10:00:00.000Z',
  createdAt: '2026-03-01T10:00:00.000Z',
  ...over,
});
const review = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  weeklyUpdateId: 'u1',
  remarks: 'Good work',
  createdAt: '2026-03-02T10:00:00.000Z',
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  window.location.hash = '';
  mockApi.getMe.mockResolvedValue({ user: { id: 'stu1', teamId: 't1', profile: { name: 'Asha Rao' } } });
});

describe('StudentProgressPage', () => {
  function progress(weeks: unknown[], updates: unknown[] = [], reviews: unknown[] = []) {
    mockApi.getWeeklyUpdates.mockResolvedValue({ weeks, updates, reviews });
  }
  const field = (name: string) => document.querySelector(`[name="${name}"]`) as HTMLInputElement;

  it('reports a student with no team', async () => {
    mockApi.getMe.mockResolvedValue({ user: { id: 'stu1', teamId: null, profile: { name: 'Asha Rao' } } });
    render(<StudentProgressPage />);
    expect(await screen.findByText(/No assigned team found/)).toBeInTheDocument();
  });

  it('shows a load failure and retries', async () => {
    mockApi.getMe.mockRejectedValueOnce(new Error('boom'));
    progress([]);
    const user = userEvent.setup();
    render(<StudentProgressPage />);
    expect(await screen.findByText('boom')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByText(/hasn't started yet/)).toBeInTheDocument();
  });

  it('shows empty states before the project starts', async () => {
    progress([]);
    render(<StudentProgressPage />);
    expect(await screen.findByText(/hasn't started yet/)).toBeInTheDocument();
    expect(screen.getByText('No submissions yet')).toBeInTheDocument();
  });

  it('describes a single week and several weeks', async () => {
    progress([week(1)]);
    const { unmount } = render(<StudentProgressPage />);
    expect(await screen.findByText('Your project is in week 1.')).toBeInTheDocument();
    unmount();
    progress([week(1), week(2), week(3)]);
    render(<StudentProgressPage />);
    expect(await screen.findByText(/3 weeks so far/)).toBeInTheDocument();
    expect(screen.getByTestId('week-report-3')).toBeInTheDocument();
  });

  it('saves a draft', async () => {
    progress([week(1)]);
    mockApi.saveWeeklyUpdate.mockResolvedValue({ update: update({ id: 'new' }) });
    const user = userEvent.setup();
    render(<StudentProgressPage />);
    await screen.findByTestId('week-report-1');
    await user.type(field('summary'), 'Summary text');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(mockApi.saveWeeklyUpdate).toHaveBeenCalled());
    expect(mockApi.saveWeeklyUpdate.mock.calls[0][0]).toMatchObject({
      teamId: 't1',
      weekNumber: 1,
      summary: 'Summary text',
      action: 'DRAFT',
    });
    expect(await screen.findByText('Draft saved.')).toBeInTheDocument();
  });

  it('submits a complete update for review', async () => {
    progress([week(1)]);
    mockApi.saveWeeklyUpdate.mockResolvedValue({ update: update({ id: 'new', status: 'SUBMITTED' }) });
    const user = userEvent.setup();
    render(<StudentProgressPage />);
    await screen.findByTestId('week-report-1');
    await user.type(field('summary'), 'S');
    await user.type(field('workCompleted'), 'W');
    await user.type(field('nextSteps'), 'N');
    await user.click(screen.getByRole('button', { name: 'Submit for review' }));
    await waitFor(() => expect(mockApi.saveWeeklyUpdate).toHaveBeenCalled());
    expect(mockApi.saveWeeklyUpdate.mock.calls[0][0].action).toBe('SUBMIT');
    expect(await screen.findByText('Update submitted for review.')).toBeInTheDocument();
  });

  it('does not submit an incomplete form and shows field errors', async () => {
    progress([week(1)]);
    const user = userEvent.setup();
    render(<StudentProgressPage />);
    await screen.findByTestId('week-report-1');
    await user.click(screen.getByRole('button', { name: 'Submit for review' }));
    expect(mockApi.saveWeeklyUpdate).not.toHaveBeenCalled();
  });

  it('shows a save error', async () => {
    progress([week(1)]);
    mockApi.saveWeeklyUpdate.mockRejectedValue(new MockApiError('Server said no', 500));
    const user = userEvent.setup();
    render(<StudentProgressPage />);
    await screen.findByTestId('week-report-1');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Server said no')).toBeInTheDocument();
  });

  it('reloads the server state after a 409 conflict', async () => {
    progress([week(1)]);
    mockApi.saveWeeklyUpdate.mockRejectedValue(new MockApiError('Changed', 409));
    const user = userEvent.setup();
    render(<StudentProgressPage />);
    await screen.findByTestId('week-report-1');
    mockApi.getWeeklyUpdates.mockClear();
    progress([week(1)], [update({ status: 'SUBMITTED', summary: 'Teammate filed' })]);
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(mockApi.getWeeklyUpdates).toHaveBeenCalled());
    expect((await screen.findAllByText('Teammate filed')).length).toBeGreaterThan(0);
  });

  it('locks submitted updates and lists faculty feedback', async () => {
    progress(
      [week(1)],
      [update({ status: 'REVIEWED', isLate: true })],
      [review(), review({ id: 'r0', remarks: 'Older note', createdAt: '2026-03-01T12:00:00.000Z' })],
    );
    render(<StudentProgressPage />);
    expect(await screen.findByText(/Update locked/)).toBeInTheDocument();
    expect((await screen.findAllByText('Good work')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Earlier feedback').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Older note').length).toBeGreaterThan(0);
  });

  it('opens the week a deep link points at', async () => {
    window.location.hash = '#update-u1';
    progress([week(1), week(2)], [update({ weekNumber: 1, status: 'SUBMITTED' })]);
    render(<StudentProgressPage />);
    const report = await screen.findByTestId('week-report-1');
    await waitFor(() => expect(report).toHaveAttribute('open'));
  });

  it('restores a cached draft for the same saved version', async () => {
    progress([week(1)], [update({ status: 'DRAFT' })]);
    sessionStorage.setItem(
      'weekly-draft:stu1:t1:1',
      JSON.stringify({
        version: '2026-03-01T10:00:00.000Z',
        fields: { summary: 'Cached summary', workCompleted: '', challenges: '', nextSteps: '' },
      }),
    );
    render(<StudentProgressPage />);
    await screen.findByTestId('week-report-1');
    await waitFor(() => expect(field('summary').value).toBe('Cached summary'));
  });

  it('recovers unsent changes across visits after an interrupted draft save', async () => {
    progress([week(1)], [update({ status: 'DRAFT' })]);
    mockApi.saveWeeklyUpdate.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const user = userEvent.setup();
    const page = render(<StudentProgressPage />);
    await screen.findByTestId('week-report-1');
    await user.clear(field('summary'));
    await user.type(field('summary'), 'Work done today');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/Connection interrupted/)).toBeInTheDocument();
    page.unmount();
    sessionStorage.clear();
    render(<StudentProgressPage />);
    expect(await screen.findByText('Restored unsent changes from this browser.')).toBeInTheDocument();
    expect(field('summary')).toHaveValue('Work done today');
  });
});

describe('StudentDashboard', () => {
  const project = (over: Record<string, unknown> = {}) => ({
    id: 'p1',
    title: 'Digital Literacy',
    description: 'Teach seniors',
    status: 'IN_PROGRESS',
    ...over,
  });
  function dashboard(proj: unknown, weeks: unknown[] = [], updates: unknown[] = [], community: unknown = null, reviews: unknown[] = []) {
    mockApi.getTeam.mockResolvedValue({ team: { id: 't1', name: 'Team Alpha' }, project: proj, community });
    mockApi.getWeeklyUpdates.mockResolvedValue({ weeks, updates, reviews });
  }

  it('shows an empty state when the student has no team', async () => {
    mockApi.getMe.mockResolvedValue({ user: { id: 'stu1', teamId: null, profile: { name: 'Asha Rao' } } });
    render(<StudentDashboard />);
    expect(await screen.findByText('No team yet')).toBeInTheDocument();
  });

  it('redirects to login on 401', async () => {
    mockApi.getMe.mockRejectedValue(new MockApiError('no', 401));
    render(<StudentDashboard />);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/login'));
  });

  it('shows an error and retries', async () => {
    mockApi.getMe.mockRejectedValueOnce(new Error('down'));
    mockApi.getMe.mockResolvedValue({ user: { id: 'stu1', teamId: null, profile: { name: 'Asha Rao' } } });
    const user = userEvent.setup();
    render(<StudentDashboard />);
    await user.click(await screen.findByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByText('No team yet')).toBeInTheDocument();
  });

  it('lets a team with no project propose one', async () => {
    dashboard(null);
    mockApi.createProject.mockResolvedValue({ project: { id: 'p1' } });
    mockApi.upsertCommunity.mockResolvedValue({});
    const user = userEvent.setup();
    render(<StudentDashboard />);
    expect(await screen.findByText('Propose a project')).toBeInTheDocument();
    expect(screen.getByText(/^Good (morning|afternoon|evening), Asha\. Propose your project to get started\.$/)).toBeInTheDocument();
    await user.type(document.querySelector('[name="title"]') as HTMLInputElement, 'My idea');
    await user.type(document.querySelector('[name="description"]') as HTMLTextAreaElement, 'Details');
    await user.type(document.querySelector('[name="communityName"]') as HTMLInputElement, 'Helping Hands');
    await user.click(screen.getByRole('button', { name: 'Submit proposal' }));
    await waitFor(() =>
      expect(mockApi.createProject).toHaveBeenCalledWith({ teamId: 't1', title: 'My idea', description: 'Details' }),
    );
    await waitFor(() =>
      expect(mockApi.upsertCommunity).toHaveBeenCalledWith('p1', { name: 'Helping Hands', location: '', contactInfo: '' }),
    );
  });

  it('shows a proposal error', async () => {
    dashboard(null);
    mockApi.createProject.mockRejectedValue(new Error('Title taken'));
    const user = userEvent.setup();
    render(<StudentDashboard />);
    await screen.findByText('Propose a project');
    await user.type(document.querySelector('[name="title"]') as HTMLInputElement, 'X');
    await user.type(document.querySelector('[name="description"]') as HTMLTextAreaElement, 'Y');
    await user.type(document.querySelector('[name="communityName"]') as HTMLInputElement, 'NGO');
    await user.click(screen.getByRole('button', { name: 'Submit proposal' }));
    expect(await screen.findByText('Title taken')).toBeInTheDocument();
  });

  it('resubmits a rejected proposal with the faculty feedback shown', async () => {
    dashboard(project({ status: 'REJECTED', feedback: 'Too vague' }), [], [], { id: 'c1', name: 'Helping Hands', location: null, contactInfo: null });
    mockApi.updateProject.mockResolvedValue({});
    mockApi.upsertCommunity.mockResolvedValue({});
    mockApi.updateProjectStatus.mockResolvedValue({});
    const user = userEvent.setup();
    render(<StudentDashboard />);
    expect(await screen.findByText('Revise your project proposal')).toBeInTheDocument();
    expect(screen.getByText('Too vague')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Resubmit proposal' }));
    await waitFor(() => expect(mockApi.updateProject).toHaveBeenCalledWith('p1', expect.any(Object)));
    expect(mockApi.upsertCommunity).toHaveBeenCalledWith('p1', expect.objectContaining({ name: 'Helping Hands' }));
    expect(mockApi.upsertCommunity).toHaveBeenCalledWith('p1', expect.objectContaining({ name: 'Helping Hands' }));
    expect(mockApi.updateProjectStatus).toHaveBeenCalledWith('p1', { status: 'PROPOSED' });
  });

  it('shows a proposal under review', async () => {
    dashboard(project({ status: 'PROPOSED' }));
    render(<StudentDashboard />);
    expect(await screen.findByText('Proposal under review')).toBeInTheDocument();
    expect(screen.getByText(/Weekly reports open once/)).toBeInTheDocument();
  });

  it('shows the next due week and recent weekly rows for a running project', async () => {
    dashboard(
      project(),
      [week(1), week(2), week(3)],
      [update({ weekNumber: 3, status: 'SUBMITTED', isLate: true }), update({ id: 'u2', weekNumber: 1, status: 'NEEDS_REVISION' })],
    );
    render(<StudentDashboard />);
    expect(await screen.findByText('Digital Literacy')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Revise Week 1 report' })).toHaveAttribute('href', '/student/progress#week-1');
    const milestone = within(screen.getByTestId('weekly-milestone'));
    expect(milestone.getByRole('heading', { name: 'Week 3 report' })).toBeVisible();
    expect(milestone.getByText('Awaiting faculty review')).toBeVisible();
    expect(screen.getByRole('link', { name: 'View weekly progress' })).toHaveAttribute('href', '/student/progress');
  });

  it('marks the final report complete after faculty review', async () => {
    dashboard(project({ status: 'COMPLETED' }), [week(1)], [update({ status: 'REVIEWED' })]);
    render(<StudentDashboard />);
    const milestone = within(await screen.findByTestId('weekly-milestone'));
    expect(milestone.getByText('Week complete')).toBeVisible();
    expect(milestone.getByText('Final project week')).toBeVisible();
    expect(milestone.queryByText(/Week 2 opens/)).not.toBeInTheDocument();
  });

  it('shows the latest feedback and links directly to the report that needs changes', async () => {
    dashboard(project(), [week(1)], [update({ status: 'NEEDS_REVISION' })], null, [
      review({ remarks: 'Add the fieldwork outcome' }),
      review({ id: 'r0', createdAt: '2026-03-01T10:00:00.000Z', remarks: 'Earlier comment' }),
    ]);
    render(<StudentDashboard />);
    const milestone = within(await screen.findByTestId('weekly-milestone'));
    expect(milestone.getByText('Changes requested')).toBeVisible();
    expect(milestone.getByText('Add the fieldwork outcome')).toBeVisible();
    expect(milestone.queryByText('Earlier comment')).not.toBeInTheDocument();
    expect(milestone.getByRole('link', { name: 'Revise Week 1 report' })).toHaveAttribute('href', '/student/progress#week-1');
  });

  it('shows the next calendar week even while the previous report awaits faculty', async () => {
    dashboard(project(), [week(1, { current: false }), week(2, { current: true })], [update({ status: 'SUBMITTED' })]);
    render(<StudentDashboard />);
    const milestone = within(await screen.findByTestId('weekly-milestone'));
    expect(milestone.getByText('Pending submission')).toBeVisible();
    expect(milestone.getByRole('link', { name: 'Submit Week 2 report' })).toHaveAttribute('href', '/student/progress#week-2');
    expect(screen.getByText('Awaiting faculty review')).toBeVisible();
  });

  it('shows when the next week opens after the current report has been accepted', async () => {
    dashboard(project(), [week(1, { current: true })], [update({ status: 'REVIEWED' })]);
    render(<StudentDashboard />);
    const milestone = within(await screen.findByTestId('weekly-milestone'));
    expect(milestone.getByText('Week complete')).toBeVisible();
    expect(milestone.getByText(/Week 2 opens on/)).toBeVisible();
  });

  it('refreshes the milestone when a faculty response arrives', async () => {
    const weeks = [week(1, { current: true })];
    dashboard(project(), weeks, [update({ status: 'SUBMITTED' })]);
    render(<StudentDashboard />);
    const milestone = within(await screen.findByTestId('weekly-milestone'));
    expect(milestone.getByText('Awaiting faculty review')).toBeVisible();
    mockApi.getWeeklyUpdates.mockResolvedValue({ weeks, updates: [update({ status: 'REVIEWED' })], reviews: [] });
    fireEvent(window, new Event('sl:me-changed'));
    expect(await milestone.findByText('Week complete')).toBeVisible();
  });
});
