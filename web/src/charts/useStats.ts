import { fetchJson } from '@/api';
import { useLatest } from '@/lib/useLatest';

// One stats endpoint for a window; [] on failure so a chart shows its empty state.
export function useStats<T>(path: string, sinceDays: number, refreshKey: number, extra = ''): T[] {
  const { data } = useLatest(
    () => fetchJson<T[]>(`/api/stats/${path}?sinceDays=${sinceDays}${extra}`).catch(() => [] as T[]),
    [path, sinceDays, extra, refreshKey]
  );
  return data ?? [];
}
