import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/api', () => ({
  api: {
    getCycles: async () => ({
      currentCycleId: 'c1',
      cycles: [{ id: 'c1', name: 'Open cycle', status: 'ACTIVE' }, { id: 'c2', name: 'Closed cycle', status: 'COMPLETED' }],
    }),
    getFaculty: async () => ({
      faculty: [{ id: 'f1', name: 'Current supervisor', status: 'ACTIVE' }, { id: 'f2', name: 'Former supervisor', status: 'INACTIVE' }],
    }),
  },
}));

import NewTeamPage from '@/app/admin/teams/new/page';

describe('new team form', () => {
  it('offers neither closed cycles nor inactive supervisors', async () => {
    render(<NewTeamPage />);
    expect(await screen.findByRole('option', { name: 'Open cycle' })).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'Current supervisor' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Closed cycle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Former supervisor' })).not.toBeInTheDocument();
  });
});
