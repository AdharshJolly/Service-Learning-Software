import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  store: {
    start: vi.fn(), stop: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn(), loadMore: vi.fn(), retry: vi.fn(),
    dismissToast: vi.fn(), toastExitDone: vi.fn(),
  },
  push: vi.fn(),
}));
const stableRouter = { push: h.push };

vi.mock('next/navigation', () => ({ useRouter: () => stableRouter }));
vi.mock('@/lib/notifications/runtime', () => ({ notificationStore: h.store }));
vi.mock('@/lib/notifications/use-notifications', () => ({ useNotifications: () => h.state }));

import { NotificationCenter } from '@/components/notifications/notification-center';
import { ToastViewport } from '@/components/notifications/toast-viewport';

const iso = (agoMs: number) => new Date(Date.now() - agoMs).toISOString();
const item = (id: string, over: Record<string, unknown> = {}) => ({
  id, type: 'WEEKLY_UPDATE_SUBMITTED', title: `Title ${id}`, body: `Body ${id}`, entityType: 'x', entityId: 'e',
  metadata: {}, createdAt: iso(5_000), readAt: null, ...over,
});

function setState(over: Record<string, unknown> = {}) {
  h.state = {
    items: [], unreadCount: 0, load: 'ready', connection: 'live', nextCursor: null, moreError: false, loadingMore: false,
    toasts: { active: null, phase: 'idle' },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.store.markRead.mockResolvedValue(undefined);
  h.store.markAllRead.mockResolvedValue(undefined);
  h.store.loadMore.mockResolvedValue(undefined);
  setState();
});
afterEach(() => { vi.useRealTimers(); });

