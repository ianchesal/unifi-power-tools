import { useState } from 'react';
import { toast } from 'sonner';
import { errorMessage } from '@/api';
import type { PlaybookProposal, ProposalOp, ProposedBy } from '@/types';

export const OP_LABELS: Record<ProposalOp, string> = { add: 'Add', edit: 'Edit', retire: 'Retire' };
export const PROPOSER_LABELS: Record<ProposedBy, string> = { ai: 'AI', human: 'you', default: 'shipped default' };

// Busy state for one card's writes. Success and failure are toasts; the page
// reloads either way, since a failure usually means something changed elsewhere.
export function useAction(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>, done: string, after?: () => void) => {
    setBusy(true);
    try {
      await action();
      toast.success(done);
      after?.();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
      reload();
    }
  };
  return { busy, run };
}

// Accepting a change to a vanished entry, or retiring a retired one, is
// refused by the server; ProposalChange tells the operator to reject those.
export function isAcceptable(p: PlaybookProposal): boolean {
  return p.op === 'add' || (p.current !== null && !(p.op === 'retire' && p.current.status === 'retired'));
}
