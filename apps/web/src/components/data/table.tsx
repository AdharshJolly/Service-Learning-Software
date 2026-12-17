import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Real <table>. The scroll region is focusable so keyboard users can scroll it, and it carries the accessible name.
 * Wide input grids keep the table and scroll horizontally; the first column can be sticky via `stickyFirst`.
 */
export interface TableProps extends React.TableHTMLAttributes<HTMLTableElement> {
  /** Accessible name for the table. Required. */
  label: string;
  dense?: boolean;
  stickyFirst?: boolean;
}

const TableContext = React.createContext<{ dense: boolean; stickyFirst: boolean }>({ dense: false, stickyFirst: false });

export function Table({ label, dense = false, stickyFirst = false, className, children, ...props }: Readonly<TableProps>) {
  return (
    <section
      aria-label={label}
      tabIndex={0}
      className="relative overflow-x-auto rounded-xl shadow-elev-1 border border-border bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
    >
      <TableContext.Provider value={{ dense, stickyFirst }}>
        <table className={cn('w-full border-collapse text-left text-sm', className)} {...props}>
          {children}
        </table>
      </TableContext.Provider>
    </section>
  );
}

export function TableHeader({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn('border-b border-border-strong/50 bg-surface-sunken', className)} {...props} />;
}

export function TableBody({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn('[&>tr:last-child]:border-b-0', className)} {...props} />;
}

export function TableRow({ className, selected, ...props }: React.HTMLAttributes<HTMLTableRowElement> & { selected?: boolean }) {
  return <tr aria-selected={selected || undefined} className={cn('border-b border-border transition-colors duration-fast focus-within:bg-selected hover:bg-hover', selected && 'bg-selected', className)} {...props} />;
}

export interface TableHeadProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean;
  /** Provide for sortable columns; renders a button and sets aria-sort. */
  sort?: 'ascending' | 'descending' | 'none';
  onSort?: () => void;
}

export function TableHead({ numeric, sort, onSort, className, children, ...props }: Readonly<TableHeadProps>) {
  const { dense, stickyFirst } = React.useContext(TableContext);
  return (
    <th
      scope="col"
      aria-sort={onSort ? sort ?? 'none' : undefined}
      className={cn(
        'whitespace-nowrap px-4 text-sm font-medium text-foreground-muted',
        dense ? 'py-2' : 'py-3.5',
        numeric && 'text-right',
        stickyFirst && 'first:sticky first:left-0 first:z-10 first:bg-surface',
        className
      )}
      {...props}
    >
      {onSort ? (
        <button type="button" onClick={onSort} className="inline-flex items-center gap-1 rounded-sm hover:text-primary-text">
          {children}
          {sort && sort !== 'none' ? <span aria-hidden="true">{sort === 'ascending' ? '↑' : '↓'}</span> : null}
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function TableCell({ numeric, className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  const { dense, stickyFirst } = React.useContext(TableContext);
  return (
    <td
      className={cn(
        'px-4 align-middle text-sm text-foreground',
        dense ? 'py-2' : 'py-4',
        numeric && 'tabular text-right',
        stickyFirst && 'first:sticky first:left-0 first:z-10 first:bg-surface',
        className
      )}
      {...props}
    />
  );
}
