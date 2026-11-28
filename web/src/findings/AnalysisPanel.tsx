import { ChevronRight, Hourglass } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { relativeTime } from '@/format';
import { hasCurrentRecommendation } from '@/lib/findingLogic';
import { TONE_BADGE } from '@/lib/tone';
import type { Finding } from '@/types';
import { ReliedOn } from './ReliedOn';
import { RiskBadge } from './RiskBadge';

function Reasoning({ text }: { text: string }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronRight className="size-4 transition-transform group-data-[state=open]:rotate-90" aria-hidden />
        Full reasoning
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="mt-2 whitespace-pre-wrap rounded-md border bg-muted/40 p-3 text-sm leading-relaxed">{text}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}

// What the rules or AI concluded, in the form that fits the finding's status.
export function AnalysisPanel({ finding, entryTitles }: { finding: Finding; entryTitles: ReadonlyMap<number, string> }) {
  const a = finding.latest_analysis;

  if (finding.status === 'triaging') {
    return (
      <div className="flex items-center gap-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
        <Hourglass className="size-4" aria-hidden />
        Waiting on the rules or an AI analysis.
      </div>
    );
  }

  if (finding.status === 'closed') {
    return (
      <div className="grid gap-3">
        {finding.closed_reason && <p className="text-sm leading-relaxed">{finding.closed_reason}</p>}
        {/* Only an AI close relied on entries; an earlier attention verdict's citations don't explain a human close. */}
        <ReliedOn raw={finding.closed_by === 'ai' ? (a?.cited_entries ?? null) : null} titles={entryTitles} />
        {finding.closed_by === 'ai' && a?.recommendation && <Reasoning text={a.recommendation} />}
      </div>
    );
  }

  if (!a || !hasCurrentRecommendation(finding)) {
    return (
      <div className="grid gap-2">
        <h3 className="text-base font-semibold">Reopened — no AI recommendation yet</h3>
        {finding.latest_reopen_note && <p className="text-sm text-muted-foreground">“{finding.latest_reopen_note}”</p>}
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <RiskBadge risk={a.risk_level} />
        {relativeTime(a.answered_at) && <span>via Claude Code · {relativeTime(a.answered_at)}</span>}
      </div>
      <h3 className="text-base leading-snug font-semibold">{a.summary}</h3>
      {a.recommended_action && (
        <div className="rounded-md border-l-2 border-info bg-info/5 p-3">
          <div className="mb-1 text-xs font-medium tracking-wide text-info uppercase">Recommended action</div>
          <p className="text-sm leading-relaxed">{a.recommended_action}</p>
        </div>
      )}
      {(a.why_now || finding.reopen_count > 0) && (
        <p className="text-sm leading-relaxed">
          {finding.reopen_count > 0 && (
            <Badge variant="outline" className={`mr-2 ${TONE_BADGE.critical}`}>
              Back after you closed it
            </Badge>
          )}
          {a.why_now}
        </p>
      )}
      <ReliedOn raw={a.cited_entries} titles={entryTitles} />
      {a.recommendation && <Reasoning text={a.recommendation} />}
    </div>
  );
}
