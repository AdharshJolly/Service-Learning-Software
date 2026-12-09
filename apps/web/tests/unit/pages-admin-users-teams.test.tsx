import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockApi, MockApiError, stableRouter, searchState } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    mockApi: {
      getUsers: vi.fn(),
      setUserStatus: vi.fn(),
      deleteUser: vi.fn(),
      resendInvite: vi.fn(),
      resetUserPassword: vi.fn(),
      createUser: vi.fn(),
      getTeamOverview: vi.fn(),
      // The real helper pages through getTeamOverview; one page is enough here.
      getAllTeamOverview: vi.fn(),
      getCycles: vi.fn(),
    },
    MockApiError,
    stableRouter: { push: vi.fn() },
    searchState: { value: '' },
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));
vi.mock('next/navigation', () => ({
  useRouter: () => stableRouter,
  useSearchParams: () => new URLSearchParams(searchState.value),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// The mocked useSearchParams reads searchState, while the pages write the URL through history,
// so both start from the same query and the assertions read the URL.
function setQuery(value: string) {
  searchState.value = value;
  window.history.replaceState(null, '', value ? `/?${value}` : '/');
}
const urlParam = (key: string) => new URLSearchParams(window.location.search).get(key);

import AdminUsersPage from '@/app/admin/users/page';
import AdminTeamsPage from '@/app/admin/teams/page';

const user = (over: Record<string, unknown> = {}) => ({
  id: 'u1', email: 'asha@x.edu', role: 'STUDENT', status: 'ACTIVE', name: 'Asha', invited: false, ...over,
});
const usersPage = (users: unknown[], over: Record<string, unknown> = {}) => ({
  users, page: 1, pageSize: 25, total: users.length, totalPages: 1, ...over,
});

describe('admin users page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setQuery('');
    mockApi.getTeamOverview.mockResolvedValue({ teams: [], total: 0, page: 1, pageSize: 100, settings: { minTeamSize: 2, maxTeamSize: 6 } });
    mockApi.getAllTeamOverview.mockImplementation(async () => (await mockApi.getTeamOverview()).teams);
  });

  it('shows an error with retry when loading fails', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockRejectedValueOnce(new MockApiError(500, 'Boom'));
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    render(<AdminUsersPage />);
    expect(await screen.findByText('Boom')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByTestId('user-row-asha@x.edu')).toBeInTheDocument();
  });

  it('uses a generic message for non-API errors', async () => {
    mockApi.getUsers.mockRejectedValue(new Error('network'));
    render(<AdminUsersPage />);
    expect(await screen.findByText('Failed to load accounts.')).toBeInTheDocument();
  });

  it('renders rows, invited badge and pagination text', async () => {
    mockApi.getUsers.mockResolvedValue(usersPage([
      user(),
      user({ id: 'u2', email: 'bob@x.edu', name: null, invited: true }),
      user({ id: 'u3', email: 'gone@x.edu', name: 'Gone', status: 'INACTIVE' }),
    ], { total: 3 }));
    render(<AdminUsersPage />);
    expect(await screen.findByTestId('user-row-asha@x.edu')).toBeInTheDocument();
    expect(screen.getByText('Invited')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend invite to bob@x.edu' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset password for Asha' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reactivate Gone' })).toBeInTheDocument();
    expect(screen.getByText(/Showing 1.3 of 3 accounts/)).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
  });

  it('shows the empty state with a create action when nothing is filtered', async () => {
    mockApi.getUsers.mockResolvedValue(usersPage([], { total: 0 }));
    render(<AdminUsersPage />);
    expect(await screen.findByText('No accounts yet')).toBeInTheDocument();
    expect(screen.getByText('0 accounts')).toBeInTheDocument();
  });

  it('shows the filtered empty state and clears filters from the URL params', async () => {
    setQuery('q=zzz&role=ADMIN&status=INACTIVE');
    mockApi.getUsers.mockResolvedValue(usersPage([], { total: 0 }));
    render(<AdminUsersPage />);
    expect(await screen.findByText('No matching accounts')).toBeInTheDocument();
    await waitFor(() => expect(mockApi.getUsers).toHaveBeenCalledWith(expect.objectContaining({ q: 'zzz', role: 'ADMIN', status: 'INACTIVE' })));
    await userEvent.setup().click(screen.getByRole('button', { name: /clear/i }));
    expect(window.location.search).toBe('');
  });

  it('ignores filter values outside the allowed options', async () => {
    setQuery('role=HACKER&status=WEIRD&pageSize=7');
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    render(<AdminUsersPage />);
    await screen.findByTestId('user-row-asha@x.edu');
    expect(mockApi.getUsers).toHaveBeenCalledWith(expect.objectContaining({ role: '', status: '', pageSize: 25 }));
  });

  it('updates the search, role, status and page size controls', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user()], { total: 60, totalPages: 3 }));
    render(<AdminUsersPage />);
    await screen.findByTestId('user-row-asha@x.edu');
    // The input is controlled by the (mocked, static) URL params, so type one character.
    await u.type(screen.getByLabelText('Search accounts'), 'a');
    expect(urlParam('q')).toBe('a');
    await u.selectOptions(screen.getByLabelText('Filter by role'), 'FACULTY');
    expect(urlParam('role')).toBe('FACULTY');
    await u.selectOptions(screen.getByLabelText('Filter by status'), 'ACTIVE');
    expect(urlParam('status')).toBe('ACTIVE');
    await u.selectOptions(screen.getByLabelText('Rows per page'), '50');
    expect(urlParam('pageSize')).toBe('50');
    await u.click(screen.getByRole('button', { name: 'Next page' }));
    expect(urlParam('page')).toBe('2');
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  });

  it('moves back to the last page when the requested page no longer exists', async () => {
    setQuery('page=9');
    mockApi.getUsers.mockResolvedValue(usersPage([user()], { page: 2, total: 30, totalPages: 2 }));
    render(<AdminUsersPage />);
    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    expect(urlParam('page')).toBe('2');
  });

  it('deactivates an account after confirmation', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    mockApi.setUserStatus.mockResolvedValue({});
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Deactivate Asha' }));
    await u.click(await screen.findByRole('button', { name: 'Deactivate account' }));
    await waitFor(() => expect(mockApi.setUserStatus).toHaveBeenCalledWith('u1', { status: 'INACTIVE' }));
    expect(await screen.findByText('asha@x.edu is now deactivated.')).toBeInTheDocument();
    // The row flips in place; the page is not fetched again.
    expect(screen.getByRole('button', { name: 'Reactivate Asha' })).toBeInTheDocument();
    expect(mockApi.getUsers).toHaveBeenCalledTimes(1);
  });

  it('reloads a status-filtered list when a row leaves it', async () => {
    const u = userEvent.setup();
    setQuery('status=ACTIVE');
    const bob = user({ id: 'u2', email: 'bob@x.edu', name: 'Bob' });
    const cara = user({ id: 'u3', email: 'cara@x.edu', name: 'Cara' });
    mockApi.getUsers.mockResolvedValueOnce(usersPage([user(), bob], { total: 3, totalPages: 2 }));
    // The server refills the page: Cara moves up from the next page.
    mockApi.getUsers.mockResolvedValue(usersPage([bob, cara], { total: 2, totalPages: 1 }));
    mockApi.setUserStatus.mockResolvedValue({});
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Deactivate Asha' }));
    await u.click(await screen.findByRole('button', { name: 'Deactivate account' }));
    expect(await screen.findByText('asha@x.edu is now deactivated.')).toBeInTheDocument();
    expect(screen.queryByTestId('user-row-asha@x.edu')).not.toBeInTheDocument();
    expect(screen.getByTestId('user-row-cara@x.edu')).toBeInTheDocument();
    expect(mockApi.getUsers).toHaveBeenCalledTimes(2);
    expect(mockApi.getUsers).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'ACTIVE' }));
  });

  it('does not let a list request that started earlier undo a status change', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValueOnce(usersPage([user()]));
    const { rerender } = render(<AdminUsersPage />);
    await screen.findByRole('button', { name: 'Deactivate Asha' });
    // A list request is in flight (it read Asha as active) while the deactivation completes.
    let finishStale: (v: unknown) => void = () => {};
    mockApi.getUsers.mockReturnValueOnce(new Promise((r) => { finishStale = r; }));
    mockApi.getUsers.mockResolvedValue(usersPage([user({ status: 'INACTIVE' })]));
    setQuery('role=STUDENT');
    rerender(<AdminUsersPage />);
    await waitFor(() => expect(mockApi.getUsers).toHaveBeenCalledTimes(2));
    mockApi.setUserStatus.mockResolvedValue({});
    await u.click(screen.getByRole('button', { name: 'Deactivate Asha' }));
    await u.click(await screen.findByRole('button', { name: 'Deactivate account' }));
    finishStale(usersPage([user()]));
    expect(await screen.findByText('asha@x.edu is now deactivated.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Reactivate Asha' })).toBeInTheDocument();
  });

  it('deletes an account after confirmation and drops the row', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValueOnce(usersPage([user()]));
    mockApi.getUsers.mockResolvedValue(usersPage([], { total: 0 }));
    mockApi.deleteUser.mockResolvedValue({ id: 'u1', deleted: true });
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Delete Asha' }));
    expect(await screen.findByText('Delete Asha?')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Delete account' }));
    await waitFor(() => expect(mockApi.deleteUser).toHaveBeenCalledWith('u1'));
    expect(await screen.findByText('asha@x.edu was deleted.')).toBeInTheDocument();
    expect(screen.queryByTestId('user-row-asha@x.edu')).not.toBeInTheDocument();
  });

  it('keeps the dialog open and shows the reason when an account has history', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    mockApi.deleteUser.mockRejectedValue(new MockApiError(409, 'This account has recorded work; deactivate it instead'));
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Delete Asha' }));
    await u.click(await screen.findByRole('button', { name: 'Delete account' }));
    expect(await screen.findByText('This account has recorded work; deactivate it instead')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete account' })).toBeInTheDocument();
    expect(screen.getByTestId('user-row-asha@x.edu')).toBeInTheDocument();
  });

  it('uses a generic message when deleting fails unexpectedly', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    mockApi.deleteUser.mockRejectedValue(new Error('x'));
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Delete Asha' }));
    await u.click(await screen.findByRole('button', { name: 'Delete account' }));
    expect(await screen.findByText('Could not delete the account.')).toBeInTheDocument();
  });

  it('reactivates an account and reports API errors', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user({ status: 'INACTIVE' })]));
    mockApi.setUserStatus.mockRejectedValueOnce(new MockApiError(409, 'Already changed'));
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Reactivate Asha' }));
    expect(await screen.findByText('Already changed')).toBeInTheDocument();
    mockApi.setUserStatus.mockResolvedValueOnce({});
    await u.click(screen.getByRole('button', { name: 'Reactivate Asha' }));
    expect(await screen.findByText('asha@x.edu is now active.')).toBeInTheDocument();
  });

  it('falls back to a generic message when changing status fails unexpectedly', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user({ status: 'INACTIVE' })]));
    mockApi.setUserStatus.mockRejectedValue(new Error('x'));
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Reactivate Asha' }));
    expect(await screen.findByText('Could not change the account state.')).toBeInTheDocument();
  });

  it('sends a reset link and shows the copyable link when no email went out', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    mockApi.resetUserPassword.mockResolvedValue({ emailSent: false, link: 'http://app/reset/abc', purpose: 'RESET' });
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Reset password for Asha' }));
    expect(await screen.findByRole('button', { name: 'Copy reset link' })).toBeInTheDocument();
    expect(screen.queryByDisplayValue('http://app/reset/abc')).not.toBeInTheDocument();
    expect(screen.getByText(/No mail provider is configured/)).toBeInTheDocument();
  });

  it('resends an invite and confirms the email was sent', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user({ invited: true })]));
    mockApi.resendInvite.mockResolvedValue({ emailSent: true, link: 'l', purpose: 'INVITE' });
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Resend invite to Asha' }));
    expect(await screen.findByText('Email sent to asha@x.edu.')).toBeInTheDocument();
  });

  it('shows an error notice when the link cannot be sent', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    mockApi.resetUserPassword.mockRejectedValueOnce(new MockApiError(429, 'Slow down'));
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Reset password for Asha' }));
    expect(await screen.findByText('Slow down')).toBeInTheDocument();
    mockApi.resetUserPassword.mockRejectedValueOnce(new Error('x'));
    await u.click(screen.getByRole('button', { name: 'Reset password for Asha' }));
    expect(await screen.findByText('Could not send the link.')).toBeInTheDocument();
  });

  it('creates a faculty account from the dialog', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    mockApi.createUser.mockResolvedValue({
      user: { id: 'n1', email: 'f@x.edu', role: 'FACULTY', name: 'Prof F' },
      emailSent: true,
      inviteLink: 'l',
    });
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Create user' }));
    const dialog = await screen.findByRole('dialog');
    await u.selectOptions(within(dialog).getByLabelText('Role'), 'FACULTY');
    await u.type(within(dialog).getByLabelText(/^Name/), 'Prof F');
    await u.type(within(dialog).getByLabelText(/^Email/), 'f@x.edu');
    await u.type(within(dialog).getByLabelText(/Employee ID/), 'E1');
    await u.click(within(dialog).getByRole('button', { name: 'Create and send invite' }));
    await waitFor(() => expect(mockApi.createUser).toHaveBeenCalledWith({ role: 'FACULTY', email: 'f@x.edu', name: 'Prof F', employeeId: 'E1' }));
    expect(await within(dialog).findByText(/Created Prof F/)).toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Create another' }));
    expect(within(dialog).getByRole('button', { name: 'Create and send invite' })).toBeInTheDocument();
  });

  it('creates a student into a team with room and shows API errors', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    mockApi.getTeamOverview.mockResolvedValue({
      teams: [
        { id: 't1', name: 'Alpha', cycleName: 'C1', cycleStatus: 'ACTIVE', fill: { size: 1, min: 2, max: 6, incomplete: true, full: false, overLimit: false } },
        { id: 't2', name: 'Full', cycleName: 'C1', cycleStatus: 'ACTIVE', fill: { size: 6, min: 2, max: 6, incomplete: false, full: true, overLimit: false } },
      ],
      total: 2, page: 1, pageSize: 100, settings: { minTeamSize: 2, maxTeamSize: 6 },
    });
    mockApi.createUser.mockRejectedValueOnce(new MockApiError(409, 'Register number taken'));
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Create user' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: /Alpha/ });
    expect(within(dialog).queryByRole('option', { name: /Full/ })).not.toBeInTheDocument();
    await u.type(within(dialog).getByLabelText(/^Name/), 'New S');
    await u.type(within(dialog).getByLabelText(/^Email/), 'n@x.edu');
    await u.type(within(dialog).getByLabelText(/Register number/), 'R1');
    await u.type(within(dialog).getByLabelText(/^Class/), '3A');
    await u.type(within(dialog).getByLabelText(/Group/), 'G1');
    await u.selectOptions(within(dialog).getByLabelText(/^Team/), 't1');
    await u.click(within(dialog).getByRole('button', { name: 'Create and send invite' }));
    expect(await within(dialog).findByText('Register number taken')).toBeInTheDocument();
    expect(mockApi.createUser).toHaveBeenCalledWith({ role: 'STUDENT', email: 'n@x.edu', name: 'New S', registerNumber: 'R1', className: '3A', teamId: 't1', groupName: 'G1' });
  });

  it('creates an admin and falls back on unknown create errors', async () => {
    const u = userEvent.setup();
    mockApi.getUsers.mockResolvedValue(usersPage([user()]));
    mockApi.getTeamOverview.mockRejectedValue(new Error('x'));
    mockApi.createUser.mockRejectedValueOnce(new Error('x'));
    render(<AdminUsersPage />);
    await u.click(await screen.findByRole('button', { name: 'Create user' }));
    const dialog = await screen.findByRole('dialog');
    await u.selectOptions(within(dialog).getByLabelText('Role'), 'ADMIN');
    await u.type(within(dialog).getByLabelText(/^Name/), 'Root');
    await u.type(within(dialog).getByLabelText(/^Email/), 'r@x.edu');
    await u.click(within(dialog).getByRole('button', { name: 'Create and send invite' }));
    expect(await within(dialog).findByText('Could not create the account.')).toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  });
});

