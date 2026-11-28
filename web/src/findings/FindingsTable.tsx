import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { relativeTime } from '@/format';
import { hasCurrentRecommendation } from '@/lib/findingLogic';
import type { Finding } from '@/types';
import { ENTITY_ICON, ENTITY_LABEL } from './entity';
import { RiskBadge } from './RiskBadge';
import { SeverityBadge } from './SeverityBadge';
import { StatusBadges } from './StatusBadges';
import { findingSummary } from './labels';

export function FindingsTable({
  rows,
  recheckIds,
  selectedId,
  onOpen,
}: {
  rows: Finding[];
  recheckIds: ReadonlySet<number>;
  selectedId: number | null;
  onOpen: (id: number) => void;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-16">Priority</TableHead>
          <TableHead>Entity</TableHead>
          <TableHead className="hidden md:table-cell">Summary</TableHead>
          <TableHead className="w-28">Risk</TableHead>
          <TableHead className="hidden md:table-cell">Status</TableHead>
          <TableHead className="w-24 text-right">Activity</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((f) => {
          const Icon = ENTITY_ICON[f.entity_type];
          // Risk is shown only for a live recommendation: a queued or closed finding's
          // last risk isn't a current assessment.
          const current = f.status === 'attention' && hasCurrentRecommendation(f);
          return (
            <TableRow
              key={f.id}
              data-state={f.id === selectedId ? 'selected' : undefined}
              className="cursor-pointer"
              tabIndex={0}
              onClick={() => onOpen(f.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpen(f.id);
                }
              }}
            >
              <TableCell>
                <SeverityBadge score={f.severity_score} />
              </TableCell>
              <TableCell className="max-w-56">
                <div className="flex items-center gap-2">
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-label={ENTITY_LABEL[f.entity_type]} />
                  <div className="min-w-0">
                    {f.display_name && <div className="truncate text-sm">{f.display_name}</div>}
                    <div className="truncate font-mono text-xs">{f.entity_key}</div>
                    {/* Status signals stay visible when their column is hidden. */}
                    <div className="mt-1 md:hidden">
                      <StatusBadges finding={f} recheck={recheckIds.has(f.id)} />
                    </div>
                  </div>
                </div>
              </TableCell>
              <TableCell className="hidden max-w-md md:table-cell">
                <span className="line-clamp-2 whitespace-normal text-sm text-muted-foreground">{findingSummary(f)}</span>
              </TableCell>
              <TableCell>{current && f.latest_analysis ? <RiskBadge risk={f.latest_analysis.risk_level} /> : null}</TableCell>
              <TableCell className="hidden md:table-cell">
                <StatusBadges finding={f} recheck={recheckIds.has(f.id)} />
              </TableCell>
              <TableCell className="text-right text-xs text-muted-foreground">{relativeTime(f.last_activity_at)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
