"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import type { Role } from '@/lib/api';
import { notificationStore } from '@/lib/notifications/runtime';
import { notificationHref } from '@/lib/notifications/navigation';
import { useNotifications } from '@/lib/notifications/use-notifications';
import { TOAST_DURATION_MS, type ToastItem } from '@/lib/notifications/toast-queue';

const ENTER_FALLBACK_MS = 400;
const EXIT_FALLBACK_MS = 350;

/**
 * Shows the head of the store's toast queue, one at a time. The auto-dismiss timer starts only after the enter animation
 * finished (the toast is actually visible), pauses while hovered or focused, and the next toast is promoted only after the
 * exit animation completed (the store enforces that; this component reports back via `toastExitDone`).
 */
export function ToastViewport({ role }: { role: Role }) {
  const { toasts } = useNotifications();
  const { active, phase } = toasts;
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Portal to <body>: the header uses backdrop-filter, which would otherwise become the containing block of `fixed`.
  if (!mounted) return null;
  return createPortal(
    <section
      aria-live="polite"
      aria-label="Notification toasts"
      data-testid="toast-viewport"
      className="pointer-events-none fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-4 right-4 z-50 flex w-[min(92vw,22rem)] flex-col"
    >
      {active && <ToastCard key={active.id} toast={active} exiting={phase === 'exiting'} role={role} />}
    </section>,
    document.body,
  );
}

function ToastCard({ toast, exiting, role }: Readonly<{ toast: ToastItem; exiting: boolean; role: Role }>) {
  const router = useRouter();
  const { items } = useNotifications();
  const [entered, setEntered] = useState(false);
  const [paused, setPaused] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remaining = useRef(TOAST_DURATION_MS);
  const startedAt = useRef(0);
  const exitReported = useRef(false);
  const pausedRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const startTimer = useCallback(() => {
    clearTimer();
    startedAt.current = Date.now();
    timer.current = setTimeout(() => notificationStore.dismissToast(), remaining.current);
  }, [clearTimer]);

  // Visible: enter animation done (or its fallback, e.g. reduced motion) -> start the countdown.
  const enteredRef = useRef(false);
  const markEntered = useCallback(() => {
    if (enteredRef.current) return;
    enteredRef.current = true;
    setEntered(true);
    if (!pausedRef.current) startTimer();
  }, [startTimer]);
  useEffect(() => {
    const t = setTimeout(markEntered, ENTER_FALLBACK_MS);
    return () => clearTimeout(t);
  }, [markEntered]);

  useEffect(() => {
    pausedRef.current = paused;
    if (!entered || exiting) return;
    if (paused) {
      if (timer.current) {
        clearTimer();
        remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt.current));
      }
    } else if (!timer.current) {
      startTimer();
    }
  }, [paused, entered, exiting, clearTimer, startTimer]);

  const reportExit = useCallback(() => {
    if (exitReported.current) return;
    exitReported.current = true;
    notificationStore.toastExitDone();
  }, []);
  useEffect(() => {
    if (!exiting) return;
    clearTimer();
    const t = setTimeout(reportExit, EXIT_FALLBACK_MS);
    return () => clearTimeout(t);
  }, [exiting, clearTimer, reportExit]);
  useEffect(() => clearTimer, [clearTimer]);

  const open = () => {
    const item = items.find((n) => n.id === toast.id);
    void notificationStore.markRead(toast.id);
    notificationStore.dismissToast();
    if (item) router.push(notificationHref(item.type, role));
  };

  let toastState = 'entering';
  if (exiting) toastState = 'exiting';
  else if (entered) toastState = 'visible';

  return (
    <output
      data-testid="toast"
      data-toast-id={toast.id}
      data-state={toastState}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onAnimationEnd={(e) => {
        if (e.target !== e.currentTarget) return;
        if (exiting) reportExit();
        else markEntered();
      }}
      className={`pointer-events-auto relative block overflow-hidden rounded-lg border border-border bg-surface-raised text-foreground shadow-elev-2 ${exiting ? 'animate-toast-out' : 'animate-toast-in'}`}
    >
      <button type="button" onClick={open} className="block w-full px-4 py-3 pr-10 text-left hover:bg-hover">
        <p className="text-sm font-semibold leading-tight">{toast.title}</p>
        <p className="mt-1 text-sm text-foreground-muted">{toast.body}</p>
      </button>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => notificationStore.dismissToast()}
        className="absolute right-2 top-2 rounded p-1 text-foreground-muted hover:bg-hover hover:text-foreground"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="h-1 w-full bg-surface-sunken" aria-hidden="true">
        <div
          data-testid="toast-progress"
          className="h-full origin-left bg-primary"
          style={{
            transform: 'scaleX(1)',
            animation: entered && !exiting ? `toast-progress ${TOAST_DURATION_MS}ms linear forwards` : undefined,
            animationPlayState: paused ? 'paused' : 'running',
          }}
        />
      </div>
    </output>
  );
}
