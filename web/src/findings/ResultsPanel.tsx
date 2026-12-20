import { fetchJson } from '@/api';
import { Skeleton } from '@/components/ui/skeleton';
import { relativeTime } from '@/format';
import { useRefresh } from '@/lib/refresh';
import { useLatest } from '@/lib/useLatest';
import { cn } from '@/lib/utils';
import type { ActivitySummary, EntityType, Evidence, Measurement, NamedCount } from '@/types';

const FLAG: Record<NonNullable<Measurement['flag']>, string> = {
  high: 'High',
  above: 'Above usual',
  usual: 'Usual',
  below: 'Below usual',
};
const SHOWN = 3;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function label(m: Measurement, type: EntityType): string {
  const bySource = type === 'signature';
  switch (m.key) {
    case 'events':
      return 'Events';
    case 'unblocked':
      return 'IPS alerts not blocked';
    case 'top_counterpart':
      return bySource ? `From ${m.subject}` : `Of ${m.subject}`;
    case 'counterparts':
      return bySource ? 'Source addresses' : 'Signatures';
    case 'destinations':
      return 'Destinations';
    case 'ports':
      return 'Destination ports';
  }
}

// The value as a mark against its usual range, drawn as a band.
function RangeBar({ m }: { m: Measurement & { usual: NonNullable<Measurement['usual']> } }) {
  const max = Math.max(m.value, m.usual.max, 1) * 1.15;
  const at = (n: number) => `${(n / max) * 100}%`;
  return (
    <span className="relative mx-1.5 block h-2.5 min-w-16 rounded-full bg-track" aria-hidden>
      <span
        className={cn('absolute inset-y-0 min-w-2.5 rounded-full bg-band', m.usual.min === m.usual.max && '-translate-x-1/2')}
        style={{ left: at(m.usual.min), width: at(m.usual.max - m.usual.min) }}
      />
      <span
        className={cn('absolute -top-[3px] h-4 w-1 -translate-x-1/2 rounded-xs', m.flag === 'high' ? 'bg-warning' : 'bg-foreground')}
        style={{ left: at(m.value) }}
      />
    </span>
  );
}

