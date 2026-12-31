import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { mockApi, MockApiError, push } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    mockApi: {
      getTeam: vi.fn(),
      getCycles: vi.fn(),
      getFaculty: vi.fn(),
      getStudents: vi.fn(),
      getSuggestedFaculty: vi.fn(),
      archiveTeam: vi.fn(),
      restoreTeam: vi.fn(),
      deleteTeam: vi.fn(),
    },
    MockApiError,
    push: vi.fn(),
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));
const stableRouter = { push };
vi.mock('next/navigation', () => ({ useRouter: () => stableRouter, useParams: () => ({ id: 't1' }) }));

import AdminTeamPage from '@/app/admin/teams/[id]/page';

function detail(archivedAt: string | null = null) {
  return {
    team: { id: 't1', name: 'Alpha', cycleId: 'c1', leaderId: 'm1', archivedAt },
    members: [
      { id: 'm1', name: 'Asha', rollNumber: 'R1', section: '3A', teamId: 't1' },
      { id: 'm2', name: 'Ben', rollNumber: 'R2', section: '3A', teamId: 't1' },
    ],
    faculty: [],
    project: null,
    fill: { size: 2, min: 1, max: 5, full: false, overLimit: false },
  };
}

function setup(archivedAt: string | null = null) {
  mockApi.getTeam.mockResolvedValue(detail(archivedAt));
  mockApi.getCycles.mockResolvedValue({ cycles: [{ id: 'c1', name: 'Cycle 2026', status: 'ACTIVE' }] });
  mockApi.getFaculty.mockResolvedValue({ faculty: [] });
  mockApi.getStudents.mockResolvedValue({ students: [] });
  mockApi.getSuggestedFaculty.mockResolvedValue({ facultyIds: [] });
  return render(<AdminTeamPage />);
}

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.history.replaceState(null, '', '/');
});

describe('back to team requests', () => {
  it('links back to the History tab when opened from a decided request', async () => {
    globalThis.history.replaceState(null, '', '/?from=team-requests&tab=history');
    setup();
    expect(await screen.findByTestId('back-to-requests')).toHaveAttribute('href', '/admin/team-requests?tab=history');
  });

  it('defaults to the Pending tab for any other tab value', async () => {
    globalThis.history.replaceState(null, '', '/?from=team-requests&tab=bogus');
    setup();
    expect(await screen.findByTestId('back-to-requests')).toHaveAttribute('href', '/admin/team-requests?tab=pending');
  });

  it('shows no back link when the page was not opened from the requests list', async () => {
    setup();
    await screen.findAllByText('Alpha');
    expect(screen.queryByTestId('back-to-requests')).not.toBeInTheDocument();
  });
});

describe('Admin team detail: archive, restore, delete', () => {
  it('archives after confirmation and shows the notice', async () => {
    const u = userEvent.setup();
    setup();
    await u.click(await screen.findByRole('button', { name: 'Archive team' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Archive Alpha?')).toBeInTheDocument();
    mockApi.archiveTeam.mockResolvedValue({});
    await u.click(within(dialog).getByRole('button', { name: 'Archive team' }));
    await waitFor(() => expect(mockApi.archiveTeam).toHaveBeenCalledWith('t1'));
    expect(await screen.findByText('Team archived.')).toBeInTheDocument();
  });

  it('shows the archived banner, offers restore, and disables roster actions', async () => {
    setup('2026-12-01T00:00:00.000Z');
    expect(await screen.findByText(/This team is archived/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore team' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive team' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add existing student' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Create new student' })).toBeDisabled();
    for (const b of screen.getAllByRole('button', { name: 'Remove' })) expect(b).toBeDisabled();
    for (const b of screen.getAllByRole('button', { name: 'Move' })) expect(b).toBeDisabled();
  });

  it('restores after confirmation', async () => {
    const u = userEvent.setup();
    setup('2026-12-01T00:00:00.000Z');
    await u.click(await screen.findByRole('button', { name: 'Restore team' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Restore Alpha?')).toBeInTheDocument();
    mockApi.restoreTeam.mockResolvedValue({});
    await u.click(within(dialog).getByRole('button', { name: 'Restore team' }));
    await waitFor(() => expect(mockApi.restoreTeam).toHaveBeenCalledWith('t1'));
    expect(await screen.findByText('Team restored.')).toBeInTheDocument();
  });

  it('keeps the archive dialog open and shows the error when archiving fails', async () => {
    const u = userEvent.setup();
    setup();
    await u.click(await screen.findByRole('button', { name: 'Archive team' }));
    const dialog = await screen.findByRole('dialog');
    mockApi.archiveTeam.mockRejectedValue(new MockApiError(500, 'Archive blew up'));
    await u.click(within(dialog).getByRole('button', { name: 'Archive team' }));
    expect(await within(await screen.findByRole('dialog')).findByText('Archive blew up')).toBeInTheDocument();
  });

  it('deletes after confirmation and returns to the team list', async () => {
    const u = userEvent.setup();
    setup();
    await u.click(await screen.findByRole('button', { name: 'Delete team' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Delete Alpha?')).toBeInTheDocument();
    mockApi.deleteTeam.mockResolvedValue(undefined);
    await u.click(within(dialog).getByRole('button', { name: 'Delete team' }));
    await waitFor(() => expect(mockApi.deleteTeam).toHaveBeenCalledWith('t1'));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/admin/teams'));
  });

  it('keeps the delete dialog open with the server message when the team has history', async () => {
    const u = userEvent.setup();
    setup();
    await u.click(await screen.findByRole('button', { name: 'Delete team' }));
    const dialog = await screen.findByRole('dialog');
    mockApi.deleteTeam.mockRejectedValue(new MockApiError(409, 'Team has history; archive it instead'));
    await u.click(within(dialog).getByRole('button', { name: 'Delete team' }));
    expect(await within(await screen.findByRole('dialog')).findByText('Team has history; archive it instead')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});
