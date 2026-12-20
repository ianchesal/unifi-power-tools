import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { truncateLabel } from '@/format';
import { ChartCard } from './ChartCard';
import { useStats } from './useStats';

const LIMIT = 8;

// Horizontal top-N bar chart, shared by top signatures and top source IPs.
export function TopBarChart({
  title,
  path,
  labelKey,
  color,
  emptyText,
  sinceDays,
  refreshKey,
}: {
  title: string;
  path: string;
  labelKey: string;
  color: string;
  emptyText: string;
  sinceDays: number;
  refreshKey: number;
}) {
  const rows = useStats<Record<string, string | number>>(path, sinceDays, refreshKey, `&limit=${LIMIT}`);
  return (
    <ChartCard title={title} description={`last ${sinceDays}d`} empty={rows.length === 0} emptyText={emptyText}>
      <ChartContainer config={{ count: { label: 'Events', color } }} className="aspect-auto h-72 w-full">
        <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 8 }}>
          <CartesianGrid horizontal={false} />
          <XAxis type="number" tickLine={false} axisLine={false} allowDecimals={false} />
          <YAxis
            type="category"
            dataKey={labelKey}
            width={128}
            tickLine={false}
            axisLine={false}
            tick={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}
            tickFormatter={(v: string) => truncateLabel(String(v), 18)}
          />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Bar dataKey="count" fill="var(--color-count)" radius={4} />
        </BarChart>
      </ChartContainer>
    </ChartCard>
  );
}
