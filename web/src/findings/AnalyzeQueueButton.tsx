import { Loader2, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAiRun } from '@/lib/aiRun';
import type { QueueStats } from '@/types';

// Sends the queue to the AI provider. Renders nothing when server-side AI is off.
export function AnalyzeQueueButton({ queue }: { queue: QueueStats | null }) {
  const { info, start } = useAiRun();
  if (!info?.ai_enabled) return null;

  const run = info.run?.state === 'running' ? info.run : null;
  // A queue run skips undecided requests, so they don't count as work for it.
  const eligible = queue ? queue.count - queue.undecided.length : 0;
  let label = 'Analyze queue';
  if (run?.kind === 'feedback') label = 'Reviewing feedback…';
  else if (run) label = run.total > 0 ? `Analyzing ${Math.min(run.done + 1, run.total)}/${run.total}…` : 'Analyzing…';

  return (
    <Button disabled={run !== null || eligible === 0} onClick={() => start()}>
      {run ? <Loader2 className="animate-spin" /> : <Play />}
      {label}
    </Button>
  );
}
