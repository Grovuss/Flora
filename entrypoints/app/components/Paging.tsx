import { useEffect, useRef, useState } from 'react';
import type { Page } from '@/utils/roblox';
import type { AsyncState } from '../hooks';

export interface Paged<T> extends AsyncState<T[]> {
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  /** Starts over from the first page, e.g. after you posted something. */
  reload: () => void;
}

/** A cursor-paged list that starts with the first page and appends on loadMore(). */
export function usePaged<T>(load: (cursor: string | null) => Promise<Page<T>>, deps: unknown[]): Paged<T> {
  const [state, setState] = useState({
    items: [] as T[],
    next: null as string | null,
    loading: true,
    loadingMore: false,
    error: null as unknown,
  });
  const generation = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const fetchPage = (cursor: string | null, append: boolean) => {
    const g = generation.current;
    setState((s) => ({ ...s, loading: !append, loadingMore: append, items: append ? s.items : [] }));
    loadRef.current(cursor).then(
      (page) => {
        if (g !== generation.current) return;
        setState((s) => ({
          items: append ? [...s.items, ...page.items] : page.items,
          next: page.next,
          loading: false,
          loadingMore: false,
          error: null,
        }));
      },
      (error) => {
        if (g !== generation.current) return;
        // A failed extra page just stops paging; a failed first page is an error.
        setState((s) => ({
          ...s,
          loading: false,
          loadingMore: false,
          next: null,
          error: append ? s.error : error,
        }));
      },
    );
  };

  useEffect(() => {
    generation.current++;
    fetchPage(null, false);
  }, deps);

  return {
    data: state.loading || state.error ? undefined : state.items,
    loading: state.loading,
    error: state.error,
    hasMore: !!state.next,
    loadingMore: state.loadingMore,
    loadMore: () => {
      if (state.next && !state.loadingMore) fetchPage(state.next, true);
    },
    reload: () => {
      generation.current++;
      fetchPage(null, false);
    },
  };
}

export function LoadMore({ list }: { list: Pick<Paged<unknown>, 'hasMore' | 'loadingMore' | 'loadMore'> }) {
  if (!list.hasMore) return null;
  return (
    <button className="button button-quiet load-more" onClick={list.loadMore} disabled={list.loadingMore}>
      {list.loadingMore ? 'Loading…' : 'Load more'}
    </button>
  );
}
