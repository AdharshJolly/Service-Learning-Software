"use client";

import * as React from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { useIsDesktop, usePageTitleSlot } from './page-title-slot';

interface PageHeaderProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: string;
  description?: string;
  children?: React.ReactNode;
}

/**
 * The single h1 of a page, with optional description and primary actions. On desktop the h1 is
 * rendered into the top bar so it sits level with the account pill; elsewhere it stays inline.
 */
export function PageHeader({ title, description, children, className, ...props }: Readonly<PageHeaderProps>) {
  const slot = usePageTitleSlot();
  const desktop = useIsDesktop();
  const inBar = desktop && slot !== null;

  const descriptionText = description ? <p className="max-w-prose text-body-sm text-foreground-muted">{description}</p> : null;

  if (inBar) {
    // Title and description sit together in the top bar, level with the account pill; actions stay in the page.
    const titleBlock = createPortal(
      <div className="min-w-0 space-y-0.5">
        <h1 className="break-words text-h1 tracking-tight text-foreground">{title}</h1>
        {descriptionText}
      </div>,
      slot
    );
    if (!children) return titleBlock;
    return (
      <>
        {titleBlock}
        <div className={cn('mb-6 flex flex-wrap items-center justify-end gap-2', className)} {...props}>
          {children}
        </div>
      </>
    );
  }

  return (
    <div className={cn('mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-end', className)} {...props}>
      <div className="min-w-0 space-y-1">
        <h1 className="break-words text-h1 tracking-tight text-foreground">{title}</h1>
        {descriptionText}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

interface SectionHeaderProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: string;
  description?: string;
  children?: React.ReactNode;
}

export function SectionHeader({ title, description, children, className, ...props }: Readonly<SectionHeaderProps>) {
  return (
    <div className={cn('mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center', className)} {...props}>
      <div className="min-w-0 space-y-1">
        <h2 className="text-h2 text-foreground">{title}</h2>
        {description && <p className="text-body-sm text-foreground-muted">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
