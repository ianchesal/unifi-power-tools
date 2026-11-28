import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { ChartCard } from './ChartCard';
import { useStats } from './useStats';

interface Row {
  day: string;
  category: string;
  count: number;
}

export function EventsOverTimeChart({ sinceDays, refreshKey }: { sinceDays: number; refreshKey: number }) {
  const rows = useStats<Row>('activity-over-time', sinceDays, refreshKey);
  const days = [...new Set(rows.map((r) => r.day))].sort();
  const categories = [...new Set(rows.map((r) => r.category))];
  // Recharts needs safe keys: categories become c0, c1, ... with labels in the config.
  const config: ChartConfig = Object.fromEntries(
    categories.map((cat, i) => [`c${i}`, { label: cat, color: `var(--chart-${(i % 5) + 1})` }])
  );
  const data = days.map((day) => {
    const point: Record<string, number | string> = { day };
    categories.forEach((cat, i) => {
      point[`c${i}`] = rows.find((r) => r.day === day && r.category === cat)?.count ?? 0;
    });
    return point;
  });

  return (
    <ChartCard title="Events over time" description="by category" empty={data.length === 0} emptyText="No events in this range.">
      <ChartContainer config={config} className="aspect-auto h-64 w-full">
        <LineChart data={data} margin={{ left: -16, right: 8 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis tickLine={false} axisLine={false} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <ChartLegend content={<ChartLegendContent />} />
          {categories.map((cat, i) => (
            <Line key={cat} dataKey={`c${i}`} type="monotone" stroke={`var(--color-c${i})`} strokeWidth={2} dot={false} />
          ))}
        </LineChart>
      </ChartContainer>
    </ChartCard>
  );
}
