import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Inbox } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { StatGrid } from '@/components/data/stat-grid';
import { StepIndicator } from '@/components/data/step-indicator';
import { Timeline } from '@/components/data/timeline';
import { Breadcrumbs } from '@/components/layout/breadcrumbs';
import { SectionHeader } from '@/components/layout/page-header';
import { Section } from '@/components/layout/section';
import { Progress } from '@/components/ui/progress';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState, LoadingState, SuccessState } from '@/components/ui/states';
import { StatusBadge } from '@/components/ui/status-badge';
import { AccountLinkNotice } from '@/components/users/account-link-notice';

describe('data components', () => {
  it('StatGrid renders a named list of cards', () => {
    render(<StatGrid label="Key figures" items={[{ label: 'Teams', value: 4, hint: 'this cycle', icon: Inbox, testId: 'stat-teams' }, { label: 'Pending', value: 0 }]} />);
    const list = screen.getByRole('list', { name: 'Key figures' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByTestId('stat-teams')).toHaveTextContent('this cycle');
  });

  it('StepIndicator marks the current step and spells out each state', () => {
    render(<StepIndicator label="Project status" steps={[{ label: 'Proposed', state: 'complete' }, { label: 'Approved', state: 'current' }, { label: 'Done', state: 'upcoming' }]} />);
    expect(screen.getByText('(complete)')).toBeInTheDocument();
    expect(screen.getByText('(upcoming)')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').filter((li) => li.getAttribute('aria-current') === 'step')).toHaveLength(1);
  });

  it('Timeline shows detail only when given', () => {
    render(<Timeline label="Activity" entries={[{ id: '1', time: '9:00', title: 'Created', detail: 'By admin', tone: 'success' }, { id: '2', time: '10:00', title: 'Edited' }]} />);
    expect(screen.getByText('By admin')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
});

describe('layout components', () => {
  it('Breadcrumbs links earlier crumbs and marks the last as current', () => {
    render(<Breadcrumbs items={[{ label: 'Teams', href: '/admin/teams' }, { label: 'Plain' }, { label: 'Team A' }]} />);
    expect(screen.getByRole('link', { name: 'Teams' })).toHaveAttribute('href', '/admin/teams');
    expect(screen.getByText('Team A')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'Plain' })).not.toBeInTheDocument();
  });

  it('Section labels itself by its heading and renders actions', () => {
    render(<Section title="Members" description="Who is on the team" actions={<button>Add</button>}>body</Section>);
    expect(screen.getByRole('region', { name: 'Members' })).toHaveTextContent('body');
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
    expect(screen.getByText('Who is on the team')).toBeInTheDocument();
  });

  it('SectionHeader renders optional parts', () => {
    const { rerender } = render(<SectionHeader title="Alone" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Alone' })).toBeInTheDocument();
    rerender(<SectionHeader title="Full" description="Desc"><span>act</span></SectionHeader>);
    expect(screen.getByText('Desc')).toBeInTheDocument();
    expect(screen.getByText('act')).toBeInTheDocument();
  });
});

describe('ui components', () => {
  it('Progress clamps the bar and flags completion', () => {
    const { rerender, container } = render(<Progress value={3} max={4} label="Weeks" />);
    expect(screen.getByRole('progressbar', { name: 'Weeks' })).toHaveAttribute('aria-valuenow', '3');
    expect(screen.getByText('3 of 4')).toBeInTheDocument();
    expect(container.querySelector('[style]')).toHaveStyle({ width: '75%' });
    rerender(<Progress value={9} max={4} label="Weeks" hideText />);
    expect(screen.queryByText(/of 4/)).not.toBeInTheDocument();
    expect(container.querySelector('[style]')).toHaveStyle({ width: '100%' });
    rerender(<Progress value={1} max={0} label="Weeks" />);
    expect(container.querySelector('[style]')).toHaveStyle({ width: '0%' });
  });

  it('EmptyState shows its icon, action and heading level', () => {
    render(<EmptyState icon={Inbox} title="Nothing yet" description="Add one" action={<button>Add</button>} headingLevel="h2" bordered={false} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Nothing yet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('LoadingState, ErrorState and SuccessState', async () => {
    const retry = vi.fn();
    const { rerender } = render(<LoadingState />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    rerender(<ErrorState message="Boom" onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
    rerender(<ErrorState title="Custom" message="No retry" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(<SuccessState title="Saved" message="All good" action={<a href="/x">Go</a>} />);
    expect(screen.getByRole('status')).toHaveTextContent('All good');
    rerender(<SuccessState title="Bare" />);
    expect(screen.getByRole('heading', { name: 'Bare' })).toBeInTheDocument();
  });

  it('StatusBadge uses the registry, humanizes unknowns and can hide the icon', () => {
    const { rerender, container } = render(<StatusBadge status="NEEDS_REVISION" />);
    expect(screen.getByText('Needs revision')).toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeNull();
    rerender(<StatusBadge status="in_progress" showIcon={false} />);
    expect(screen.getByText('In progress')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
    rerender(<StatusBadge status="WAITING_ON_SOMEONE" />);
    expect(screen.getByText('Waiting on someone')).toBeInTheDocument();
  });
});

describe('AccountLinkNotice', () => {
  it('confirms a sent email', () => {
    render(<AccountLinkNotice who="Asha" emailSent link="http://x/l" />);
    expect(screen.getByText('Email sent to Asha.')).toBeInTheDocument();
  });

  it('offers a copy button, never the raw link, when no email went out', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    render(<AccountLinkNotice who="Asha" emailSent={false} emailError="SMTP down" link="http://x/l" />);
    expect(screen.getByText(/SMTP down/)).toBeInTheDocument();
    expect(screen.queryByText('http://x/l')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('http://x/l')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy invite link' }));
    expect(writeText).toHaveBeenCalledWith('http://x/l');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('labels a reset link as such', () => {
    render(<AccountLinkNotice who="Asha" emailSent={false} link="http://x/l" kind="reset" />);
    expect(screen.getByRole('button', { name: 'Copy reset link' })).toBeInTheDocument();
  });

  it('reveals the link read-only when the clipboard refuses', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    render(<AccountLinkNotice who="Asha" emailSent={false} link="http://x/l" />);
    expect(screen.getByText(/No mail provider is configured/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('http://x/l')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy invite link' }));
    expect(screen.getByRole('button', { name: 'Copy invite link' })).toBeInTheDocument();
    expect(await screen.findByText(/Could not copy automatically/)).toBeInTheDocument();
    expect(screen.getByDisplayValue('http://x/l')).toHaveAttribute('readonly');
  });
});
