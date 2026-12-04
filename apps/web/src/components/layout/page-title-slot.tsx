"use client";

import { createContext, useContext, useEffect, useState } from 'react';

/** The element in the top bar that hosts the page's h1 on desktop; null where there is no top bar. */
export const PageTitleSlotContext = createContext<HTMLElement | null>(null);

export function usePageTitleSlot() {
  return useContext(PageTitleSlotContext);
}

/** True at the desktop breakpoint (1024px), where the title lives in the top bar. */
export function useIsDesktop() {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return desktop;
}