describe('NotificationCenter', () => {
  it('filters to student actions and restores the filtered inbox and focus on Back', async () => {
    setState({ items: [
      item('review', { type: 'WEEKLY_UPDATE_REVISION_REQUESTED', metadata: { weekNumber: 4 }, title: 'Revise week 4' }),
      item('visit', { type: 'FIELD_VISIT_RECORDED', title: 'Visit recorded' }),
    ] });
    const user = userEvent.setup();
    render(<NotificationCenter role="STUDENT" />);
    await user.click(screen.getByTestId('notification-bell'));
    await user.click(screen.getByRole('button', { name: 'Action needed' }));
    expect(screen.queryByText('Visit recorded')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Revise week 4/ }));
    expect(h.push).toHaveBeenCalledWith('/student/progress#week-4');
    fireEvent.popState(window);
    expect(screen.getByRole('button', { name: 'Action needed' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByRole('button', { name: /Revise week 4/ })).toHaveFocus());
  });
  it('starts and stops the store, shows no badge when nothing is unread', () => {
    const { unmount } = render(<NotificationCenter role="STUDENT" />);
    expect(h.store.start).toHaveBeenCalled();
    expect(screen.queryByTestId('notification-badge')).toBeNull();
    expect(screen.getByTestId('notification-bell')).toHaveAttribute('aria-label', 'Notifications');
    unmount();
    expect(h.store.stop).toHaveBeenCalled();
  });

  it('shows the unread badge and caps it at 99+', () => {
    setState({ unreadCount: 3 });
    const { unmount } = render(<NotificationCenter role="STUDENT" />);
    expect(screen.getByTestId('notification-badge')).toHaveTextContent('3');
    expect(screen.getByTestId('notification-bell')).toHaveAttribute('aria-label', 'Notifications, 3 unread');
    unmount();
    setState({ unreadCount: 150 });
    render(<NotificationCenter role="STUDENT" />);
    expect(screen.getByTestId('notification-badge')).toHaveTextContent('99+');
  });

  it.each([
    ['idle', 'notification-loading'],
    ['loading', 'notification-loading'],
    ['error', 'notification-error'],
  ])('shows the %s panel state', async (load, testid) => {
    setState({ load });
    render(<NotificationCenter role="STUDENT" />);
    await userEvent.setup().click(screen.getByTestId('notification-bell'));
    expect(screen.getByTestId(testid)).toBeInTheDocument();
    expect(screen.getByTestId('notification-panel')).toHaveFocus();
  });

  it('retries after a load error', async () => {
    setState({ load: 'error' });
    render(<NotificationCenter role="STUDENT" />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('notification-bell'));
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(h.store.retry).toHaveBeenCalled();
  });

  it('shows the empty state and the connection label', async () => {
    setState({ connection: 'closed' });
    render(<NotificationCenter role="STUDENT" />);
    await userEvent.setup().click(screen.getByTestId('notification-bell'));
    expect(screen.getByTestId('notification-empty')).toBeInTheDocument();
    expect(screen.getByTestId('notification-connection')).toHaveTextContent('Offline');
    expect(screen.getByTestId('notification-mark-all')).toBeDisabled();
  });

  it('labels live and reconnecting connections', async () => {
    setState({ connection: 'live' });
    const { unmount } = render(<NotificationCenter role="STUDENT" />);
    await userEvent.setup().click(screen.getByTestId('notification-bell'));
    expect(screen.getByTestId('notification-connection')).toHaveTextContent('Live');
    unmount();
    setState({ connection: 'connecting' });
    render(<NotificationCenter role="STUDENT" />);
    await userEvent.setup().click(screen.getByTestId('notification-bell'));
    expect(screen.getByTestId('notification-connection')).toHaveTextContent('Reconnecting');
  });

  it('lists items with relative times and read state, marks all read', async () => {
    setState({
      unreadCount: 2,
      items: [
        item('1'),
        item('2', { createdAt: iso(5 * 60_000), readAt: iso(1000) }),
        item('3', { createdAt: iso(3 * 3600_000) }),
        item('4', { createdAt: iso(2 * 86400_000) }),
      ],
    });
    render(<NotificationCenter role="STUDENT" />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('notification-bell'));
    expect(screen.getAllByTestId('notification-item')).toHaveLength(4);
    expect(screen.getByText('just now')).toBeInTheDocument();
    expect(screen.getByText('5m ago')).toBeInTheDocument();
    expect(screen.getByText('3h ago')).toBeInTheDocument();
    expect(screen.getByText('2d ago')).toBeInTheDocument();
    expect(screen.getAllByText('Unread').length).toBe(3);
    await user.click(screen.getByTestId('notification-mark-all'));
    expect(h.store.markAllRead).toHaveBeenCalled();
  });

  it('opens an item and routes to its destination', async () => {
    setState({ unreadCount: 1, items: [item('1')] });
    render(<NotificationCenter role="STUDENT" />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('notification-bell'));
    await user.click(screen.getByText('Title 1'));
    expect(h.store.markRead).toHaveBeenCalledWith('1');
    expect(h.push).toHaveBeenCalledWith('/student/progress');
    expect(screen.queryByTestId('notification-panel')).toBeNull();
  });

  it('sets the hash when the destination is on the current page', async () => {
    window.history.replaceState({}, '', '/student/progress');
    setState({ items: [item('1', { metadata: { weekNumber: 3 } })] });
    render(<NotificationCenter role="STUDENT" />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('notification-bell'));
    await user.click(screen.getByText('Title 1'));
    expect(window.location.hash).toBe('#week-3');
    expect(h.push).not.toHaveBeenCalled();
  });

  it('re-dispatches hashchange when already on that hash', async () => {
    window.history.replaceState({}, '', '/student/progress#week-3');
    const onHash = vi.fn();
    window.addEventListener('hashchange', onHash);
    setState({ items: [item('1', { metadata: { weekNumber: 3 } })] });
    render(<NotificationCenter role="STUDENT" />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('notification-bell'));
    await user.click(screen.getByText('Title 1'));
    expect(onHash).toHaveBeenCalled();
    window.removeEventListener('hashchange', onHash);
    window.history.replaceState({}, '', '/');
  });

  it('closes on Escape and returns focus to the bell, and on outside click', async () => {
    render(<NotificationCenter role="STUDENT" />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('notification-bell'));
    expect(screen.getByTestId('notification-panel')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('notification-panel')).toBeNull();
    expect(screen.getByTestId('notification-bell')).toHaveFocus();
    await user.click(screen.getByTestId('notification-bell'));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('notification-panel')).toBeNull();
    // inside click keeps it open
    await user.click(screen.getByTestId('notification-bell'));
    fireEvent.mouseDown(screen.getByTestId('notification-panel'));
    expect(screen.getByTestId('notification-panel')).toBeInTheDocument();
  });

  it('loads more with the button, and offers retry when loading more failed', async () => {
    setState({ items: [item('1')], nextCursor: 'c1' });
    const { unmount } = render(<NotificationCenter role="STUDENT" />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('notification-bell'));
    await user.click(screen.getByTestId('notification-load-more'));
    expect(h.store.loadMore).toHaveBeenCalled();
    unmount();
    h.store.loadMore.mockClear();
    setState({ items: [item('1')], nextCursor: 'c1', moreError: true });
    render(<NotificationCenter role="STUDENT" />);
    await user.click(screen.getByTestId('notification-bell'));
    await user.click(screen.getByRole('button', { name: /Could not load more/ }));
    expect(h.store.loadMore).toHaveBeenCalled();
  });

  it('shows the loading label while loading more', async () => {
    setState({ items: [item('1')], nextCursor: 'c1', loadingMore: true });
    render(<NotificationCenter role="STUDENT" />);
    await userEvent.setup().click(screen.getByTestId('notification-bell'));
    expect(screen.getByTestId('notification-load-more')).toBeDisabled();
    expect(screen.getByTestId('notification-load-more')).toHaveTextContent('Loading…');
  });

  it('auto-loads more when the sentinel scrolls into view', async () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    let cb: (e: { isIntersecting: boolean }[]) => void = () => undefined;
    class IO {
      constructor(fn: typeof cb) { cb = fn; }
      observe = observe;
      disconnect = disconnect;
    }
    vi.stubGlobal('IntersectionObserver', IO);
    setState({ items: [item('1')], nextCursor: 'c1' });
    const { unmount } = render(<NotificationCenter role="STUDENT" />);
    await userEvent.setup().click(screen.getByTestId('notification-bell'));
    expect(observe).toHaveBeenCalled();
    cb([{ isIntersecting: false }]);
    expect(h.store.loadMore).not.toHaveBeenCalled();
    cb([{ isIntersecting: true }]);
    expect(h.store.loadMore).toHaveBeenCalled();
    unmount();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('ToastViewport', () => {
  const toast = { id: 't1', title: 'Hello', body: 'World' };

  it('renders an empty live region when there is no toast', async () => {
    render(<ToastViewport role="STUDENT" />);
    expect(await screen.findByTestId('toast-viewport')).toBeInTheDocument();
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('shows the toast, marks it visible after the enter fallback, then auto-dismisses', () => {
    vi.useFakeTimers();
    setState({ toasts: { active: toast, phase: 'showing' } });
    render(<ToastViewport role="STUDENT" />);
    expect(screen.getByTestId('toast')).toHaveAttribute('data-state', 'entering');
    act(() => { vi.advanceTimersByTime(450); });
    expect(screen.getByTestId('toast')).toHaveAttribute('data-state', 'visible');
    expect(h.store.dismissToast).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(h.store.dismissToast).toHaveBeenCalled();
  });

  it('pauses on hover and focus, resumes on leave and blur', () => {
    vi.useFakeTimers();
    setState({ toasts: { active: toast, phase: 'showing' } });
    render(<ToastViewport role="STUDENT" />);
    const el = screen.getByTestId('toast');
    act(() => { vi.advanceTimersByTime(450); });
    fireEvent.mouseEnter(el);
    expect(screen.getByTestId('toast-progress')).toHaveStyle({ animationPlayState: 'paused' });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(h.store.dismissToast).not.toHaveBeenCalled();
    fireEvent.mouseLeave(el);
    expect(screen.getByTestId('toast-progress')).toHaveStyle({ animationPlayState: 'running' });
    fireEvent.focus(el);
    fireEvent.blur(el);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(h.store.dismissToast).toHaveBeenCalled();
  });

  it('does not start the countdown if hovered before the enter finished', () => {
    vi.useFakeTimers();
    setState({ toasts: { active: toast, phase: 'showing' } });
    render(<ToastViewport role="STUDENT" />);
    fireEvent.mouseEnter(screen.getByTestId('toast'));
    act(() => { vi.advanceTimersByTime(450); });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(h.store.dismissToast).not.toHaveBeenCalled();
  });

  it('dismisses with the close button', async () => {
    setState({ toasts: { active: toast, phase: 'showing' } });
    render(<ToastViewport role="STUDENT" />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(h.store.dismissToast).toHaveBeenCalled();
  });

  it('opens the notification: marks read, dismisses and routes', async () => {
    setState({ items: [item('t1')], toasts: { active: toast, phase: 'showing' } });
    render(<ToastViewport role="ADMIN" />);
    await userEvent.setup().click(screen.getByText('Hello'));
    expect(h.store.markRead).toHaveBeenCalledWith('t1');
    expect(h.store.dismissToast).toHaveBeenCalled();
    expect(h.push).toHaveBeenCalled();
  });

  it('does not route when the notification is no longer in the list', async () => {
    setState({ items: [], toasts: { active: toast, phase: 'showing' } });
    render(<ToastViewport role="STUDENT" />);
    await userEvent.setup().click(screen.getByText('Hello'));
    expect(h.store.dismissToast).toHaveBeenCalled();
    expect(h.push).not.toHaveBeenCalled();
  });

  it('reports the exit exactly once via the fallback timer', () => {
    vi.useFakeTimers();
    setState({ toasts: { active: toast, phase: 'exiting' } });
    render(<ToastViewport role="STUDENT" />);
    const el = screen.getByTestId('toast');
    expect(el).toHaveAttribute('data-state', 'exiting');
    act(() => { vi.advanceTimersByTime(500); });
    expect(h.store.toastExitDone).toHaveBeenCalledTimes(1);
  });

  it('reports the exit from the fallback timer when no animation fires', () => {
    vi.useFakeTimers();
    setState({ toasts: { active: toast, phase: 'exiting' } });
    render(<ToastViewport role="STUDENT" />);
    act(() => { vi.advanceTimersByTime(400); });
    expect(h.store.toastExitDone).toHaveBeenCalledTimes(1);
  });
});
