import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { fetchJson } from '@/api';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { relativeTime } from '@/format';
import { ENTITY_ICON, entityName } from '@/findings/entity';
import { RiskBadge } from '@/findings/RiskBadge';
import { hasCurrentRecommendation } from '@/lib/findingLogic';
import { useLatest } from '@/lib/useLatest';
import type { Finding } from '@/types';

const SHOWN = 5;

export function AttentionPanel({ refreshKey }: { refreshKey: number }) {
  // The server sorts the attention view by severity.
  const { data, error } = useLatest(() => fetchJson<Finding[]>('/api/findings?view=attention'), [refreshKey]);

  return (
    <Card role="region" aria-labelledby="attention-title">
      <CardHeader>
        <CardTitle id="attention-title">Needs attention</CardTitle>
        <CardAction>
          <Link to="/findings?tab=attention" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            View all
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="px-2">
        {error && <p className="px-4 text-sm text-destructive">Couldn't load findings: {error}</p>}
        {!data && !error && (
          <div className="grid gap-2 px-4">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        )}
        {data?.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing needs your attention.</p>}
        <ul className="divide-y">
          {data?.slice(0, SHOWN).map((f) => {
            const Icon = ENTITY_ICON[f.entity_type];
            const current = hasCurrentRecommendation(f);
            return (
              <li key={f.id}>
                <Link to={`/findings/${f.id}`} className="flex items-center gap-3 rounded-md px-3 py-2.5 hover:bg-accent/50">
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-sm">{entityName(f)}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {current ? f.latest_analysis?.summary : 'Reopened — no AI recommendation yet'}
                    </div>
                  </div>
                  {current && <RiskBadge risk={f.latest_analysis?.risk_level ?? null} />}
                  <span className="hidden w-16 shrink-0 text-right text-xs text-muted-foreground sm:block">
                    {relativeTime(f.last_activity_at)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
