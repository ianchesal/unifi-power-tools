import { fetchJson } from '@/api';
import { Card } from '@/components/ui/card';
import { relativeTime } from '@/format';
import { useAiRun } from '@/lib/aiRun';
import { hasCurrentRecommendation } from '@/lib/findingLogic';
import { useLatest } from '@/lib/useLatest';
import { useRefresh } from '@/lib/refresh';
import type { Finding, PendingAnalysis } from '@/types';
import { AnalysisPanel } from './AnalysisPanel';
import { ENTITY_LABEL, entityHeading } from './entity';
import { FindingActions } from './FindingActions';
import { HistoryTimeline } from './HistoryTimeline';
import { RawEvents } from './RawEvents';
import { ResultsPanel } from './ResultsPanel';
import { SeverityBadge } from './SeverityBadge';
import { StatusBadges } from './StatusBadges';
import { TriggerBadges } from './triggers';

// One finding on one page: the verdict beside its results, the operator's
// decision, then the full record. Render it with key={finding.id}, so nothing
// from the previous finding is ever shown for this one.
export function FindingView({
  finding,
  entryTitles,
  onChanged,
}: {
  finding: Finding;
  entryTitles: ReadonlyMap<number, string>;
  onChanged: () => void;
}) {
  const { key } = useRefresh();
  const { info: ai } = useAiRun();
  // Only a triaging finding can have a pending request.
  const pending = useLatest(
    () =>
      finding.status === 'triaging'
        ? fetchJson<PendingAnalysis[]>('/api/analysis-requests').then((rows) => rows.find((r) => r.finding_id === finding.id))
        : Promise.resolve(undefined),
    [finding.id, finding.status, key]
  ).data;
  const analyzable = finding.status === 'triaging' && ai?.ai_enabled === true && pending !== undefined;
  const analysis = finding.latest_analysis;
  const reasoning = finding.status === 'triaging' || analysis?.source === 'rule' ? null : analysis?.recommendation;
  // Reasoning an operator's later decision overtook is kept, but labelled.
  const current = finding.status === 'closed' ? finding.closed_by === 'ai' : hasCurrentRecommendation(finding);
  const reasoningTitle = current ? 'Full reasoning' : 'Earlier AI reasoning';

  return (
    <div className="grid gap-4">
      <Card className="gap-0 py-0" role="article" aria-labelledby="finding-name">
        <header className="grid gap-2 border-b px-5 py-4">
          <h2 id="finding-name" className="font-mono text-xl leading-tight font-semibold [overflow-wrap:anywhere]">
            {finding.display_name ? `${finding.display_name} · ${finding.entity_key}` : entityHeading(finding)}
          </h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
            <span>
              {ENTITY_LABEL[finding.entity_type]}
              {finding.entity_type === 'signature' && ` in ${finding.entity_key.split('|')[0]}`}
            </span>
            <SeverityBadge score={finding.severity_score} />
            <TriggerBadges triggers={finding.triggers} />
            <StatusBadges finding={finding} recheck={pending?.is_recheck === 1} />
            <span>Last activity {relativeTime(finding.last_activity_at) ?? 'unknown'}</span>
          </div>
        </header>
        <div className="grid lg:grid-cols-12">
          <section className="p-5 lg:col-span-5" aria-label="Verdict">
            <AnalysisPanel finding={finding} entryTitles={entryTitles} pending={pending ?? undefined} />
          </section>
          <section className="border-t p-5 lg:col-span-7 lg:border-t-0 lg:border-l" aria-label="Results">
            <ResultsPanel
              findingId={finding.id}
              entityType={finding.entity_type}
              decidedByRule={analysis?.source === 'rule'}
            />
          </section>
        </div>
        {(finding.status !== 'triaging' || analyzable) && (
          <section className="border-t px-5 py-4" aria-label="Your decision">
            <FindingActions key={finding.status} finding={finding} pendingRequestId={pending?.id} onChanged={onChanged} />
          </section>
        )}
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        {reasoning && (
          <Card className="px-5" role="region" aria-label={reasoningTitle}>
            <h3 className="font-semibold">{reasoningTitle}</h3>
            <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{reasoning}</p>
          </Card>
        )}
        <Card className="px-5" role="region" aria-label="History">
          <h3 className="font-semibold">History</h3>
          <HistoryTimeline finding={finding} />
        </Card>
        <Card className="px-5" role="region" aria-label="Latest events">
          <h3 className="font-semibold">Latest events</h3>
          <div className="max-h-[32rem] overflow-y-auto" tabIndex={0} role="group" aria-label="Event list">
            <RawEvents findingId={finding.id} />
          </div>
        </Card>
      </div>
    </div>
  );
}
