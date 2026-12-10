import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { mockApi, MockApiError } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return { MockApiError, mockApi: { getAllTeamOverview: vi.fn(), createUser: vi.fn() } };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));

import { CreateUserDialog } from '@/components/users/create-user-dialog';

const team = { id: 't1', name: 'River Clean', cycleName: 'Spring 2027', cycleStatus: 'ACTIVE', fill: { size: 2, max: 5, full: false } };

describe('CreateUserDialog team loading', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows a retry when teams fail to load and lists them after retrying', async () => {
    mockApi.getAllTeamOverview.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([team]);
    render(<CreateUserDialog open onOpenChange={() => {}} onCreated={() => {}} />);

    expect(await screen.findByText(/Could not load teams/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create and send invite' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('option', { name: /River Clean/ })).toBeInTheDocument();
    expect(screen.queryByText(/Could not load teams/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create and send invite' })).toBeEnabled();
    expect(mockApi.getAllTeamOverview).toHaveBeenCalledTimes(2);
  });
});