function ResultsTable({ rows, type }: { rows: Measurement[]; type: EntityType }) {
  const ranged = rows.some((m) => m.usual);
  return (
    <table className="w-full table-fixed text-sm">
      <thead className="text-left text-muted-foreground">
        <tr className="border-b [&>th]:py-1.5 [&>th]:font-medium">
          <th>Measurement</th>
          <th className="w-14 text-right sm:w-20">Result</th>
          {ranged && <th className="hidden w-[26%] pl-4 sm:table-cell">Against usual</th>}
          {ranged && <th className="w-16 pl-3 sm:w-20 sm:pl-4">Usual</th>}
          {ranged && <th className="w-14 sm:w-24">Flag</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((m) => {
          const name = label(m, type);
          const high = m.flag === 'high';
          return (
            <tr key={m.key} className="border-b [&>td]:py-2">
              <td className="pr-2 break-words">
                {name}
              </td>
              <td className={cn('text-right font-mono text-base font-semibold tabular-nums', high && 'text-warning')}>
                {m.value.toLocaleString()}
              </td>
              {m.usual && (
                <>
                  <td className="hidden pl-4 sm:table-cell">
                    <RangeBar m={{ ...m, usual: m.usual }} />
                  </td>
                  <td className="pl-3 tabular-nums sm:pl-4">{m.usual.min === m.usual.max ? m.usual.max : `${m.usual.min}–${m.usual.max}`}</td>
                  <td className={cn(high && 'font-semibold text-warning')}>{m.flag && FLAG[m.flag]}</td>
                </>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Involved({ title, rows }: { title: string; rows: { value: string | number; count: number; name?: string | null }[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="min-w-0">
      <h4 className="font-medium text-muted-foreground">{title}</h4>
      <ul>
        {rows.slice(0, SHOWN).map((r) => (
          <li key={r.value} className="flex justify-between gap-2">
            <span className="min-w-0 break-words">
              {r.name && <span>{r.name} </span>}
              <span className="font-mono text-sm">{r.value}</span>
            </span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{r.count.toLocaleString()}</span>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && <p className="text-muted-foreground">and more</p>}
    </div>
  );
}

const named = (r: NamedCount) => r.name ?? r.value;

const actions = (s: ActivitySummary) =>
  Object.entries(s.by_action)
    .map(([action, n]) => `${n.toLocaleString()} ${action}`)
    .join(', ');

// The measurements behind a verdict. It states what was counted and never
// says whether that supports the verdict: the service has no AI of its own.
export function ResultsPanel({
  findingId,
  entityType,
  decidedByRule = false,
}: {
  findingId: number;
  entityType: EntityType;
  decidedByRule?: boolean;
}) {
  const { key } = useRefresh();
  const { data: e, error } = useLatest(() => fetchJson<Evidence>(`/api/findings/${findingId}/evidence`), [findingId, key]);
  const decision = decidedByRule ? 'rule closed it' : 'verdict';
  const heading = !e || e.at === 'verdict' ? `Results ${decidedByRule ? 'when the' : 'at the'} ${decision}` : 'Results so far';

  if (error && !e) return <p className="text-sm text-destructive">Couldn't load the results: {error}. Refresh to try again.</p>;
  if (!e) return <Skeleton className="h-64" />;

  const ranged = e.measurements.some((m) => m.usual);
  const since = e.since_verdict;
  return (
    <div className="grid gap-4">
      <div>
        <h3 className="font-semibold">{heading}</h3>
        {e.window ? (
          <p className="text-sm text-muted-foreground">
            The 24 hours up to its last event{e.at === 'verdict' && ' before then'}, {new Date(e.window.until).toLocaleString()}.{' '}
            {ranged
              ? `Usual range is the previous ${e.history_days} days.`
              : `No usual range yet: that needs 7 days of history and there ${e.history_days === 1 ? 'is' : 'are'} ${e.history_days}.`}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">No events are left to measure. Events are deleted after the retention period.</p>
        )}
        {e.known_client && (
          <p className="text-sm text-muted-foreground">
            UniFi knows this device as {e.known_client.name}, on {e.known_client.network}.
          </p>
        )}
      </div>
      {e.measurements.length > 0 && <ResultsTable rows={e.measurements} type={entityType} />}
      {e.window && (
        <div className="grid gap-4 text-sm sm:grid-cols-3">
          <Involved title={entityType === 'signature' ? 'Sources' : 'Signatures'} rows={e.top.counterparts} />
          <Involved title="Destinations" rows={e.top.destinations} />
          <Involved title="Ports" rows={e.top.ports} />
        </div>
      )}
      {e.recheck && (
        <dl className="grid gap-1 rounded-md border p-3 text-sm">
          <div className="flex flex-wrap gap-x-2">
            <dt className="font-medium">14 days before the earlier decision:</dt>
            <dd>{[plural(e.recheck.before.total, 'event'), actions(e.recheck.before)].filter(Boolean).join(', ')}</dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="font-medium">After it, when rechecked:</dt>
            <dd>{[plural(e.recheck.after.total, 'event'), actions(e.recheck.after)].filter(Boolean).join(', ')}</dd>
          </div>
        </dl>
      )}
      {since && (
        <div className="rounded-md border border-dashed p-3 text-sm">
          <h4 className="font-semibold">
            {decidedByRule ? 'Since then' : 'Since the verdict'}: {since.total === 0 ? 'no new events' : plural(since.total, 'new event')}
          </h4>
          <p className="text-muted-foreground">
            {since.total === 0
              ? `Nothing since ${relativeTime(since.since) ?? since.since}.`
              : [
                  since.unblocked === 0 ? 'No unblocked IPS alerts' : `${plural(since.unblocked, 'IPS alert')} not blocked`,
                  since.top_counterparts[0] && `mostly ${named(since.top_counterparts[0])}`,
                ]
                  .filter(Boolean)
                  .join(', ')}
          </p>
        </div>
      )}
    </div>
  );
}
