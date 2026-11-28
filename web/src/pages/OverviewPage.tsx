import { fetchJson } from '@/api';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useRefresh } from '@/lib/refresh';
import { useLatest } from '@/lib/useLatest';
import { AttentionPanel } from '@/overview/AttentionPanel';
import { EventsOverTimeChart } from '@/overview/charts/EventsOverTimeChart';
import { SeverityChart } from '@/overview/charts/SeverityChart';
import { TopBarChart } from '@/overview/charts/TopBarChart';
import { KpiRow } from '@/overview/KpiRow';
import { QueueCallout } from '@/overview/QueueCallout';
import { PageHeader } from '@/shell/PageHeader';
import type { QueueStats } from '@/types';
import { useState } from 'react';

const RANGES = [
  { label: '24h', days: 1 },
  { label: '7d', days: 7 },
  { label: '30d', days: 30 },
];

export function OverviewPage() {
  const { key } = useRefresh();
  const [sinceDays, setSinceDays] = useState(7);
  // Fetched once per refresh for both the KPI tile and the queue callout.
  const queue = useLatest(() => fetchJson<QueueStats>('/api/queue'), [key]).data;

  return (
    <>
      <PageHeader
        title="Overview"
        subtitle="Findings and event trends across your UniFi network"
        actions={
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={String(sinceDays)}
            onValueChange={(v) => v && setSinceDays(Number(v))}
            aria-label="Chart range"
          >
            {RANGES.map((r) => (
              <ToggleGroupItem key={r.days} value={String(r.days)} aria-label={r.label} className="px-3">
                {r.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
      />
      <div className="grid gap-6 p-4 md:p-6">
        <KpiRow queue={queue} refreshKey={key} />
        <QueueCallout queue={queue} />
        <AttentionPanel refreshKey={key} />
        <section className="grid gap-4" aria-label="Trends">
          <EventsOverTimeChart sinceDays={sinceDays} refreshKey={key} />
          <div className="grid gap-4 lg:grid-cols-3">
            <TopBarChart title="Top signatures" path="top-signatures" labelKey="signature" color="var(--chart-1)" emptyText="No signatures in this range." sinceDays={sinceDays} refreshKey={key} />
            <TopBarChart title="Top source IPs" path="top-source-ips" labelKey="source_ip" color="var(--chart-2)" emptyText="No source IPs in this range." sinceDays={sinceDays} refreshKey={key} />
            <SeverityChart sinceDays={sinceDays} refreshKey={key} />
          </div>
        </section>
      </div>
    </>
  );
}
