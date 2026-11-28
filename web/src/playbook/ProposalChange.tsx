import { TriangleAlert } from 'lucide-react';
import type { PlaybookProposal } from '@/types';
import { EntryText } from './EntryText';

function Problem({ children }: { children: string }) {
  return (
    <p className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      {children}
    </p>
  );
}

// What accepting the proposal would change, as a before/after for an edit.
export function ProposalChange({ proposal }: { proposal: PlaybookProposal }) {
  const { op, current } = proposal;
  if (op === 'add') return <EntryText title={proposal.title} body={proposal.body} />;
  if (!current) return <Problem>The entry this changes no longer exists; reject this proposal.</Problem>;
  if (op === 'retire' && current.status === 'retired') return <Problem>This entry is already retired; reject this proposal.</Problem>;
  if (op === 'retire') return <EntryText title={current.title} body={current.body} />;
  return (
    <div className="grid gap-2">
      {current.status === 'retired' && <p className="text-sm text-muted-foreground">This entry is retired. Accepting reactivates it.</p>}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="grid gap-2 rounded-md border border-critical/25 bg-critical/5 p-3">
          <span className="text-xs font-medium tracking-wide text-critical uppercase">Current</span>
          <EntryText title={current.title} body={current.body} />
        </div>
        <div className="grid gap-2 rounded-md border border-good/25 bg-good/5 p-3">
          <span className="text-xs font-medium tracking-wide text-good uppercase">Proposed</span>
          <EntryText title={proposal.title} body={proposal.body} />
        </div>
      </div>
    </div>
  );
}
