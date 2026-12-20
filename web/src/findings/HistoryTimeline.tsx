import { fetchJson } from '@/api';
import { Skeleton } from '@/components/ui/skeleton';
import { relativeTime } from '@/format';
import { useLatest } from '@/lib/useLatest';
import { cn } from '@/lib/utils';
import { CLOSED_BY_LABEL } from './labels';
import type { ClosedBy, Finding, HistoryEntry } from '@/types';

const ACTOR_DOT: Record<ClosedBy, string> = {
  ai: 'bg-info',
  rule: 'bg-chart-4',
  human: 'bg-good',
  system: 'bg-muted-foreground',
};

export function HistoryTimeline({ finding }: { finding: Finding }) {
  // Refetched when the finding changes, e.g. after an action.
  const stamp = `${finding.status}|${finding.last_triaged_at}|${finding.last_activity_at}|${finding.reopen_count}`;
  const { data, error } = useLatest(() => fetchJson<HistoryEntry[]>(`/api/findings/${finding.id}/history`), [finding.id, stamp]);

  if (error) return <p className="text-sm text-muted-foreground">Couldn't load history.</p>;
  if (!data) return <Skeleton className="h-24" />;
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No history yet.</p>;
  return (
    <ol className="relative grid gap-4 border-l pl-5">
      {data.map((e) => (
        <li key={e.id} className="relative">
          <span className={cn('absolute top-1.5 -left-[25px] size-2.5 rounded-full ring-4 ring-card', ACTOR_DOT[e.actor])} />
          <div className="flex items-baseline gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{CLOSED_BY_LABEL[e.actor]}</span>
            <time dateTime={e.at} title={new Date(e.at).toLocaleString()}>
              {relativeTime(e.at) ?? e.at}
            </time>
          </div>
          <p className="text-sm">{e.summary}</p>
          {e.note && <p className="text-sm text-muted-foreground italic">“{e.note}”</p>}
        </li>
      ))}
    </ol>
  );
}
