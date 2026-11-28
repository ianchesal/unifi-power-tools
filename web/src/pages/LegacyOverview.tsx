// Temporary: the pre-overhaul dashboard body inside the new shell. Replaced
// by OverviewPage (Task 4) and FindingsPage (Task 5).
import { useEffect, useState } from 'react';
import { fetchJson } from '@/api';
import { EventsOverTimeChart } from '@/components/EventsOverTimeChart';
import { FindingsSection } from '@/components/FindingsSection';
import { KpiStats } from '@/components/KpiStats';
import { QueueStrip } from '@/components/QueueStrip';
import { SeverityChart } from '@/components/SeverityChart';
import { TopSignaturesChart } from '@/components/TopSignaturesChart';
import { TopSourceIpsChart } from '@/components/TopSourceIpsChart';
import { useRefresh } from '@/lib/refresh';
import { PageHeader } from '@/shell/PageHeader';
import type { Playbook, QueueStats } from '@/types';

export function LegacyOverview() {
  const { key: refreshKey, refresh } = useRefresh();
  const [queue, setQueue] = useState<QueueStats | null>(null);
  const [entryTitles, setEntryTitles] = useState<ReadonlyMap<number, string>>(new Map());
  useEffect(() => {
    fetchJson<Playbook>('/api/playbook')
      .then(({ entries }) => setEntryTitles(new Map(entries.map((e) => [e.id, e.title]))))
      .catch(() => {});
    fetchJson<QueueStats>('/api/queue')
      .then(setQueue)
      .catch(() => {});
  }, [refreshKey]);
  return (
    <>
      <PageHeader title="Overview" />
      <div className="main">
        <KpiStats refreshKey={refreshKey} queue={queue} />
        <EventsOverTimeChart sinceDays={7} />
        <div className="charts-grid">
          <TopSignaturesChart sinceDays={7} />
          <TopSourceIpsChart sinceDays={7} />
          <SeverityChart sinceDays={7} />
        </div>
        <QueueStrip refreshKey={refreshKey} queue={queue} />
        <FindingsSection refreshKey={refreshKey} entryTitles={entryTitles} onChanged={refresh} />
      </div>
    </>
  );
}
