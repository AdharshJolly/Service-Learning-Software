import { useCallback } from 'react';
import { useSearchParams } from 'next/navigation';

export function useListQuery(pageSizes: readonly number[], defaultPageSize: number) {
  const query = useSearchParams();
  const requestedPage = Number(query.get('page'));
  const requestedSize = Number(query.get('pageSize'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const pageSize = pageSizes.includes(requestedSize) ? requestedSize : defaultPageSize;

  const updateQuery = useCallback((changes: Record<string, string>, keepPage = false) => {
    const url = new URL(window.location.href);
    if (!keepPage) url.searchParams.delete('page');
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  }, []);

  return { query, page, pageSize, updateQuery };
}
