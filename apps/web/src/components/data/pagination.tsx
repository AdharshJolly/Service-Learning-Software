import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';

interface PaginationProps {
  /** Plural noun for the rows, e.g. "teams". */
  noun: string;
  total: number;
  /** The page and page size the server actually returned. */
  page: number;
  resultPageSize: number;
  totalPages: number;
  /** The page size selected in the URL, and the choices. */
  pageSize: number;
  pageSizes: number[];
  fetching: boolean;
  updateQuery: (changes: Record<string, string>, replace?: boolean) => void;
}

export function Pagination({ noun, total, page, resultPageSize, totalPages, pageSize, pageSizes, fetching, updateQuery }: Readonly<PaginationProps>) {
  const from = total === 0 ? 0 : (page - 1) * resultPageSize + 1;
  const to = Math.min(total, page * resultPageSize);
  return (
    <nav aria-label="Pagination" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-foreground-muted" aria-live="polite">
        {total === 0 ? `0 ${noun}` : `Showing ${from}–${to} of ${total.toLocaleString()} ${noun}`}
      </p>
      <div className="flex items-center gap-3">
        <Select aria-label="Rows per page" value={String(pageSize)} onChange={(e) => updateQuery({ pageSize: e.target.value })} className="w-32">
          {pageSizes.map((n) => <option key={n} value={n}>{n} / page</option>)}
        </Select>
        <Button variant="outline" size="sm" disabled={page <= 1 || fetching} onClick={() => updateQuery({ page: String(page - 1) }, true)} aria-label="Previous page">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <span className="text-sm text-foreground-muted">Page {page} of {totalPages}</span>
        <Button variant="outline" size="sm" disabled={page >= totalPages || fetching} onClick={() => updateQuery({ page: String(page + 1) }, true)} aria-label="Next page">
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
