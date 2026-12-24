import { Hourglass } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { formatUsd, relativeTime } from '@/format';
import { hasCurrentRecommendation } from '@/lib/findingLogic';
import { TONE_BADGE } from '@/lib/tone';
import type { AnalysisRequest, ClosedBy, Finding } from '@/types';
import { analyzerLabel } from './labels';
import { ReliedOn } from './ReliedOn';
import { RiskBadge } from './RiskBadge';

const CLOSED_HEADING: Record<ClosedBy, string> = {
  rule: 'Closed by a rule',
  ai: 'Closed by AI',
  human: 'Closed by you',
  system: 'Closed before triage history was kept',
};

// Who gave the verdict, when, and what the AI provider reported it cost for this request.
function Attribution({ analysis: a }: { analysis: AnalysisRequest }) {
  const when = relativeTime(a.answered_at);
  const parts = [`via ${analyzerLabel(a.analyzed_by)}`, when, a.cost_usd !== null && `AI cost ${formatUsd(a.cost_usd)}`];
  return <span>{parts.filter(Boolean).join(' · ')}</span>;
}

// A pending request's last server-side attempt, which left it pending.
function FailedAttempt({ request: r }: { request: AnalysisRequest }) {
  if (!r.last_error) return null;
  const what = r.last_error_kind === 'rejected' ? 'verdict was rejected' : 'last attempt failed';
  return (
    <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">
      {analyzerLabel(r.last_attempt_by)}'s {what}: {r.last_error}
    </p>
  );
}

// What the rules or AI concluded, in the form that fits the finding's status.
export function AnalysisPanel({
  finding,
  entryTitles,
  pending,
}: {
  finding: Finding;
  entryTitles: ReadonlyMap<number, string>;
  pending?: AnalysisRequest;
}) {
  const a = finding.latest_analysis;

  if (finding.status === 'triaging') {
    return (
      <div className="grid gap-3">
        <div className="flex items-center gap-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          <Hourglass className="size-4" aria-hidden />
          Waiting for an AI analysis. Its results so far are shown here.
        </div>
        {pending && <FailedAttempt request={pending} />}
      </div>
    );
  }

  if (finding.status === 'closed') {
    return (
      <div className="grid gap-3">
        {finding.closed_by && <h3 className="text-lg font-semibold">{CLOSED_HEADING[finding.closed_by]}</h3>}
        {finding.closed_reason && <p className="text-sm leading-relaxed">{finding.closed_reason}</p>}
        {finding.closed_by === 'ai' && a && (
          <p className="text-xs text-muted-foreground">
            <Attribution analysis={a} />
          </p>
        )}
        {finding.closed_by === 'ai' && a?.why_now && <p className="text-sm leading-relaxed">{a.why_now}</p>}
        {/* Only an AI close relied on entries; an earlier attention verdict's citations don't explain a human close. */}
        <ReliedOn raw={finding.closed_by === 'ai' ? (a?.cited_entries ?? null) : null} titles={entryTitles} />
      </div>
    );
  }

  if (!a || !hasCurrentRecommendation(finding)) {
    return (
      <div className="grid gap-2">
        <h3 className="text-lg font-semibold">Reopened, no AI recommendation yet</h3>
        {finding.latest_reopen_note && <p className="text-sm text-muted-foreground">“{finding.latest_reopen_note}”</p>}
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <RiskBadge risk={a.risk_level} />
        <Attribution analysis={a} />
      </div>
      <h3 className="text-lg leading-snug font-semibold text-balance">{a.summary}</h3>
      {a.recommended_action && (
        <div className="rounded-md bg-muted p-3.5">
          <h4 className="mb-1 font-semibold">What to do</h4>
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
    </div>
  );
}
