import { fetchJson } from '@/api';
import { findFindingById } from '@/lib/findingLogic';
import { useRefresh } from '@/lib/refresh';
import { useLatest } from '@/lib/useLatest';
import type { Finding, Playbook } from '@/types';

// Looks a finding up by id. A result is only used for the id it was fetched
// for, so moving between findings never shows the previous one.
export function useFinding(id: number) {
  const { key } = useRefresh();
  const lookup = useLatest(
    () => findFindingById(id, (view) => fetchJson<Finding[]>(`/api/findings?view=${view}`)).then((finding) => ({ id, finding })),
    [id, key]
  );
  const fresh = lookup.data?.id === id ? lookup.data : null;
  return { finding: fresh?.finding ?? null, loading: !fresh && !lookup.error, error: lookup.error };
}

// Playbook entry titles by id, for the entries a verdict cites.
export function useEntryTitles(): ReadonlyMap<number, string> {
  const { key } = useRefresh();
  const playbook = useLatest(() => fetchJson<Playbook>('/api/playbook'), [key]).data;
  return new Map((playbook?.entries ?? []).map((e) => [e.id, e.title] as const));
}
