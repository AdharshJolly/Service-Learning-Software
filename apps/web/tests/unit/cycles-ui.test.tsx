import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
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
      getCycles: vi.fn(),
      activateCycle: vi.fn(),
      getEditAccessRequests: vi.fn(),
      approveEditAccess: vi.fn(),
      rejectEditAccess: vi.fn(),
      getCycleAccess: vi.fn(),
      requestEditAccess: vi.fn(),
      cancelEditAccess: vi.fn(),
    },
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError, ME_CHANGED_EVENT: 'sl:me-changed' }));
vi.mock('@/components/admin/create-cycle-dialog', () => ({
  CreateCycleDialog: ({ onCreated }: { onCreated: () => void }) => <button type="button" onClick={onCreated}>Mock create cycle</button>,
}));

import CyclesPage from '@/app/admin/cycles/page';
import { CycleAccessBanner, remainingLabel } from '@/components/student/cycle-access-banner';

const cycle = (over: Record<string, unknown> = {}) => ({
  id: 'c1', name: 'Spring 2026', academicYear: '2025-26', department: 'CS', status: 'ACTIVE', ...over,
});
const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1', status: 'PENDING', reason: 'Fix a typo in my report', durationMinutes: null, createdAt: '2026-01-01T10:00:00Z',
  decidedAt: null, expiresAt: null, live: false, student: { name: 'Asha', registerNumber: 'R1' }, cycleName: 'Fall 2025', teamName: 'Team A', ...over,
});
const access = (over: Record<string, unknown> = {}) => ({
  teamId: 't1', cycleId: 'c0', cycleName: 'Fall 2025', isCurrent: false, canEdit: false, editWindow: null, pendingRequest: null, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockApi.getEditAccessRequests.mockResolvedValue({ requests: [], pendingCount: 0, nextCursor: null });
});

describe('remainingLabel', () => {
  it('formats minutes and seconds, and is empty once past', () => {
    const now = Date.parse('2026-01-01T10:00:00Z');
    expect(remainingLabel('2026-01-01T10:12:05Z', now)).toBe('12:05');
    expect(remainingLabel('2026-01-01T09:59:00Z', now)).toBe('');
    expect(remainingLabel('nonsense', now)).toBe('');
  });
});

