import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import BulkCreateTeamsPage from '@/app/admin/teams/create/page';
import type { BulkResult } from '@/lib/api/types';

const api = vi.hoisted(() => ({ getCycles: vi.fn(), bulkSetup: vi.fn(), getSettings: vi.fn(), getFaculty: vi.fn(), getClasses: vi.fn() }));
vi.mock('@/lib/api', () => ({ api }));

it('jumps to the invalid row, preserves valid entries and retains the save result', async () => {
  api.getSettings.mockResolvedValue({ minTeamSize: 1, maxTeamSize: 2 });
  api.getFaculty.mockResolvedValue({ faculty: [{ id: '11111111-1111-4111-8111-111111111111', userId: 'u1', employeeId: 'E1', name: 'Dr Rao', department: null }] });
  api.getClasses.mockResolvedValue({ classes: [{ className: '3BCA A', studentCount: 0, groups: [{ id: '22222222-2222-4222-8222-222222222222', name: 'G1', studentCount: 0 }], faculty: [], students: [] }] });
  api.getCycles.mockResolvedValue({ cycles: [{ id: 'cycle-1', name: 'Current cycle', status: 'ACTIVE' }] });
  const summary = { teamsOk: 1, teamsSkipped: 1, usersCreated: 0, studentsPlaced: 1, rowErrors: 1, invitesSent: 0, invitesNotSent: 0 };
  const saved = { name: 'Team North', status: 'OK', teamCreated: true, rows: [{ registerNumber: '101', status: 'REUSED' }], errors: [] } as const;
  const failed = { name: 'Team South', status: 'SKIPPED', teamCreated: false, rows: [{ registerNumber: '202', status: 'ERROR', code: 'INVALID_EMAIL', message: 'Check the student email.' }], errors: [] } as const;
  const teams: BulkResult['teams'] = [{ ...saved, rows: [...saved.rows] }, { ...failed, rows: [...failed.rows] }];
  api.bulkSetup.mockResolvedValueOnce({ dryRun: true, summary, teams })
    .mockResolvedValueOnce({ dryRun: true, summary, teams })
    .mockResolvedValueOnce({ dryRun: false, summary, teams });

  const user = userEvent.setup();
  const preview = async () => {
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const dialog = await screen.findByRole('dialog');
    await screen.findByRole('option', { name: /Dr Rao/ });
    if ((screen.getByLabelText('Faculty') as HTMLSelectElement).value === '') {
      await user.selectOptions(screen.getByLabelText('Faculty'), '11111111-1111-4111-8111-111111111111');
      await user.selectOptions(screen.getByLabelText('Group'), '22222222-2222-4222-8222-222222222222');
    }
    await user.click(within(dialog).getByRole('button', { name: 'Preview teams' }));
  };
  render(<BulkCreateTeamsPage />);
  await screen.findByRole('option', { name: 'Current cycle' });
  await user.selectOptions(screen.getByLabelText('Service learning cycle'), 'cycle-1');
  await user.type(screen.getByLabelText('Row 1 Team'), 'Team North');
  await user.type(screen.getByLabelText('Row 1 Member 1 Register no'), '101');
  await user.type(screen.getByLabelText('Row 2 Team'), 'Team South');
  await user.type(screen.getByLabelText('Row 2 Member 1 Register no'), '202');
  await preview();
  await user.click(await screen.findByRole('button', { name: 'Row 2', exact: true }));
  expect(screen.getByLabelText('Row 2 Member 1 Email')).toHaveFocus();
  expect(screen.getByLabelText('Row 2 Member 1 Email')).toHaveAttribute('aria-invalid', 'true');
  await user.type(screen.getByLabelText('Row 2 Member 1 Email'), 'student@example.test');
  expect(screen.getByLabelText('Row 1 Member 1 Register no')).toHaveValue('101');
  expect(screen.getByRole('button', { name: 'Create teams' })).toBeDisabled();
  await preview();
  await user.click(await screen.findByRole('button', { name: 'Create teams' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Create teams' }));
  expect(await screen.findByText(/1 new team created/)).toBeInTheDocument();
  expect(screen.getByLabelText('Row 1 Team')).toHaveValue('Team South');
  await user.type(screen.getByLabelText('Row 1 Member 1 Name'), 'Student');
  expect(screen.getByText(/Last save/)).toBeInTheDocument();
});
