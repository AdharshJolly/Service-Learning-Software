import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { api, readSheet, writeFile } = vi.hoisted(() => ({
  api: { getCycles: vi.fn(), bulkSetup: vi.fn(), getSettings: vi.fn(), getFaculty: vi.fn(), getClasses: vi.fn() },
  readSheet: vi.fn(),
  writeFile: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/api', () => ({ api, ApiError: class extends Error {} }));
vi.mock('read-excel-file/browser', () => ({ readSheet }));
vi.mock('write-excel-file/browser', () => ({ default: vi.fn(() => ({ toFile: writeFile })) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import CreateTeamsPage from '@/app/admin/teams/create/page';

const HEADER = ['Team', 'Member 1 Register no', 'Member 1 Name', 'Member 1 Email', 'Member 2 Register no', 'Member 2 Name', 'Member 2 Email'];
const xlsx = (name = 'teams.xlsx') => new File(['x'], name);

async function upload(file: File) {
  const user = userEvent.setup({ applyAccept: false });
  await user.upload(await screen.findByLabelText('Upload Excel or CSV file'), file);
}

describe('bulk team page: members per row, template and upload', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getCycles.mockResolvedValue({ cycles: [{ id: 'c1', name: 'Cycle', status: 'ACTIVE' }] });
    api.getSettings.mockResolvedValue({ minTeamSize: 2, maxTeamSize: 2 });
    api.getFaculty.mockResolvedValue({ faculty: [] });
    api.getClasses.mockResolvedValue({ classes: [] });
  });

  it('sizes the grid from the saved maximum and downloads a template of the same size', async () => {
    const user = userEvent.setup();
    render(<CreateTeamsPage />);
    expect(await screen.findByLabelText('Row 1 Member 2 Name')).toBeInTheDocument();
    expect(screen.queryByLabelText('Row 1 Member 3 Name')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /download template/i }));
    await waitFor(() => expect(writeFile).toHaveBeenCalledWith('bulk-teams-template.xlsx'));
  });

  it('blocks reducing members per row while the removed slots hold data, then allows it once cleared', async () => {
    const user = userEvent.setup();
    render(<CreateTeamsPage />);
    const m2 = await screen.findByLabelText('Row 1 Member 2 Register no');
    await user.type(m2, 'R2');
    await user.selectOptions(screen.getByLabelText('Members per row'), '1');
    expect(await screen.findByText(/Member 2 onward still have details/)).toBeInTheDocument();
    expect(screen.getByLabelText('Row 1 Member 2 Register no')).toBeInTheDocument();
    await user.clear(m2);
    await user.selectOptions(screen.getByLabelText('Members per row'), '1');
    await waitFor(() => expect(screen.queryByLabelText('Row 1 Member 2 Register no')).not.toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText('Members per row'), '2');
    expect(await screen.findByLabelText('Row 1 Member 2 Register no')).toBeInTheDocument();
  });

  it('fills an empty grid from an uploaded sheet with no confirmation', async () => {
    readSheet.mockResolvedValue([HEADER, ['Alpha', 101, 'Asha', 'a@x.edu', 102, 'Bo', 'b@x.edu'], ['Beta', 201]]);
    render(<CreateTeamsPage />);
    await upload(xlsx());
    await waitFor(() => expect(screen.getByLabelText('Row 1 Team')).toHaveValue('Alpha'));
    expect(screen.getByLabelText('Row 1 Member 1 Register no')).toHaveValue('101');
    expect(screen.getByLabelText('Row 1 Member 2 Email')).toHaveValue('b@x.edu');
    expect(screen.getByLabelText('Row 2 Team')).toHaveValue('Beta');
    expect(screen.queryByText('Replace the grid?')).not.toBeInTheDocument();
  });

  it('asks before replacing a grid that already has data, and keeps it on cancel', async () => {
    readSheet.mockResolvedValue([HEADER, ['Imported', 1]]);
    const user = userEvent.setup();
    render(<CreateTeamsPage />);
    await user.type(await screen.findByLabelText('Row 1 Team'), 'Mine');
    await upload(xlsx());
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Row 1 Team')).toHaveValue('Mine');
    await upload(xlsx());
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace grid' }));
    await waitFor(() => expect(screen.getByLabelText('Row 1 Team')).toHaveValue('Imported'));
  });

  it('shows a fatal import error and keeps the grid', async () => {
    readSheet.mockResolvedValue([['Name', 'Email'], ['a', 'b']]);
    render(<CreateTeamsPage />);
    await upload(xlsx());
    expect(await screen.findByText(/“Team”/)).toBeInTheDocument();
    expect(screen.getByLabelText('Row 1 Team')).toHaveValue('');
  });

  it('rejects unsupported and unreadable files', async () => {
    render(<CreateTeamsPage />);
    await upload(new File(['x'], 'notes.txt'));
    expect(await screen.findByText(/\.xlsx or \.csv/)).toBeInTheDocument();
    readSheet.mockRejectedValue(new Error('zip'));
    await upload(xlsx('broken.xlsx'));
    expect(await screen.findByText(/Could not read/)).toBeInTheDocument();
  });

  it('warns about unknown columns but still imports', async () => {
    readSheet.mockResolvedValue([[...HEADER, 'Remarks'], ['Alpha', 1, '', '', '', '', '', 'hi']]);
    render(<CreateTeamsPage />);
    await upload(xlsx());
    expect(await screen.findByText(/Remarks/)).toBeInTheDocument();
    expect(screen.getByLabelText('Row 1 Team')).toHaveValue('Alpha');
  });

  it('reads a csv upload', async () => {
    const csv = new File(['Team,Member 1 Register no\nGamma,77\n'], 'teams.csv', { type: 'text/csv' });
    Object.defineProperty(csv, 'text', { value: () => Promise.resolve('Team,Member 1 Register no\nGamma,77\n') });
    render(<CreateTeamsPage />);
    await upload(csv);
    await waitFor(() => expect(screen.getByLabelText('Row 1 Member 1 Register no')).toHaveValue('77'));
    expect(readSheet).not.toHaveBeenCalled();
  });
});
