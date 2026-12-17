import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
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
    mockApi: { getCycles: vi.fn(), bulkSetup: vi.fn(), getSettings: vi.fn(), getFaculty: vi.fn(), getClasses: vi.fn() },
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
    mockApi.getSettings.mockResolvedValue({ minTeamSize: 2, maxTeamSize: 3 });
    mockApi.getFaculty.mockResolvedValue({ faculty: [{ id: '11111111-1111-4111-8111-111111111111', userId: 'u1', employeeId: 'E1', name: 'Dr Rao', department: 'CS' }] });
    mockApi.getClasses.mockResolvedValue({ classes: [{ className: '3BCA A', studentCount: 4, groups: [{ id: '22222222-2222-4222-8222-222222222222', name: 'G1', studentCount: 4 }], faculty: [], students: [] }] });
  });

  async function pickBatch(confirm: RegExp) {
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('option', { name: /Dr Rao/ });
    await user.selectOptions(screen.getByLabelText('Faculty'), '11111111-1111-4111-8111-111111111111');
    await user.selectOptions(screen.getByLabelText('Group'), '22222222-2222-4222-8222-222222222222');
    await user.click(within(dialog).getByRole('button', { name: confirm }));
  }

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

  it('builds one set of member columns per allowed team member', async () => {
    render(<CreateTeamsPage />);
    expect(await screen.findByLabelText('Row 1 Member 3 Email')).toBeInTheDocument();
    expect(screen.queryByLabelText('Row 1 Member 4 Email')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Row 1 Class')).not.toBeInTheDocument();
  });

  it('flags incomplete rows and blocks the preview', async () => {
    const user = userEvent.setup();
    render(<CreateTeamsPage />);
    await fill('Row 1 Member 1 Name', 'Asha');
    expect(await screen.findByText(/Complete rows 1/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^preview$/i }));
    expect(mockApi.bulkSetup).not.toHaveBeenCalled();
  });

  it('fills the grid from a pasted spreadsheet', async () => {
    render(<CreateTeamsPage />);
    const first = await screen.findByLabelText('Row 1 Team');
    fireEvent.paste(first, {
      clipboardData: { getData: () => 'Team\tMember 1 Register no\nAlpha\tR1\tAsha\ta@x.edu\tR2\tBo\n' },
    });
    await waitFor(() => expect(screen.getByLabelText('Row 1 Member 1 Register no')).toHaveValue('R1'));
    expect(screen.getByLabelText('Row 1 Member 1 Name')).toHaveValue('Asha');
    expect(screen.getByLabelText('Row 1 Member 2 Register no')).toHaveValue('R2');
  });

  it('rejects a paste that would not fit the member slots instead of dropping cells', async () => {
    render(<CreateTeamsPage />);
    const first = await screen.findByLabelText('Row 1 Team');
    const cells = ['Alpha', ...Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? `R${i}` : ''))];
    fireEvent.paste(first, { clipboardData: { getData: () => cells.join('\t') } });
    expect(await screen.findByText(/That paste needs/)).toBeInTheDocument();
    expect(screen.getByLabelText('Row 1 Team')).toHaveValue('');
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
    await fill('Row 1 Member 1 Register no', 'R1');
    await fill('Row 1 Member 1 Name', 'Asha');
    await fill('Row 1 Member 1 Email', 'a@x.edu');
    await user.selectOptions(screen.getByLabelText('Service learning cycle'), 'c1');
    await user.click(screen.getByRole('button', { name: /^preview$/i }));
    await pickBatch(/preview teams/i);
    await waitFor(() => expect(mockApi.bulkSetup).toHaveBeenCalledTimes(1));
    expect(mockApi.bulkSetup.mock.calls[0][1]).toBe(true);
    expect(mockApi.bulkSetup.mock.calls[0][0]).toMatchObject({
      cycleId: 'c1',
      faculty: { facultyId: '11111111-1111-4111-8111-111111111111' },
      group: { groupId: '22222222-2222-4222-8222-222222222222' },
      teams: [{ name: 'Alpha', students: [{ registerNumber: 'R1', name: 'Asha', email: 'a@x.edu' }] }],
    });
    const create = await screen.findByRole('button', { name: /create teams/i });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);
    await pickBatch(/^create teams$/i);
    await waitFor(() => expect(mockApi.bulkSetup).toHaveBeenCalledTimes(2));
    expect(mockApi.bulkSetup.mock.calls[1][1]).toBe(false);
    expect(await screen.findByRole('button', { name: /download invite links/i })).toBeInTheDocument();
  });

  it('shows the server error when the request fails', async () => {
    const user = userEvent.setup();
    mockApi.bulkSetup.mockRejectedValue(new MockApiError(500, 'Server down'));
    render(<CreateTeamsPage />);
    await fill('Row 1 Team', 'Alpha');
    await fill('Row 1 Member 1 Register no', 'R1');
    await user.selectOptions(screen.getByLabelText('Service learning cycle'), 'c1');
    await user.click(screen.getByRole('button', { name: /^preview$/i }));
    await pickBatch(/preview teams/i);
    expect(await screen.findByText(/Server down/)).toBeInTheDocument();
  });
});
