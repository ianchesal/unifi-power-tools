import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { relativeTime } from '@/format';
import { TONE_BADGE } from '@/lib/tone';
import type { PlaybookProposal } from '@/types';
import { OP_LABELS, PROPOSER_LABELS } from './shared';

export function ChangeLogTab({ decided }: { decided: PlaybookProposal[] }) {
  if (decided.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">No changes yet.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-24">When</TableHead>
          <TableHead className="w-24">Decision</TableHead>
          <TableHead className="w-40">Change</TableHead>
          <TableHead>Entry</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {decided.map((p) => (
          <TableRow key={p.id}>
            <TableCell className="text-xs text-muted-foreground" title={p.decided_at ?? ''}>
              {relativeTime(p.decided_at) ?? '—'}
            </TableCell>
            <TableCell>
              <Badge variant="outline" className={p.status === 'accepted' ? TONE_BADGE.good : TONE_BADGE.muted}>
                {p.status}
              </Badge>
            </TableCell>
            <TableCell className="text-sm">
              {OP_LABELS[p.op]}
              {p.entry_id !== null && ` #${p.entry_id}`}
              <div className="text-xs text-muted-foreground">by {PROPOSER_LABELS[p.proposed_by]}</div>
            </TableCell>
            <TableCell className="whitespace-normal">
              <div className="text-sm">{p.title}</div>
              {p.decision_note && <div className="text-xs text-muted-foreground italic">“{p.decision_note}”</div>}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
