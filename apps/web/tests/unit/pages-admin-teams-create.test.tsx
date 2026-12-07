import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockApi, MockApiError, stableRouter } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    mockApi: { getCycles: vi.fn(), bulkSetup: vi.fn() },
    MockApiError,
    stableRouter: { push: vi.fn() },
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));
vi.mock('next/navigation', () => ({ useRouter: () => stableRouter }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import CreateTeamsPage from '@/app/admin/teams/create/page';

const cycles = [
  { id: 'c1', name: 'Cycle 2026', status: 'ACTIVE' },
  { id: 'c2', name: 'Old cycle', status: 'COMPLETED' },
];

async function fill(label: string, value: string) {
  const user = userEvent.setup();
  const input = await screen.findByLabelText(label);
  await user.clear(input);
  await user.type(input, value);
}

describe('admin bulk create teams page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.getCycles.mockResolvedValue({ cycles });
  });

  it('loads non-completed cycles', async () => {
    render(<CreateTeamsPage />);
    expect(await screen.findByText(/Cycle 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Old cycle/)).not.toBeInTheDocument();
  });

  it('shows a load error for Error and non-Error rejections', async () => {
    mockApi.getCycles.mockRejectedValueOnce(new Error('boom'));
    const { unmount } = render(<CreateTeamsPage />);
    expect(await screen.findByText(/Could not load cycles: boom/)).toBeInTheDocument();
    unmount();
    mockApi.getCycles.mockRejectedValueOnce('x');
    render(<CreateTeamsPage />);
    expect(await screen.findByText(/Could not load cycles\./)).toBeInTheDocument();
  });

  it('adds more rows', async () => {
    const user = userEvent.setup();
    render(<CreateTeamsPage />);
    await screen.findByText(/Cycle 2026/);
    expect(screen.queryByLabelText('Row 13 Team')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /add more rows/i }));
    expect(await screen.findByLabelText('Row 13 Team')).toBeInTheDocument();
  });

  it('flags incomplete rows and blocks the preview', async () => {
    const user = userEvent.setup();
    render(<CreateTeamsPage />);
    await fill('Row 1 Name', 'Asha');
    expect(await screen.findByText(/Add a team and register number/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^preview$/i }));
    expect(mockApi.bulkSetup).not.toHaveBeenCalled();
  });

  it('fills the grid from a pasted spreadsheet', async () => {
    render(<CreateTeamsPage />);
    const first = await screen.findByLabelText('Row 1 Team');
    fireEvent.paste(first, {
      clipboardData: { getData: () => 'Alpha\tR1\tAsha\ta@x.edu\t3A\n' },
    });
    await waitFor(() => expect(screen.getByLabelText('Row 1 Register no')).toHaveValue('R1'));
    expect(screen.getByLabelText('Row 1 Name')).toHaveValue('Asha');
  });

  it('runs a preview then creates and shows the result', async () => {
    const user = userEvent.setup();
    const report = (dryRun: boolean) => ({
      dryRun,
      summary: { teamsOk: 1, teamsSkipped: 0, usersCreated: 1, studentsPlaced: 1, rowErrors: 0, invitesSent: 0, invitesNotSent: dryRun ? 0 : 1 },
      teams: [
        {
          name: 'Alpha',
          status: 'OK',
          teamCreated: true,
          errors: [],
          fill: { size: 1, min: 2, max: 6, incomplete: true, full: false, overLimit: false },
          rows: [
            { registerNumber: 'R1', status: 'CREATED_USER', email: 'a@x.edu', invite: { sent: false, link: 'http://l/1', error: 'quota' } },
          ],
        },
      ],
    });
    mockApi.bulkSetup.mockImplementation((_b: unknown, dry: boolean) => Promise.resolve(report(dry)));
    render(<CreateTeamsPage />);
    await fill('Row 1 Team', 'Alpha');
    await fill('Row 1 Register no', 'R1');
    await fill('Row 1 Name', 'Asha');
    await fill('Row 1 Email', 'a@x.edu');
    await fill('Row 1 Class', '3A');
    const select = screen.queryByRole('combobox');
    if (select) await user.selectOptions(select, 'c1');
    await user.click(screen.getByRole('button', { name: /^preview$/i }));
    await waitFor(() => expect(mockApi.bulkSetup).toHaveBeenCalledTimes(1));
    expect(mockApi.bulkSetup.mock.calls[0][1]).toBe(true);
    const create = await screen.findByRole('button', { name: /create teams/i });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);
    await waitFor(() => expect(mockApi.bulkSetup).toHaveBeenCalledTimes(2));
    expect(mockApi.bulkSetup.mock.calls[1][1]).toBe(false);
    expect(await screen.findByRole('button', { name: /download invite links/i })).toBeInTheDocument();
  });

  it('shows the server error when the request fails', async () => {
    const user = userEvent.setup();
    mockApi.bulkSetup.mockRejectedValue(new MockApiError(500, 'Server down'));
    render(<CreateTeamsPage />);
    await fill('Row 1 Team', 'Alpha');
    await fill('Row 1 Register no', 'R1');
    const select = screen.queryByRole('combobox');
    if (select) await user.selectOptions(select, 'c1');
    await user.click(screen.getByRole('button', { name: /^preview$/i }));
    expect(await screen.findByText(/Server down/)).toBeInTheDocument();
  });
});
