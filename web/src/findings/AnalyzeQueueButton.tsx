import { Loader2, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAiRun } from '@/lib/aiRun';

// Sends the queue to OpenRouter. Renders nothing when server-side AI is off.
export function AnalyzeQueueButton({ count }: { count: number }) {
  const { info, start } = useAiRun();
  if (!info?.ai_enabled) return null;

  const run = info.run?.state === 'running' ? info.run : null;
  let label = 'Analyze queue';
  if (run) label = run.total > 0 ? `Analyzing ${Math.min(run.done + 1, run.total)}/${run.total}…` : 'Analyzing…';

  return (
    <Button disabled={run !== null || count === 0} onClick={() => start()}>
      {run ? <Loader2 className="animate-spin" /> : <Play />}
      {label}
    </Button>
  );
}
