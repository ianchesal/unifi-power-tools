import NumberFlow from '@number-flow/react';
import { Activity, CheckCircle2, ListTodo, type LucideIcon, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { fetchJson } from '@/api';
import { Card } from '@/components/ui/card';
import { relativeTime } from '@/format';
import { eventsDelta } from '@/lib/kpi';
import { useLatest } from '@/lib/useLatest';
import { cn } from '@/lib/utils';
import type { FindingsSummary, QueueStats } from '@/types';

interface EventsRow {
  day: string;
  category: string;
  count: number;
}

export function KpiRow({ queue, refreshKey }: { queue: QueueStats | null; refreshKey: number }) {
  const summary = useLatest(() => fetchJson<FindingsSummary>('/api/findings-summary'), [refreshKey]).data;
  const events = useLatest(() => fetchJson<EventsRow[]>('/api/stats/activity-over-time?sinceDays=2'), [refreshKey]).data;

  const attention = summary?.attention ?? null;
  const closed = summary?.closed_last_7d ?? null;
  const closedTotal = closed ? closed.rule + closed.ai + closed.human + closed.system : null;
  const oldest = relativeTime(queue?.oldest_created_at);
  const { last24h, deltaPct } = events ? eventsDelta(events) : { last24h: null, deltaPct: null };

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi
        to="/findings?tab=attention"
        label="Needs attention"
        value={attention}
        icon={TriangleAlert}
        accent={attention ? 'text-critical' : 'text-muted-foreground'}
        sub={attention ? 'needs review' : 'all clear'}
        subClass={attention ? 'text-critical' : undefined}
      />
      <Kpi
        to="/findings?tab=triaging"
        label="AI queue"
        value={queue?.count ?? null}
        icon={ListTodo}
        accent="text-info"
        sub={queue && queue.count > 0 && oldest ? `oldest ${oldest}` : 'waiting on nothing'}
      />
      <Kpi
        to="/findings?tab=closed"
        label="Closed, 7d"
        value={closedTotal}
        icon={CheckCircle2}
        accent="text-good"
        sub={closed ? `rule ${closed.rule} · AI ${closed.ai} · human ${closed.human}` : undefined}
      />
      <Kpi
        label="Events, 24h"
        value={last24h}
        icon={Activity}
        accent="text-muted-foreground"
        sub={deltaPct !== null ? `${deltaPct > 0 ? '+' : ''}${deltaPct}% vs prior day` : undefined}
        subClass={deltaPct !== null ? (deltaPct > 0 ? 'text-warning' : 'text-good') : undefined}
      />
    </div>
  );
}

function Kpi({
  to,
  label,
  value,
  icon: Icon,
  accent,
  sub,
  subClass,
}: {
  to?: string;
  label: string;
  value: number | null;
  icon: LucideIcon;
  accent: string;
  sub?: string;
  subClass?: string;
}) {
  const body = (
    <Card className={cn('gap-2 px-5 py-4 transition-colors', to && 'hover:bg-accent/40')}>
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{label}</span>
        <Icon className={cn('size-4', accent)} />
      </div>
      <div className="text-3xl font-semibold tracking-tight tabular-nums">
        {value === null ? (
          '—'
        ) : (
          <>
            <NumberFlow value={value} aria-hidden />
            <span className="sr-only">{value.toLocaleString()}</span>
          </>
        )}
      </div>
      <div className={cn('min-h-4 text-xs text-muted-foreground', subClass)}>{sub}</div>
    </Card>
  );
  return to ? (
    <Link to={to} className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {body}
    </Link>
  ) : (
    body
  );
}
