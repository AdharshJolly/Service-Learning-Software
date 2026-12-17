import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  store: { markRead: vi.fn(), markAllRead: vi.fn(), bulk: vi.fn(), loadMore: vi.fn(), retry: vi.fn() },
  replace: vi.fn(),
  getMe: vi.fn(),
  clearOffline: vi.fn(),
}));
const router = { replace: h.replace, push: vi.fn() };

vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/lib/notifications/runtime', () => ({ notificationStore: h.store }));
vi.mock('@/lib/notifications/use-notifications', () => ({ useNotifications: () => h.state }));
vi.mock('@/lib/api', () => ({ api: { getMe: h.getMe }, SESSION_ENDED_EVENT: 'sl:session-ended' }));
vi.mock('@/lib/offline-student', () => ({ clearOfflineAccess: h.clearOffline }));

import { NotificationHistory } from '@/components/notifications/notification-history';
import { RoleGuard } from '@/components/auth/role-guard';

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id, type: 'WEEKLY_UPDATE_SUBMITTED', title: `Title ${id}`, body: `Body ${id}`, entityType: 'x', entityId: 'e',
  metadata: {}, createdAt: '2026-03-01T10:00:00.000Z', readAt: null, ...over,
});
function setState(over: Record<string, unknown> = {}) {
  h.state = { items: [], unreadCount: 0, load: 'ready', nextCursor: null, moreError: false, loadingMore: false, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.store.markAllRead.mockResolvedValue(true);
  h.store.bulk.mockResolvedValue(undefined);
  setState();
});
afterEach(() => vi.useRealTimers());

describe('NotificationHistory', () => {
  it('shows loading, error with retry, and empty states', async () => {
    const user = userEvent.setup();
    setState({ load: 'loading' });
    const { rerender } = render(<NotificationHistory role="STUDENT" />);
    expect(screen.getByText('Loading notifications...')).toBeInTheDocument();
    setState({ load: 'error' });
    rerender(<NotificationHistory role="STUDENT" />);
    await user.click(screen.getByRole('button', { name: /Retry/ }));
    expect(h.store.retry).toHaveBeenCalled();
    setState();
    rerender(<NotificationHistory role="STUDENT" />);
    expect(screen.getByText('No notifications yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unread' }));
    expect(screen.getByText('All caught up.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Action needed' }));
    expect(screen.getByText('No actions needed.')).toBeInTheDocument();
  });

  it('gives admins no action filter', () => {
    render(<NotificationHistory role="ADMIN" />);
    expect(screen.queryByRole('button', { name: 'Action needed' })).toBeNull();
  });

  it('filters, selects and marks the selection as read', async () => {
    setState({ unreadCount: 1, items: [item('a'), item('b', { readAt: '2026-03-01T11:00:00.000Z' })] });
    const user = userEvent.setup();
    render(<NotificationHistory role="STUDENT" />);
    expect(screen.getByText('1 unread. Open a notification to see the related work.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unread' }));
    expect(screen.queryByText('Title b')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.click(screen.getByLabelText('Select Title a'));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark as read' }));
    expect(h.store.bulk).toHaveBeenCalledWith('read', ['a']);
    expect(await screen.findByText('Marked as read.')).toBeInTheDocument();
  });

  it('selects everything shown, clears it, and marks a link read on open', async () => {
    setState({ unreadCount: 2, items: [item('a'), item('b')] });
    const user = userEvent.setup();
    render(<NotificationHistory role="STUDENT" />);
    await user.click(screen.getByRole('button', { name: 'Select all shown' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByText('2 shown')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /Title a/ }));
    expect(h.store.markRead).toHaveBeenCalledWith('a');
  });

  it('confirms before deleting and reports it', async () => {
    setState({ items: [item('a')] });
    const user = userEvent.setup();
    render(<NotificationHistory role="STUDENT" />);
    await user.click(screen.getByLabelText('Select Title a'));
    await user.click(screen.getByRole('button', { name: /Delete/ }));
    expect(await screen.findByText('Delete 1 notification?')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Delete' }).at(-1)!);
    await waitFor(() => expect(h.store.bulk).toHaveBeenCalledWith('delete', ['a']));
    expect(await screen.findByText('Selection deleted.')).toBeInTheDocument();
  });

  it('shows an error when an update fails', async () => {
    setState({ unreadCount: 1, items: [item('a')] });
    h.store.markAllRead.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<NotificationHistory role="STUDENT" />);
    await user.click(screen.getByRole('button', { name: /Mark all as read/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not update notifications');
  });

  it('marks all read and pages older notifications', async () => {
    setState({ unreadCount: 1, items: [item('a')], nextCursor: 'c1' });
    const user = userEvent.setup();
    render(<NotificationHistory role="STUDENT" />);
    await user.click(screen.getByRole('button', { name: /Mark all as read/ }));
    expect(h.store.markAllRead).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Load older notifications' }));
    expect(h.store.loadMore).toHaveBeenCalled();
  });
});

describe('RoleGuard', () => {
  it('renders children for the matching role', async () => {
    h.getMe.mockResolvedValue({ user: { role: 'STUDENT' } });
    render(<RoleGuard role="STUDENT"><p>inside</p></RoleGuard>);
    expect(screen.getByText('Checking your session...')).toBeInTheDocument();
    expect(await screen.findByText('inside')).toBeInTheDocument();
  });

  it('sends other roles to their own dashboard', async () => {
    h.getMe.mockResolvedValue({ user: { role: 'ADMIN' } });
    render(<RoleGuard role="STUDENT"><p>inside</p></RoleGuard>);
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith('/admin/dashboard'));
  });

  it('sends signed-out users to login', async () => {
    h.getMe.mockRejectedValue(new Error('401'));
    render(<RoleGuard role="FACULTY"><p>inside</p></RoleGuard>);
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith('/login'));
  });

  it('keeps an offline student on the page and reloads when back online', async () => {
    h.getMe.mockRejectedValue(new TypeError('offline'));
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { value: { ...original, reload }, configurable: true });
    render(<RoleGuard role="STUDENT"><p>inside</p></RoleGuard>);
    expect(await screen.findByText(/Reconnect to check your session/)).toBeInTheDocument();
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(reload).toHaveBeenCalled();
    Object.defineProperty(window, 'location', { value: original, configurable: true });
  });

  it('clears offline access and leaves when the session ends', async () => {
    h.getMe.mockResolvedValue({ user: { role: 'STUDENT' } });
    render(<RoleGuard role="STUDENT"><p>inside</p></RoleGuard>);
    await screen.findByText('inside');
    act(() => { window.dispatchEvent(new Event('sl:session-ended')); });
    expect(h.clearOffline).toHaveBeenCalled();
    expect(h.replace).toHaveBeenCalledWith('/login');
  });
});
