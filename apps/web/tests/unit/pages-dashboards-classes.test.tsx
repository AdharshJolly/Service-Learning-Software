import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const { mockApi, MockApiError, push } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    MockApiError,
    push: vi.fn(),
    mockApi: {
      getCycles: vi.fn(),
      getTeams: vi.fn(),
      getStudents: vi.fn(),
      getFaculty: vi.fn(),
      getTeamChangeRequests: vi.fn(),
      getFacultyOverview: vi.fn(),
      getClasses: vi.fn(),
      createClassGroup: vi.fn(),
      deleteClassGroup: vi.fn(),
      setStudentGroup: vi.fn(),
      setFacultyClassAssignments: vi.fn(),
    },
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));
const stableRouter = { push };
vi.mock('next/navigation', () => ({ useRouter: () => stableRouter }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock('@/components/admin/create-cycle-dialog', () => ({
  CreateCycleDialog: ({ onCreated }: { onCreated: () => void }) => (
    <button type="button" onClick={onCreated}>Mock create cycle</button>
  ),
}));
vi.mock('@/components/reports/report-panel', () => ({
  ReportPanel: ({ title }: { title: string }) => <div>{title} panel</div>,
}));

import AdminDashboard from '@/app/admin/dashboard/page';
import FacultyDashboard from '@/app/faculty/dashboard/page';
import AdminClassesPage from '@/app/admin/classes/page';

beforeEach(() => {
  vi.clearAllMocks();
  mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [], pendingCount: 0 });
});

const cycle = (over: Record<string, unknown> = {}) => ({
  id: 'c1', name: 'Spring 2026', academicYear: '2025-26', department: 'Computer Science', status: 'ACTIVE', ...over,
});
const team = (over: Record<string, unknown> = {}) => ({ id: 't1', name: 'Team Alpha', cycleId: 'c1', ...over });

describe('AdminDashboard', () => {
  const loadOk = (teams: unknown[] = [team()], cycles: unknown[] = [cycle()]) => {
    mockApi.getCycles.mockResolvedValue({ cycles });
    mockApi.getTeams.mockResolvedValue({ teams });
    mockApi.getStudents.mockResolvedValue({ students: [{}, {}, {}] });
    mockApi.getFaculty.mockResolvedValue({ faculty: [{}, {}] });
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [], pendingCount: 0 });
  };

  it('shows the pending team-request count on the review link', async () => {
    loadOk();
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [], pendingCount: 3 });
    render(<AdminDashboard />);
    expect((await screen.findByTestId('pending-requests-count')).textContent).toBe('3 pending');
  });

  it('shows cycles, recent teams and the summary counts', async () => {
    loadOk([team(), team({ id: 't2', name: 'Team Beta', cycleId: 'gone' })]);
    render(<AdminDashboard />);

    expect((await screen.findAllByText('Spring 2026')).length).toBeGreaterThan(0);
    expect(screen.getByText('2025-26')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Team Alpha' })).toHaveAttribute('href', '/admin/teams/t1');
    expect(screen.getByText('Unknown cycle')).toBeInTheDocument();
    expect(screen.getByText('Latest 2 of 2')).toBeInTheDocument();
    expect(screen.getByText('Current: Spring 2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage accounts' })).toHaveAttribute('href', '/admin/users');
  });

  it('shows empty states when there are no cycles or teams', async () => {
    loadOk([], []);
    render(<AdminDashboard />);

    expect(await screen.findByText('No cycles yet')).toBeInTheDocument();
    expect(screen.getByText('No teams yet')).toBeInTheDocument();
    expect(screen.queryByText('Teams per cycle')).not.toBeInTheDocument();
  });

  it('reloads after a cycle is created', async () => {
    loadOk();
    const user = userEvent.setup();
    render(<AdminDashboard />);
    await screen.findAllByText('Spring 2026');

    await user.click(screen.getByRole('button', { name: 'Mock create cycle' }));
    await waitFor(() => expect(mockApi.getCycles).toHaveBeenCalledTimes(2));
  });

  it('shows an error with retry, then recovers', async () => {
    mockApi.getCycles.mockRejectedValueOnce(new Error('boom'));
    mockApi.getTeams.mockResolvedValue({ teams: [] });
    mockApi.getStudents.mockResolvedValue({ students: [] });
    mockApi.getFaculty.mockResolvedValue({ faculty: [] });
    const user = userEvent.setup();
    render(<AdminDashboard />);

    expect(await screen.findByText(/Failed to load dashboard data/)).toBeInTheDocument();
    mockApi.getCycles.mockResolvedValue({ cycles: [cycle()] });
    await user.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect((await screen.findAllByText('Spring 2026')).length).toBeGreaterThan(0);
  });

  it('redirects to login on a 401', async () => {
    mockApi.getCycles.mockRejectedValue(new MockApiError(401, 'Unauthorized'));
    mockApi.getTeams.mockResolvedValue({ teams: [] });
    mockApi.getStudents.mockResolvedValue({ students: [] });
    mockApi.getFaculty.mockResolvedValue({ faculty: [] });
    render(<AdminDashboard />);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/login'));
  });
});