describe('Admin Cycles page', () => {
  const loadCycles = () => mockApi.getCycles.mockResolvedValue({
    cycles: [cycle(), cycle({ id: 'c2', name: 'Fall 2026', status: 'DRAFT' })], currentCycleId: 'c1',
  });

  it('marks the current cycle and switches after confirmation', async () => {
    loadCycles();
    mockApi.activateCycle.mockResolvedValue({ cycle: cycle({ id: 'c2' }) });
    render(<CyclesPage />);
    expect(await screen.findByTestId('current-cycle')).toHaveTextContent('Spring 2026');
    expect(screen.getByText('Current')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Make Fall 2026 the current cycle' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Make current' }));
    await waitFor(() => expect(mockApi.activateCycle).toHaveBeenCalledWith('c2'));
    await waitFor(() => expect(mockApi.getCycles).toHaveBeenCalledTimes(2));
  });

  it('shows the reason when switching fails', async () => {
    loadCycles();
    mockApi.activateCycle.mockRejectedValue(new MockApiError(409, 'Nope'));
    render(<CyclesPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Make Fall 2026 the current cycle' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Make current' }));
    expect(await screen.findByText('Nope')).toBeInTheDocument();
  });

  it('says so when no cycle exists', async () => {
    mockApi.getCycles.mockResolvedValue({ cycles: [], currentCycleId: null });
    render(<CyclesPage />);
    expect(await screen.findByText('No cycles yet')).toBeInTheDocument();
  });

  it('shows a load error with retry', async () => {
    mockApi.getCycles.mockRejectedValue(new MockApiError(500, 'Server down'));
    render(<CyclesPage />);
    expect(await screen.findByText('Server down')).toBeInTheDocument();
  });

  it('approves a pending edit request for 15 or 30 minutes and can reject', async () => {
    loadCycles();
    mockApi.getEditAccessRequests.mockResolvedValue({ requests: [row()], pendingCount: 1, nextCursor: null });
    mockApi.approveEditAccess.mockResolvedValue({ id: 'r1', status: 'APPROVED', expiresAt: 'x' });
    mockApi.rejectEditAccess.mockResolvedValue({ id: 'r1', status: 'REJECTED' });
    render(<CyclesPage />);
    expect(await screen.findByText('Fix a typo in my report')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Allow Asha 30 minutes' }));
    await waitFor(() => expect(mockApi.approveEditAccess).toHaveBeenCalledWith('r1', 30));
    await userEvent.click(await screen.findByRole('button', { name: 'Allow Asha 15 minutes' }));
    await waitFor(() => expect(mockApi.approveEditAccess).toHaveBeenCalledWith('r1', 15));
    await userEvent.click(await screen.findByRole('button', { name: 'Reject request from Asha' }));
    await waitFor(() => expect(mockApi.rejectEditAccess).toHaveBeenCalledWith('r1'));
  });

  it('shows an action error and the history tab', async () => {
    loadCycles();
    mockApi.getEditAccessRequests.mockResolvedValue({ requests: [row()], pendingCount: 1, nextCursor: null });
    mockApi.approveEditAccess.mockRejectedValue(new MockApiError(409, 'Already decided'));
    render(<CyclesPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Allow Asha 15 minutes' }));
    expect(await screen.findByText('Already decided')).toBeInTheDocument();

    mockApi.getEditAccessRequests.mockResolvedValue({
      requests: [row({ id: 'r2', status: 'APPROVED', durationMinutes: 15, live: true, expiresAt: '2099-01-01T10:15:00Z', decidedAt: '2099-01-01T10:00:00Z' }), row({ id: 'r3', status: 'REJECTED' })],
      pendingCount: 0,
      nextCursor: null,
    });
    await userEvent.click(screen.getByRole('tab', { name: /History/ }));
    expect(await screen.findByTestId('edit-access-r2')).toHaveTextContent('Open until');
    expect(screen.getByTestId('edit-access-r3')).toHaveTextContent('Rejected');
    expect(mockApi.getEditAccessRequests).toHaveBeenLastCalledWith('DECIDED');
  });

  it('loads more requests with the cursor', async () => {
    loadCycles();
    mockApi.getEditAccessRequests
      .mockResolvedValueOnce({ requests: [row()], pendingCount: 2, nextCursor: '2026-01-01T10:00:00.000Z' })
      .mockResolvedValueOnce({ requests: [row({ id: 'r9', reason: 'Second page request' })], pendingCount: 2, nextCursor: null });
    render(<CyclesPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Second page request')).toBeInTheDocument();
    expect(mockApi.getEditAccessRequests).toHaveBeenLastCalledWith('PENDING', '2026-01-01T10:00:00.000Z');
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('pauses decisions and offers retry when the refresh after a decision fails', async () => {
    loadCycles();
    mockApi.getEditAccessRequests
      .mockResolvedValueOnce({ requests: [row()], pendingCount: 1, nextCursor: null })
      .mockRejectedValueOnce(new MockApiError(500, 'Refresh failed'))
      .mockResolvedValue({ requests: [], pendingCount: 0, nextCursor: null });
    mockApi.rejectEditAccess.mockResolvedValue({ id: 'r1', status: 'REJECTED' });
    render(<CyclesPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Reject request from Asha' }));
    expect(await screen.findByText(/Refresh failed/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject request from Asha' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No pending requests')).toBeInTheDocument();
  });

  it('shows the new current cycle after switching', async () => {
    mockApi.getCycles
      .mockResolvedValueOnce({ cycles: [cycle(), cycle({ id: 'c2', name: 'Fall 2026', status: 'DRAFT' })], currentCycleId: 'c1' })
      .mockResolvedValueOnce({ cycles: [cycle({ status: 'COMPLETED' }), cycle({ id: 'c2', name: 'Fall 2026' })], currentCycleId: 'c2' });
    mockApi.activateCycle.mockResolvedValue({ cycle: cycle({ id: 'c2' }) });
    render(<CyclesPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Make Fall 2026 the current cycle' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Make current' }));
    await waitFor(() => expect(screen.getByTestId('current-cycle')).toHaveTextContent('Fall 2026'));
  });

  it('keeps showing the list with a retry when a later reload fails', async () => {
    mockApi.getCycles
      .mockResolvedValueOnce({ cycles: [cycle(), cycle({ id: 'c2', name: 'Fall 2026', status: 'DRAFT' })], currentCycleId: 'c1' })
      .mockRejectedValueOnce(new MockApiError(500, 'Reload failed'));
    mockApi.activateCycle.mockResolvedValue({ cycle: cycle({ id: 'c2' }) });
    render(<CyclesPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Make Fall 2026 the current cycle' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Make current' }));
    expect(await screen.findByText(/Reload failed/)).toBeInTheDocument();
    expect(screen.getByTestId('current-cycle')).toBeInTheDocument();
  });
});

