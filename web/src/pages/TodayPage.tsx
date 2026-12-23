import { Link, useSearchParams } from 'react-router';
import { fetchJson } from '@/api';
import { Skeleton } from '@/components/ui/skeleton';
import { relativeTime } from '@/format';
import { AnalyzeQueueButton } from '@/findings/AnalyzeQueueButton';
import { entityHeading } from '@/findings/entity';
import { FindingView } from '@/findings/FindingView';
import { findingSummary, undecidedTitle } from '@/findings/labels';
import { useEntryTitles } from '@/findings/useFinding';
import { useHealth } from '@/lib/health';
import { useRefresh } from '@/lib/refresh';
import { useLatest } from '@/lib/useLatest';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/shell/PageHeader';
import { AllClear } from '@/today/AllClear';
import { CopyTriageButton } from '@/today/CopyTriageButton';
import { UndecidedLinks } from '@/today/UndecidedList';
import type { Finding, FindingsSummary, QueueStats } from '@/types';

const SHOWN = 6;

export function TodayPage() {
  const { key, refresh } = useRefresh();
  const [params, setParams] = useSearchParams();
  const health = useHealth(key);
  // The server sorts the attention view by severity.
  const { data: findings, error } = useLatest(() => fetchJson<Finding[]>('/api/findings?view=attention'), [key]);
  const queue = useLatest(() => fetchJson<QueueStats>('/api/queue'), [key]).data;
  const summary = useLatest(() => fetchJson<FindingsSummary>('/api/findings-summary'), [key]).data;
  const entryTitles = useEntryTitles();

  const list = findings ?? [];
  const asked = Number(params.get('finding'));
  // Once the chosen finding is dealt with, the next one opens.
  const open = list.find((f) => f.id === asked) ?? list[0];
  const shown = list.slice(0, SHOWN);
  const subtitle = findings ? (list.length === 0 ? undefined : `${list.length} finding${list.length === 1 ? ' needs' : 's need'} you`) : undefined;

  return (
    <>
      <PageHeader title="Today" subtitle={subtitle} />
      <div className="grid gap-4 p-4 md:p-6">
        {error && <p className="text-sm text-destructive">Couldn't load findings: {error}. Refresh to try again.</p>}
        {!findings && !error && <Skeleton className="h-96" />}
        {findings && !error && list.length === 0 && <AllClear health={health} summary={summary} queue={queue} />}
        {health && health.status !== 'ok' && list.length > 0 && (
          <p className="text-sm font-medium text-critical">New events are not being recorded, so this list may be out of date.</p>
        )}
        {list.length > 1 && (
          <nav aria-label="Findings that need you">
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((f) => {
                const current = f.id === open?.id;
                return (
                  <li key={f.id}>
                    <button
                      type="button"
                      aria-current={current ? 'true' : undefined}
                      onClick={() => setParams({ finding: String(f.id) }, { replace: true })}
                      className={cn(
                        'grid w-full rounded-lg border bg-card px-3.5 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                        current ? 'border-primary ring-1 ring-primary' : 'hover:border-foreground/40'
                      )}
                    >
                      <span className="truncate font-mono text-sm font-semibold">{entityHeading(f)}</span>
                      <span className="truncate text-sm text-muted-foreground">
                        {findingSummary(f)} · {relativeTime(f.last_activity_at)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {list.length > SHOWN && (
              <Link to="/findings?tab=attention" className="mt-2 inline-block text-sm underline underline-offset-4">
                See all {list.length}
              </Link>
            )}
          </nav>
        )}
        {open && <FindingView key={open.id} finding={open} entryTitles={entryTitles} onChanged={refresh} />}
        {open && queue && queue.count > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Link to="/findings?tab=triaging" className="underline underline-offset-4">
              {queue.count} more finding{queue.count === 1 ? ' is' : 's are'} waiting for AI, the oldest from{' '}
              {relativeTime(queue.oldest_created_at) ?? 'an unknown time'}
            </Link>
            <AnalyzeQueueButton queue={queue} />
            <CopyTriageButton />
          </div>
        )}
        {open && queue && queue.undecided.length > 0 && (
          <div className="grid gap-1 text-sm">
            <p>{undecidedTitle(queue.undecided.length)}</p>
            <UndecidedLinks requests={queue.undecided} />
          </div>
        )}
      </div>
    </>
  );
}
