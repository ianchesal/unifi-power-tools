import { type DependencyList, useEffect, useState } from 'react';
import { errorMessage } from '@/api';

export interface Latest<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

// Runs `load` whenever `deps` change; a slower, superseded call never
// overwrites a newer one. The last good data is kept while reloading.
export function useLatest<T>(load: () => Promise<T>, deps: DependencyList): Latest<T> {
  const [state, setState] = useState<Latest<T>>({ data: null, error: null, loading: true });
  // Deps are the caller's, so the linter can't check them.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    let stale = false;
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (data) => {
        if (!stale) setState({ data, error: null, loading: false });
      },
      (err: unknown) => {
        if (!stale) setState((s) => ({ ...s, error: errorMessage(err), loading: false }));
      }
    );
    return () => {
      stale = true;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}