describe('FacultyDashboard', () => {
  const overview = (over: Record<string, unknown> = {}) => ({
    summary: { totalTeams: 2, activeProjects: 1, teamsWithoutActiveProject: 1, pendingReviews: 1, teamsNeedingAttention: 1 },
    attention: [
      { teamId: 't1', teamName: 'Team Alpha', projectTitle: 'Clean Water', code: 'WEEKLY_UPDATE_UNREVIEWED', message: 'Week 3 is waiting', weekNumber: 3, since: '2026-03-01T00:00:00.000Z' },
      { teamId: 't2', teamName: 'Team Beta', projectTitle: null, code: 'NO_PROJECT', message: 'No project yet', weekNumber: null, since: null },
    ],
    teams: [
      {
        teamId: 't1', name: 'Team Alpha', hasCommunity: true, pendingReviews: 1, lastActivityAt: '2026-03-02T00:00:00.000Z',
        project: { status: 'IN_PROGRESS', title: 'Clean Water' },
        weekly: { reviewed: 2, expected: 4, needsRevision: 1, missing: 1 },
        attention: [{}],
      },
      {
        teamId: 't2', name: 'Team Beta', hasCommunity: false, pendingReviews: 0, lastActivityAt: null,
        project: null,
        weekly: { reviewed: 0, expected: 0, needsRevision: 0, missing: 0 },
        attention: [],
      },
    ],
    ...over,
  });

  it('groups the attention count by team when a team has several items', async () => {
    const item = (teamId: string, code: string) => ({ teamId, teamName: `Team ${teamId}`, projectTitle: null, code, message: 'm', weekNumber: null, since: null });
    mockApi.getFacultyOverview.mockResolvedValue(overview({ attention: [item('t1', 'NO_PROJECT'), item('t1', 'WEEKLY_UPDATE_MISSING'), item('t2', 'NO_PROJECT')] }));
    render(<FacultyDashboard />);
    expect(await screen.findByText('3 items need attention across 2 teams')).toBeInTheDocument();
  });

  it('says "across 1 team" when every item belongs to one team', async () => {
    const item = (code: string) => ({ teamId: 't1', teamName: 'Team t1', projectTitle: null, code, message: 'm', weekNumber: null, since: null });
    mockApi.getFacultyOverview.mockResolvedValue(overview({ attention: [item('NO_PROJECT'), item('WEEKLY_UPDATE_MISSING')] }));
    render(<FacultyDashboard />);
    expect(await screen.findByText('2 items need attention across 1 team')).toBeInTheDocument();
  });

  it('shows attention items, teams and summary stats', async () => {
    mockApi.getFacultyOverview.mockResolvedValue(overview());
    render(<FacultyDashboard />);

    expect((await screen.findAllByText('Needs attention')).length).toBeGreaterThan(0);
    expect(screen.getByText('2 items need attention')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review weekly update' })).toHaveAttribute('href', '/faculty/teams/t1#week-3');
    expect(screen.getByRole('link', { name: 'View project setup' })).toHaveAttribute('href', '/faculty/teams/t2#project-review');
    expect(screen.getAllByTestId('team-community').map((n) => n.textContent)).toEqual(['Community registered', 'Community: n/a']);
    expect(screen.getAllByTestId('team-weekly')[0]!.textContent).toContain('2/4 reviewed, 1 awaiting review, 1 in revision, 1 missing');
    expect(screen.getByText('No project yet', { selector: 'span.text-sm' })).toBeInTheDocument();
    expect(screen.getByText('No activity yet')).toBeInTheDocument();
    expect(screen.getByText('1 without an active project')).toBeInTheDocument();
    expect(screen.getByTestId('stat-pending-reviews')).toHaveTextContent('Pending weekly reviews');
    expect(screen.getByTestId('stat-needs-attention')).toHaveTextContent('Teams needing attention');
    expect(screen.getByRole('link', { name: /Student-generated reports/ })).toHaveAttribute('href', '/faculty/reports');
  });

  it('says so when nothing needs attention and when the project has no community', async () => {
    const data = overview({ attention: [] });
    (data.teams[1] as { project: unknown }).project = { status: 'IN_PROGRESS', title: 'Wells' };
    mockApi.getFacultyOverview.mockResolvedValue(data);
    render(<FacultyDashboard />);

    expect(await screen.findByText('Nothing needs your attention right now.')).toBeInTheDocument();
    expect(screen.getByText('No community yet')).toBeInTheDocument();
  });

  it('finds the 30th assignment and restores search and page when the dashboard remounts', async () => {
    const data = overview();
    const teams = Array.from({ length: 30 }, (_, index) => ({
      ...data.teams[0], teamId: `t${index + 1}`, name: `Team ${index + 1}`, lastActivityAt: null,
    }));
    mockApi.getFacultyOverview.mockResolvedValue({ ...data, teams, summary: { ...data.summary, totalTeams: 30 } });
    const user = userEvent.setup();
    const originalUrl = window.location.href;
    try {
      const dashboard = render(<FacultyDashboard />);
      await user.click(await screen.findByRole('button', { name: 'Browse all 30 teams here' }));
      expect(screen.getByRole('searchbox', { name: 'Search teams' })).toHaveFocus();
      await user.click(screen.getByRole('button', { name: 'Next page' }));
      await user.click(screen.getByRole('button', { name: 'Next page' }));
      expect(screen.getByRole('link', { name: 'Team 30', exact: true })).toHaveAttribute('href', '/faculty/teams/t30');
      dashboard.unmount();
      render(<FacultyDashboard />);
      expect(await screen.findByText('Page 3 of 3')).toBeInTheDocument();
      await user.type(screen.getByRole('searchbox', { name: 'Search teams' }), 'Team 30');
      expect(screen.getAllByTestId('overview-team')).toHaveLength(1);
    } finally {
      window.history.replaceState(null, '', originalUrl);
    }
  });

  it('shows the empty state when no teams are assigned', async () => {
    mockApi.getFacultyOverview.mockResolvedValue(overview({
      teams: [], attention: [],
      summary: { totalTeams: 0, activeProjects: 0, teamsWithoutActiveProject: 0, pendingReviews: 0, teamsNeedingAttention: 0 },
    }));
    render(<FacultyDashboard />);

    expect(await screen.findByText('No teams assigned')).toBeInTheDocument();
    expect(screen.getByTestId('stat-total-teams')).toHaveTextContent('0');
    expect(screen.queryByText('Weekly review status')).not.toBeInTheDocument();
  });

  it('shows access denied on a 403', async () => {
    mockApi.getFacultyOverview.mockRejectedValue(new MockApiError(403, 'Forbidden'));
    render(<FacultyDashboard />);
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
  });

  it('redirects to login on a 401', async () => {
    mockApi.getFacultyOverview.mockRejectedValue(new MockApiError(401, 'Unauthorized'));
    render(<FacultyDashboard />);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/login'));
  });

  it('shows an error with retry', async () => {
    mockApi.getFacultyOverview.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    render(<FacultyDashboard />);

    expect(await screen.findByText(/Failed to load dashboard data/)).toBeInTheDocument();
    mockApi.getFacultyOverview.mockResolvedValue(overview());
    await user.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect((await screen.findAllByText('Needs attention')).length).toBeGreaterThan(0);
  });
});

describe('AdminClassesPage', () => {
  const classRow = () => ({
    className: '3BCA A',
    studentCount: 2,
    groups: [{ id: 'g1', name: 'G1', studentCount: 1 }],
    faculty: [
      { assignmentId: 'a1', facultyId: 'f1', name: 'Dr. Rao', groupId: null },
      { assignmentId: 'a2', facultyId: 'f2', name: 'Dr. Iyer', groupId: 'g1' },
    ],
    students: [
      { id: 's1', name: 'Asha', rollNumber: 'R1', teamName: 'Team Alpha', groupId: 'g1' },
      { id: 's2', name: 'Ben', rollNumber: 'R2', teamName: 'Team Alpha', groupId: null },
    ],
  });

  const loadOk = () => {
    mockApi.getCycles.mockResolvedValue({ cycles: [cycle()] });
    mockApi.getFaculty.mockResolvedValue({ faculty: [{ id: 'f1', name: 'Dr. Rao' }, { id: 'f2', name: 'Dr. Iyer' }, { id: 'f3', name: 'Dr. Nair' }] });
    mockApi.getClasses.mockResolvedValue({ classes: [classRow()] });
    mockApi.createClassGroup.mockResolvedValue({ group: { id: 'g2', name: 'G2' } });
    mockApi.deleteClassGroup.mockResolvedValue({});
    mockApi.setStudentGroup.mockImplementation(async (studentId: string, groupId: string | null) => ({ studentId, groupId }));
    mockApi.setFacultyClassAssignments.mockResolvedValue({});
  };

  it('lists classes with groups, faculty and students', async () => {
    loadOk();
    render(<AdminClassesPage />);

    expect(await screen.findByText('3BCA A')).toBeInTheDocument();
    expect(mockApi.getClasses).toHaveBeenCalledWith('c1');
    expect(screen.getByText('2 students')).toBeInTheDocument();
    expect(screen.getByText('Dr. Rao, Whole class')).toBeInTheDocument();
    expect(screen.getByText('Dr. Iyer, Group G1')).toBeInTheDocument();
    expect(screen.getByLabelText('Group for Asha')).toHaveValue('g1');
  });

  it('shows the empty state when there are no cycles', async () => {
    mockApi.getCycles.mockResolvedValue({ cycles: [] });
    mockApi.getFaculty.mockResolvedValue({ faculty: [] });
    render(<AdminClassesPage />);
    expect(await screen.findByText('No classes yet')).toBeInTheDocument();
  });

  it('creates a group and ignores a blank name', async () => {
    loadOk();
    const user = userEvent.setup();
    render(<AdminClassesPage />);
    await screen.findByText('3BCA A');

    await user.click(screen.getByRole('button', { name: 'Add group' }));
    expect(mockApi.createClassGroup).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('New group in 3BCA A'), '  G2 ');
    await user.click(screen.getByRole('button', { name: 'Add group' }));
    await waitFor(() => expect(mockApi.createClassGroup).toHaveBeenCalledWith({ cycleId: 'c1', className: '3BCA A', name: 'G2' }));
    expect(await screen.findByText('Created group G2.')).toBeInTheDocument();
    // The new group is added locally; the class list is not fetched again.
    expect(screen.getByLabelText('Delete group G2')).toBeInTheDocument();
    expect(mockApi.getClasses).toHaveBeenCalledTimes(1);
  });

  it('deletes a group after confirmation', async () => {
    loadOk();
    const user = userEvent.setup();
    render(<AdminClassesPage />);
    await screen.findByText('3BCA A');

    await user.click(screen.getByLabelText('Delete group G1'));
    expect(await screen.findByText('Delete group G1?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete group' }));
    await waitFor(() => expect(mockApi.deleteClassGroup).toHaveBeenCalledWith('g1'));
    expect(await screen.findByText('Deleted group G1.')).toBeInTheDocument();
    // Removed locally with its faculty allotment (mirrors the FK cascade); no refetch.
    expect(screen.queryByLabelText('Delete group G1')).not.toBeInTheDocument();
    expect(screen.queryByText('Dr. Iyer, Group G1')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Group for Asha')).toHaveValue('');
    expect(mockApi.getClasses).toHaveBeenCalledTimes(1);
  });

  it('allots a faculty to the whole class and to a group', async () => {
    loadOk();
    const user = userEvent.setup();
    render(<AdminClassesPage />);
    await screen.findByText('3BCA A');

    const pick = screen.getByLabelText('Faculty to allot to 3BCA A');
    expect(screen.getByRole('button', { name: 'Whole class' })).toBeDisabled();

    await user.selectOptions(pick, 'f3');
    await user.click(screen.getByRole('button', { name: 'Whole class' }));
    await waitFor(() => expect(mockApi.setFacultyClassAssignments).toHaveBeenCalledWith({
      cycleId: 'c1', facultyId: 'f3', assignments: [{ className: '3BCA A', groupId: null }],
    }));
    expect(await screen.findByText('Allotted the whole class.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Faculty to allot to 3BCA A'), 'f1');
    await user.click(screen.getByRole('button', { name: 'Group G1' }));
    await waitFor(() => expect(mockApi.setFacultyClassAssignments).toHaveBeenLastCalledWith({
      cycleId: 'c1', facultyId: 'f1',
      assignments: [{ className: '3BCA A', groupId: null }, { className: '3BCA A', groupId: 'g1' }],
    }));
  });

  it('removes an allotment, keeping the faculty other allotments', async () => {
    loadOk();
    const user = userEvent.setup();
    render(<AdminClassesPage />);
    await screen.findByText('3BCA A');

    await user.click(screen.getByLabelText('Remove Dr. Iyer from 3BCA A'));
    await waitFor(() => expect(mockApi.setFacultyClassAssignments).toHaveBeenCalledWith({
      cycleId: 'c1', facultyId: 'f2', assignments: [],
    }));
    expect(await screen.findByText('Removed Dr. Iyer.')).toBeInTheDocument();
  });

  it('moves a student to another group', async () => {
    loadOk();
    const user = userEvent.setup();
    render(<AdminClassesPage />);
    await screen.findByText('3BCA A');

    await user.selectOptions(screen.getByLabelText('Group for Ben'), 'g1');
    await waitFor(() => expect(mockApi.setStudentGroup).toHaveBeenCalledWith('s2', 'g1'));
    expect(await screen.findByText('Updated Ben.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Group for Asha'), '');
    await waitFor(() => expect(mockApi.setStudentGroup).toHaveBeenCalledWith('s1', null));
    await waitFor(() => expect(screen.getByLabelText('Group for Asha')).toHaveValue(''));
    expect(screen.getByLabelText('Group for Ben')).toHaveValue('g1');
    expect(mockApi.getClasses).toHaveBeenCalledTimes(1);
  });

  it('shows the API message when an action fails, and a fallback otherwise', async () => {
    loadOk();
    mockApi.setStudentGroup.mockRejectedValueOnce(new MockApiError(409, 'Group is locked'));
    const user = userEvent.setup();
    render(<AdminClassesPage />);
    await screen.findByText('3BCA A');

    await user.selectOptions(screen.getByLabelText('Group for Ben'), 'g1');
    expect(await screen.findByText('Group is locked')).toBeInTheDocument();

    mockApi.setStudentGroup.mockRejectedValueOnce(new Error('network'));
    await user.selectOptions(screen.getByLabelText('Group for Ben'), 'g1');
    expect(await screen.findByText('That did not work.')).toBeInTheDocument();
  });

  it('shows a load error with retry', async () => {
    mockApi.getCycles.mockRejectedValue(new MockApiError(500, 'Server down'));
    mockApi.getFaculty.mockResolvedValue({ faculty: [] });
    render(<AdminClassesPage />);
    expect(await screen.findByText('Server down')).toBeInTheDocument();
  });

  it('falls back to a generic load message', async () => {
    mockApi.getCycles.mockRejectedValue(new Error('x'));
    mockApi.getFaculty.mockResolvedValue({ faculty: [] });
    render(<AdminClassesPage />);
    expect(await screen.findByText('Failed to load.')).toBeInTheDocument();
  });
});
