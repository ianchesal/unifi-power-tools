import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { analyzerLabel } from '@/findings/labels';
import { formatUsd, relativeTime } from '@/format';
import type { FeedbackReview } from '@/types';
import { OP_LABELS } from './shared';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The latest AI review of the operator's closes and reopens. Its proposals are
// on this tab already; this is what it found that it couldn't file as one.

export function FeedbackReviewCard({ review }: { review: FeedbackReview }) {
  const decisions = plural(review.rows_sent, 'decision');
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Last feedback review</CardTitle>
        <CardDescription>
          <span title={review.finished_at}>{relativeTime(review.finished_at)}</span> · {analyzerLabel(review.model)} ·{' '}
          {/* A failed call files and marks nothing, so it reviewed nothing. */}
          {review.error ? `sent ${decisions}, none marked reviewed` : `reviewed ${decisions}, ${plural(review.proposals_created, 'proposal')}`} ·{' '}
          {formatUsd(review.cost_usd)}
        </CardDescription>
        {review.error && <CardAction className="text-sm text-destructive">Failed</CardAction>}
      </CardHeader>
      <CardContent className="grid gap-4 text-sm">
        {review.summary && <p>{review.summary}</p>}
        {review.error && <p className="text-destructive">{review.error}</p>}
        {review.registry_candidates.length > 0 && (
          <div className="grid gap-1.5">
            <span className="font-medium text-muted-foreground">Registry candidates (add these to the services file yourself)</span>
            <ul className="grid gap-1">
              {review.registry_candidates.map((c, i) => (
                <li key={i}>
                  <span className="font-mono">
                    {c.host}
                    {c.port !== null && `:${c.port}`}
                  </span>{' '}
                  — {c.service}: {c.why}
                </li>
              ))}
            </ul>
          </div>
        )}
        {review.skipped.length > 0 && (
          <div className="grid gap-2">
            <span className="font-medium text-muted-foreground">Skipped proposals</span>
            {review.skipped.map((p, i) => (
              <div key={i} className="grid gap-1 rounded-lg bg-muted p-3">
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">{OP_LABELS[p.op]}</Badge>
                  {p.entry_id !== null && <span className="text-muted-foreground">entry #{p.entry_id}</span>}
                  <span className="font-medium">{p.title}</span>
                </div>
                <p className="text-muted-foreground">Skipped: {p.reason}</p>
                {p.body && <p className="whitespace-pre-wrap">{p.body}</p>}
                {p.rationale && <p className="text-muted-foreground">Why: {p.rationale}</p>}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
