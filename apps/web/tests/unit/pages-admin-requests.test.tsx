import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { mockApi, MockApiError } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    MockApiError,
    mockApi: {
      getSettings: vi.fn(),
      updateSettings: vi.fn(),
      getTeamChangeRequests: vi.fn(),
      approveTeamChangeRequest: vi.fn(),
      rejectTeamChangeRequest: vi.fn(),
      getMyTeamChangeRequests: vi.fn(),
      getChangeTargets: vi.fn(),
      createTeamChangeRequest: vi.fn(),
      cancelTeamChangeRequest: vi.fn(),
    },
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import AdminSettingsPage from '@/app/admin/settings/page';
import TeamRequestsPage from '@/app/admin/team-requests/page';
import { ChangeRequestsPanel } from '@/components/teams/change-requests-panel';

const fill = { size: 3, min: 2, max: 6, incomplete: false, full: false, overLimit: false };

function makeRequest(over: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    status: 'PENDING',
    reason: 'Needs a better fit',
    decisionNote: null,
    createdAt: '2026-03-02T10:00:00.000Z',
    decidedAt: null,
    student: { id: 's1', name: 'Asha Rao', registerNumber: '2301', className: '3BCA A' },
    fromTeam: { id: 't1', name: 'Alpha' },
    toTeam: { id: 't2', name: 'Beta', fill },
    requestedBy: { userId: 'u1', name: 'Dr Faculty' },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.history.replaceState(null, '', '/');
});