describe('CycleAccessBanner', () => {
  it('re-checks access when a notification changes the account', async () => {
    mockApi.getCycleAccess.mockResolvedValueOnce(access({ pendingRequest: { id: 'r1', reason: 'x', createdAt: '2026-01-01T10:00:00Z' } }));
    mockApi.getCycleAccess.mockResolvedValue(access({ canEdit: true, editWindow: { requestId: 'r1', expiresAt: new Date(Date.now() + 600000).toISOString() } }));
    render(<CycleAccessBanner />);
    expect(await screen.findByTestId('cycle-banner-readonly')).toBeInTheDocument();
    act(() => { window.dispatchEvent(new Event('sl:me-changed')); });
    expect(await screen.findByTestId('cycle-banner-window')).toHaveTextContent('Editing is open');
  });

  it('renders nothing for a current-cycle student', async () => {
    mockApi.getCycleAccess.mockResolvedValue(access({ isCurrent: true, canEdit: true }));
    const { container } = render(<CycleAccessBanner />);
    await waitFor(() => expect(mockApi.getCycleAccess).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when the request fails or there is no team', async () => {
    mockApi.getCycleAccess.mockRejectedValue(new Error('x'));
    const { container } = render(<CycleAccessBanner />);
    await waitFor(() => expect(mockApi.getCycleAccess).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('asks for edit access with a reason', async () => {
    mockApi.getCycleAccess.mockResolvedValue(access());
    mockApi.requestEditAccess.mockResolvedValue({ request: { id: 'r1', status: 'PENDING' } });
    render(<CycleAccessBanner />);
    expect(await screen.findByTestId('cycle-banner-readonly')).toHaveTextContent('Fall 2025');

    await userEvent.click(screen.getByRole('button', { name: 'Request edit access' }));
    await userEvent.type(await screen.findByLabelText('Why do you need to edit?'), 'Fix a typo please');
    mockApi.getCycleAccess.mockResolvedValue(access({ pendingRequest: { id: 'r1', reason: 'Fix a typo please', createdAt: '2026-01-01T10:00:00Z' } }));
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(mockApi.requestEditAccess).toHaveBeenCalledWith('Fix a typo please'));
    expect(await screen.findByText(/waiting for an administrator/)).toBeInTheDocument();
  });

  it('shows the error when a request is refused', async () => {
    mockApi.getCycleAccess.mockResolvedValue(access());
    mockApi.requestEditAccess.mockRejectedValue(new MockApiError(409, 'Already pending'));
    render(<CycleAccessBanner />);
    await userEvent.click(await screen.findByRole('button', { name: 'Request edit access' }));
    await userEvent.type(await screen.findByLabelText('Why do you need to edit?'), 'Fix a typo please');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Already pending')).toBeInTheDocument();
  });

  it('cancels a pending request, and reports a failed cancel', async () => {
    mockApi.getCycleAccess.mockResolvedValue(access({ pendingRequest: { id: 'r1', reason: 'x', createdAt: '2026-01-01T10:00:00Z' } }));
    mockApi.cancelEditAccess.mockRejectedValueOnce(new MockApiError(409, 'Too late')).mockResolvedValue({ id: 'r1', status: 'CANCELLED' });
    render(<CycleAccessBanner />);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel request' }));
    expect(await screen.findByText(/Too late/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(mockApi.cancelEditAccess).toHaveBeenCalledTimes(2));
  });

  it('counts down an open window and reloads when it closes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const expires = new Date(Date.now() + 3000).toISOString();
      mockApi.getCycleAccess.mockResolvedValueOnce(access({ canEdit: true, editWindow: { requestId: 'r1', expiresAt: expires } }));
      mockApi.getCycleAccess.mockResolvedValue(access());
      render(<CycleAccessBanner />);
      expect(await screen.findByTestId('cycle-banner-window')).toHaveTextContent('left');
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(await screen.findByTestId('cycle-banner-readonly')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
