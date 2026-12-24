import { Link } from 'react-router';
import { useState } from 'react';
import { MessageSquareText } from 'lucide-react';
import { postJson } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { relativeTime } from '@/format';
import { ENTITY_LABEL } from '@/findings/entity';
import { analyzerLabel } from '@/findings/labels';
import { useAiRun } from '@/lib/aiRun';
import type { FeedbackReview, PlaybookProposal } from '@/types';
import { EntryFormDialog } from './EntryFormDialog';
import { FeedbackReviewCard } from './FeedbackReviewCard';
import { NoteDialog } from './NoteDialog';
import { ProposalChange } from './ProposalChange';
import { OP_LABELS, PROPOSER_LABELS, isAcceptable, useAction } from './shared';

function ProposalCard({ proposal, reload }: { proposal: PlaybookProposal; reload: () => void }) {
  const [mode, setMode] = useState<'edit' | 'reject' | null>(null);
  const { busy, run } = useAction(reload);
  const url = `/api/playbook/proposals/${proposal.id}`;
  const acceptable = isAcceptable(proposal);
  // A proposal may cite the same finding twice.
  const evidence = [...new Map(proposal.evidence_findings.map((f) => [f.id, f])).values()];
  const close = () => setMode(null);
  const accept = (edits: { edited_title?: string; edited_body?: string }) => run(() => postJson(`${url}/accept`, edits), 'Proposal accepted', close);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Badge variant="secondary">{OP_LABELS[proposal.op]}</Badge>
          {proposal.entry_id !== null && <span className="text-muted-foreground">entry #{proposal.entry_id}</span>}
        </CardTitle>
        <CardDescription>
          proposed by {PROPOSER_LABELS[proposal.proposed_by]}
          {proposal.proposed_via && ` (${analyzerLabel(proposal.proposed_via)})`}
        </CardDescription>
        <CardAction className="text-xs text-muted-foreground" title={proposal.created_at}>
          {relativeTime(proposal.created_at)}
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        {proposal.rationale && <p className="text-sm">{proposal.rationale}</p>}
        <ProposalChange proposal={proposal} />
        {proposal.proposed_by === 'default' && (
          <p className="text-sm text-muted-foreground">
            Accept keeps this as shipped default text, which can't by itself justify closing unblocked traffic. Edit &amp; accept with your
            own changes makes it yours.
          </p>
        )}
        {proposal.missing_evidence_count > 0 && (
          <p className="text-sm text-muted-foreground">
            {proposal.missing_evidence_count} cited finding{proposal.missing_evidence_count === 1 ? '' : 's'} no longer exist
            {proposal.missing_evidence_count === 1 ? 's' : ''}.
          </p>
        )}
        {evidence.length > 0 && (
          <div className="grid gap-1.5">
            <span className="text-sm font-medium text-muted-foreground">Evidence</span>
            <ul className="grid gap-1 text-sm">
              {evidence.map((f) => (
                <li key={f.id}>
                  <Link to={`/findings/${f.id}`} className="hover:underline">
                    Finding #{f.id} · {ENTITY_LABEL[f.entity_type]} <span className="font-mono">{f.entity_key}</span> · {f.status}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
      <CardFooter className="gap-2">
        {acceptable && (
          <Button size="sm" disabled={busy} onClick={() => accept({})}>
            Accept
          </Button>
        )}
        {/* A retire applies no text, so there is nothing to edit. */}
        {acceptable && proposal.op !== 'retire' && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setMode('edit')}>
            Edit &amp; accept
          </Button>
        )}
        <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" disabled={busy} onClick={() => setMode('reject')}>
          Reject
        </Button>
      </CardFooter>
      <EntryFormDialog
        key={`edit-${mode === 'edit'}`}
        open={mode === 'edit'}
        title="Edit and accept"
        description="Your edits make this entry yours (operator-backed)."
        initial={proposal}
        submitLabel="Accept edited"
        busy={busy}
        onSubmit={(title, body) => accept({ edited_title: title, edited_body: body })}
        onClose={close}
      />
      <NoteDialog
        key={`reject-${mode === 'reject'}`}
        open={mode === 'reject'}
        title="Reject this proposal?"
        description={proposal.title}
        placeholder="Why reject it? (optional)"
        confirmLabel="Reject"
        busy={busy}
        onConfirm={(note) => run(() => postJson(`${url}/reject`, note ? { note } : {}), 'Proposal rejected', close)}
        onClose={close}
      />
    </Card>
  );
}

// How many of the operator's closes and reopens no review has considered yet,
// and the way to have them reviewed.
function FeedbackLine({ unreviewed }: { unreviewed: number }) {
  const { info, startFeedback } = useAiRun();
  if (unreviewed === 0) return null;
  const text = `${unreviewed} of your decisions ${unreviewed === 1 ? "hasn't" : "haven't"} been reviewed`;
  if (!info?.ai_enabled) return <p className="text-sm text-muted-foreground">{text} — run the Claude Code triage to review them.</p>;
  const running = info.run?.state === 'running';
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">{text}</p>
      <Button size="sm" variant="outline" disabled={running} onClick={() => startFeedback()}>
        <MessageSquareText />
        Review feedback
      </Button>
    </div>
  );
}

export function ProposalsTab({
  pending,
  unreviewed,
  lastReview,
  reload,
}: {
  pending: PlaybookProposal[];
  unreviewed: number;
  lastReview: FeedbackReview | null;
  reload: () => void;
}) {
  return (
    <div className="grid gap-4">
      <FeedbackLine unreviewed={unreviewed} />
      {pending.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No proposals waiting.</p>}
      {pending.map((p) => (
        <ProposalCard key={p.id} proposal={p} reload={reload} />
      ))}
      {lastReview && <FeedbackReviewCard review={lastReview} />}
    </div>
  );
}
