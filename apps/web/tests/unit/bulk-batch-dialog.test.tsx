import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BulkBatchDialog, type BatchChoice } from '@/components/admin/bulk-batch-dialog';

const F = '11111111-1111-4111-8111-111111111111';
const G = '22222222-2222-4222-8222-222222222222';
const api = vi.hoisted(() => ({ getFaculty: vi.fn(), getClasses: vi.fn() }));
vi.mock('@/lib/api', () => ({ api }));

function setup(props: { initial?: BatchChoice | null; action?: 'preview' | 'create'; teamCount?: number } = {}) {
  const onConfirm = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <BulkBatchDialog open onOpenChange={onOpenChange} cycleId="c1" action={props.action ?? 'preview'} initial={props.initial ?? null} teamCount={props.teamCount ?? 2} onConfirm={onConfirm} />,
  );
  return { onConfirm, onOpenChange, user: userEvent.setup() };
}

describe('BulkBatchDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getFaculty.mockResolvedValue({ faculty: [{ id: F, userId: 'u', employeeId: 'E', name: 'Dr Rao', department: 'CS' }] });
    api.getClasses.mockResolvedValue({ classes: [{ className: '3BCA A', studentCount: 3, groups: [{ id: G, name: 'G1', studentCount: 3 }], faculty: [], students: [] }] });
  });

  it('lists existing faculty and groups and confirms an existing choice', async () => {
    const { onConfirm, user } = setup();
    expect(screen.getByText('All 2 teams get this faculty and this group.')).toBeInTheDocument();
    await screen.findByRole('option', { name: /Dr Rao · CS/ });
    expect(screen.getByRole('option', { name: '3BCA A · G1 (3)' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Faculty'), F);
    await user.selectOptions(screen.getByLabelText('Group'), G);
    await user.click(screen.getByRole('button', { name: 'Preview teams' }));
    expect(onConfirm).toHaveBeenCalledWith({ faculty: { facultyId: F }, group: { groupId: G } });
  });

  it('asks for a choice before confirming', async () => {
    const { onConfirm, user } = setup({ action: 'create', teamCount: 1 });
    await screen.findByRole('option', { name: /Dr Rao/ });
    expect(screen.getByText('All 1 team get this faculty and this group.')).toBeInTheDocument();
    expect(screen.queryByText('Choose a faculty.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create teams' }));
    expect(screen.getByText('Choose a faculty.')).toBeInTheDocument();
    expect(screen.getByText('Choose a group.')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('creates a new faculty and a new group', async () => {
    const { onConfirm, user } = setup();
    await screen.findByRole('option', { name: /Dr Rao/ });
    await user.selectOptions(screen.getByLabelText('Faculty'), 'Create new faculty...');
    await user.selectOptions(screen.getByLabelText('Group'), 'Create new group...');
    await user.click(screen.getByRole('button', { name: 'Preview teams' }));
    expect(screen.getByText('Enter a valid faculty email and a name.')).toBeInTheDocument();
    expect(screen.getByText('Enter a class name and a group name.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Faculty email'), 'New@X.edu');
    await user.type(screen.getByLabelText('Faculty name'), 'Dr New');
    await user.type(screen.getByLabelText('Class name'), '3BCA B');
    await user.type(screen.getByLabelText('Group name'), 'Alpha');
    await user.click(screen.getByRole('button', { name: 'Preview teams' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const choice = onConfirm.mock.calls[0]![0] as BatchChoice;
    expect(choice.group).toEqual({ className: '3BCA B', name: 'Alpha' });
    expect(choice.faculty).toMatchObject({ name: 'Dr New' });
  });

  it('prefills from the previous choice, including a new faculty', async () => {
    setup({ initial: { faculty: { email: 'n@x.edu', name: 'Dr N' }, group: { groupId: G } } });
    expect(await screen.findByLabelText('Faculty email')).toHaveValue('n@x.edu');
    expect(screen.getByLabelText('Faculty name')).toHaveValue('Dr N');
    await waitFor(() => expect(screen.getByLabelText('Group')).toHaveValue(G));
  });

  it('prefills a new group and closes on cancel', async () => {
    const { onOpenChange, user } = setup({ initial: { faculty: { facultyId: F }, group: { className: 'C', name: 'N' } } });
    expect(await screen.findByLabelText('Class name')).toHaveValue('C');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows a load failure', async () => {
    api.getFaculty.mockRejectedValueOnce(new Error('offline'));
    setup();
    expect(await screen.findByText(/Could not load faculty and groups: offline/)).toBeInTheDocument();
    api.getFaculty.mockRejectedValueOnce('x');
    setup();
    expect((await screen.findAllByText(/Could not load faculty and groups/)).length).toBeGreaterThan(0);
  });
});