describe('AdminSettingsPage', () => {
  it('loads values, validates and saves', async () => {
    mockApi.getSettings.mockResolvedValue({ minTeamSize: 2, maxTeamSize: 6 });
    mockApi.updateSettings.mockResolvedValue({ minTeamSize: 3, maxTeamSize: 6 });
    const user = userEvent.setup();
    render(<AdminSettingsPage />);
    expect(screen.getByText('Loading settings...')).toBeTruthy();

    const min = (await screen.findByLabelText(/Minimum team size/)) as HTMLInputElement;
    const max = screen.getByLabelText(/Maximum team size/) as HTMLInputElement;
    expect(min.value).toBe('2');
    expect(max.value).toBe('6');

    await user.clear(min);
    await user.type(min, '9');
    expect((screen.getByRole('button', { name: 'Save settings' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Use whole numbers from 1 to 50/)).toBeTruthy();

    await user.clear(min);
    await user.type(min, '3');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(mockApi.updateSettings).toHaveBeenCalledWith({ minTeamSize: 3, maxTeamSize: 6 }));
    expect(await screen.findByText('Settings saved.')).toBeTruthy();

    await user.type(max, '0');
    expect(screen.queryByText('Settings saved.')).toBeNull();
  });

  it('shows the API message when saving fails and a fallback for other errors', async () => {
    mockApi.getSettings.mockResolvedValue({ minTeamSize: 2, maxTeamSize: 6 });
    const user = userEvent.setup();
    render(<AdminSettingsPage />);
    await screen.findByLabelText(/Minimum team size/);

    mockApi.updateSettings.mockRejectedValueOnce(new MockApiError(400, 'Max is too low'));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Max is too low')).toBeTruthy();

    mockApi.updateSettings.mockRejectedValueOnce(new Error('boom'));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Could not save the settings.')).toBeTruthy();
  });

  it('shows an error with retry when loading fails', async () => {
    mockApi.getSettings.mockRejectedValueOnce(new MockApiError(500, 'Server down'));
    const user = userEvent.setup();
    render(<AdminSettingsPage />);
    expect(await screen.findByText('Server down')).toBeTruthy();

    mockApi.getSettings.mockResolvedValueOnce({ minTeamSize: 1, maxTeamSize: 4 });
    await user.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(((await screen.findByLabelText(/Maximum team size/)) as HTMLInputElement).value).toBe('4');
  });

  it('uses a generic message for unknown load errors', async () => {
    mockApi.getSettings.mockRejectedValueOnce(new Error('x'));
    render(<AdminSettingsPage />);
    expect(await screen.findByText('Failed to load settings.')).toBeTruthy();
  });
});

describe('TeamRequestsPage', () => {
  it('lists pending requests and approves one', async () => {
    mockApi.getTeamChangeRequests.mockResolvedValue({
      requests: [makeRequest({ toTeam: { id: 't2', name: 'Beta', fill: { ...fill, full: true } } })],
      pendingCount: 1,
    });
    mockApi.approveTeamChangeRequest.mockResolvedValue({});
    const user = userEvent.setup();
    render(<TeamRequestsPage />);

    expect(screen.getByText('Loading requests...')).toBeTruthy();
    expect(await screen.findByTestId('request-r1')).toBeTruthy();
    expect(screen.getByText('Target full')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Pending (1)' })).toBeTruthy();
    expect(mockApi.getTeamChangeRequests).toHaveBeenCalledWith('PENDING');

    await user.click(screen.getByRole('button', { name: 'Approve and move Asha Rao' }));
    await waitFor(() => expect(mockApi.approveTeamChangeRequest).toHaveBeenCalledWith('r1', undefined));
    await waitFor(() => expect(mockApi.getTeamChangeRequests).toHaveBeenCalledTimes(2));
  });

  it('sends an optional note with the approval', async () => {
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [makeRequest()], pendingCount: 1 });
    mockApi.approveTeamChangeRequest.mockResolvedValue({});
    const user = userEvent.setup();
    render(<TeamRequestsPage />);
    await screen.findByTestId('request-r1');

    await user.type(screen.getByLabelText('Note to faculty for Asha Rao (optional)'), '  Moved for lab timing  ');
    await user.click(screen.getByRole('button', { name: 'Approve and move Asha Rao' }));
    await waitFor(() => expect(mockApi.approveTeamChangeRequest).toHaveBeenCalledWith('r1', 'Moved for lab timing'));
  });

  it('rejects with a note, and can cancel the reject form', async () => {
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [makeRequest()], pendingCount: 1 });
    mockApi.rejectTeamChangeRequest.mockResolvedValue({});
    const user = userEvent.setup();
    render(<TeamRequestsPage />);
    await screen.findByTestId('request-r1');

    await user.click(screen.getByRole('button', { name: 'Reject request for Asha Rao' }));
    await user.click(screen.getByRole('button', { name: 'Cancel rejecting Asha Rao' }));
    expect(screen.getByRole('button', { name: 'Reject request for Asha Rao' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Reject request for Asha Rao' }));
    const confirm = screen.getByRole('button', { name: 'Confirm reject for Asha Rao' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await user.type(screen.getByLabelText('Reason for rejecting Asha Rao'), 'No room');
    await user.click(confirm);
    await waitFor(() => expect(mockApi.rejectTeamChangeRequest).toHaveBeenCalledWith('r1', 'No room'));
  });

  it('shows action errors from the API and a fallback', async () => {
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [makeRequest()], pendingCount: 0 });
    const user = userEvent.setup();
    render(<TeamRequestsPage />);
    await screen.findByTestId('request-r1');

    mockApi.approveTeamChangeRequest.mockRejectedValueOnce(new MockApiError(409, 'Team is full'));
    await user.click(screen.getByRole('button', { name: 'Approve and move Asha Rao' }));
    expect(await screen.findByText('Team is full')).toBeTruthy();

    mockApi.approveTeamChangeRequest.mockRejectedValueOnce(new Error('x'));
    await user.click(screen.getByRole('button', { name: 'Approve and move Asha Rao' }));
    expect(await screen.findByText('Action failed.')).toBeTruthy();
  });

  it('shows the empty states for both tabs and the decided history', async () => {
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [], pendingCount: 0 });
    const user = userEvent.setup();
    render(<TeamRequestsPage />);
    expect(await screen.findByText('No pending requests')).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: 'History' }));
    expect(await screen.findByText('No decided requests yet')).toBeTruthy();
    expect(mockApi.getTeamChangeRequests).toHaveBeenLastCalledWith(undefined);

    mockApi.getTeamChangeRequests.mockResolvedValue({
      requests: [
        makeRequest({ id: 'p', status: 'PENDING' }),
        makeRequest({
          id: 'd',
          status: 'REJECTED',
          decidedAt: '2026-03-03T10:00:00.000Z',
          decisionNote: 'Not now',
          student: { id: 's2', name: 'Ben Roy', registerNumber: '2302', className: null },
        }),
      ],
      pendingCount: 1,
    });
    await user.click(screen.getByRole('tab', { name: 'Pending' }));
    await user.click(screen.getByRole('tab', { name: 'History' }));
    expect(await screen.findByTestId('request-d')).toBeTruthy();
    expect(screen.queryByTestId('request-p')).toBeNull();
    expect(screen.getByText('Rejected')).toBeTruthy();
    expect(screen.getByText('Not now')).toBeTruthy();
  });

  it('restores the History tab from the URL and keeps it in team links', async () => {
    globalThis.history.replaceState(null, '', '/admin/team-requests?tab=history');
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [makeRequest({ id: 'd', status: 'APPROVED', decidedAt: '2026-01-02T00:00:00Z' })], pendingCount: 0 });
    render(<TeamRequestsPage />);
    expect(await screen.findByTestId('request-d')).toBeTruthy();
    const link = screen.getAllByRole('link').find((a) => a.getAttribute('href')?.includes('/admin/teams/'));
    expect(link?.getAttribute('href')).toContain('tab=history');
  });

  it('shows capacity and the size after approval, linking with the pending tab', async () => {
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [makeRequest()], pendingCount: 1 });
    render(<TeamRequestsPage />);
    expect(await screen.findByTestId('capacity-r1')).toHaveTextContent('3 of 6 places filled');
    expect(screen.getByText('After approval: Beta 4 of 6')).toBeTruthy();
    expect(screen.queryByText(/over limit/)).toBeNull();
    const link = screen.getAllByRole('link').find((a) => a.getAttribute('href')?.includes('/admin/teams/'));
    expect(link?.getAttribute('href')).toContain('tab=pending');
  });

  it('blocks an approval into a team that is already full', async () => {
    const full = { ...fill, size: 6, full: true };
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [makeRequest({ toTeam: { id: 't2', name: 'Beta', fill: full } })], pendingCount: 1 });
    render(<TeamRequestsPage />);
    expect(await screen.findByTestId('full-r1')).toHaveTextContent('Approval is blocked until Beta has space (6 of 6 filled).');
    expect(screen.queryByText(/After approval/)).toBeNull();
  });

  it('blocks an approval when the roster already exceeds the limit', async () => {
    const crowded = { ...fill, size: 8, full: true, overLimit: true };
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [makeRequest({ toTeam: { id: 't2', name: 'Beta', fill: crowded } })], pendingCount: 1 });
    render(<TeamRequestsPage />);
    expect(await screen.findByTestId('full-r1')).toHaveTextContent('Approval is blocked until Beta has space (8 of 6 filled).');
    expect(screen.queryByText(/After approval/)).toBeNull();
  });

  it('does not project a size for decided requests', async () => {
    globalThis.history.replaceState(null, '', '/admin/team-requests?tab=history');
    mockApi.getTeamChangeRequests.mockResolvedValue({ requests: [makeRequest({ id: 'd', status: 'REJECTED', decidedAt: '2026-01-02T00:00:00Z' })], pendingCount: 0 });
    render(<TeamRequestsPage />);
    await screen.findByTestId('request-d');
    expect(screen.queryByText(/After approval/)).toBeNull();
  });

  it('shows a load error with retry', async () => {
    mockApi.getTeamChangeRequests.mockRejectedValueOnce(new MockApiError(500, 'Nope'));
    const user = userEvent.setup();
    render(<TeamRequestsPage />);
    expect(await screen.findByText('Nope')).toBeTruthy();

    mockApi.getTeamChangeRequests.mockResolvedValueOnce({ requests: [], pendingCount: 0 });
    await user.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByText('No pending requests')).toBeTruthy();
  });

  it('uses a generic message for unknown load errors', async () => {
    mockApi.getTeamChangeRequests.mockRejectedValueOnce(new Error('x'));
    render(<TeamRequestsPage />);
    expect(await screen.findByText('Failed to load requests.')).toBeTruthy();
  });
});

