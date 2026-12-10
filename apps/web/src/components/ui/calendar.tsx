'use client';

import * as React from 'react';
import { DayPicker, type DayPickerProps } from 'react-day-picker';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export type CalendarProps = DayPickerProps;

/**
 * Month grid. Monday-first, outside-month days stay visible, muted and selectable (D3).
 * 40px cells on desktop, 44px on touch. Selection is a filled primary cell; range middle is a selected tint.
 */
export function Calendar({ className, classNames, ...props }: CalendarProps) {
  return (
    <DayPicker
      weekStartsOn={1}
      showOutsideDays
      fixedWeeks
      className={cn('w-full', className)}
      classNames={{
        root: 'w-full',
        months: 'relative w-full',
        month: 'w-full',
        month_caption: 'flex h-10 items-center justify-center',
        caption_label: 'text-sm font-semibold text-foreground',
        nav: 'absolute right-0 top-0 flex items-center gap-1',
        button_previous:
          'inline-flex h-9 w-9 items-center justify-center rounded-md text-foreground-muted hover:bg-hover hover:text-foreground max-sm:h-11 max-sm:w-11',
        button_next:
          'inline-flex h-9 w-9 items-center justify-center rounded-md text-foreground-muted hover:bg-hover hover:text-foreground max-sm:h-11 max-sm:w-11',
        month_grid: 'w-full border-collapse',
        weekdays: '',
        weekday: 'h-8 text-center text-caption font-medium text-foreground-muted',
        week: '',
        day: 'p-0 text-center',
        day_button:
          'tabular mx-auto inline-flex h-10 w-10 items-center justify-center rounded-md text-sm text-foreground hover:bg-hover max-sm:h-11 max-sm:w-11',
        selected: '[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary',
        range_start: '[&>button]:bg-primary [&>button]:text-primary-foreground',
        range_end: '[&>button]:bg-primary [&>button]:text-primary-foreground',
        // Middle days also carry `selected`; `!` keeps the light fill and dark text from losing to its primary styles.
        range_middle:
          '[&>button]:!bg-selected [&>button]:!text-foreground [&>button]:hover:!bg-primary [&>button]:hover:!text-primary-foreground [&>button]:rounded-none',
        today: '[&>button]:border [&>button]:border-border-strong [&>button]:font-semibold',
        outside: '[&>button]:text-foreground-muted',
        disabled: '[&>button]:cursor-not-allowed [&>button]:text-disabled-foreground [&>button]:hover:bg-transparent',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === 'left' ? <ChevronLeft className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />,
      }}
      {...props}
    />
  );
}
