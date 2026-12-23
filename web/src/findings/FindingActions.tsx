import { useState } from 'react';
import { toast } from 'sonner';
import { errorMessage, postJson } from '@/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAiRun } from '@/lib/aiRun';
import { hasCurrentRecommendation } from '@/lib/findingLogic';
import type { Finding } from '@/types';

type NoteKind = 'handled' | 'not_concern' | 'reopen';

const NOTE: Record<NoteKind, { placeholder: string; required: boolean; done: string }> = {
  handled: { placeholder: 'What did you do?', required: false, done: 'Marked handled' },
  not_concern: { placeholder: "Why isn't this a concern?", required: false, done: 'Marked not a concern' },
  reopen: { placeholder: 'What did the AI or rule get wrong?', required: true, done: 'Reopened for another look' },
};

// The operator's moves on a finding, by status. A triaging finding is waiting on
// the rules or AI: its only move is to run server-side AI on its pending request.
export function FindingActions({
  finding,
  pendingRequestId,
  onChanged,
}: {
  finding: Finding;
  pendingRequestId?: number;
  onChanged: () => void;
}) {
  const { info, start: startRun } = useAiRun();
  const [noting, setNoting] = useState<NoteKind | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (finding.status === 'triaging') {
    if (!info?.ai_enabled || pendingRequestId === undefined) return null;
    const run = info.run?.state === 'running' ? info.run : null;
    return (
      <Button size="lg" className="justify-self-start" disabled={run !== null} onClick={() => startRun({ request_id: pendingRequestId })}>
        {run?.request_id === pendingRequestId ? 'Analyzing…' : 'Analyze now'}
      </Button>
    );
  }

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await action();
      if (done) toast.success(done);
      setNoting(null);
      setNote('');
    } catch (err) {
      // The finding may have changed elsewhere: say why, and reload.
      toast.error(`Finding #${finding.id}: ${errorMessage(err)}`);
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  const confirm = () => {
    if (!noting) return;
    const text = note.trim();
    const path = `/api/findings/${finding.id}`;
    if (noting === 'reopen') return run(() => postJson(`${path}/reopen`, { note: text }), NOTE.reopen.done);
    return run(() => postJson(`${path}/close`, text ? { kind: noting, note: text } : { kind: noting }), NOTE[noting].done);
  };
  const queue = () => postJson<{ pending_request_id?: number }>(`/api/findings/${finding.id}/reanalyze`);
  // With server-side AI on, one click both queues and analyzes; the run reports
  // its own outcome.
  const reanalyze = () =>
    info?.ai_enabled
      ? run(async () => {
          const { pending_request_id: id } = await queue();
          if (id !== undefined) await startRun({ request_id: id }, 'Queued: a run is in progress, press Analyze now when it finishes');
        })
      : run(queue, 'Queued for re-analysis');
  const start = (kind: NoteKind) => {
    setNoting(kind);
    setNote('');
  };

  const showReanalyze = finding.status === 'closed' || !hasCurrentRecommendation(finding);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {finding.status === 'attention' ? (
          <>
            <Button size="lg" variant={noting === 'not_concern' ? 'outline' : 'default'} disabled={busy} onClick={() => start('handled')}>
              Handled
            </Button>
            <Button size="lg" variant={noting === 'not_concern' ? 'default' : 'outline'} disabled={busy} onClick={() => start('not_concern')}>
              Not a concern
            </Button>
          </>
        ) : (
          <Button size="lg" variant={noting === 'reopen' ? 'destructive' : 'outline'} disabled={busy} onClick={() => start('reopen')}>
            This was wrong
          </Button>
        )}
        {showReanalyze && (
          <Button size="lg" variant="outline" className="ml-auto" disabled={busy} onClick={reanalyze}>
            Re-analyze
          </Button>
        )}
      </div>
      {noting && (
        <div className="grid gap-2">
          <Textarea autoFocus aria-label={NOTE[noting].placeholder} rows={3} placeholder={NOTE[noting].placeholder} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button size="lg" variant="ghost" disabled={busy} onClick={() => setNoting(null)}>
              Cancel
            </Button>
            <Button size="lg" disabled={busy || (NOTE[noting].required && !note.trim())} onClick={confirm}>
              Confirm
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
