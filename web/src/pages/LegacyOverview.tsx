// Temporary: the pre-overhaul findings section inside the new shell.
// Replaced by FindingsPage (Task 5).
import { useEffect, useState } from 'react';
import { fetchJson } from '@/api';
import { FindingsSection } from '@/components/FindingsSection';
import { useRefresh } from '@/lib/refresh';
import { PageHeader } from '@/shell/PageHeader';
import type { Playbook } from '@/types';

export function LegacyOverview() {
  const { key: refreshKey, refresh } = useRefresh();
  const [entryTitles, setEntryTitles] = useState<ReadonlyMap<number, string>>(new Map());
  useEffect(() => {
    fetchJson<Playbook>('/api/playbook')
      .then(({ entries }) => setEntryTitles(new Map(entries.map((e) => [e.id, e.title]))))
      .catch(() => {});
  }, [refreshKey]);
  return (
    <>
      <PageHeader title="Findings" />
      <div className="main">
        <FindingsSection refreshKey={refreshKey} entryTitles={entryTitles} onChanged={refresh} />
      </div>
    </>
  );
}