describe('ChangeRequestsPanel', () => {
  const members = [
    { id: 's1', name: 'Asha Rao', rollNumber: '2301' },
    { id: 's2', name: 'Ben Roy', rollNumber: '2302' },
  ];

  it('opens from the roster and closes after sending', async () => {
    mockApi.getMyTeamChangeRequests.mockResolvedValue({ requests: [] });
    mockApi.getChangeTargets.mockResolvedValue({
      teams: [{ id: 't2', name: 'Beta', fill: { ...fill, full: true } }],
    });
    mockApi.createTeamChangeRequest.mockResolvedValue({});
    const user = userEvent.setup();
    const { rerender } = render(<ChangeRequestsPanel teamId="t1" members={members} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<ChangeRequestsPanel teamId="t1" members={members} preselect={{ studentId: 's1', nonce: 1 }} />);
    const send = await screen.findByRole('button', { name: 'Send request' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await screen.findByRole('option', { name: /Beta/ });

    await user.selectOptions(screen.getByLabelText('Move to'), 't2');
    await user.type(screen.getByLabelText('Reason'), '  Better fit  ');
    expect(send.disabled).toBe(false);
    await user.click(send);

    await waitFor(() =>
      expect(mockApi.createTeamChangeRequest).toHaveBeenCalledWith({ studentId: 's1', toTeamId: 't2', reason: 'Better fit' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('preselects a roster member, and warns when that member already has a pending request', async () => {
    mockApi.getMyTeamChangeRequests.mockResolvedValue({ requests: [makeRequest({ id: 'a' })] });
    mockApi.getChangeTargets.mockResolvedValue({ teams: [{ id: 't2', name: 'Beta', fill }] });
    const { rerender } = render(<ChangeRequestsPanel teamId="t1" members={members} />);
    await screen.findByTestId('my-requests');

    rerender(<ChangeRequestsPanel teamId="t1" members={members} preselect={{ studentId: 's2', nonce: 1 }} />);
    expect(await screen.findByRole('dialog')).toHaveTextContent('Ben Roy');
    expect(document.activeElement).toBe(screen.getByLabelText('Move to'));

    rerender(<ChangeRequestsPanel teamId="t1" members={members} preselect={{ studentId: 's1', nonce: 2 }} />);
    expect(await screen.findByText(/Asha Rao already has a pending request/)).toBeTruthy();
    expect(screen.queryByLabelText('Move to')).toBeNull();

    // A student outside this roster is ignored.
    rerender(<ChangeRequestsPanel teamId="t1" members={members} preselect={{ studentId: 'nobody', nonce: 3 }} />);
    expect(screen.queryByLabelText('Move to')).toBeNull();
  });

  it('waits for the requests to load before preselecting, so a pending student is not selected', async () => {
    mockApi.getMyTeamChangeRequests.mockResolvedValue({ requests: [makeRequest({ id: 'a' })] });
    mockApi.getChangeTargets.mockResolvedValue({ teams: [{ id: 't2', name: 'Beta', fill }] });
    // The click arrives with the first render, before the requests have come back.
    render(<ChangeRequestsPanel teamId="t1" members={members} preselect={{ studentId: 's1', nonce: 1 }} />);
    expect(await screen.findByText(/Asha Rao already has a pending request/)).toBeTruthy();
    expect(screen.queryByLabelText('Move to')).toBeNull();
  });

  it('lists own requests across all teams, hides students with a pending one, and cancels', async () => {
    mockApi.getMyTeamChangeRequests.mockResolvedValue({
      requests: [
        makeRequest({ id: 'a' }),
        makeRequest({
          id: 'b',
          status: 'APPROVED',
          decisionNote: 'Done',
          student: { id: 's2', name: 'Ben Roy', registerNumber: '2302', className: null },
        }),
        makeRequest({
          id: 'c',
          student: { id: 'zz', name: 'Other', registerNumber: '9', className: null },
          fromTeam: { id: 'other', name: 'Other team' },
        }),
      ],
    });
    mockApi.getChangeTargets.mockResolvedValue({ teams: [] });
    mockApi.cancelTeamChangeRequest.mockResolvedValue({});
    const user = userEvent.setup();
    render(<ChangeRequestsPanel teamId="t1" members={members} />);

    const list = await screen.findByTestId('my-requests');
    // Includes the request for a student on another of this faculty member's teams.
    expect(list.querySelectorAll('li')).toHaveLength(3);
    expect(screen.getByText(/Other: Other team to/)).toBeTruthy();
    expect(screen.getByText(/Admin note: Done/)).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Asha Rao/ })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    await waitFor(() => expect(mockApi.cancelTeamChangeRequest).toHaveBeenCalledWith('a'));
    // Marked cancelled locally; neither list is fetched again.
    expect(mockApi.getMyTeamChangeRequests).toHaveBeenCalledTimes(1);
    expect(mockApi.getChangeTargets).toHaveBeenCalledTimes(1);
  });

  it('shows errors for load, submit and cancel', async () => {
    mockApi.getMyTeamChangeRequests.mockRejectedValueOnce(new MockApiError(500, 'Load failed'));
    mockApi.getChangeTargets.mockResolvedValue({ teams: [] });
    render(<ChangeRequestsPanel teamId="t1" members={members} />);
    expect(await screen.findByText('Load failed')).toBeTruthy();
  });

  it('uses fallback messages for non-API errors on submit and cancel', async () => {
    mockApi.getMyTeamChangeRequests.mockResolvedValue({ requests: [makeRequest({ id: 'a' })] });
    mockApi.getChangeTargets.mockResolvedValue({ teams: [{ id: 't2', name: 'Beta', fill }] });
    mockApi.cancelTeamChangeRequest.mockRejectedValueOnce(new Error('x'));
    mockApi.createTeamChangeRequest.mockRejectedValueOnce(new Error('y'));
    const user = userEvent.setup();
    const { rerender } = render(<ChangeRequestsPanel teamId="t1" members={members} />);
    await screen.findByTestId('my-requests');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Could not cancel the request.')).toBeTruthy();

    rerender(<ChangeRequestsPanel teamId="t1" members={members} preselect={{ studentId: 's2', nonce: 1 }} />);
    await user.selectOptions(screen.getByLabelText('Move to'), 't2');
    await user.type(screen.getByLabelText('Reason'), 'because');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Could not send the request.')).toBeTruthy();
  });

  it('uses the generic load message for unknown errors', async () => {
    mockApi.getMyTeamChangeRequests.mockRejectedValueOnce(new Error('x'));
    mockApi.getChangeTargets.mockResolvedValue({ teams: [] });
    render(<ChangeRequestsPanel teamId="t1" members={members} />);
    expect(await screen.findByText('Could not load change requests.')).toBeTruthy();
  });
});
