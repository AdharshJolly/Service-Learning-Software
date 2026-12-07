import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let search = '';
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(search) }));

import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useListQuery } from '@/hooks/use-list-query';

describe('useListQuery', () => {
  beforeEach(() => {
    search = '';
    window.history.replaceState(null, '', '/list');
  });

  it('defaults to page 1 and the default size', () => {
    const { result } = renderHook(() => useListQuery([10, 25], 10));
    expect(result.current.page).toBe(1);
    expect(result.current.pageSize).toBe(10);
  });

  it('reads valid values and rejects bad ones', () => {
    search = 'page=3&pageSize=25';
    expect(renderHook(() => useListQuery([10, 25], 10)).result.current).toMatchObject({ page: 3, pageSize: 25 });
    search = 'page=-2&pageSize=7';
    expect(renderHook(() => useListQuery([10, 25], 10)).result.current).toMatchObject({ page: 1, pageSize: 10 });
    search = 'page=abc';
    expect(renderHook(() => useListQuery([10, 25], 10)).result.current.page).toBe(1);
  });

  it('updateQuery sets, clears and resets the page in the URL', () => {
    window.history.replaceState(null, '', '/list?page=4&q=old');
    const { result } = renderHook(() => useListQuery([10], 10));
    act(() => result.current.updateQuery({ q: 'new' }));
    expect(window.location.search).toBe('?q=new');
    window.history.replaceState(null, '', '/list?page=4&q=old');
    act(() => result.current.updateQuery({ q: '' }, true));
    expect(window.location.search).toBe('?page=4');
  });

  it('does not touch history when nothing changes', () => {
    const spy = vi.spyOn(window.history, 'replaceState');
    const { result } = renderHook(() => useListQuery([10], 10));
    act(() => result.current.updateQuery({}));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('useDebouncedValue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('only publishes after the value stops changing', () => {
    const { result, rerender } = renderHook(({ v }) => useDebouncedValue(v, 200), { initialProps: { v: 'a' } });
    rerender({ v: 'ab' });
    act(() => { vi.advanceTimersByTime(150); });
    rerender({ v: 'abc' });
    act(() => { vi.advanceTimersByTime(150); });
    expect(result.current).toBe('a');
    act(() => { vi.advanceTimersByTime(60); });
    expect(result.current).toBe('abc');
  });
});
