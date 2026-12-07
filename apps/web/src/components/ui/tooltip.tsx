'use client';

import * as React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn } from '@/lib/utils';

const TooltipProvider = ({ children }: { children: React.ReactNode }) => (
  <TooltipPrimitive.Provider delayDuration={400} skipDelayDuration={200}>
    {children}
  </TooltipPrimitive.Provider>
);

export interface TooltipProps {
  /** Short text label only; never put essential information or interactive content here. */
  label: string;
  children: React.ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
}

/** Hover and keyboard-focus hint for icon-only controls. Dismissible with Escape; hidden on touch. */
function Tooltip({ label, children, side = 'top' }: Readonly<TooltipProps>) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className={cn('z-[60] max-w-xs rounded-md bg-foreground px-2 py-1 text-caption text-background shadow-elev-1 max-lg:hidden [@media(pointer:coarse)]:hidden')}
        >
          {label}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export { Tooltip, TooltipProvider };
