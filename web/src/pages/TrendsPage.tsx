import { useState } from 'react';
import { fetchJson } from '@/api';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { eventsDelta } from '@/lib/kpi';
import { useRefresh } from '@/lib/refresh';
import { useLatest } from '@/lib/useLatest';
import { EventsOverTimeChart } from '@/charts/EventsOverTimeChart';
import { SeverityChart } from '@/charts/SeverityChart';
import { TopBarChart } from '@/charts/TopBarChart';
import { PageHeader } from '@/shell/PageHeader';

const RANGES = [
  { label: '24h', days: 1 },
  { label: '7d', days: 7 },
  { label: '30d', days: 30 },
];

export function TrendsPage() {
  const { key } = useRefresh();
  const [sinceDays, setSinceDays] = useState(7);
  const recent = useLatest(
    () => fetchJson<{ day: string; category: string; count: number }[]>('/api/stats/activity-over-time?sinceDays=2'),
    [key]
  ).data;
  const { last24h, deltaPct } = eventsDelta(recent ?? []);

  return (
    <>
      <PageHeader
        title="Trends"
        subtitle="What the gateway has been reporting"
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
      <div className="grid gap-4 p-4 md:p-6">
        {last24h !== null && (
          <p className="text-sm">
            <span className="font-semibold tabular-nums">{last24h.toLocaleString()}</span> events on the latest day
            {deltaPct !== null && `, ${deltaPct > 0 ? '+' : ''}${deltaPct}% on the day before`}
          </p>
        )}
        <EventsOverTimeChart sinceDays={sinceDays} refreshKey={key} />
        <div className="grid gap-4 lg:grid-cols-3">
          <TopBarChart title="Top signatures" path="top-signatures" labelKey="signature" color="var(--chart-1)" emptyText="No signatures in this range." sinceDays={sinceDays} refreshKey={key} />
          <TopBarChart title="Top source IPs" path="top-source-ips" labelKey="source_ip" color="var(--chart-3)" emptyText="No source IPs in this range." sinceDays={sinceDays} refreshKey={key} />
          <SeverityChart sinceDays={sinceDays} refreshKey={key} />
        </div>
      </div>
    </>
  );
}
