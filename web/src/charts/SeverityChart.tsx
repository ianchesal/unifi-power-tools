import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { type SeverityBand, severityBand } from '@/severity';
import { ChartCard } from './ChartCard';
import { useStats } from './useStats';

interface Row {
  severity: number | null;
  count: number;
}

const BAND_COLOR: Record<SeverityBand, string> = {
  crit: 'var(--critical)',
  high: 'var(--critical)',
  med: 'var(--warning)',
  low: 'var(--muted-foreground)',
};

export function SeverityChart({ sinceDays, refreshKey }: { sinceDays: number; refreshKey: number }) {
  const rows = useStats<Row>('severity-distribution', sinceDays, refreshKey).map((r) => ({ ...r, severity: r.severity ?? -1 }));
  return (
    <ChartCard title="Severity distribution" description={`last ${sinceDays}d`} empty={rows.length === 0} emptyText="No findings in this range.">
      <ChartContainer config={{ count: { label: 'Events' } }} className="aspect-auto h-72 w-full">
        <BarChart data={rows} margin={{ left: -16, right: 8 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="severity" tickLine={false} axisLine={false} />
          <YAxis tickLine={false} axisLine={false} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Bar dataKey="count" radius={4}>
            {rows.map((r) => (
              <Cell key={r.severity} fill={BAND_COLOR[severityBand(r.severity)]} />
            ))}
          </Bar>
        </BarChart>
      </ChartContainer>
    </ChartCard>
  );
}
