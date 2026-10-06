/**
 * Pure toast queue (Milestone K). One toast is on screen at a time; the rest wait in arrival order. A toast is
 * `visible` until it is dismissed (by the user or its timer), then `exiting` while its exit animation plays, and the
 * next one is promoted only when that animation has finished, so toasts never overlap and a burst is shown sequentially.
 * No timers or DOM here: the view starts the timer once the toast is actually visible and reports back through these functions.
 */
export interface ToastItem {
  id: string;
  title: string;
  body: string;
}

export interface ToastState {
  active: ToastItem | null;
  phase: 'visible' | 'exiting';
  waiting: ToastItem[];
  /** Every id ever queued (bounded), so a notification can never toast twice (live push + recovery, reconnect replays). */
  seen: string[];
}

export const TOAST_DURATION_MS = 6000;
const SEEN_LIMIT = 500;

export const initialToastState = (): ToastState => ({ active: null, phase: 'visible', waiting: [], seen: [] });

export function enqueueToast(state: ToastState, toast: ToastItem): ToastState {
  if (state.seen.includes(toast.id)) return state;
  const seen = [...state.seen, toast.id].slice(-SEEN_LIMIT);
  if (!state.active) return { ...state, active: toast, phase: 'visible', seen };
  return { ...state, waiting: [...state.waiting, toast], seen };
}

/** Start the exit animation of the visible toast. No-op when nothing is visible (a double click or a late timer). */
export function dismissActive(state: ToastState): ToastState {
  if (!state.active || state.phase !== 'visible') return state;
  return { ...state, phase: 'exiting' };
}

/** The exit animation finished: promote the next waiting toast, if any. */
export function finishExit(state: ToastState): ToastState {
  if (!state.active || state.phase !== 'exiting') return state;
  const [next, ...rest] = state.waiting;
  return { ...state, active: next ?? null, phase: 'visible', waiting: rest };
}

/** Drop a toast whose notification was read elsewhere before it was shown; an active one is dismissed normally. */
export function removeWaiting(state: ToastState, id: string): ToastState {
  return { ...state, waiting: state.waiting.filter((t) => t.id !== id) };
}