const fill = (over: Record<string, unknown> = {}) => ({ size: 3, min: 2, max: 6, incomplete: false, full: false, overLimit: false, ...over });
const team = (over: Record<string, unknown> = {}) => ({
  id: 't1',
  name: 'Alpha',
  cycleId: 'c1',
  cycleName: 'Cycle 2026',
  cycleStatus: 'ACTIVE',
  leaderId: 's1',
  members: [
    { studentId: 's1', name: 'Asha', registerNumber: 'R1', className: '3A', isLeader: true },
    { studentId: 's2', name: 'Bo', registerNumber: 'R2', className: null, isLeader: false },
  ],
  faculty: [{ facultyId: 'f1', name: 'Dr Rao' }],
  projectStatus: 'IN_PROGRESS',
  fill: fill(),
  pendingRequest: false,
  ...over,
});
const teamsPage = (teams: unknown[], over: Record<string, unknown> = {}) => ({
  teams, total: teams.length, page: 1, pageSize: 20, settings: { minTeamSize: 2, maxTeamSize: 6 }, ...over,
});

describe('admin teams page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setQuery('');
    mockApi.getCycles.mockResolvedValue({ cycles: [{ id: 'c1', name: 'Cycle 2026', status: 'ACTIVE' }] });
  });

  it('renders teams with badges, members, faculty and status', async () => {
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([
      team({ pendingRequest: true }),
      team({ id: 't2', name: 'Beta', members: [], faculty: [], projectStatus: null, fill: fill({ size: 1, incomplete: true }) }),
      team({ id: 't3', name: 'Gamma', projectStatus: 'MYSTERY', fill: fill({ full: true, size: 6 }) }),
      team({ id: 't4', name: 'Delta', fill: fill({ overLimit: true, full: true, size: 8 }) }),
    ], { total: 4 }));
    render(<AdminTeamsPage />);
    expect(await screen.findByTestId('team-row-Alpha')).toBeInTheDocument();
    expect(screen.getByText('Team size is 2 to 6 students.')).toBeInTheDocument();
    expect(screen.getAllByText(/Asha \(leader\)/).length).toBeGreaterThan(0);
    expect(screen.getByText('Request pending')).toBeInTheDocument();
    expect(screen.getByText('No members')).toBeInTheDocument();
    expect(screen.getByText('Not assigned')).toBeInTheDocument();
    expect(screen.getByText('No project')).toBeInTheDocument();
    expect(screen.getByText('MYSTERY')).toBeInTheDocument();
    expect(screen.getByText('Incomplete (min 2)')).toBeInTheDocument();
    expect(screen.getByText('Full')).toBeInTheDocument();
    expect(screen.getByText('Over limit')).toBeInTheDocument();
    expect(screen.getByText(/Showing 1.4 of 4 teams/)).toBeInTheDocument();
  });

  it('navigates to the create pages from the header buttons', async () => {
    const u = userEvent.setup();
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([team()]));
    render(<AdminTeamsPage />);
    await screen.findByTestId('team-row-Alpha');
    await u.click(screen.getByRole('button', { name: 'Create teams in bulk' }));
    expect(stableRouter.push).toHaveBeenCalledWith('/admin/teams/create');
    await u.click(screen.getByRole('button', { name: 'Create team' }));
    expect(stableRouter.push).toHaveBeenCalledWith('/admin/teams/new');
  });

  it('shows the empty state with a bulk-create link', async () => {
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([], { total: 0 }));
    render(<AdminTeamsPage />);
    expect(await screen.findByText('No teams yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create teams in bulk' })).toHaveAttribute('href', '/admin/teams/create');
    expect(screen.getByText('0 teams')).toBeInTheDocument();
  });

  it('applies a valid cycle filter, ignores an invalid one and offers Clear', async () => {
    const u = userEvent.setup();
    const id = '123e4567-e89b-12d3-a456-426614174000';
    setQuery(`cycleId=${id}&q=al`);
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([], { total: 0 }));
    render(<AdminTeamsPage />);
    expect(await screen.findByText('No matching teams')).toBeInTheDocument();
    await waitFor(() => expect(mockApi.getTeamOverview).toHaveBeenCalledWith(expect.objectContaining({ cycleId: id, q: 'al' })));
    await u.click(screen.getByRole('button', { name: /clear/i }));
    expect(window.location.search).toBe('');
  });

  it('ignores a malformed cycle id', async () => {
    setQuery('cycleId=not-a-uuid');
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([team()]));
    render(<AdminTeamsPage />);
    await screen.findByTestId('team-row-Alpha');
    expect(mockApi.getTeamOverview).toHaveBeenCalledWith(expect.objectContaining({ cycleId: '' }));
  });

  it('copes with a failing cycle list and uses the filter and pagination controls', async () => {
    const u = userEvent.setup();
    mockApi.getCycles.mockRejectedValue(new Error('x'));
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([team()], { total: 45 }));
    render(<AdminTeamsPage />);
    await screen.findByTestId('team-row-Alpha');
    await u.type(screen.getByLabelText('Search teams'), 'a');
    expect(urlParam('q')).toBe('a');
    await u.selectOptions(screen.getByLabelText('Rows per page'), '50');
    expect(urlParam('pageSize')).toBe('50');
    await u.click(screen.getByRole('button', { name: 'Next page' }));
    expect(urlParam('page')).toBe('2');
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
  });

  it('lists the cycles in the cycle filter and changes it', async () => {
    const u = userEvent.setup();
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([team()]));
    render(<AdminTeamsPage />);
    await screen.findByTestId('team-row-Alpha');
    await screen.findByRole('option', { name: 'Cycle 2026' });
    await u.selectOptions(screen.getByLabelText('Filter by cycle'), 'c1');
    expect(urlParam('cycleId')).toBe('c1');
  });

  it('moves to the last page when the requested one is past the end', async () => {
    setQuery('page=9');
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([team()], { total: 25, page: 9 }));
    render(<AdminTeamsPage />);
    expect(await screen.findByTestId('team-row-Alpha')).toBeInTheDocument();
    await waitFor(() => expect(urlParam('page')).toBe('2'));
  });

  it('shows an error with retry', async () => {
    const u = userEvent.setup();
    mockApi.getTeamOverview.mockRejectedValueOnce(new MockApiError(500, 'Down'));
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([team()]));
    render(<AdminTeamsPage />);
    expect(await screen.findByText('Down')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByTestId('team-row-Alpha')).toBeInTheDocument();
  });

  it('hides archived teams by default and asks for them through the archive filter', async () => {
    const u = userEvent.setup();
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([team()]));
    render(<AdminTeamsPage />);
    await screen.findByTestId('team-row-Alpha');
    expect(mockApi.getTeamOverview).toHaveBeenLastCalledWith(expect.objectContaining({ archived: undefined }));
    await u.selectOptions(screen.getByLabelText('Filter by archive state'), 'only');
    expect(urlParam('archived')).toBe('only');
  });

  it('sends the archive filter from the URL to the overview request', async () => {
    setQuery('archived=only');
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([team({ archivedAt: '2026-12-01T00:00:00.000Z' })]));
    render(<AdminTeamsPage />);
    await screen.findByTestId('team-row-Alpha');
    expect(mockApi.getTeamOverview).toHaveBeenLastCalledWith(expect.objectContaining({ archived: 'only' }));
  });

  it('ignores an unknown archive filter value', async () => {
    setQuery('archived=bogus');
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([team()]));
    render(<AdminTeamsPage />);
    await screen.findByTestId('team-row-Alpha');
    expect(mockApi.getTeamOverview).toHaveBeenCalledWith(expect.objectContaining({ archived: undefined }));
  });

  it('marks archived teams with a badge', async () => {
    setQuery('archived=include');
    mockApi.getTeamOverview.mockResolvedValue(teamsPage([
      team({ archivedAt: '2026-12-01T00:00:00.000Z' }),
      team({ id: 't2', name: 'Beta' }),
    ], { total: 2 }));
    render(<AdminTeamsPage />);
    const row = await screen.findByTestId('team-row-Alpha');
    expect(within(row).getByText('Archived')).toBeInTheDocument();
    expect(within(screen.getByTestId('team-row-Beta')).queryByText('Archived')).not.toBeInTheDocument();
  });

  it('uses a generic message for unknown errors', async () => {
    mockApi.getTeamOverview.mockRejectedValue(new Error('x'));
    render(<AdminTeamsPage />);
    expect(await screen.findByText('Failed to load teams.')).toBeInTheDocument();
  });
});
