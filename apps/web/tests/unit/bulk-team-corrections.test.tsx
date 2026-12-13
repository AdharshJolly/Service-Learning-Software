import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import BulkCreateTeamsPage from '@/app/admin/teams/create/page';
import type { BulkResult } from '@/lib/api/types';

const api = vi.hoisted(() => ({ getCycles: vi.fn(), bulkSetup: vi.fn() }));
vi.mock('@/lib/api', () => ({ api }));

it('jumps to the invalid row, preserves valid entries and retains the save result', async () => {
  api.getCycles.mockResolvedValue({ cycles: [{ id: 'cycle-1', name: 'Current cycle', status: 'ACTIVE' }] });
  const summary = { teamsOk: 1, teamsSkipped: 1, usersCreated: 0, studentsPlaced: 1, rowErrors: 1, invitesSent: 0, invitesNotSent: 0 };
  const saved = { name: 'Team North', status: 'OK', teamCreated: true, rows: [{ registerNumber: '101', status: 'REUSED' }], errors: [] } as const;
  const failed = { name: 'Team South', status: 'SKIPPED', teamCreated: false, rows: [{ registerNumber: '202', status: 'ERROR', code: 'INVALID_EMAIL', message: 'Check the student email.' }], errors: [] } as const;
  const teams: BulkResult['teams'] = [{ ...saved, rows: [...saved.rows] }, { ...failed, rows: [...failed.rows] }];
  api.bulkSetup.mockResolvedValueOnce({ dryRun: true, summary, teams })
    .mockResolvedValueOnce({ dryRun: true, summary, teams })
    .mockResolvedValueOnce({ dryRun: false, summary, teams });

  const user = userEvent.setup();
  render(<BulkCreateTeamsPage />);
  await screen.findByRole('option', { name: 'Current cycle' });
  await user.selectOptions(screen.getByLabelText('Service learning cycle'), 'cycle-1');
  await user.type(screen.getByLabelText('Row 1 Team'), 'Team North');
  await user.type(screen.getByLabelText('Row 1 Register no'), '101');
  await user.type(screen.getByLabelText('Row 2 Team'), 'Team South');
  await user.type(screen.getByLabelText('Row 2 Register no'), '202');
  await user.click(screen.getByRole('button', { name: 'Preview' }));
  await user.click(await screen.findByRole('button', { name: 'Row 2', exact: true }));
  expect(screen.getByLabelText('Row 2 Email')).toHaveFocus();
  expect(screen.getByLabelText('Row 2 Email')).toHaveAttribute('aria-invalid', 'true');
  await user.type(screen.getByLabelText('Row 2 Email'), 'student@example.test');
  expect(screen.getByLabelText('Row 1 Register no')).toHaveValue('101');
  expect(screen.getByRole('button', { name: 'Create teams' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Preview' }));
  await user.click(screen.getByRole('button', { name: 'Create teams' }));
  expect(await screen.findByText(/1 new team created/)).toBeInTheDocument();
  expect(screen.getByLabelText('Row 1 Team')).toHaveValue('Team South');
  await user.type(screen.getByLabelText('Row 1 Name'), 'Student');
  expect(screen.getByText(/Last save/)).toBeInTheDocument();
});
